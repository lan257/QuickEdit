import { invoke } from "@tauri-apps/api/core";
import { hasTauriRuntime } from "../../core/format.ts";
import { localPath, webUrl } from "./targets.ts";
import { imageCache } from "./image-cache.ts";
import { zoomImage } from "./image-viewer.ts";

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

export function imagePath(documentPath: string, source: string): string | null {
  // A literal # before the filename extension is common in pasted filenames.
  // Keep ordinary URL fragments and queries out of the native file path.
  const hash = source.indexOf('#');
  if (hash > 0 && !source.slice(0, hash).includes('?') && !/\.(?:png|jpe?g|gif|webp|bmp|avif)$/i.test(source.slice(0, hash)) && /\.(?:png|jpe?g|gif|webp|bmp|avif)$/i.test(source)) {
    source = source.replace(/#/g, '%23');
  }
  return localPath(documentPath, source);
}

async function loadImage(path: string, signal: AbortSignal): Promise<Blob> {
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
  return new Blob(parts, { type: `image/${type}` });
}

const acquire = imageCache(loadImage);

export function hydrateImages(root: HTMLElement, documentPath: string, signal: AbortSignal): void {
  if (signal.aborted) return;
  const images = root.querySelectorAll<HTMLImageElement>("img[data-md-src]");
  if (!images.length) return;
  const active = new Map<HTMLImageElement, ReturnType<typeof acquire>>();
  const controls = new Map<HTMLImageElement, HTMLButtonElement>();
  let zoomed: HTMLImageElement | null = null;
  const release = (img: HTMLImageElement) => {
    active.get(img)?.release();
    active.delete(img);
    img.removeAttribute('src');
    img.classList.remove('md-zoomable');
    img.removeAttribute('tabindex');
    img.removeAttribute('role');
  };

  // Keep labels out of textContent so search, headings and annotation offsets
  // still match the parser. Buttons never initiate navigation via a parent link.
  function prompt(img: HTMLImageElement, message: string, retry: () => void) {
    if (signal.aborted) return;
    observer?.unobserve(img);
    release(img);
    const button = controls.get(img) ?? document.createElement('button');
    button.type = 'button';
    button.className = 'md-image-action';
    button.setAttribute('aria-label', message);
    button.title = img.dataset.mdSrc!;
    button.onclick = () => {
      button.disabled = true;
      button.setAttribute('aria-label', '正在加载图片…');
      retry();
    };
    button.disabled = false;
    controls.set(img, button);
    const anchor = img.closest('a');
    img.hidden = !anchor;
    (anchor ?? img).after(button);
  }

  function load(img: HTMLImageElement) {
    if (active.has(img) || signal.aborted) return;
    const path = imagePath(documentPath, img.dataset.mdSrc!);
    const fail = (reason: string) => prompt(img, `${img.alt || '图片'} · ${reason} · 重试`, () => load(img));
    if (!path) return fail('无效的本地图片地址');
    const item = acquire(path);
    active.set(img, item);
    void item.ready.then(url => {
      if (active.get(img) === item) img.src = url;
    }, error => {
      if (active.get(img) === item) fail(error instanceof Error ? error.message : '无法读取，请检查路径和权限');
    });
  }

  // Native loading="lazy" only delays decoding, not the binary IPC file read.
  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    if (signal.aborted) return;
    for (const entry of entries) {
      const img = entry.target as HTMLImageElement;
      if (img === zoomed || controls.has(img)) continue;
      if (entry.isIntersecting) load(img);
      else if (active.has(img)) release(img);
    }
  }, { root: root.closest(".markdown-preview-pane"), rootMargin: "500px 0px" });
  images.forEach((img) => {
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    const remote = webUrl(img.dataset.mdSrc!);
    const linked = img.closest('a');
    const action = remote ? `加载远程图片 · ${new URL(remote).host}` : '';
    const fetchRemote = () => { if (remote && !signal.aborted) img.src = remote; };
    img.addEventListener('error', () => {
      if (!img.hasAttribute('src')) return;
      if (remote) prompt(img, `网络或安全策略限制，或图片无效 · 重新${action}`, fetchRemote);
      else prompt(img, `${img.alt || '图片'} · 解码失败 · 重试`, () => load(img));
    }, { signal });
    img.addEventListener('load', () => {
      if (!img.naturalWidth || !img.hasAttribute('src')) return;
      const button = controls.get(img);
      const focused = button === document.activeElement;
      button?.remove();
      controls.delete(img);
      img.hidden = false;
      // Retain layout when an off-screen blob is released. Let CSS scale both
      // axes together on narrow or resized split panes.
      if (!img.hasAttribute('width')) {
        const height = Number(img.getAttribute('height'));
        img.width = height ? Math.max(1, Math.round(img.naturalWidth * height / img.naturalHeight)) : img.naturalWidth;
      }
      img.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
      img.classList.add('md-zoomable');
      if (!linked) {
        img.tabIndex = 0;
        img.setAttribute('role', 'button');
        img.setAttribute('aria-label', `放大图片 · ${img.alt || img.title || '预览'}`);
      } else if (!img.title) img.title = '点击打开链接，Alt + 点击放大图片';
      if (focused) (linked ?? img).focus({ preventScroll: true });
      if (!remote && button) observer?.observe(img);
    }, { signal });
    if (remote) prompt(img, action, fetchRemote);
    else if (!observer) load(img);
    else observer.observe(img);
  });

  function open(img: HTMLImageElement) {
    if (zoomed || !img.naturalWidth || !img.classList.contains('md-zoomable')) return;
    zoomed = img;
    observer?.unobserve(img);
    zoomImage(img, signal, () => {
      zoomed = null;
      if (active.has(img)) observer?.observe(img);
    });
  }
  root.addEventListener('click', event => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || img.closest('.md-annotation-hl')) return;
    if (!event.altKey && img.closest('a')) return;
    open(img);
  }, { signal });
  root.addEventListener('keydown', event => {
    if (event.isComposing || !['Enter', ' '].includes(event.key)) return;
    if (!(event.target instanceof HTMLImageElement) || event.target.closest('a')) return;
    event.preventDefault();
    open(event.target);
  }, { signal });
  signal.addEventListener("abort", () => {
    observer?.disconnect();
    controls.forEach(button => button.remove());
    images.forEach(release);
  }, { once: true });
}
