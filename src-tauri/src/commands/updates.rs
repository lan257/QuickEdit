#[tauri::command]
pub async fn check_quickedit_update() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let bytes = catalog().ok_or("无法访问官网")?;
        versions(&bytes).ok_or_else(|| "找不到 QuickEdit 版本信息".to_string())
    })
    .await
    .map_err(|_| "检查更新失败".to_string())?
}

fn versions(bytes: &[u8]) -> Option<Vec<String>> {
    let catalog: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    let app = catalog["projects"]
        .as_array()?
        .iter()
        .find(|item| item["id"] == "quickedit" && item["type"] == "app")?;
    Some(
        app["releases"]
            .as_array()?
            .iter()
            .filter_map(|item| item["version"].as_str())
            .filter(|version| version.len() <= 32)
            .map(str::to_owned)
            .collect(),
    )
}

#[cfg(not(windows))]
fn catalog() -> Option<Vec<u8>> {
    None
}

#[cfg(windows)]
fn catalog() -> Option<Vec<u8>> {
    use std::{
        ffi::c_void,
        ptr::{null, null_mut},
        time::{Duration, Instant},
    };
    use windows_sys::{core::w, Win32::Networking::WinHttp::*};

    struct Handle(*mut c_void);
    impl Drop for Handle {
        fn drop(&mut self) {
            // Each handle is owned here and closed after its children.
            unsafe {
                WinHttpCloseHandle(self.0);
            }
        }
    }
    fn handle(raw: *mut c_void) -> Option<Handle> {
        (!raw.is_null()).then(|| Handle(raw))
    }

    let started = Instant::now();
    // Synchronous WinHTTP only. The UTF-16 literals, handles and bounded read
    // buffer remain valid for each call. No redirects or caller-supplied URLs.
    unsafe {
        let session = handle(WinHttpOpen(
            w!("QuickEdit"),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            null(),
            null(),
            0,
        ))?;
        if WinHttpSetTimeouts(session.0, 4000, 5000, 5000, 5000) == 0 {
            return None;
        }
        let connection = handle(WinHttpConnect(session.0, w!("app.zephinity.xyz"), 443, 0))?;
        let request = handle(WinHttpOpenRequest(
            connection.0,
            w!("GET"),
            w!("/catalog.json"),
            null(),
            null(),
            null(),
            WINHTTP_FLAG_SECURE | WINHTTP_FLAG_REFRESH,
        ))?;
        let disabled =
            WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_AUTHENTICATION;
        if WinHttpSetOption(
            request.0,
            WINHTTP_OPTION_DISABLE_FEATURE,
            (&disabled as *const u32).cast(),
            4,
        ) == 0
            || WinHttpSendRequest(request.0, null(), 0, null(), 0, 0, 0) == 0
            || WinHttpReceiveResponse(request.0, null_mut()) == 0
        {
            return None;
        }
        let mut status = 0u32;
        let mut len = 4u32;
        if WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            null(),
            (&mut status as *mut u32).cast(),
            &mut len,
            null_mut(),
        ) == 0
            || status != 200
        {
            return None;
        }
        let mut bytes = Vec::new();
        let mut buf = [0u8; 8192];
        while started.elapsed() < Duration::from_secs(15) {
            let mut read = 0;
            if WinHttpReadData(
                request.0,
                buf.as_mut_ptr().cast(),
                buf.len() as u32,
                &mut read,
            ) == 0
                || bytes.len() + read as usize > 1024 * 1024
            {
                return None;
            }
            if read == 0 {
                return Some(bytes);
            }
            bytes.extend_from_slice(&buf[..read as usize]);
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_only_quickedit_versions() {
        let data = br#"{"projects":[
            {"id":"other","type":"app","releases":[{"version":"9.0.0"}]},
            {"id":"quickedit","type":"app","releases":[{"version":"3.4.1"},{"version":null}]}
        ]}"#;
        assert_eq!(versions(data).unwrap(), ["3.4.1"]);
        assert!(versions(b"{}").is_none());
        assert!(versions(b"not JSON").is_none());
    }
}
