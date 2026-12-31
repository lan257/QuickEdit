use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::AppHandle;

use crate::error::{command_error, io_error, CommandResult};
use crate::models::annotation::{now_iso8601, AnnotationDocument, AnnotationState};
use crate::models::file::{metadata_for_path, path_from_string, validate_child_name};
use crate::services::annotation_store::{
    annotation_path, annotation_target, annotation_target_is_stale, refresh_annotation_document,
};
use crate::services::storage::atomic_write;

static NOTE_WRITES: Mutex<()> = Mutex::new(());

#[derive(serde::Serialize)]
pub struct LoadedAnnotations {
    #[serde(flatten)]
    state: AnnotationState,
    // Only sent to the local WebView for guarded writes, never to MCP clients.
    #[serde(skip_serializing_if = "Option::is_none")]
    original: Option<NoteVersion>,
}

#[derive(serde::Serialize, serde::Deserialize)]
pub struct NoteVersion {
    path: PathBuf,
    raw: Option<String>,
}

fn check_sidecar(target: &Path, path: &Path) -> CommandResult<()> {
    let invalid = || command_error("QNOTE_PATH", "批注必须是文档同目录的普通文件。");
    let suffix = path
        .to_str()
        .and_then(|p| p.strip_prefix(target.to_str()?))
        .ok_or_else(invalid)?;
    if !suffix.starts_with('.')
        || path.parent() != target.parent()
        || validate_child_name(suffix)? != suffix
    {
        return Err(invalid());
    }
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if !meta.is_file() {
                return Err(invalid());
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    return Err(invalid());
                }
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
        Err(_) => return Err(invalid()),
    }
    Ok(())
}

