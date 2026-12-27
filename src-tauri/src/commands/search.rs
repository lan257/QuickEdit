use std::collections::{HashMap, HashSet};
use std::fs::{self, Metadata};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use crate::error::{command_error, CommandResult};
use crate::models::annotation::AnnotationDocument;
use crate::models::file::extension_of;
use crate::services::encoding::decode_text;

const MAX_HITS: usize = 500;
const MAX_ENTRIES: usize = 50_000;
const MAX_DEPTH: usize = 64;
const MAX_TOTAL_BYTES: u64 = 128 * 1024 * 1024;
const MAX_TEXT_BYTES: u64 = 8 * 1024 * 1024;
const MAX_NOTE_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Mode {
    File,
    Text,
    Note,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchRequest {
    roots: Vec<PathBuf>,
    files: Vec<PathBuf>,
    mode: Mode,
    query: String,
    case_sensitive: bool,
    open_only: bool,
    extensions: Vec<String>,
    max_bytes: u64,
    request_id: u64,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Hit {
    path: PathBuf,
    #[serde(skip_serializing_if = "Option::is_none")]
    line: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    snippet: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    note_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tags: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    resolved: Option<bool>,
}

#[derive(Debug, Default, Serialize)]
pub struct SearchResult {
    hits: Vec<Hit>,
    scanned: usize,
    skipped: usize,
    truncated: bool,
}

#[derive(Default)]
pub struct SearchState(Mutex<HashMap<u64, Arc<AtomicBool>>>);

impl SearchState {
    fn start(&self, id: u64) -> CommandResult<Arc<AtomicBool>> {
        let mut active = self.0.lock().unwrap_or_else(|err| err.into_inner());
        if active.contains_key(&id) || active.len() >= 4 {
            return Err(command_error(
                "SEARCH_BUSY",
                "搜索请求编号重复或同时搜索过多。",
            ));
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        active.insert(id, cancelled.clone());
        Ok(cancelled)
    }

    fn cancel(&self, id: u64) {
        let active = self.0.lock().unwrap_or_else(|err| err.into_inner());
        if let Some(flag) = active.get(&id) {
            flag.store(true, Ordering::Relaxed);
        }
    }

    fn finish(&self, id: u64) {
        self.0
            .lock()
            .unwrap_or_else(|err| err.into_inner())
            .remove(&id);
    }
}

#[tauri::command]
pub async fn workspace_search(
    state: tauri::State<'_, SearchState>,
    request: SearchRequest,
) -> CommandResult<SearchResult> {
    let id = request.request_id;
    let cancelled = state.start(id)?;
    let result = tauri::async_runtime::spawn_blocking(move || search(request, &cancelled)).await;
    state.finish(id);
    result.map_err(|err| command_error("SEARCH_FAILED", err.to_string()))?
}

#[tauri::command]
pub fn cancel_workspace_search(state: tauri::State<'_, SearchState>, request_id: u64) {
    state.cancel(request_id);
}

fn is_link(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    meta.is_symlink()
}

fn ignored(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        ".git" | ".hg" | ".svn" | "node_modules" | "target" | "dist" | "build" | ".next"
            | "quickeditdata"
            | ".cache" | ".venv" | "__pycache__"
    )
}

// Explicit roots and open files may themselves be below a junction or symlink.
fn valid_input(path: &Path) -> bool {
    if !path.is_absolute() || path.components().any(|part| part == Component::ParentDir) {
        return false;
    }
    let mut parent = PathBuf::new();
    for part in path.components() {
        #[cfg(windows)]
        if let Component::Prefix(prefix) = part {
            use std::path::Prefix;
            if matches!(prefix.kind(), Prefix::DeviceNS(_) | Prefix::Verbatim(_)) {
                return false;
            }
        }
        parent.push(part);
        if let Component::Normal(name) = part {
            let name = name.to_string_lossy();
            #[cfg(windows)]
            if name.contains(':') || name.ends_with(['.', ' ']) {
                return false;
            }
            if parent != path
                && (ignored(&name)
                    || !fs::symlink_metadata(&parent).is_ok_and(|m| m.is_dir() && !is_link(&m)))
            {
                return false;
            }
        }
    }
    true
}

fn path_key(path: &Path) -> PathBuf {
    #[cfg(windows)]
    return PathBuf::from(path.to_string_lossy().to_lowercase());
    #[cfg(not(windows))]
    path.to_path_buf()
}

struct Search<'a> {
    request: &'a SearchRequest,
    extensions: HashSet<String>,
    cancelled: &'a AtomicBool,
    seen: HashSet<PathBuf>,
    entries: usize,
    bytes: u64,
    result: SearchResult,
}

fn search(mut request: SearchRequest, cancelled: &AtomicBool) -> CommandResult<SearchResult> {
    if request.mode == Mode::Text && (request.query.is_empty() || request.extensions.is_empty()) {
        return Ok(SearchResult::default());
    }
    if request.mode == Mode::File {
        request.query = request.query.replace('\\', "/");
        request.roots.sort_by_key(|root| root.components().count());
    }
    if !request.case_sensitive {
        request.query = request.query.to_lowercase();
    }
    let mut scan = Search {
        request: &request,
        extensions: request
            .extensions
            .iter()
            .map(|ext| ext.trim().trim_start_matches('.').to_lowercase())
            .collect(),
        cancelled,
        seen: HashSet::new(),
        entries: 0,
        bytes: 0,
        result: SearchResult::default(),
    };
    let roots = request.roots.iter().map(|path| (path, true));
    let files = request.files.iter().map(|path| (path, false));
    for (input, is_root) in roots.chain(files) {
        if scan.stopped() {
            scan.result.truncated = true;
            break;
        }
        scan.entries += 1;
        if !valid_input(input) {
            scan.result.skipped += 1;
            continue;
        }
        if !is_root && request.mode == Mode::Note {
            if !fs::symlink_metadata(input).is_ok_and(|m| m.is_file() && !is_link(&m)) {
                scan.result.skipped += 1;
                continue;
            }
            let mut note = input.as_os_str().to_owned();
            note.push(".qnote");
            let path = Path::new(&note);
            scan.visit(path, None, 0, fs::symlink_metadata(path));
        } else {
            let root = is_root.then_some(input.as_path());
            scan.visit(input, root, 0, fs::symlink_metadata(input));
        }
    }
    if cancelled.load(Ordering::Relaxed) {
        return Err(command_error("SEARCH_CANCELLED", "搜索已取消。"));
    }
    Ok(scan.result)
}

impl Search<'_> {
    fn stopped(&self) -> bool {
        self.hit_limit() || self.entries >= MAX_ENTRIES || self.bytes >= MAX_TOTAL_BYTES
    }

    fn hit_limit(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed) || self.result.hits.len() >= MAX_HITS
    }

    fn visit(
        &mut self,
        path: &Path,
        root: Option<&Path>,
        depth: usize,
        metadata: std::io::Result<Metadata>,
    ) {
        if path.to_str().is_none() {
            self.result.skipped += 1;
            return;
        }
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or_default();
        let sidecar = name.to_ascii_lowercase().ends_with(".qnote");
        let meta = match metadata {
            Ok(meta) => meta,
            Err(err) => {
                if root.is_some() || !sidecar || err.kind() != std::io::ErrorKind::NotFound {
                    self.result.skipped += 1;
                }
                return;
            }
        };
        if is_link(&meta)
            || (meta.is_dir() && (root.is_none() || ignored(name)))
            || (depth == 0 && root.is_some() && !meta.is_dir())
        {
            self.result.skipped += 1;
            return;
        }
        if !self.seen.insert(path_key(path)) {
            return;
        }
        if meta.is_dir() {
            if depth >= MAX_DEPTH {
                self.result.truncated = true;
                self.result.skipped += 1;
                return;
            }
            let Ok(entries) = fs::read_dir(path) else {
                self.result.skipped += 1;
                return;
            };
            for entry in entries {
                if self.stopped() {
                    self.result.truncated = true;
                    break;
                }
                self.entries += 1;
                match entry {
                    Ok(entry) => self.visit(&entry.path(), root, depth + 1, entry.metadata()),
                    Err(_) => self.result.skipped += 1,
                }
            }
        } else if meta.is_file()
            && sidecar == (self.request.mode == Mode::Note)
            && self.scan_file(path, root, name, meta.len()).is_none()
        {
            self.result.skipped += 1;
        }
    }

    fn scan_file(
        &mut self,
        path: &Path,
        root: Option<&Path>,
        name: &str,
        size: u64,
    ) -> Option<()> {
        match self.request.mode {
            Mode::File => {
                let relative = root
                    .and_then(|root| path.strip_prefix(root).ok())
                    .and_then(Path::to_str)
                    .unwrap_or(name)
                    .replace('\\', "/");
                if self.find(&relative).is_some() {
                    self.result.hits.push(Hit {
                        path: path.to_owned(),
                        ..Hit::default()
                    });
                }
            }
            Mode::Text => {
                let extension = extension_of(name).trim_start_matches('.').to_lowercase();
                if !self.extensions.contains(&extension)
                    || size > self.request.max_bytes.min(MAX_TEXT_BYTES)
                {
                    return None;
                }
                let (text, _) = decode_text(&self.read(path, size)?).ok()?;
                if text.bytes().any(|byte| matches!(byte, 0..=8 | 14..=31 | 127)) {
                    return None;
                }
                self.match_lines(path, &text);
            }
            Mode::Note => {
                // Only the adjacent filename establishes the target. JSON target can be stale.
                let stem = &name[..name.len() - ".qnote".len()];
                if stem.is_empty()
                    || stem.ends_with(['.', ' '])
                    || stem.to_ascii_lowercase().ends_with(".qnote")
                {
                    return None;
                }
                let document = path.with_extension("");
                if size > MAX_NOTE_BYTES
                    || !fs::symlink_metadata(&document).is_ok_and(|m| m.is_file() && !is_link(&m))
                {
                    return None;
                }
                let notes = serde_json::from_slice(&self.read(path, size)?).ok()?;
                self.match_notes(&document, notes);
            }
        }
        self.result.scanned += 1;
        Some(())
    }

    fn match_lines(&mut self, path: &Path, text: &str) {
        for (index, line) in text.lines().enumerate() {
            if self.hit_limit() {
                self.result.truncated = true;
                break;
            }
            if let Some(offset) = self.find(line) {
                self.result.hits.push(Hit {
                    path: path.to_owned(),
                    line: Some(index + 1),
                    snippet: Some(snippet(line, offset)),
                    ..Hit::default()
                });
            }
        }
    }

    fn match_notes(&mut self, document: &Path, notes: AnnotationDocument) {
        for note in notes.annotations {
            if self.hit_limit() {
                self.result.truncated = true;
                break;
            }
            let resolved = note.status.as_deref() == Some("resolved");
            if self.request.open_only && resolved {
                continue;
            }
            let tags = note.tags.unwrap_or_default();
            let offset = self.find(&note.text);
            if offset.is_none() && !tags.iter().any(|tag| self.find(tag).is_some()) {
                continue;
            }
            // Bound the IPC payload even for malformed, extremely large tags or identifiers.
            if tags.len() > 128
                || tags.iter().map(String::len).sum::<usize>() + note.id.len() > 8192
            {
                self.result.truncated = true;
                continue;
            }
            self.result.hits.push(Hit {
                path: document.to_owned(),
                note_id: Some(note.id),
                snippet: Some(snippet(&note.text, offset.unwrap_or(0))),
                tags: Some(tags),
                resolved: Some(resolved),
                ..Hit::default()
            });
        }
    }

    fn read(&mut self, path: &Path, size: u64) -> Option<Vec<u8>> {
        if size > MAX_TOTAL_BYTES - self.bytes {
            self.result.truncated = true;
            self.bytes = MAX_TOTAL_BYTES;
            return None;
        }
        self.bytes += size;
        let mut options = fs::OpenOptions::new();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
            options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
        }
        let mut file = options.open(path).ok()?;
        let meta = file.metadata().ok()?;
        if !meta.is_file() || is_link(&meta) || meta.len() != size {
            return None;
        }
        let mut bytes = vec![0; size as usize];
        for chunk in bytes.chunks_mut(64 * 1024) {
            if self.cancelled.load(Ordering::Relaxed) {
                return None;
            }
            file.read_exact(chunk).ok()?;
        }
        Some(bytes)
    }

    fn find(&self, text: &str) -> Option<usize> {
        if self.request.case_sensitive || self.request.query.is_empty() {
            return text.find(&self.request.query);
        }
        let mut offset = text.to_lowercase().find(&self.request.query)?;
        if text.is_ascii() {
            return Some(offset);
        }
        // Lowercasing can change UTF-8 lengths. Map the match back to a source character.
        for (index, ch) in text.char_indices() {
            let length: usize = ch.to_lowercase().map(char::len_utf8).sum();
            if offset < length {
                return Some(index);
            }
            offset -= length;
        }
        None
    }
}

fn snippet(text: &str, offset: usize) -> String {
    let start = text[..offset]
        .char_indices()
        .rev()
        .nth(59)
        .map_or(0, |(i, _)| i);
    let tail = &text[start..];
    let end = tail.char_indices().nth(200).map_or(tail.len(), |(i, _)| i);
    let mut value = tail[..end].replace(['\n', '\r'], " ");
    if start != 0 {
        value.insert(0, '…');
    }
    if end < tail.len() {
        value.push('…');
    }
    value
}

#[cfg(test)]
mod tests;
