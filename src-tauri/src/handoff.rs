//! The boot WebView and interactive WebViews must never open the same profile
//! concurrently. Kernel locks span Windows sessions and disappear on process exit.
use std::fs::{self, File, OpenOptions, TryLockError};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::thread;
use std::time::{Duration, Instant};

// Keep both handles alive through WebView teardown, including app.exit().
static LEASE: OnceLock<Lease> = OnceLock::new();

struct Lease {
    _profile: File,
    request: File,
}

fn open(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{FILE_SHARE_READ, FILE_SHARE_WRITE};
        options.share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE);
    }
    options.open(path)
}

fn requested(signal: &File) -> io::Result<bool> {
    match signal.try_lock() {
        Ok(()) => {
            signal.unlock()?;
            Ok(false)
        }
        Err(TryLockError::WouldBlock) => Ok(true),
        Err(TryLockError::Error(error)) => Err(error),
    }
}

fn acquire(dir: &Path, boot: bool, timeout: Duration) -> io::Result<Lease> {
    fs::create_dir_all(dir)?;
    let profile = open(&dir.join("profile.lock"))?;
    let request = open(&dir.join("interactive.lock"))?;
    if boot {
        profile.try_lock().map_err(io::Error::from)?;
        if requested(&request)? {
            return Err(io::ErrorKind::WouldBlock.into());
        }
    } else {
        // Shared locks let additional interactive launches reach the normal
        // single-instance plugin. A blocked launcher advertises its intent until
        // it exits, so the boot process cannot miss a short-lived marker file.
        request.lock_shared()?;
        let start = Instant::now();
        loop {
            match profile.try_lock_shared() {
                Ok(()) => break,
                Err(TryLockError::WouldBlock) if start.elapsed() < timeout => {
                    thread::sleep(Duration::from_millis(100));
                }
                Err(TryLockError::WouldBlock) => {
                    return Err(io::Error::new(io::ErrorKind::TimedOut, "MCP 后台仍在使用配置，请稍后重试"));
                }
                Err(TryLockError::Error(error)) => return Err(error),
            }
        }
    }
    Ok(Lease { _profile: profile, request })
}

pub fn prepare(boot: bool) -> Result<(), String> {
    let root = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .ok_or("当前用户的本地应用数据目录不可用")?;
    let lease = acquire(&root.join("com.quickedit.desktop/mcp-handoff"), boot, Duration::from_secs(60))
        .map_err(|error| format!("QuickEdit 实例交接失败：{error}"))?;
    LEASE.set(lease).map_err(|_| "QuickEdit 实例已初始化".to_owned())
}

pub fn watch(app: tauri::AppHandle) {
    let lease = LEASE.get().expect("prepare must precede watch");
    thread::spawn(move || {
        while matches!(requested(&lease.request), Ok(false)) {
            thread::sleep(Duration::from_millis(300));
        }
        crate::mcp::drain();
        app.exit(0);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interactive_launches_share_access_and_displace_boot() {
        let dir = std::env::temp_dir().join(format!("qe-handoff-{}", std::process::id()));
        let boot = acquire(&dir, true, Duration::ZERO).unwrap();
        assert!(!requested(&boot.request).unwrap());
        assert!(acquire(&dir, true, Duration::ZERO).is_err());
        assert!(acquire(&dir, false, Duration::ZERO).is_err());
        assert!(!requested(&boot.request).unwrap());
        thread::scope(|scope| {
            let waiting = scope.spawn(|| acquire(&dir, false, Duration::from_secs(10)));
            let start = Instant::now();
            while !requested(&boot.request).unwrap() {
                assert!(start.elapsed() < Duration::from_secs(5));
                thread::sleep(Duration::from_millis(10));
            }
            drop(boot);
            let first = waiting.join().unwrap().unwrap();
            let second = acquire(&dir, false, Duration::ZERO).unwrap();
            drop(second);
            assert!(acquire(&dir, true, Duration::ZERO).is_err());
            drop(first);
        });
        drop(acquire(&dir, true, Duration::ZERO).unwrap());
        for name in ["profile.lock", "interactive.lock"] {
            fs::remove_file(dir.join(name)).unwrap();
        }
        fs::remove_dir(dir).unwrap();
    }
}
