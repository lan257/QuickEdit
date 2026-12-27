const drive = /^[a-z]:\//i;

export function fileDestination(source: string, file: string): string {
  const dir = source.replace(/\\/g, '/').split('/').slice(0, -1);
  const parts = file.replace(/\\/g, '/').split('/');
  let common = 0;
  while (common < dir.length && common < parts.length - 1 && dir[common].toLowerCase() === parts[common].toLowerCase()) common++;
  const prefix = common ? '../'.repeat(dir.length - common) : `file:///${parts[0]}/`;
  const path = prefix + parts.slice(common || 1).join('/').replace(/[\s%?#()<>\[\]`&]/gu,
    s => s === '(' ? '%28' : s === ')' ? '%29' : encodeURIComponent(s));
  if (!drive.test(parts.join('/')) || !localPath(source, path)) throw new Error('请选择本机磁盘上的文件');
  return path;
}

export function imageReference(source: string, file: string): string {
  const alt = file.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '').replace(/[\\`*_\[\]~|]/g, '\\$&');
  return `![${alt}](<${fileDestination(source, file)}>)`;
}

export function linkMarkup(source: string, label: string, destination: string, image = false): string {
  let url = destination.trim();
  if (!url || /[\r\n<>]/.test(url) || /[\r\n]/.test(label)) throw new Error('请输入单行文字和有效地址');
  if (/^[a-z]:[\\/]/i.test(url)) url = fileDestination(source, url);
  else if (!webUrl(url) && !(!image && (/^#[^#]+$/.test(url) || /^mailto:[^\s?@]+@[^\s?@]+$/i.test(url))) && !localPath(source, url)) {
    throw new Error('请输入 HTTP(S) 网址、本地文件路径或标题锚点');
  }
  const title = (label.trim() || url.split('/').pop() || url).replace(/[\\`*_\[\]~|]/g, '\\$&');
  return `${image ? '!' : ''}[${title}](<${url.replace(/\\/g,'/').replace(/ /g,'%20').replace(/\|/g,'%7C')}>)`;
}
const device = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$) *(?:\.|$)/i;

export function webUrl(value: string): string | null {
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || /^(?:ipc|asset|tauri)\.localhost\.?$/i.test(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

// Decode only the Markdown destination. The document path is already a native filename.
export function localPath(documentPath: string, destination: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(destination.split(/[?#]/, 1)[0].replace(/^file:\/\/(?=\/)/i, ""));
  } catch {
    return null;
  }
  if (!path || path.startsWith("\\")) return null;
  path = path.replace(/\\/g, "/").replace(/^\/(?=[a-z]:\/)/i, "");
  const source = documentPath.replace(/\\/g, "/");
  if (!drive.test(path)) {
    if (path.startsWith("//")) return null;
    if (path.startsWith("/")) {
      if (drive.test(source)) path = source.slice(0, 2) + path;
    } else {
      path = source.slice(0, source.lastIndexOf("/") + 1) + path;
    }
  }
  // Reject network shares, device paths and alternate data streams, including encoded forms.
  const windows = drive.test(path);
  if (!windows && (!path.startsWith("/") || path.startsWith("//"))) return null;
  const parts: string[] = [];
  for (const part of path.slice(windows ? 3 : 1).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    if (/[\u0000-\u001f<>:"|?*]|[. ]$/.test(part) || device.test(part)) return null;
    parts.push(part);
  }
  return windows ? `${path.slice(0, 2)}\\${parts.join("\\")}` : `/${parts.join("/")}`;
}
