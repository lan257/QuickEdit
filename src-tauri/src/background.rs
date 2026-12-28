use serde_json::{json, Value};

const AVAILABLE: bool = cfg!(all(windows, not(feature = "portable")));

pub fn boot_requested() -> bool {
    std::env::args_os().nth(1).is_some_and(|arg| arg == "--mcp-boot")
}

fn marker() -> Result<std::path::PathBuf, String> {
    let root = std::env::var_os("LOCALAPPDATA").ok_or("无法定位本机用户数据目录")?;
    Ok(std::path::PathBuf::from(root).join("com.quickedit.desktop").join("mcp-resident.enabled"))
}

pub fn enabled() -> bool {
    AVAILABLE && marker().is_ok_and(|p| p.is_file())
}

#[tauri::command]
pub fn background_status() -> Value {
    json!({"available":AVAILABLE, "enabled":enabled()})
}

#[tauri::command]
pub fn boot_failed(app: tauri::AppHandle) {
    if boot_requested() { app.exit(1); }
}

#[tauri::command]
pub async fn background_set(enabled: bool) -> Result<(), String> {
    if !AVAILABLE || boot_requested() { return Err("仅 Windows 安装版可设置后台运行".into()); }
    #[cfg(all(windows, not(feature = "portable")))]
    return tauri::async_runtime::spawn_blocking(move || {
        static CHANGE: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = CHANGE.try_lock().map_err(|_| "正在应用后台设置")?;
        let flag = marker()?;
        if enabled {
            if !crate::mcp::running() { return Err("请先启用 MCP 服务".into()); }
            std::fs::create_dir_all(flag.parent().unwrap()).map_err(|e| e.to_string())?;
            crate::startup::configure(true)?;
            if let Err(e) = std::fs::File::create_new(&flag) {
                if e.kind() != std::io::ErrorKind::AlreadyExists || !flag.is_file() {
                    let _ = crate::startup::configure(false);
                    return Err(e.to_string());
                }
            }
        } else {
            crate::startup::configure(false)?;
            if let Err(e) = std::fs::remove_file(flag) {
                if e.kind() != std::io::ErrorKind::NotFound { return Err(e.to_string()); }
            }
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?;
    #[cfg(not(all(windows, not(feature = "portable"))))]
    { let _ = enabled; Err("当前版本不支持后台运行".into()) }
}
