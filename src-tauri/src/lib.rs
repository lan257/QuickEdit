mod commands;
mod error;
mod mcp;
mod background;
#[cfg(all(windows, not(feature = "portable")))]
mod startup;
#[cfg(all(windows, not(feature = "portable")))]
mod handoff;
mod models;
mod services;
pub mod windows;

use models::terminal::TerminalState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let boot = background::boot_requested();
    if boot && !background::enabled() { return; }
    #[cfg(all(windows, not(feature = "portable")))]
    if let Err(error) = handoff::prepare(boot) {
        eprintln!("{error}");
        return;
    }
    commands::files::collect_launch_paths();
    let context = tauri::generate_context!();
    let builder = tauri::Builder::default();
    #[cfg(all(windows, not(feature = "portable")))]
    let (builder, context) = if boot {
        let mut context = context;
        let window = &mut context.config_mut().app.windows[0];
        window.visible = false;
        window.focus = false;
        window.create = false;
        let hidden = window.clone();
        let builder = builder.setup(move |app| {
            tauri::WebviewWindowBuilder::from_config(app, &hidden)?
                .initialization_script("window.__QE_MCP_BOOT__ = true;")
                .build()?;
            handoff::watch(app.handle().clone());
            Ok(())
        });
        (builder, context)
    } else { (builder, context) };
    #[cfg(feature = "portable")]
    let (builder, context) = {
        let mut context = context;
        // Keep portable launches out of the installed edition's single-instance channel.
        // Each portable folder owns its own settings, WebView profile and instance.
        use std::hash::{Hash, Hasher};
        let mut key = std::collections::hash_map::DefaultHasher::new();
        services::storage::portable_root().expect("portable directory").hash(&mut key);
        context.config_mut().identifier.push_str(&format!(".portable.p{:x}", key.finish()));
        let window = context.config().app.windows[0].clone();
        context.config_mut().app.windows[0].create = false;
        let builder = builder.setup(move |app| {
            let profile = services::storage::portable_root()?.join("WebView2");
            tauri::WebviewWindowBuilder::from_config(app, &window)?
                .data_directory(profile)
                .build()?;
            Ok(())
        });
        (builder, context)
    };
    builder
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if background::boot_requested() || args.get(1).is_some_and(|arg| arg == "--mcp-boot") { return; }
            let paths: Vec<String> = args.into_iter().skip(1).filter(|item| !item.is_empty()).collect();
            use tauri::Emitter;
            let _ = app.emit("open-paths", paths);
            use tauri::Manager;
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(TerminalState::default())
        .manage(commands::search::SearchState::default())
        .invoke_handler(tauri::generate_handler![
            background::background_status,
            background::background_set,
            background::boot_failed,
            mcp::mcp_start,
            mcp::mcp_stop,
            mcp::mcp_validate,
            mcp::mcp_reply,
            commands::files::take_launch_paths,
            commands::assets::paste_markdown_image,
            commands::terminal::launch_terminal,
            commands::terminal::terminal_spawn,
            commands::terminal::terminal_programs,
            commands::terminal::terminal_write,
            commands::terminal::terminal_resize,
            commands::terminal::terminal_kill,
            commands::files::reveal_in_explorer,
            windows::shell_integration::set_shell_integration,
            windows::file_icons::repair_file_icons,
            commands::config::load_config,
            commands::config::save_config,
            commands::workspace::load_workspace,
            commands::workspace::save_workspace,
            commands::workspace::load_pins,
            commands::workspace::save_pins,
            commands::search::workspace_search,
            commands::search::cancel_workspace_search,
            commands::files::get_documents_directory,
            commands::files::get_file_metadata,
            commands::files::list_directory,
            commands::files::read_text_file,
            commands::files::export_help,
            commands::files::save_text_file,
            commands::files::read_binary_file,
            commands::files::read_binary_range,
            commands::files::read_text_chunk,
            commands::files::save_binary_file,
            commands::files::create_folder,
            commands::files::create_document,
            commands::annotations::load_annotations,
            commands::annotations::recover_annotations,
            commands::annotations::save_annotations,
            commands::review::review_begin,
            commands::review::review_track,
            commands::review::review_capture,
            commands::review::review_get,
            commands::review::review_diff,
            commands::review::review_pending,
            commands::review::review_history,
            commands::review::review_approve,
            commands::review::review_reject,
            commands::files::rename_document,
        ])
        .run(context)
        .expect("error while running tauri application");
}
