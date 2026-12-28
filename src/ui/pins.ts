import { basename, directoryOf, failureMessage, samePath } from "../core/format";
import type { TreeNode, MenuItem } from "../core/types";
import { showMenu } from "./context-menu";
import { showToast } from "./toast";
import { colors, colorMenuItem, type ColorKey } from "./color-palette";
import { CollectionStore, pathKey, type Group, type Shortcut, type PinState } from "./collection-store";
import { invoke } from "@tauri-apps/api/core";
import { applyPinHeight, bindPinResize } from "./pin-resize";
import { bindReorder } from "./list-reorder";
import { sortTreeNodes } from "./tree-sort";
import "./collections.css";

export type { Shortcut } from "./collection-store";
interface Actions {
  render(): void;
  lookup(ref: Shortcut): TreeNode | undefined;
  icon(ref: Shortcut): { className: string; label: string };
  openFile(path: string): void;
  documentActions(ref: Shortcut): MenuItem[];
  readFolder(path: string): Promise<TreeNode[]>;
  copy(path: string): void;
  reveal(path: string): void;
}

type Branch = { path: string; children?: TreeNode[] };
const titles = { workspace: "置顶文件夹", file: "置顶文件" };
function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export class SidebarCollections {
  private readonly root = document.getElementById("collections")!;
  private store = new CollectionStore();
  private pending = Promise.resolve();
  // 展开状态只属于该组中的这一棵树，不能改变原目录的 expanded、计数或选中文档。
  private readonly branches = new Map<string, Branch>();
  private filter = "";
  private active: TreeNode | null = null;

  constructor(private actions: Actions) {
    bindPinResize(this.root, height => this.store.setHeight(height));
    applyPinHeight(this.root, this.store.height);
  }

  async restorePins(): Promise<void> {
    try {
      const saved = await invoke<PinState | null>('load_pins');
      const persist = (state: PinState) => {
        this.pending = this.pending.then(() => invoke<void>('save_pins', { state }))
          .catch(error => showToast(`置顶保存失败：${failureMessage(error)}`, true));
      };
      this.store = new CollectionStore(saved, persist);
      applyPinHeight(this.root, this.store.height);
      if (!saved) persist(this.store.snapshot());
    } catch (error) {
      showToast(`置顶索引读取失败，本次仅使用浏览器存储：${failureMessage(error)}`, true);
    }
  }

  async flushPins(): Promise<void> {
    let current;
    do { current = this.pending; await current; } while (current !== this.pending);
  }

  get byColor(): boolean { return this.store.byColor; }

  switchMode(byColor: boolean): void {
    this.store.switchMode(byColor);
    this.root.scrollTop = 0;
    this.draw();
  }

  private reveal(group: Group, path: string): void {
    this.store.collapse(group, false);
    this.actions.render();
    const list = this.root.querySelector(`[data-group="${group}"] > .collection-list`);
    const entry = Array.from(list?.children ?? []).find(el => el.querySelector<HTMLButtonElement>(".collection-open")?.title === path);
    entry?.querySelector(".collection-line")?.scrollIntoView({ block: "nearest" });
  }

  menu(ref: Shortcut): MenuItem[] {
    const items: MenuItem[] = [];
    if (ref.kind !== "docs") {
      const kind = ref.kind === "file" ? "file" : "workspace";
      const action = ref.kind === "workspace" ? "置顶工作区" : titles[kind];
      const pinned = this.store.pinned(ref);
      items.push({ label: pinned ? "取消置顶" : action, action: () => {
        this.store.setPin(ref, !pinned);
        if (pinned) { this.dropBranch(kind, ref.path); this.actions.render(); }
        else if (!this.store.byColor) this.reveal(kind, ref.path);
        else showToast("已加入默认置顶");
      } });
    }
    items.push(colorMenuItem(this.store.colorsFor(ref.path), (selected, added) => {
      for (const previous of this.store.colorsFor(ref.path)) {
        if (!selected.has(previous)) this.dropBranch(previous, ref.path);
      }
      this.store.mark(ref, selected);
      if (added && this.store.byColor) this.reveal(added, ref.path);
      else this.actions.render();
    }));
    return items;
  }

  marker(path: string): HTMLElement | null {
    const marked = this.store.colorsFor(path);
    if (!marked.length) return null;
    const dot = element("span", "collection-marks");
    for (const color of marked) {
      const swatch = element("span", "collection-dot");
      swatch.style.backgroundColor = colors[color].hex;
      dot.append(swatch);
    }
    dot.title = marked.map(color => colors[color].label).join("、");
    dot.setAttribute("aria-label", `颜色分组 · ${dot.title}`);
    return dot;
  }

  rewrite(transform: (path: string) => string): void {
    this.store.rewrite(transform);
    for (const [key, branch] of this.branches) {
      if (transform(branch.path) !== branch.path) this.branches.delete(key);
    }
  }

  refreshFolder(path: string): void {
    for (const [key, branch] of this.branches) {
      if (samePath(branch.path, path)) void this.expand(key, path);
    }
  }

  private dropBranch(group: Group, path: string): void {
    const prefix = `${group}|${pathKey(path)}|`;
    for (const key of this.branches.keys()) if (key.startsWith(prefix)) this.branches.delete(key);
  }

  private async expand(key: string, path: string): Promise<void> {
    const branch: Branch = { path };
    this.branches.set(key, branch);
    this.draw();
    try {
      const children = await this.actions.readFolder(path);
      if (this.branches.get(key) !== branch) return;
      branch.children = children;
    } catch (error) {
      if (this.branches.get(key) !== branch) return;
      this.branches.delete(key);
      showToast(`无法展开 ${basename(path)}，${failureMessage(error)}`, true);
    }
    this.draw();
  }

  private section(group: Group, count: number): HTMLDetailsElement {
    const section = element("details", "collection-section");
    section.dataset.group = group;
    section.open = !!this.filter || !this.store.collapsed.has(group);
    const heading = element("summary", "collection-heading");
    if (group === "workspace" || group === "file") {
      heading.append(element("span", "collection-heading-text", titles[group]));
    } else {
      section.classList.add("color-section");
      section.style.setProperty("--group-color", colors[group].hex);
      heading.title = `${colors[group].label} · ${count} 项`;
      heading.setAttribute("aria-label", heading.title);
      heading.append(element("span", "collection-stripe"));
    }
    heading.append(element("span", "collection-count", String(count)));
    section.append(heading);
    section.ontoggle = () => {
      if (section.isConnected && !this.filter && section.open === this.store.collapsed.has(group)) this.store.collapse(group, !section.open);
    };
    return section;
  }

  private row(ref: Shortcut, scope: string, depth = 0, duplicate = false): HTMLElement {
    const item = element("div", "collection-item");
    const line = element("div", "collection-line");
    const button = element("button", "collection-open");
    const node = this.actions.lookup(ref);
    const path = node?.path ?? ref.path;
    const name = node?.name ?? basename(path);
    button.title = path;
    const isDir = ref.kind !== "file";
    const branchKey = scope + pathKey(path);
    const branch = this.branches.get(branchKey);
    if (isDir) {
      button.setAttribute("aria-expanded", String(!!branch));
      button.append(element("span", "collection-chevron"));
    }
    const icon = this.actions.icon(node ?? ref);
    button.append(element("span", `tree-icon ${icon.className}`, icon.label));
    const label = element("span", "tree-name", `${node?.dirty ? "● " : ""}${name}`);
    button.append(label);
    if (duplicate) button.append(element("small", "collection-parent", basename(directoryOf(path))));
    if (depth || scope.startsWith("file|") || scope.startsWith("workspace|")) {
      const marker = this.marker(path);
      if (marker) button.append(marker);
    }
    if (this.active && samePath(path, this.active.path)) line.classList.add("active");
    line.style.paddingLeft = `${Math.min(depth, 4) * 12 + 5}px`;
    const activate = () => {
      if (!isDir) return this.actions.openFile(path);
      if (!branch) return void this.expand(branchKey, path);
      this.branches.delete(branchKey);
      this.draw();
    };
    button.onclick = activate;
    line.oncontextmenu = e => {
      e.preventDefault();
      showMenu([
        { label: isDir ? branch ? "折叠" : "展开" : "打开", action: activate },
        ...this.menu(ref),
        ...(isDir ? [{ label: "重新加载", action: () => void this.expand(branchKey, path) }] : []),
        ...this.actions.documentActions(ref),
        { label: isDir ? "复制文件夹路径" : "复制文件路径", action: () => this.actions.copy(path) },
        { label: "在资源管理器中打开", action: () => this.actions.reveal(path) },
      ], e.clientX, e.clientY);
    };
    line.append(button);
    item.append(line);
    if (branch) {
      const children = element("div", "collection-children");
      if (!branch.children) children.append(element("span", "collection-hint", "正在加载…"));
      else {
        const entries = sortTreeNodes(branch.children.filter(child => this.matches(child, scope)));
        for (const child of entries) children.append(this.row(child, scope, depth + 1));
        if (!entries.length) children.append(element("span", "collection-hint", this.filter ? "无匹配项" : "空文件夹"));
      }
      item.append(children);
    }
    return item;
  }

  private matches(ref: Shortcut, scope: string): boolean {
    if (!this.filter || ref.path.toLowerCase().includes(this.filter)) return true;
    return this.branches.get(scope + pathKey(ref.path))?.children?.some(child => this.matches(child, scope)) ?? false;
  }

  private list(group: Group): HTMLElement | null {
    const scope = (item: Shortcut) => `${group}|${pathKey(item.path)}|`;
    const entries = this.store.entries(group).filter(item => this.matches(item, scope(item)));
    if (!entries.length) return null;
    const section = this.section(group, entries.length);
    const list = element("div", "collection-list");
    const names = new Map<string, number>();
    const label = (item: Shortcut) => basename(item.path).toLowerCase();
    for (const entry of entries) names.set(label(entry), (names.get(label(entry)) ?? 0) + 1);
    for (const entry of entries) list.append(this.row(entry, scope(entry), 0, names.get(label(entry))! > 1));
    if (entries.length > 1 && !this.filter) bindReorder(list, (from, to) => {
      this.store.move(group, from, to);
      this.draw();
    });
    section.append(list);
    return section;
  }

  private draw(): void {
    const fragment = document.createDocumentFragment();
    if (this.store.byColor) {
      const groups = element("div", "color-groups");
      const visible: ColorKey[] = [];
      for (const color of this.store.order) {
        const group = this.list(color);
        if (group) { visible.push(color); groups.append(group); }
      }
      if (visible.length > 1 && !this.filter) bindReorder(groups, (from, to) => {
        this.store.moveColor(visible[from], visible[to]);
        this.draw();
      });
      if (visible.length) fragment.append(groups);
      else if (!this.filter) fragment.append(element("div", "color-empty", "右键文件或文件夹，选择颜色即可归组"));
    } else {
      for (const group of ["file", "workspace"] as const) {
        const list = this.list(group);
        if (list) fragment.append(list);
      }
    }
    this.root.classList.toggle("hidden", !fragment.childElementCount);
    this.root.replaceChildren(fragment);
  }

  render(active: TreeNode | null, filter: string): void {
    this.active = active;
    this.filter = filter;
    this.draw();
  }
}
