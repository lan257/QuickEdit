import type { MatchRange } from "./find-matches";

const blocks = "p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,pre,div,section,figure,caption";
const ignored = "script,style,[hidden],.office-warning,.office-slide-head,.office-line.empty";

// 用同一份偏移表跨越行内样式和批注标记，不拆分、包裹或重建预览节点。
export class PreviewFind {
  readonly text: string;
  private readonly nodes: Array<{ node: Text; start: number }> = [];
  private ranges: Range[] = [];

  private readonly activeHighlight: string;

  constructor(root: HTMLElement, private readonly scroller: HTMLElement, private readonly highlight = "quickedit-find") {
    this.activeHighlight = `${highlight}-active`;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
        const element = node as Element;
        if (element.matches(ignored)) return NodeFilter.FILTER_REJECT;
        return element.tagName === "BR" ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    let text = "";
    let block: Element | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType !== Node.TEXT_NODE) {
        text += "\n";
        continue;
      }
      const part = node as Text;
      if (!part.length) continue;
      const parent = part.parentElement?.closest(blocks) ?? null;
      if (parent?.contains(root) && !part.data.trim()) continue;
      if (block && block !== parent) text += "\n";
      block = parent;
      this.nodes.push({ node: part, start: text.length });
      text += parent?.matches("pre,.office-text,.office-line") ? part.data : part.data.replace(/[\r\n\t]/g, " ");
    }
    this.text = text;
  }

  mark(matches: MatchRange[]): void {
    let index = 0;
    const at = (offset: number) => {
      while (index + 1 < this.nodes.length && this.nodes[index + 1].start <= offset) index += 1;
      return this.nodes[index];
    };
    this.ranges = matches.map(({ start, end }) => {
      const first = at(start);
      const last = at(end - 1);
      const range = document.createRange();
      range.setStart(first.node, start - first.start);
      range.setEnd(last.node, end - last.start);
      return range;
    });
    if (CSS.highlights) {
      CSS.highlights.delete(this.activeHighlight);
      CSS.highlights.set(this.highlight, new Highlight(...this.ranges));
    }
  }

  select(index: number, scroll = true): void {
    const range = this.ranges[index];
    if (!range) return;
    if (CSS.highlights) CSS.highlights.set(this.activeHighlight, new Highlight(range));
    if (!scroll) return;
    if (!CSS.highlights) window.getSelection()?.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
    const bounds = range.getBoundingClientRect();
    const pane = this.scroller.getBoundingClientRect();
    this.scroller.scrollTop += bounds.top + bounds.height / 2 - pane.top - pane.height / 2;
    const horizontal = range.startContainer.parentElement?.closest("pre") ?? this.scroller;
    const box = horizontal.getBoundingClientRect();
    if (bounds.left < box.left || bounds.right > box.right) horizontal.scrollLeft += bounds.left - box.left - box.width / 2;
  }

  clear(): void {
    CSS.highlights?.delete(this.highlight);
    CSS.highlights?.delete(this.activeHighlight);
    this.ranges = [];
  }
}
