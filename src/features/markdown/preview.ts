import MarkdownIt from "markdown-it";
import { hasTauriRuntime, samePath } from "../../core/format";
import { showToast } from "../../ui/toast";
import { hydrateImages } from "./images";
import { installImageSyntax } from "./image-syntax";
import { installCriticPreview, inlinePreviewEnabled } from './critic-model';
import { installTablePages, visiblePages } from './table-pages';
import { localPath, webUrl } from "./targets";
import "./preview.css";

export const markdownRenderer = new MarkdownIt({ html: false, linkify: false, typographer: false });
const validate = markdownRenderer.validateLink;
markdownRenderer.validateLink = (url) => /^file:\/\/\//i.test(url) || validate(url);
installImageSyntax(markdownRenderer);
installCriticPreview(markdownRenderer, inlinePreviewEnabled);
installTablePages(markdownRenderer);

// Keep all destinations inert while the cached HTML is inserted into the webview.
markdownRenderer.core.ruler.push("preview", ({ tokens }) => {
  for (const token of tokens) {
    if (token.block && token.map && token.tag && token.nesting !== -1 && token.type !== "fence") {
      token.attrSet("data-source-line", token.map[0]);
      if (token.type === 'table_open') {
        token.attrSet('data-source-end', token.map[1]);
        token.attrSet('aria-description', '右键复制表格 · Excel 或 Markdown');
      }
    }
    for (const child of token.children ?? []) {
      if (child.type !== "link_open" || !child.attrs) continue;
      child.attrs[child.attrIndex("href")][0] = "data-md-href";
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
    heading.id = `${root.id || 'md'}-${name}`;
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
const previews = new Map<HTMLElement, { controller: AbortController; path: string; headings: Map<string, HTMLElement>; openLocal: OpenLocal }>();

export function revealMarkdownLine(root: HTMLElement, source: string, line: number) {
  const view = previews.get(root);
  if (!view) return;
  for (const table of root.querySelectorAll<HTMLTableElement>('table[data-page]')) {
    const first = Number(table.dataset.sourceLine);
    if (line < first + 2 || line >= Number(table.dataset.sourceEnd)) continue;
    const page = Math.floor((line - first - 2) / Number(table.dataset.pageSize));
    if (page !== Number(table.dataset.page)) {
      const pages = visiblePages(root);
      pages.set(first, page);
      renderMarkdown(root, source, view.path, view.openLocal, pages);
      root.dispatchEvent(new Event('table-page', { bubbles: true }));
    }
    break;
  }
}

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
  const current = Array.from(previews.values()).find(view => samePath(view.path, target));
  if (hash && current) jump(current.headings, hash);
}

export function renderMarkdown(root: HTMLElement, source: string, path: string, openLocal: OpenLocal,
                               tablePages = visiblePages(root)): void {
  disposeMarkdown(root);
  root.innerHTML = markdownRenderer.render(source, { tablePages });
  for (const table of root.querySelectorAll<HTMLTableElement>('table[data-page]')) {
    const line = Number(table.dataset.sourceLine), rows = Number(table.dataset.sourceEnd) - line - 2;
    const size = Number(table.dataset.pageSize), page = Number(table.dataset.page);
    const count = Math.ceil(rows / size);
    const bar = document.createElement('div');
    bar.className = 'md-table-pages';
    // Keep navigation out of textContent so selection offsets and search stay exact.
    const label = `第 ${page * size + 1}–${Math.min(rows,(page + 1) * size)} 行，共 ${rows} 行`;
    bar.dataset.label = label;
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', label);
    bar.setAttribute('aria-description', '预览只搜索当前页。切换到编辑可搜索表格全文。');
    const go = (target: number) => {
      if (!Number.isInteger(target) || target === page || target < 0 || target >= count) {
        input.value = String(page + 1);
        return;
      }
      const pages = visiblePages(root);
      pages.set(line, target);
      renderMarkdown(root, source, path, openLocal, pages);
      root.dispatchEvent(new Event('table-page', { bubbles: true }));
      const next = root.querySelector(`table[data-source-line="${line}"]`)?.previousElementSibling;
      next?.scrollIntoView({block:'nearest'});
      next?.querySelector('input')?.focus({preventScroll:true});
    };
    const button = (name: string, target: number) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.setAttribute('aria-label', name);
      el.disabled = target < 0 || target >= count;
      el.onclick = () => go(target);
      bar.append(el);
    };
    button('上一页', page - 1);
    const input = document.createElement('input');
    input.type = 'number'; input.min = '1'; input.max = String(count); input.value = String(page + 1);
    input.setAttribute('aria-label', `跳转页码，共 ${count} 页`);
    input.onkeydown = event => {
      if (event.key === 'Enter') { event.preventDefault(); go(input.valueAsNumber - 1); }
    };
    input.setAttribute('aria-description', '按 Enter 跳转');
    bar.append(input);
    button('下一页', page + 1);
    table.before(bar);
  }
  const controller = new AbortController();
  const { signal } = controller;
  previews.set(root, { controller, path, headings: indexHeadings(root), openLocal });
  root.querySelectorAll<HTMLAnchorElement>("a[data-md-href]").forEach((anchor) => {
    anchor.setAttribute("href", "#");
    // A browser also displays a link's title over its child image.
    const image = anchor.querySelector('img');
    const description = anchor.title || markdownRenderer.normalizeLinkText(anchor.dataset.mdHref!);
    if (image || anchor.closest('table')) {
      anchor.setAttribute('aria-description', image ? `${description} · 点击打开链接，Alt + 点击放大图片` : description);
      if (image && !anchor.textContent?.trim() && !image.alt) {
        anchor.setAttribute('aria-label', image.getAttribute('aria-description') || description);
      }
      anchor.removeAttribute('title');
    } else if (!anchor.title) anchor.title = description;
  });
  root.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const anchor = event.target.closest<HTMLAnchorElement>("a[data-md-href]");
    if (!anchor || !root.contains(anchor)) return;
    event.preventDefault();
    if (event.target.closest(".md-annotation-hl,.md-image-action") || (event.altKey && event.target.closest('img.md-zoomable'))) return;
    void followLink(anchor.dataset.mdHref!, path, openLocal).catch(() => showToast("无法打开此链接。", true));
  }, { signal });
  hydrateImages(root, path, signal);
}

export function disposeMarkdown(root?: HTMLElement): void {
  if (root) {
    previews.get(root)?.controller.abort();
    previews.delete(root);
  } else {
    for (const view of previews.values()) view.controller.abort();
    previews.clear();
  }
}
