use std::{fs, io::Write, path::Path, time::SystemTime};
use tauri::ipc::{InvokeBody, Request};

// UTF-8 document path, NUL, original image bytes. The client never chooses the output name.
#[tauri::command]
pub async fn paste_markdown_image(request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(raw) = request.body() else { return Err("需要图片数据".into()) };
    let split = raw.iter().position(|b| *b == 0).ok_or("文档路径缺失")?;
    let path = std::str::from_utf8(&raw[..split]).map_err(|_| "无效路径")?;
    save_image(Path::new(path), &raw[split + 1..])
}

fn save_image(doc: &Path, data: &[u8]) -> Result<String, String> {
    if data.len() > 32 * 1024 * 1024 { return Err("图片超过 32 MiB".into()); }
    let ext = match data {
        [137, 80, 78, 71, 13, 10, 26, 10, ..] => "png",
        [255, 216, 255, ..] => "jpg",
        [71, 73, 70, 56, 55 | 57, 97, ..] => "gif",
        [66, 77, ..] => "bmp",
        _ if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") => "webp",
        _ if matches!(data.get(4..12), Some(b"ftypavif" | b"ftypavis")) => "avif",
        _ => return Err("不支持的图片，请复制 PNG、JPEG、GIF、WebP、BMP 或 AVIF".into()),
    };
    let suffix = doc.extension().and_then(|s| s.to_str()).unwrap_or_default().to_ascii_lowercase();
    if !matches!(suffix.as_str(), "md" | "markdown" | "mdown" | "mkd") || !doc.is_absolute() || !doc.is_file() {
        return Err("请先保存 Markdown 文档，再粘贴图片".into());
    }
    let folder = doc.with_extension("assets");
    match fs::create_dir(&folder) {
        Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => return Err(format!("创建图片目录失败，{e}")),
        _ => (),
    }
    let meta = fs::symlink_metadata(&folder).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    if std::os::windows::fs::MetadataExt::file_attributes(&meta) & 0x400 != 0 {
        return Err("图片目录不能是重解析点".into());
    }
    if !meta.is_dir() { return Err("图片目录已被同名文件或链接占用".into()); }
    let stamp = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_millis();
    for n in 0..100 {
        let name = folder.join(format!("image-{stamp}-{n:02}.{ext}"));
        let mut file = match fs::File::create_new(&name) {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("无法保存图片，{e}")),
        };
        if let Err(e) = file.write_all(data).and_then(|_| file.sync_data()) {
            drop(file);
            let _ = fs::remove_file(&name);
            return Err(format!("写入图片失败，{e}"));
        }
        return Ok(name.to_string_lossy().into_owned());
    }
    Err("请稍后再次粘贴图片".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unique_siblings_only() {
        let dir = std::env::temp_dir().join(format!("qe-assets-{}-{}", std::process::id(), SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir(&dir).unwrap();
        let doc = dir.join("计划 1.md");
        fs::write(&doc, "test").unwrap();
        assert!(save_image(&doc, b"<svg/>").is_err());
        let bytes = b"GIF89a1234";
        let a = save_image(&doc, bytes).unwrap();
        let b = save_image(&doc, bytes).unwrap();
        assert_ne!(a, b);
        assert_eq!(Path::new(&a).parent().unwrap(), dir.join("计划 1.assets"));
        assert_eq!(fs::read(a).unwrap(), bytes);
        assert_eq!(fs::read(doc).unwrap(), b"test");
        fs::remove_dir_all(dir).unwrap();
    }
}
