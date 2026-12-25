import MarkdownIt from "markdown-it";
import { hasTauriRuntime, samePath } from "../../core/format";
import { showToast } from "../../ui/toast";
import { hydrateImages } from "./images";
import { localPath, webUrl } from "./targets";
import "./preview.css";

export const markdownRenderer = new MarkdownIt({ html: false, linkify: false, typographer: false });
const validate = markdownRenderer.validateLink;
markdownRenderer.validateLink = (url) => /^file:\/\/\//i.test(url) || validate(url);

// Keep all destinations inert while the cached HTML is inserted into the webview.
markdownRenderer.core.ruler.push("preview", ({ tokens }) => {
  for (const token of tokens) {
    if (token.block && token.map && token.tag && token.nesting !== -1 && token.type !== "fence") {
      token.attrSet("data-source-line", token.map[0]);
    }
    for (const child of token.children ?? []) {
      const attr = child.type === "image" ? "src" : child.type === "link_open" ? "href" : null;
      if (!attr || !child.attrs) continue;
      child.attrs[child.attrIndex(attr)][0] = `data-md-${attr}`;
    }
  }
});

// MarkdownIt puts fence attributes on <code>, while the scroll target is <pre>.
const fence = markdownRenderer.renderer.rules.fence!;
markdownRenderer.renderer.rules.fence = (...args) => {
  const line = args[0][args[1]].map?.[0];
  const html = fence(...args);
  return line == null ? html : html.replace(/^<pre>/, `<pre data-source-line="${line}">`);
};

function slug(text: string): string {
  return text.normalize("NFC").trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "").replace(/\s+/g, "-");
}

function indexHeadings(root: HTMLElement): Map<string, HTMLElement> {
  const headings = new Map<string, HTMLElement>();
  const counts = new Map<string, number>();
  root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6").forEach((heading) => {
    const base = slug(heading.textContent ?? "") || "section";
    let count = counts.get(base) ?? 0;
    let name = base;
    while (headings.has(name)) name = `${base}-${++count}`;
    counts.set(base, count);
    heading.id = `md-${name}`;
    headings.set(name, heading);
  });
  return headings;
}

function jump(headings: Map<string, HTMLElement>, hash: string): void {
  const target = headings.get(slug(decodeURIComponent(hash)));
  if (target) target.scrollIntoView({ block: "start" });
  else showToast("未找到对应的 Markdown 标题。", true);
}

const localDocument = /\.(?:md|markdown|txt|log|json|xml|ya?ml|ini|csv|sql|py|js|ts|cs|java|cpp|html?|css|pdf|docx?|pptx?|xlsx|png|jpe?g|bmp|gif|webp)$/i;
const mailto = /^mailto:[^\s?@]+@[^\s?@]+(?:\?.*)?$/i;

type OpenLocal = (path: string) => Promise<void>;
let current: { controller: AbortController; path: string; headings: Map<string, HTMLElement> } | null = null;

async function followLink(value: string, path: string, openLocal: OpenLocal): Promise<void> {
  const url = webUrl(value) ?? (mailto.test(value) && !/%0[ad]/i.test(value) ? value : null);
  if (url) {
    if (hasTauriRuntime()) {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
    return;
  }
  const hash = value.includes("#") ? value.slice(value.indexOf("#") + 1) : "";
  const target = value.startsWith("#") ? path : localPath(path, value);
  if (!target || (!value.startsWith("#") && !localDocument.test(target))) {
    showToast("此链接的地址或文件类型不受支持。", true);
    return;
  }
  if (!samePath(path, target)) await openLocal(target);
  if (hash && current && samePath(current.path, target)) jump(current.headings, hash);
}

export function hydrateMarkdown(root: HTMLElement, path: string, openLocal: OpenLocal): void {
  disposeMarkdown();
  const controller = new AbortController();
  const { signal } = controller;
  current = { controller, path, headings: indexHeadings(root) };
  root.querySelectorAll<HTMLAnchorElement>("a[data-md-href]").forEach((anchor) => {
    anchor.setAttribute("href", "#");
    if (!anchor.title) anchor.title = markdownRenderer.normalizeLinkText(anchor.dataset.mdHref!);
  });
  root.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const anchor = event.target.closest<HTMLAnchorElement>("a[data-md-href]");
    if (!anchor || !root.contains(anchor)) return;
    event.preventDefault();
    if (event.target.closest(".md-annotation-hl")) return;
    void followLink(anchor.dataset.mdHref!, path, openLocal).catch(() => showToast("无法打开此链接。", true));
  }, { signal });
  hydrateImages(root, path, signal);
}

export function disposeMarkdown(): void {
  current?.controller.abort();
  current = null;
}
