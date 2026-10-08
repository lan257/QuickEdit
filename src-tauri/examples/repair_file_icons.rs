//! 脱离 GUI 验证文件图标修复逻辑的开发用工具。
//!
//! 用法：`cargo run --example repair_file_icons -- [打开程序路径]`
//!
//! 不传参数时用自身路径，这会把「打开方式」命令指向这个临时程序；验证真实效果时
//! 应显式传入真正要注册的应用路径。

fn main() {
    let exe = match std::env::args().nth(1) {
        Some(value) => std::path::PathBuf::from(value),
        None => std::env::current_exe().expect("无法取得当前可执行文件路径"),
    };
    println!("注册的打开程序: {}", exe.display());
    match quickedit_lib::windows::file_icons::repair_file_icons_for(&exe) {
        Ok(report) => {
            println!(
                "{}",
                serde_json::to_string_pretty(&report).expect("序列化报告失败")
            );
        }
        Err(error) => {
            eprintln!("修复失败: {error:?}");
            std::process::exit(1);
        }
    }
}
