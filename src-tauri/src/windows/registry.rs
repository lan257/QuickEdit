use crate::error::{command_error, CommandResult};

#[cfg(windows)]
pub fn run_reg(args: &[&str]) -> CommandResult<()> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let output = std::process::Command::new("reg")
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|error| command_error("REG_LAUNCH_FAILED", error.to_string()))?;
    if !output.status.success() {
        return Err(command_error(
            "REG_FAILED",
            format!("reg {}: {}", args.join(" "), String::from_utf8_lossy(&output.stderr).trim()),
        ));
    }
    Ok(())
}

/// 读取注册表值；键或值不存在时返回 `None` 而不是错误。
#[cfg(windows)]
pub fn query_reg_value(key: &str, value: &str) -> CommandResult<Option<String>> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let output = std::process::Command::new("reg")
        .args(["query", key, "/v", value])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|error| command_error("REG_LAUNCH_FAILED", error.to_string()))?;
    if !output.status.success() {
        return Ok(None);
    }
    let text = String::from_utf8_lossy(&output.stdout);
    for line in text.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with(value) {
            continue;
        }
        // 格式为「<值名>    <类型>    <数据>」，数据本身可能含空格
        let mut parts = trimmed.split_whitespace();
        parts.next();
        parts.next();
        let data = parts.collect::<Vec<_>>().join(" ");
        return Ok(Some(data));
    }
    Ok(None)
}
