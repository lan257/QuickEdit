const drive = /^[a-z]:\//i;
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
