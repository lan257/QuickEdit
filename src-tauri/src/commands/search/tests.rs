use super::*;
use crate::services::encoding::encode_text;
use serde_json::json;
use std::sync::atomic::AtomicUsize;

struct Workspace(PathBuf);

impl Workspace {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let path = std::env::temp_dir().join(format!(
            "quickedit-search-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn write(&self, name: &str, content: impl AsRef<[u8]>) -> PathBuf {
        let path: PathBuf = self.0.join(name).components().collect();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, content).unwrap();
        path
    }

    fn request(&self, mode: &str, query: &str) -> SearchRequest {
        serde_json::from_value(json!({
            "roots": [self.0], "files": [], "mode": mode, "query": query,
            "caseSensitive": false, "openOnly": false, "extensions": [".TXT", "md"],
            "maxBytes": 1048576, "requestId": 1
        })).unwrap()
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn run(request: SearchRequest) -> SearchResult {
    search(request, &AtomicBool::new(false)).unwrap()
}

#[test]
fn matches_relative_paths_once_and_hides_sidecars_and_ignored_trees() {
    let ws = Workspace::new();
    let doc = ws.write("src/Readme.md", "sample");
    ws.write("src/Readme.md.qnote", "{}");
    for dir in [".git", "node_modules", "target", "QuickEditData"] {
        ws.write(&format!("{dir}/src/Readme.md"), "hidden");
    }
    let mut request = ws.request("file", "SRC\\read");
    request.roots.insert(0, ws.0.join("src"));
    request.files.push(doc.clone());
    let result = run(request);
    assert_eq!(result.scanned, 1);
    assert_eq!(result.skipped, 4);
    assert_eq!(serde_json::to_value(result.hits).unwrap(), json!([{"path": doc}]));
    assert_eq!(run(ws.request("file", "")).hits.len(), 1);
    let mut sensitive = ws.request("file", "readme");
    sensitive.case_sensitive = true;
    assert!(run(sensitive).hits.is_empty());
}

#[test]
fn extra_files_do_not_expand_into_directories_or_parent_traversals() {
    let ws = Workspace::new();
    let other = Workspace::new();
    let doc = other.write("manual.md", "only");
    other.write("sub/hidden.md", "other");
    let mut request = ws.request("file", "");
    request.files = vec![other.0.clone(), other.0.join("sub/../manual.md"), doc.clone()];
    let result = run(request);
    assert_eq!(result.hits.len(), 1);
    assert_eq!(result.hits[0].path, doc);
    assert_eq!(result.skipped, 2);
}

#[test]
fn text_matches_literal_lines_and_keeps_long_unicode_hits_visible() {
    let ws = Workspace::new();
    let content = format!("no match\r\n{}a.*中 A.*中{}\n", "İ🦀".repeat(300), "末".repeat(400));
    for encoding in ["utf-8", "utf-8-bom", "utf-16le", "utf-16be"] {
        ws.write(&format!("{encoding}.Txt"), encode_text(&content, encoding));
    }
    let result = run(ws.request("text", "A.*中"));
    assert_eq!(result.hits.len(), 4);
    for hit in result.hits {
        let snippet = hit.snippet.unwrap();
        assert_eq!(hit.line, Some(2));
        assert!(snippet.contains("a.*中"));
        assert!(snippet.chars().count() <= 202);
    }
}

#[test]
fn text_respects_extension_size_encoding_and_case_filters() {
    let ws = Workspace::new();
    ws.write("doc.MD", "Read");
    ws.write("too-big.txt", "read!");
    ws.write("data.txt", b"r\0d");
    ws.write("bad.txt", b"r\xff");
    ws.write("skip.bin", "r");
    ws.write("doc.MD.qnote", "r");
    let mut request = ws.request("text", "r");
    request.max_bytes = 4;
    request.case_sensitive = true;
    let result = run(request);
    assert!(result.hits.is_empty());
    assert_eq!((result.scanned, result.skipped), (1, 4));
    assert!(!result.truncated);
    assert_eq!(run(ws.request("text", "")).scanned, 0);
    let mut empty = ws.request("text", "r");
    empty.extensions.clear();
    assert_eq!(run(empty).scanned, 0);
}

#[test]
fn notes_use_only_the_sibling_path_and_match_tags_text_and_open_status() {
    let ws = Workspace::new();
    let doc = ws.write("book.pdf", "");
    let notes = json!({
        "target": {"name": "../../untrusted.txt"},
        "annotations": [
            {"id": "one", "text": "backlog", "tags": ["Urgent"]},
            {"id": "two", "text": "urgent reply", "status": "resolved"}
        ]
    });
    ws.write("book.pdf.qnote", notes.to_string());
    ws.write("orphan.md.qnote", notes.to_string());
    ws.write("bad.md", "");
    ws.write("bad.md.qnote", "invalid");
    let result = run(ws.request("note", "urgent"));
    assert_eq!((result.scanned, result.skipped), (1, 2));
    assert_eq!(result.hits.len(), 2);
    assert_eq!(result.hits[1].resolved, Some(true));
    let mut request = ws.request("note", "");
    request.open_only = true;
    request.files.push(doc.clone());
    assert_eq!(serde_json::to_value(run(request).hits).unwrap(), json!([{
        "path": doc, "snippet": "backlog", "tags": ["Urgent"], "resolved": false, "noteId": "one"
    }]));
    let mut extra = ws.request("note", "reply");
    extra.roots.clear();
    extra.files.push(doc.clone());
    let hits = run(extra).hits;
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].path, doc);
}

#[test]
fn stops_at_hit_limit_and_reports_truncation() {
    let ws = Workspace::new();
    ws.write("many.txt", "match\n".repeat(MAX_HITS + 1));
    let result = run(ws.request("text", "match"));
    assert!(result.truncated);
    assert_eq!(result.hits.len(), MAX_HITS);
    assert_eq!(result.hits.last().unwrap().line, Some(MAX_HITS));
}

#[test]
fn cancellation_is_scoped_to_one_active_request() {
    let state = SearchState::default();
    let ws = Workspace::new();
    let first = state.start(1).unwrap();
    let second = state.start(2).unwrap();
    assert_eq!(state.start(1).unwrap_err().code, "SEARCH_BUSY");
    state.cancel(1);
    let error = search(ws.request("file", ""), &first).unwrap_err();
    assert_eq!(error.code, "SEARCH_CANCELLED");
    assert!(!second.load(Ordering::Relaxed));
    state.finish(1);
    assert!(!state.start(1).unwrap().load(Ordering::Relaxed));
}

#[cfg(any(unix, windows))]
#[test]
fn skips_linked_directories_including_ancestors_of_explicit_inputs() {
    let ws = Workspace::new();
    let other = Workspace::new();
    other.write("sub/doc.txt", "secret");
    let link = ws.0.join("alias");
    #[cfg(unix)]
    std::os::unix::fs::symlink(&other.0, &link).unwrap();
    #[cfg(windows)]
    if let Err(err) = std::os::windows::fs::symlink_dir(&other.0, &link) {
        if err.raw_os_error() == Some(1314) {
            return; // Windows requires developer mode or the symlink privilege.
        }
        panic!("{err}");
    }
    let mut request = ws.request("text", "secret");
    request.roots.push(link.join("sub"));
    request.files.push(link.join("sub/doc.txt"));
    let result = run(request);
    assert_eq!(result.scanned, 0);
    assert_eq!(result.skipped, 3);
}
