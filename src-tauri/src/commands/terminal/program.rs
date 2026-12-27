use crate::error::{command_error, CommandResult};
use portable_pty::CommandBuilder;
use std::{env, fs, path::{Path, PathBuf}};

pub(super) fn system_program(name: &str) -> PathBuf {
    let system = PathBuf::from(env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into())).join("System32");
    match name {
        "cmd" => system.join("cmd.exe"),
        _ => system.join("WindowsPowerShell/v1.0/powershell.exe"),
    }
}

fn same_dir(a: &Path, b: &Path) -> bool {
    let normalize = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_owned());
    normalize(a).to_string_lossy().eq_ignore_ascii_case(&normalize(b).to_string_lossy())
}

fn valid_file(p: &Path) -> bool {
    // WindowsApps execution aliases can be non-followable reparse points.
    p.is_file() || (p.parent().is_some_and(|d| d.ends_with("WindowsApps"))
        && fs::symlink_metadata(p).is_ok_and(|meta| !meta.is_dir()))
}

pub(super) fn resolve(program: &str, dirs: &[PathBuf]) -> CommandResult<PathBuf> {
    let path = Path::new(program);
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
    if program.is_empty() || program.contains(['\0', '\r', '\n', '"'])
        || (!path.is_absolute() && program.contains(['/', '\\', ':']))
        || program == "." || program == ".." {
        return Err(command_error("TERMINAL_PROGRAM_INVALID", "请填写程序名或完整的 exe、com、cmd、bat 路径，参数请分行填写。"));
    }
    let name = program.to_ascii_lowercase();
    let name = name.strip_suffix(".exe").unwrap_or(&name);
    if matches!(name, "cmd" | "powershell") { return Ok(system_program(name)); }
    if path.is_absolute() {
        if valid_file(path) { return Ok(path.to_owned()); }
    } else {
        for dir in dirs {
            let candidate = dir.join(path);
            if matches!(ext.as_str(), "exe" | "com" | "cmd" | "bat") {
                if valid_file(&candidate) { return Ok(candidate); }
            } else {
                for suffix in ["exe", "com", "cmd", "bat"] {
                    let file = dir.join(format!("{program}.{suffix}"));
                    if valid_file(&file) { return Ok(file); }
                }
            }
        }
    }
    Err(command_error("TERMINAL_PROGRAM_MISSING", format!("找不到 {program}。请在「启动项」填写程序完整路径，或安装后重启 QuickEdit。")))
}

fn batch_command(path: &Path, args: &[String]) -> CommandResult<String> {
    let mut line = String::new();
    for part in std::iter::once(path.to_string_lossy()).chain(args.iter().map(|s| s.as_str().into())) {
        if part.contains(['\0', '\r', '\n', '"', '%', '!', '^', '&', '|', '<', '>']) {
            return Err(command_error("TERMINAL_BATCH_INVALID", "批处理路径或参数含特殊符号。请改用 exe 文件，或移除引号、重定向符和变量引用。"));
        }
        if !line.is_empty() { line.push(' '); }
        line.push('"');
        line.push_str(&part);
        line.push('"');
    }
    if line.encode_utf16().count() > 8000 {
        return Err(command_error("TERMINAL_BATCH_INVALID", "批处理参数过长，请缩短后重试。"));
    }
    Ok(line)
}

pub(super) fn search_dirs(cwd: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .filter(|p| p.is_absolute() && !same_dir(p, cwd)).collect();
    for (key, subdir) in [("ProgramFiles", "PowerShell/7"), ("LOCALAPPDATA", "Microsoft/WindowsApps"), ("APPDATA", "npm"), ("USERPROFILE", ".local/bin")] {
        if let Some(root) = env::var_os(key) {
            let path = PathBuf::from(root).join(subdir);
            if path.is_absolute() && !same_dir(&path, cwd) && !dirs.contains(&path) { dirs.push(path); }
        }
    }
    dirs
}

pub(super) fn build_command(program: &str, args: &[String], cwd: &Path) -> CommandResult<CommandBuilder> {
    if args.iter().any(|s| s.contains(['\0', '\r', '\n'])) {
        return Err(command_error("TERMINAL_ARGS_INVALID", "每行填写一个参数。"));
    }
    let file = resolve(program, &search_dirs(cwd))?;
    let ext = file.extension().unwrap_or_default().to_string_lossy().to_ascii_lowercase();
    let mut command = if matches!(ext.as_str(), "cmd" | "bat") {
        let mut cmd = CommandBuilder::new(system_program("cmd"));
        cmd.env("QUICKEDIT_BATCH", batch_command(&file, args)?);
        cmd.args(["/d", "/s", "/v:off", "/c", "%QUICKEDIT_BATCH%"]);
        cmd
    } else {
        let mut cmd = CommandBuilder::new(file);
        cmd.args(args);
        cmd
    };
    command.env("NoDefaultCurrentDirectoryInExePath", "1");
    command.cwd(cwd);
    Ok(command)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn refuses_relative_or_missing_programs() {
        for program in ["./pg.exe", "..\\pg.cmd", "C:tool", "tool.ps1", "missing"] {
            assert!(resolve(program, &[]).is_err());
        }
        assert!(resolve("cmd", &[]).unwrap().ends_with("cmd.exe"));
        assert!(resolve("powershell.exe", &[]).unwrap().ends_with("powershell.exe"));
    }
    #[test]
    fn batch_quotes_paths_and_refuses_shell_operators() {
        let file = Path::new("C:\\Tool Path\\cli.cmd");
        assert_eq!(batch_command(file, &["a b".into()]).unwrap(), "\"C:\\Tool Path\\cli.cmd\" \"a b\"");
        for arg in ["a&b", "a\"b", "a\nb", "%VAR%", "a|b"] {
            assert!(batch_command(file, &[arg.into()]).is_err());
        }
    }
}