fn read_note(path: &Path) -> CommandResult<Option<String>> {
    match fs::read_to_string(path) {
        Ok(raw) => Ok(Some(raw)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(io_error("QNOTE_READ_FAILED", path, e)),
    }
}

fn verify_original(target: &Path, path: &Path, expected: &NoteVersion) -> CommandResult<()> {
    check_sidecar(target, path)?;
    if expected.path != path || read_note(path)? != expected.raw {
        return Err(command_error("QNOTE_CONFLICT", "批注已变化，请重新读取。"));
    }
    Ok(())
}

fn store(path: PathBuf, document: AnnotationDocument) -> CommandResult<LoadedAnnotations> {
    let raw = serde_json::to_string_pretty(&document)
        .map_err(|e| command_error("QNOTE_INVALID", e.to_string()))?;
    atomic_write(&path, raw.as_bytes())?;
    Ok(LoadedAnnotations {
        state: AnnotationState {
            path: path.to_string_lossy().into_owned(),
            exists: true,
            stale: false,
            document,
        },
        original: Some(NoteVersion { path, raw: Some(raw) }),
    })
}

#[tauri::command]
pub fn load_annotations(
    app: AppHandle,
    target_path: String,
    guarded: Option<bool>,
) -> CommandResult<LoadedAnnotations> {
    let target = path_from_string(&target_path)?;
    let metadata = metadata_for_path(&target)?;
    if metadata.is_directory {
        return Err(command_error("NOT_FILE", "目录不能关联批注。"));
    }
    let note_path = annotation_path(&app, &target)?;
    let guarded = guarded.unwrap_or(false);
    if guarded {
        check_sidecar(&target, &note_path)?;
    }
    let raw = read_note(&note_path)?;
    let exists = raw.is_some();
    let mut document = if let Some(content) = raw.as_deref() {
        serde_json::from_str::<AnnotationDocument>(content).map_err(|error| {
            command_error(
                "QNOTE_INVALID",
                format!("批注文件格式无效: {}: {error}", note_path.display()),
            )
        })?
    } else {
        AnnotationDocument::default()
    };
    let stale = exists && annotation_target_is_stale(&document.target, &metadata);
    document.target = annotation_target(&metadata);
    if document.updated_at.is_empty() {
        document.updated_at = now_iso8601();
    }
    let state = AnnotationState {
        path: note_path.to_string_lossy().into_owned(),
        exists,
        stale,
        document,
    };
    Ok(LoadedAnnotations {
        state,
        original: guarded.then_some(NoteVersion { path: note_path, raw }),
    })
}

#[tauri::command]
pub fn recover_annotations(app: AppHandle, target_path: String) -> CommandResult<LoadedAnnotations> {
    let _lock = NOTE_WRITES.lock().unwrap_or_else(|e| e.into_inner());
    let target = path_from_string(&target_path)?;
    let metadata = metadata_for_path(&target)?;
    if metadata.is_directory {
        return Err(command_error("NOT_FILE", "目录不能关联批注。"));
    }
    let note_path = annotation_path(&app, &target)?;
    check_sidecar(&target, &note_path)?;
    let _write = crate::shared::lock(&note_path).map_err(|e| command_error("QNOTE_BUSY", e))?;
    if note_path.exists() {
        if serde_json::from_str::<AnnotationDocument>(&read_note(&note_path)?.unwrap_or_default()).is_ok() {
            return Err(command_error("QNOTE_CONFLICT", "批注已恢复，请重新加载。"));
        }
        let stamp = now_iso8601().replace([':', 'T', 'Z'], "-");
        let backup_path = PathBuf::from(format!("{}.invalid-{}.bak", note_path.display(), stamp));
        fs::rename(&note_path, &backup_path)
            .map_err(|error| io_error("QNOTE_BACKUP_FAILED", &note_path, error))?;
    }
    let mut document = AnnotationDocument::default();
    refresh_annotation_document(&mut document, &metadata);
    store(note_path, document)
}

#[tauri::command]
pub fn save_annotations(
    app: AppHandle,
    target_path: String,
    mut document: AnnotationDocument,
    expected: NoteVersion,
) -> CommandResult<LoadedAnnotations> {
    let _lock = NOTE_WRITES.lock().unwrap_or_else(|e| e.into_inner());
    let target = path_from_string(&target_path)?;
    let note_path = annotation_path(&app, &target)?;
    check_sidecar(&target, &note_path)?;
    let _write = crate::shared::lock(&note_path).map_err(|e| command_error("QNOTE_BUSY", e))?;
    let metadata = metadata_for_path(&target)?;
    if metadata.is_directory {
        return Err(command_error("NOT_FILE", "目录不能关联批注。"));
    }
    verify_original(&target, &note_path, &expected)?;
    if annotation_target_is_stale(&document.target, &metadata) {
        return Err(command_error("QNOTE_CONFLICT", "文档已变化，请重新读取。"));
    }
    refresh_annotation_document(&mut document, &metadata);
    store(note_path, document)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guarded_sidecar_rejects_changed_content_and_unsafe_names() {
        let target = std::env::temp_dir().join(format!("qe-note-test-{}.md", std::process::id()));
        let path = target.with_extension("md.qnote");
        let original = NoteVersion {
            path: path.clone(),
            raw: None,
        };
        verify_original(&target, &path, &original).unwrap();
        assert!(check_sidecar(&target, &target.join("child")).is_err());
        assert!(check_sidecar(&target, &target.with_extension("md.qnote:stream")).is_err());
        fs::File::create_new(&path).unwrap();
        assert_eq!(
            verify_original(&target, &path, &original).unwrap_err().code,
            "QNOTE_CONFLICT"
        );
        let existing = NoteVersion {
            path: path.clone(),
            raw: Some(String::new()),
        };
        verify_original(&target, &path, &existing).unwrap();
        fs::write(&path, "changed").unwrap();
        assert!(verify_original(&target, &path, &existing).is_err());
        fs::remove_file(&path).unwrap();
        assert!(verify_original(&target, &path, &existing).is_err());
    }
}
