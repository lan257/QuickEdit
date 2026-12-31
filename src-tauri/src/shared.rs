use crate::services::storage::{atomic_write, data_root};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

struct WriteLock(PathBuf);

impl Drop for WriteLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

// Same exclusive creation protocol as scripts/mcp/disk.mjs. Do not break an
// existing lock on a timer: a slow writer may still own it.
pub fn lock(path: &Path) -> Result<impl Drop, String> {
    let mut name = path.as_os_str().to_owned();
    name.push(".lock");
    let file = PathBuf::from(name);
    for _ in 0..50 {
        match fs::File::create_new(&file) {
            Ok(_) => return Ok(WriteLock(file)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Err(format!(
        "文件正在写入，请稍后重试。如程序异常退出，请检查 {}",
        file.display()
    ))
}

const SCRIPT: &[u8] = include_bytes!("../generated/quickedit.mjs");

fn library(root: &Path, create: bool) -> Result<serde_json::Value, String> {
    let directory = root.join("mcp");
    let path = directory.join("quickedit.mjs");
    if directory.is_symlink() || path.is_symlink() {
        return Err("工具库目录或文件不能为链接。".into());
    }
    let config = serde_json::json!({"mcpServers":{"quickedit":{"command":"node","args":[path]}}});
    if create {
        fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        let _guard = lock(&path)?;
        atomic_write(&path, SCRIPT).map_err(|e| e.message)?;
    }
    let current = path.is_file() && fs::read(&path).map_err(|e| e.to_string())? == SCRIPT;
    Ok(serde_json::json!({"current":current,"exists":path.is_file(),"path":path,"config":config}))
}

#[tauri::command]
pub fn mcp_library(app: tauri::AppHandle, create: bool) -> Result<serde_json::Value, String> {
    library(&data_root(&app).map_err(|e| e.message)?, create)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn exported_script_and_native_storage_round_trip() {
        let dir = std::env::temp_dir().join(format!("qe stdio native {}", std::process::id()));
        let root = dir.join("QuickEditData");
        fs::create_dir_all(&root).unwrap();
        let doc = dir.join("示例 1.md");
        let note = doc.with_extension("md.qnote");
        let script = library(&root, true).unwrap();
        let path = script["config"]["mcpServers"]["quickedit"]["args"][0]
            .as_str()
            .unwrap();
        let run = |name: &str, args: Value| {
            let request = json!({"jsonrpc":"2.0", "id":1, "method":"tools/call",
                "params":{"name":name,"arguments":args}});
            let input = dir.join("in");
            let output = dir.join("out");
            fs::write(&input, request.to_string() + "\n").unwrap();
            let status = std::process::Command::new("node")
                .arg(path)
                .current_dir(&dir)
                .stdin(fs::File::open(input).unwrap())
                .stdout(fs::File::create(&output).unwrap())
                .status()
                .unwrap();
            assert!(status.success());
            let reply: Value = serde_json::from_slice(&fs::read(output).unwrap()).unwrap();
            assert!(
                reply.get("error").is_none() && reply["result"]["isError"] != true,
                "{reply}"
            );
            serde_json::from_str::<Value>(reply["result"]["content"][0]["text"].as_str().unwrap())
                .unwrap()
        };

        fs::write(&doc, "一行文字\r\n").unwrap();
        let original = json!({"version":2, "annotations":[{"id":"u1","scope":"general","source":"user","text":"意见"}]});
        crate::services::storage::write_json(&note, &original).unwrap();
        let list = run("qe_annotation", json!({"path":doc,"action":"list"}));
        assert_eq!(list["items"][0]["summary"], "意见");
        run(
            "qe_annotation",
            json!({"path":doc,"action":"add","text":"补充","quote":"文字",
            "revision":list["revision"],"annotationRevision":list["annotationRevision"]}),
        );
        let loaded: crate::models::annotation::AnnotationDocument =
            serde_json::from_slice(&fs::read(note).unwrap()).unwrap();
        assert_eq!(loaded.annotations.len(), 2);
        assert_eq!(loaded.annotations[0].text, "意见");
        assert_eq!(loaded.annotations[1].source.as_deref(), Some("agent"));
        let meta = crate::models::file::metadata_for_path(&doc).unwrap();
        assert!(
            !crate::services::annotation_store::annotation_target_is_stale(&loaded.target, &meta)
        );

        let saved = run("qe_snapshot", json!({"path":doc,"action":"create"}));
        let file = fs::read_dir(root.join("snapshots"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let mut archive: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        assert_eq!(archive["entries"][0]["id"], saved["snapshotId"]);
        assert_eq!(archive["entries"][0]["text"], "一行文字\r\n");
        archive["entries"][0]["name"] = json!("桌面快照");
        crate::services::storage::write_json(&file, &archive).unwrap();
        let history = run("qe_snapshot", json!({"path":doc,"action":"list"}));
        assert_eq!(history["items"][0]["name"], "桌面快照");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn library_is_opt_in_and_refresh_leaves_shared_data_untouched() {
        let root = std::env::temp_dir().join(format!("qe library {}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let path = root.join("mcp/quickedit.mjs");
        assert_eq!(library(&root, false).unwrap()["exists"], false);
        assert!(!path.exists());
        let created = library(&root, true).unwrap();
        assert_eq!(created["current"], true);
        assert_eq!(
            created["config"]["mcpServers"]["quickedit"]["args"][0],
            created["path"]
        );
        fs::write(&path, "old").unwrap();
        fs::write(root.join("config.json"), "{}").unwrap();
        assert_eq!(library(&root, false).unwrap()["current"], false);
        library(&root, true).unwrap();
        assert_eq!(fs::read(path).unwrap(), SCRIPT);
        assert_eq!(fs::read(root.join("config.json")).unwrap(), b"{}");
        fs::remove_dir_all(root).unwrap();
    }
}
