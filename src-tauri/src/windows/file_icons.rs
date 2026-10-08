//! 文件类型图标修复。
//!
//! Windows 会让用户在「打开方式」里选中某个应用时，把关联记成应用级形式
//! (`Applications\quickedit.exe`)。这种关联的图标和类型名一律取自该应用的 exe，
//! 于是所有被它接管的格式都显示成同一个图标、同一个类型名。
//!
//! 修复方式是为每种格式注册一个自带的类型身份 (`QuickEdit.<ext>`, 带各自的
//! `DefaultIcon` 与类型描述)，并把扩展名指向它；若发现旧的应用级覆盖，就清掉它，
//! 让关联回落到这个自带身份。

use crate::error::{command_error, CommandResult};
use crate::windows::registry::{query_reg_value, run_reg};
use serde::Serialize;

/// 被应用级关联接管时，`UserChoiceLatest` 里记录的 ProgId 形态。
const APP_LEVEL_PROG_ID: &str = "applications\\quickedit.exe";

struct FileTypeIcon {
    /// 扩展名，含前导点。
    extension: &'static str,
    /// 自带的类型身份 ProgId。
    prog_id: &'static str,
    /// 资源管理器「类型」列显示的名字。
    description: &'static str,
    /// 落在图标目录里的文件名。
    icon_file: &'static str,
    /// 随程序打包的图标内容。
    icon_bytes: &'static [u8],
}

