use crate::services::storage::{atomic_write, data_root};
use crate::shared::lock;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use tauri::AppHandle;

fn archive_path(root: &Path, key: &str) -> Result<PathBuf, String> {
    if key.len() != 64 || !key.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return Err("快照库标识无效。".into());
    }
    let dir = root.join("snapshots");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let metadata = fs::symlink_metadata(&dir).map_err(|e| e.to_string())?;
    if !metadata.is_dir() || redirected(&metadata) {
        return Err("快照库目录无效。".into());
    }
    Ok(dir.join(format!("{key}.json")))
}

fn redirected(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.is_symlink()
    }
}

fn read(path: &Path) -> Result<Option<String>, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && !redirected(&meta) => fs::read_to_string(path)
            .map(Some)
            .map_err(|e| e.to_string()),
        Ok(_) => Err("快照库必须是普通文件。".into()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn replace(path: &Path, expected: Option<String>, raw: &str) -> Result<bool, String> {
    let _guard = lock(path)?;
    if read(path)? != expected {
        return Ok(false);
    }
    atomic_write(path, raw.as_bytes()).map_err(|e| e.message)?;
    Ok(true)
}

#[tauri::command]
pub async fn history_read(app: AppHandle, key: String) -> Result<Option<String>, String> {
    let root = data_root(&app).map_err(|e| e.message)?;
    read(&archive_path(&root, &key)?)
}

#[tauri::command]
pub async fn history_write(
    app: AppHandle,
    key: String,
    expected: Option<String>,
    raw: String,
) -> Result<bool, String> {
    let root = data_root(&app).map_err(|e| e.message)?;
    replace(&archive_path(&root, &key)?, expected, &raw)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archive_checks_key_and_rejects_stale_writes() {
        let root = std::env::temp_dir().join(format!("quickedit-history-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        assert!(archive_path(&root, "../config").is_err());
        assert!(archive_path(&root, &"Z".repeat(64)).is_err());
        let path = archive_path(&root, &"a".repeat(64)).unwrap();
        assert_eq!(read(&path).unwrap(), None);
        assert!(replace(&path, None, "[]").unwrap());
        assert!(replace(&path, Some("[]".into()), "[1]").unwrap());
        assert!(!replace(&path, Some("[]".into()), "[2]").unwrap());
        assert_eq!(read(&path).unwrap().as_deref(), Some("[1]"));
        fs::remove_file(&path).unwrap();
        fs::remove_dir(path.parent().unwrap()).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
