import type { PDFDocumentProxy } from "pdfjs-dist";
import type { DocumentHandler } from "../core/handler-registry";
import type { MatchRange } from "./find-matches";

export const pdfFindSources = new WeakMap<DocumentHandler, PdfFind>();

// 提取只在查找时启动。缓存每页正文和起点，不保留画布或整份 PDF 的字形信息。
export class PdfFind {
  private readonly starts: number[] = [];
  private text = "";
  private pending?: Promise<void>;
  private activeHost?: HTMLElement;
  private highlight?: HTMLElement;
  private generation = 0;
  failedPages = 0;

  private readonly pdf: PDFDocumentProxy;
  private readonly hosts: Map<number, HTMLElement>;

  constructor(pdf: PDFDocumentProxy, hosts: Map<number, HTMLElement>) {
    this.pdf = pdf;
    this.hosts = hosts;
  }

  private async readPage(pageNumber: number): Promise<void> {
    this.starts.push(this.text.length);
    try {
      const page = await this.pdf.getPage(pageNumber);
      const { items } = await page.getTextContent();
      for (const item of items) {
        if ("str" in item) this.text += item.str + (item.hasEOL ? "\n" : "");
      }
    } catch {
      this.failedPages += 1;
    }
    this.text += "\n";
  }

  async readText(): Promise<string | null> {
    const id = this.generation;
    while (this.pending || this.starts.length < this.pdf.numPages) {
      this.pending ??= this.readPage(this.starts.length + 1).finally(() => { this.pending = undefined; });
      await this.pending;
      if (id !== this.generation) return null;
    }
    return this.text;
  }

  select(match: MatchRange, handler: DocumentHandler): number {
    this.clear();
    let page = this.starts.length;
    while (page > 1 && this.starts[page - 1] > match.start) page -= 1;
    handler.locate?.({ page });
    const host = this.hosts.get(page);
    if (host) {
      this.activeHost = host;
      host.classList.add("pdf-find-page");
      void this.markPage(page, host, match, this.generation);
    }
    return page;
  }

  // PDF 画布随滚动回收。只在当前命中页叠加可移除的文字位置提示，页级定位始终可用。
  private async markPage(pageNumber: number, host: HTMLElement, match: MatchRange, id: number): Promise<void> {
    try {
      const page = await this.pdf.getPage(pageNumber);
      const { items } = await page.getTextContent();
      if (id !== this.generation) return;
      const viewport = page.getViewport({ scale: 1.25 });
      const layer = document.createElement("div");
      layer.className = "pdf-find-layer";
      layer.style.width = `${viewport.width}px`;
      layer.style.aspectRatio = `${viewport.width} / ${viewport.height}`;
      let start = this.starts[pageNumber - 1];
      for (const item of items) {
        if (!("str" in item)) continue;
        const end = start + item.str.length;
        if (start >= match.end) break;
        if (end > match.start && item.str.length && item.width && item.height) {
          const [a, b, , , x, y] = item.transform;
          const angle = Math.atan2(b, a);
          const unit = item.width / item.str.length;
          const from = Math.max(0, match.start - start) * unit;
          const to = Math.min(item.str.length, match.end - start) * unit;
          const [x1, y1] = viewport.convertToViewportPoint(x + from * Math.cos(angle), y + from * Math.sin(angle));
          const [x2, y2] = viewport.convertToViewportPoint(x + to * Math.cos(angle) - item.height * Math.sin(angle), y + to * Math.sin(angle) + item.height * Math.cos(angle));
          const rect = document.createElement("span");
          rect.style.left = `${100 * Math.min(x1, x2) / viewport.width}%`;
          rect.style.top = `${100 * Math.min(y1, y2) / viewport.height}%`;
          rect.style.width = `${100 * Math.abs(x2 - x1) / viewport.width}%`;
          rect.style.height = `${100 * Math.abs(y2 - y1) / viewport.height}%`;
          layer.append(rect);
        }
        start = end + Number(item.hasEOL);
      }
      if (!layer.firstElementChild) return;
      this.highlight = layer;
      host.append(layer);
      layer.firstElementChild.scrollIntoView({ block: "center", behavior: "instant" });
    } catch {
      // 页面定位已完成，个别 PDF 的文字几何信息可能不可用。
    }
  }

  clear(): void {
    this.generation += 1;
    this.activeHost?.classList.remove("pdf-find-page");
    this.activeHost = undefined;
    this.highlight?.remove();
    this.highlight = undefined;
  }
}
