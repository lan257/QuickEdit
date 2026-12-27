import type { TreeNode, MarkdownViewMode, TextSession } from "../core/types";
import type { TextEditor } from "../editor/text-editor";
import { samePath } from "../core/format";
import "./document-tabs.css";

interface TabState {
  node: TreeNode;
  editor?: ReturnType<TextEditor["snapshot"]>;
  session?: TextSession;
  mode?: MarkdownViewMode;
  previewScroll?: number;
  tablePages?: Map<number,number>;
  pairMode?: 'edit' | 'preview';
  pairScroll?: number;
}

export class DocumentTabs {
  readonly items: TabState[] = [];
  private readonly strip = document.getElementById("documentTabs")!;
  private readonly bar = document.createElement("div");
  private readonly previous = this.scrollButton(-1);
  private readonly next = this.scrollButton(1);
  private signature = "";

  constructor(
    private activate: (node: TreeNode) => void,
    private close: (node: TreeNode) => void,
    private contextMenu: (node: TreeNode, x: number, y: number) => void,
  ) {
    this.bar.className = "document-tabbar";
    this.strip.before(this.bar);
    this.bar.append(this.previous, this.strip, this.next);
    this.strip.addEventListener("scroll", () => this.updateButtons(), { passive: true });
    new ResizeObserver(() => this.layout()).observe(this.bar);
    this.strip.addEventListener("wheel", (event) => {
      if (event.deltaY && !event.ctrlKey && this.strip.scrollWidth > this.strip.clientWidth) {
        event.preventDefault();
        this.strip.scrollLeft += event.deltaY;
      }
    }, { passive: false });
  }

  private scrollButton(direction: -1 | 1): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tab-scroll";
    button.title = direction < 0 ? "向左滚动标签" : "向右滚动标签";
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-controls", this.strip.id);
    button.onmousedown = event => event.preventDefault();
    button.onclick = () => this.strip.scrollBy({ left: direction * this.strip.clientWidth * .8, behavior: "smooth" });
    return button;
  }

  private updateButtons(): void {
    this.previous.disabled = this.strip.scrollLeft <= 1;
    this.next.disabled = this.strip.scrollLeft + this.strip.clientWidth >= this.strip.scrollWidth - 1;
  }

  private layout(): void {
    if (!this.bar.clientWidth) return;
    // 用整行宽度判断，避免箭头本身占用的空间导致溢出判定无法解除。
    this.bar.classList.toggle("overflowing", this.strip.scrollWidth > this.bar.clientWidth);
    this.strip.querySelector(".current")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    this.updateButtons();
  }

  find(path: string): TabState | undefined {
    return this.items.find(tab => samePath(tab.node.path, path));
  }

  add(node: TreeNode): TabState {
    const existing = this.find(node.path);
    if (existing) return existing;
    const tab = { node };
    this.items.push(tab);
    return tab;
  }

  remove(node: TreeNode): TreeNode | undefined {
    const index = this.items.findIndex(tab => tab.node === node);
    if (index < 0) return;
    this.items.splice(index, 1);
    return (this.items[index] ?? this.items[index - 1])?.node;
  }

  step(node: TreeNode | null, direction: number): void {
    const count = this.items.length;
    if (!count) return;
    const index = this.items.findIndex(tab => tab.node === node);
    this.activate(this.items[index < 0 ? 0 : (index + count + direction) % count].node);
  }

  render(active: TreeNode | null): void {
    const signature = JSON.stringify(this.items.map(({ node }) => [node.id, node.path, node.dirty, node === active]));
    if (this.signature === signature) return;
    this.signature = signature;
    this.strip.classList.toggle("hidden", !this.items.length);
    const fragment = document.createDocumentFragment();
    for (const { node } of this.items) {
      const group = document.createElement("div");
      group.className = `document-tab${active === node ? " current" : ""}`;
      group.title = node.path;
      const label = document.createElement("button");
      label.type = "button";
      label.className = "tab-label";
      label.setAttribute("role", "tab");
      label.setAttribute("aria-selected", String(active === node));
      const dot = node.name.lastIndexOf(".");
      const hasExtension = dot > 0 && dot < node.name.length - 1;
      const stem = document.createElement("span");
      stem.className = "tab-stem";
      stem.textContent = `${node.dirty ? "● " : ""}${hasExtension ? node.name.slice(0, dot) : node.name}`;
      label.append(stem);
      if (hasExtension) {
        const extension = document.createElement("span");
        extension.className = "tab-extension";
        extension.textContent = node.name.slice(dot);
        label.append(extension);
      }
      label.onclick = () => this.activate(node);
      label.onkeydown = event => {
        if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        this.step(node, event.key === "ArrowLeft" ? -1 : 1);
        this.strip.querySelector<HTMLElement>(".current .tab-label")?.focus();
      };
      const close = document.createElement("button");
      close.type = "button";
      close.className = "tab-close";
      close.title = `关闭 ${node.name}（Ctrl+W）`;
      close.setAttribute("aria-label", close.title);
      close.textContent = "×";
      close.onclick = () => this.close(node);
      group.onauxclick = event => { if (event.button === 1) this.close(node); };
      label.setAttribute("aria-haspopup", "menu");
      group.oncontextmenu = event => {
        event.preventDefault();
        const rect = label.getBoundingClientRect();
        this.contextMenu(node, event.clientX || rect.left, event.clientY || rect.bottom);
      };
      group.append(label, close);
      fragment.append(group);
    }
    this.strip.replaceChildren(fragment);
    this.layout();
  }
}