fn file_types() -> [FileTypeIcon; 13] {
    [
        FileTypeIcon {
            extension: ".json",
            prog_id: "QuickEdit.json",
            description: "JSON 文件",
            icon_file: "json.ico",
            icon_bytes: include_bytes!("../../icons/filetypes/json.ico"),
        },
        FileTypeIcon {
            extension: ".py",
            prog_id: "QuickEdit.py",
            description: "Python 源文件",
            icon_file: "py.ico",
            icon_bytes: include_bytes!("../../icons/filetypes/py.ico"),
        },
        FileTypeIcon {
            extension: ".sql",
            prog_id: "QuickEdit.sql",
            description: "SQL 脚本",
            icon_file: "sql.ico",
            icon_bytes: include_bytes!("../../icons/filetypes/sql.ico"),
        },
        FileTypeIcon {
            extension: ".yml",
            prog_id: "QuickEdit.yml",
            description: "YAML 文件",
            icon_file: "yml.ico",
            icon_bytes: include_bytes!("../../icons/filetypes/yml.ico"),
        },
        FileTypeIcon {
            extension: ".sh",
            prog_id: "QuickEdit.sh",
            description: "Shell 脚本",
            icon_file: "sh.ico",
            icon_bytes: include_bytes!("../../icons/filetypes/sh.ico"),
        },
        FileTypeIcon {
            extension: ".vue",
            prog_id: "QuickEdit.vue",
            description: "Vue 组件",
            icon_file: "vue.ico",
            icon_bytes: include_bytes!("../../icons/filetypes/vue.ico"),
        },
        FileTypeIcon {
            extension: ".kh",
            prog_id: "QuickEdit.kh",
            description: "KH 文件",
            icon_file: "kh.ico",
            icon_bytes: include_bytes!("../../icons/filetypes/kh.ico"),
        },
        FileTypeIcon {
            extension: ".gitignore",
            prog_id: "QuickEdit.gitignore",
            description: "Git 忽略规则",
            icon_file: "gitignore.ico",
            icon_bytes: include_bytes!("../../icons/filetypes/gitignore.ico"),
        },
        FileTypeIcon {
            extension: ".md",
            prog_id: "QuickEdit.md",
            description: "Markdown 文档",
            icon_file: "md.ico",
            icon_bytes: include_bytes!("../../icons/filetypes/md.ico"),
        },
        FileTypeIcon {
            extension: ".docx",
            prog_id: "QuickEdit.docx",
            description: "Word 文档",
            icon_file: "docx.ico",
            icon_bytes: include_bytes!("../../icons/filetypes/docx.ico"),
        },
        FileTypeIcon {
            extension: ".xlsx",
            prog_id: "QuickEdit.xlsx",
            description: "Excel 工作表",
            icon_file: "xlsx.ico",
            icon_bytes: include_bytes!("../../icons/filetypes/xlsx.ico"),
        },
        FileTypeIcon {
            extension: ".txt",
            prog_id: "QuickEdit.txt",
            description: "文本文档",
            icon_file: "txt.ico",
            icon_bytes: include_bytes!("../../icons/filetypes/txt.ico"),
        },
        FileTypeIcon {
            extension: ".png",
            prog_id: "QuickEdit.png",
            description: "PNG 图片",
            icon_file: "png.ico",
            icon_bytes: include_bytes!("../../icons/filetypes/png.ico"),
        },
    ]
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileIconRepairReport {
    pub icon_directory: String,
    /// 本次实际写出/更新的图标文件名。
    pub icons_written: Vec<String>,
    /// 重新确认了类型身份的扩展名。
    pub types_registered: Vec<String>,
    /// 被清除掉的应用级同图标覆盖。
    pub app_level_overrides_removed: Vec<String>,
}

#[cfg(windows)]
fn icon_directory() -> CommandResult<std::path::PathBuf> {
    let base = std::env::var_os("LOCALAPPDATA").ok_or_else(|| {
        command_error("LOCALAPPDATA_MISSING", "无法定位 LOCALAPPDATA 目录。")
    })?;
    Ok(std::path::PathBuf::from(base).join("QuickEdit").join("fileicons"))
}

/// 内容一致就不重写，避免无谓落盘。
#[cfg(windows)]
fn write_icon_if_changed(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<bool> {
    if let Ok(existing) = std::fs::read(path) {
        if existing == bytes {
            return Ok(false);
        }
    }
    std::fs::write(path, bytes)?;
    Ok(true)
}

#[cfg(windows)]
fn reg_add(key: &str, value: Option<&str>, value_type: &str, data: &str) -> CommandResult<()> {
    match value {
        Some(name) => run_reg(&["add", key, "/v", name, "/t", value_type, "/d", data, "/f"]),
        None => run_reg(&["add", key, "/ve", "/t", value_type, "/d", data, "/f"]),
    }
}

#[cfg(windows)]
#[link(name = "shell32")]
unsafe extern "system" {
    fn SHChangeNotify(
        event_id: u32,
        flags: u32,
        item1: *const std::ffi::c_void,
        item2: *const std::ffi::c_void,
    );
}

/// 通知 Explorer 文件关联已变更，让新的类型名和图标及时生效。
#[cfg(windows)]
fn notify_shell_associations_changed() {
    const SHCNE_ASSOCCHANGED: u32 = 0x0800_0000;
    const SHCNF_IDLIST: u32 = 0x0000;
    unsafe {
        SHChangeNotify(
            SHCNE_ASSOCCHANGED,
            SHCNF_IDLIST,
            std::ptr::null(),
            std::ptr::null(),
        );
    }
}

/// 重新为 QuickEdit 支持的格式铺设各自的类型图标。
#[tauri::command]
pub fn repair_file_icons() -> CommandResult<FileIconRepairReport> {
    #[cfg(windows)]
    {
        let exe = std::env::current_exe()
            .map_err(|error| command_error("EXE_PATH_FAILED", error.to_string()))?;
        return repair_file_icons_for(&exe);
    }

    #[cfg(not(windows))]
    {
        Err(command_error(
            "UNSUPPORTED_PLATFORM",
            "文件图标修复仅支持 Windows。",
        ))
    }
}

/// 与 [`repair_file_icons`] 同逻辑，但显式指定要写入「打开方式」命令的可执行文件，
/// 便于脱离 GUI 验证。
#[cfg(windows)]
pub fn repair_file_icons_for(exe: &std::path::Path) -> CommandResult<FileIconRepairReport> {
    let exe_str = exe.to_string_lossy().into_owned();
    let open_command = format!("\"{exe_str}\" \"%1\"");

    let icon_dir = icon_directory()?;
    std::fs::create_dir_all(&icon_dir)
        .map_err(|error| crate::error::io_error("ICON_DIR_FAILED", &icon_dir, error))?;

    let mut report = FileIconRepairReport {
        icon_directory: icon_dir.to_string_lossy().into_owned(),
        icons_written: Vec::new(),
        types_registered: Vec::new(),
        app_level_overrides_removed: Vec::new(),
    };

    for entry in file_types() {
        let icon_path = icon_dir.join(entry.icon_file);
        if write_icon_if_changed(&icon_path, entry.icon_bytes)
            .map_err(|error| crate::error::io_error("ICON_WRITE_FAILED", &icon_path, error))?
        {
            report.icons_written.push(entry.icon_file.to_string());
        }

        let prog_key = format!("HKCU\\Software\\Classes\\{}", entry.prog_id);
        reg_add(&prog_key, None, "REG_SZ", entry.description)?;
        reg_add(
            &format!("{prog_key}\\DefaultIcon"),
            None,
            "REG_SZ",
            &format!("{},0", icon_path.to_string_lossy()),
        )?;
        reg_add(
            &format!("{prog_key}\\shell\\open\\command"),
            None,
            "REG_SZ",
            &open_command,
        )?;

        let extension_key = format!("HKCU\\Software\\Classes\\{}", entry.extension);
        reg_add(&extension_key, None, "REG_SZ", entry.prog_id)?;
        reg_add(
            &format!("{extension_key}\\OpenWithProgids"),
            Some(entry.prog_id),
            "REG_NONE",
            "",
        )?;

        let choice_key = format!(
            "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\{}\\UserChoiceLatest",
            entry.extension
        );
        if let Some(current) = query_reg_value(&format!("{choice_key}\\ProgId"), "ProgId")? {
            if current.eq_ignore_ascii_case(APP_LEVEL_PROG_ID) {
                // 删除受哈希保护的覆盖槽位后，关联会回落到上面注册的类型身份。
                run_reg(&["delete", &choice_key, "/f"])?;
                report.app_level_overrides_removed.push(entry.extension.to_string());
            }
        }

        report.types_registered.push(entry.extension.to_string());
    }

    notify_shell_associations_changed();
    Ok(report)
}
