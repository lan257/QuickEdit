import { invoke } from "@tauri-apps/api/core";
import { hasTauriRuntime } from "../../core/format";
import { localPath, webUrl } from "./targets";

const PAGE = 4 * 1024 * 1024;
const MAX_BYTES = 32 * 1024 * 1024;
const signatures: Record<string, (header: string) => boolean> = {
  png: (s) => s.startsWith("\x89PNG\r\n\x1a\n"),
  jpeg: (s) => s.startsWith("\xff\xd8\xff"),
  gif: (s) => /^GIF8[79]a/.test(s),
  webp: (s) => s.startsWith("RIFF") && s.slice(8, 12) === "WEBP",
  bmp: (s) => s.startsWith("BM"),
  avif: (s) => /^ftypavi[fs]$/.test(s.slice(4, 12)),
};

async function loadImage(path: string, signal: AbortSignal): Promise<string> {
  const type = path.split(".").pop()!.toLowerCase().replace(/^jpg$/, "jpeg");
  if (!Object.prototype.hasOwnProperty.call(signatures, type)) throw new Error("不支持此图片格式");
  if (!hasTauriRuntime()) throw new Error("请在桌面端查看本地图片");

  const read = async (offset: number, length: number) => {
    const bytes = await invoke<ArrayBuffer>("read_binary_range", { path, offset, length });
    signal.throwIfAborted();
    return new Uint8Array(bytes);
  };
  const header = await read(0, 16);
  if (!signatures[type](String.fromCharCode(...header))) throw new Error("图片格式与扩展名不符");
  const parts = [header];
  let size = header.length;
  for (;;) {
    const chunk = await read(size, Math.min(PAGE, MAX_BYTES + 1 - size));
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error("图片超过 32 MB");
    parts.push(chunk);
    if (chunk.length < PAGE) break;
  }
  const url = URL.createObjectURL(new Blob(parts, { type: `image/${type}` }));
  signal.addEventListener("abort", () => URL.revokeObjectURL(url), { once: true });
  return url;
}

export function hydrateImages(root: HTMLElement, documentPath: string, signal: AbortSignal): void {
  const cache = new Map<string, Promise<string>>();
  const images = root.querySelectorAll<HTMLImageElement>("img[data-md-src]");
  const load = (img: HTMLImageElement, remote: string | null) => {
    const source = img.dataset.mdSrc!;
    const alt = img.alt;
    const fail = (message: string) => {
      if (signal.aborted) return;
      img.classList.add("md-image-placeholder");
      img.alt = alt ? `${alt}（${message}）` : message;
      img.title = [img.title, message].filter(Boolean).join(" · ");
      img.removeAttribute("src");
    };
    img.addEventListener("error", () => fail("图片加载失败"), { signal, once: true });
    img.decoding = "async";
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    if (remote) {
      img.src = remote;
      return;
    }
    const path = localPath(documentPath, source);
    if (!path) return fail("无效的图片地址");
    const pending = cache.get(path) ?? loadImage(path, signal);
    cache.set(path, pending);
    void pending.then((url) => {
      if (!signal.aborted) img.src = url;
    }, (error) => fail(error instanceof Error ? error.message : "无法读取图片"));
  };

  // Native loading="lazy" only delays decoding a blob URL, not the IPC file read.
  const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
    if (signal.aborted) return;
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer?.unobserve(entry.target);
      load(entry.target as HTMLImageElement, null);
    }
  }, { root: root.closest(".markdown-preview-pane"), rootMargin: "500px 0px" });
  images.forEach((img) => {
    const remote = webUrl(img.dataset.mdSrc!);
    if (remote || !observer) load(img, remote);
    else observer.observe(img);
  });
  signal.addEventListener("abort", () => {
    observer?.disconnect();
    images.forEach((img) => img.removeAttribute("src"));
  }, { once: true });
}
