//! Installed edition only. Registration is the sole elevated operation. The task
//! runs as the original user, with a limited S4U token, even if UAC was approved
//! by a different administrator. No password or MCP address enters the task.
#[cfg(windows)]
pub fn configure(enable: bool) -> Result<(), String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::{os::windows::process::CommandExt, process::Command};

    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let path = exe.to_str().ok_or("安装路径无效")?;
    // Task Scheduler expands %variables% at launch, potentially changing the target.
    if enable && (path.contains('%') || !path.as_bytes().get(1..3).is_some_and(|x| x == b":\\")) {
        return Err("开机启动需要本机安装路径，路径中不能包含百分号".into());
    }
    let shell = std::env::var_os("SystemRoot").ok_or("找不到 Windows 目录")?;
    let script = include_str!("../windows/mcp-startup.ps1");
    let encoded = STANDARD.encode(script.encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<_>>());
    let status = Command::new(std::path::PathBuf::from(shell).join(r"System32\WindowsPowerShell\v1.0\powershell.exe"))
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", &encoded])
        .env("QE_TASK_IMAGE", path)
        .env("QE_TASK_ENABLE", if enable { "1" } else { "0" })
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .status().map_err(|e| format!("无法调用 Windows 任务计划程序：{e}"))?;
    match status.code() {
        Some(0) => Ok(()),
        Some(2) => Err("存在同名启动任务，未覆盖。请核对 Windows 任务计划程序中的 QuickEdit.MCP 任务。".into()),
        Some(3) => Err("未获得创建开机任务所需的管理员确认。".into()),
        _ if enable => Err("无法注册开机任务。请检查 Windows 任务计划程序及当前账户的批处理登录权限。".into()),
        _ => Err("无法删除开机任务。请检查 Windows 任务计划程序中当前用户的 QuickEdit.MCP 任务。".into()),
    }
}

#[cfg(not(windows))]
pub fn configure(_: bool) -> Result<(), String> {
    Err("仅 Windows 安装版支持开机自启动".into())
}
