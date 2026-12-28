use tauri::AppHandle;

use crate::error::CommandResult;
use crate::models::config::WorkspaceState;
use crate::services::storage::{data_root, read_json_or_default, workspace_path, write_json};

#[derive(serde::Serialize, serde::Deserialize)]
pub struct PinState {
    file: Vec<PinEntry>,
    workspace: Vec<PinEntry>,
    height: Option<u32>,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct PinEntry {
    kind: String,
    path: String,
}

// Keep pins independent of session restoration and ordinary workspace saves.
#[tauri::command]
pub fn load_pins(app: AppHandle) -> CommandResult<Option<PinState>> {
    read_json_or_default(&data_root(&app)?.join("pins.json"))
}

#[tauri::command]
pub fn save_pins(app: AppHandle, state: PinState) -> CommandResult<()> {
    write_json(&data_root(&app)?.join("pins.json"), &state)
}

#[tauri::command]
pub fn load_workspace(app: AppHandle) -> CommandResult<WorkspaceState> {
    let path = workspace_path(&app)?;
    read_json_or_default(&path)
}

#[tauri::command]
pub fn save_workspace(app: AppHandle, state: WorkspaceState) -> CommandResult<()> {
    let path = workspace_path(&app)?;
    write_json(&path, &state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pin_index_distinguishes_missing_from_cleared() {
        let dir = std::env::temp_dir().join(format!("quickedit-pin-test-{}-{}",
            std::process::id(), std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("pins.json");
        let load = || read_json_or_default::<Option<PinState>>(&file).unwrap();
        assert!(load().is_none());
        let mut state = PinState {
            file: vec![PinEntry { kind: "file".into(), path: "笔记.md".into() }],
            workspace: vec![],
            height: Some(175),
        };
        write_json(&file, &state).unwrap();
        let stored = load().unwrap();
        assert_eq!(stored.file[0].path, "笔记.md");
        assert_eq!(stored.height, Some(175));
        state.file.clear();
        state.height = None;
        write_json(&file, &state).unwrap();
        let cleared = load().unwrap();
        assert!(cleared.file.is_empty());
        assert_eq!(cleared.height, None);
        std::fs::remove_file(file).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
