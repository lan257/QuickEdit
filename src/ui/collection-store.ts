import type { TreeNode } from "../core/types";
import { colors, type ColorKey } from "./color-palette";

export type Shortcut = Pick<TreeNode, "kind" | "path">;
export type Group = "workspace" | "file" | ColorKey;
export const palette = Object.keys(colors) as ColorKey[];
const pinKeys = { file: "quickedit.pinned-files", workspace: "quickedit.pinned-workspaces" };
const groupKey = "quickedit.color-groups";
const preferencesKey = "quickedit.collection-settings";
const heightKey = "quickedit.collection-height";
export type PinState = { file: Shortcut[]; workspace: Shortcut[]; height: number | null };
const allGroups: Group[] = ["workspace", "file", ...palette];

function read(key: string) {
  try { return JSON.parse(localStorage.getItem(key) || "null"); }
  catch { return null; }
}

function save(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 本次会话仍可使用。 */ }
}

export function pathKey(path: string): string {
  return path.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
}

// Map 的迭代顺序就是手动顺序。只记录路径和类别，不保存节点、子树或编辑状态。
export class CollectionStore {
  private readonly groups = new Map<Group, Map<string, Shortcut>>();
  readonly collapsed = new Set<Group>();
  readonly order: ColorKey[];
  byColor: boolean;

  height: number | null;
  private readonly onChange?: (pins: PinState) => void;
  constructor(native?: PinState | null, onChange?: (pins: PinState) => void) {
    this.onChange = onChange;
    const height = native ? native.height : read(heightKey);
    this.height = Number.isSafeInteger(height) && height > 0 ? height : null;
    const marked = read(groupKey);
    const preferences = read(preferencesKey);
    this.byColor = preferences?.byColor === true;
    const saved: ColorKey[] = Array.isArray(preferences?.order) ? preferences.order : [];
    this.order = [...new Set([...saved.filter(key => palette.includes(key)), ...palette])];
    for (const group of allGroups) {
      const items = new Map<string, Shortcut>();
      this.groups.set(group, items);
      const pinned = group === "file" || group === "workspace";
      const entries = pinned ? (native ? native[group] : read(pinKeys[group])) : marked?.[group];
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        // 旧版本的置顶列表只存路径。普通目录需要额外保留 folder 类型。
        const legacy = pinned && typeof entry === "string";
        const path = legacy ? entry : entry?.path;
        const kind = legacy ? group : entry?.kind;
        if (typeof path !== "string" || !path || !["file", "workspace", "folder"].includes(kind)) continue;
        if (pinned && (kind === "file") !== (group === "file")) continue;
        const key = pathKey(path);
        if (!items.has(key)) items.set(key, { path, kind });
      }
    }
    if (Array.isArray(preferences?.collapsed)) {
      for (const group of preferences.collapsed) if (this.groups.has(group)) this.collapsed.add(group);
    }
  }

  entries(group: Group): Shortcut[] { return Array.from(this.groups.get(group)!.values()); }
  colorsFor(path: string): ColorKey[] {
    const key = pathKey(path);
    return palette.filter(color => this.groups.get(color)!.has(key));
  }
  pinned(ref: Shortcut): boolean {
    return this.groups.get(ref.kind === "file" ? "file" : "workspace")!.has(pathKey(ref.path));
  }

  snapshot(): PinState {
    return { file: this.entries('file'), workspace: this.entries('workspace'), height: this.height };
  }

  setHeight(height: number | null): void {
    this.height = height;
    save(heightKey, height);
    this.onChange?.(this.snapshot());
  }

  private persist(group?: Group): void {
    if (group === "file" || group === "workspace") {
      save(pinKeys[group], this.entries(group).map(ref => ref.kind === "folder" ? ref : ref.path));
      this.onChange?.(this.snapshot());
    } else save(groupKey, Object.fromEntries(palette.map(color => [color, this.entries(color)])));
  }

  private preferences(): void {
    save(preferencesKey, { byColor: this.byColor, order: this.order, collapsed: [...this.collapsed] });
  }

  switchMode(byColor: boolean): void {
    this.byColor = byColor;
    this.preferences();
  }

  moveColor(from: ColorKey, to: ColorKey): void {
    const target = this.order.indexOf(to);
    this.order.splice(target, 0, ...this.order.splice(this.order.indexOf(from), 1));
    this.preferences();
  }

  collapse(group: Group, closed: boolean): void {
    if (closed) this.collapsed.add(group);
    else this.collapsed.delete(group);
    this.preferences();
  }

  setPin({ kind, path }: Shortcut, pinned: boolean): void {
    if (kind === "docs") return;
    const group = kind === "file" ? "file" : "workspace";
    const items = this.groups.get(group)!;
    if (pinned) items.set(pathKey(path), { kind, path });
    else items.delete(pathKey(path));
    this.persist(group);
  }

  mark({ path, kind }: Shortcut, selected: ReadonlySet<ColorKey>): void {
    const key = pathKey(path);
    for (const color of palette) {
      const entries = this.groups.get(color)!;
      if (!selected.has(color)) entries.delete(key);
      else if (!entries.has(key)) entries.set(key, { path, kind });
    }
    this.persist();
  }

  move(group: Group, from: number, to: number): void {
    const items = this.entries(group);
    if (from === to || !items[from] || !items[to]) return;
    items.splice(to, 0, ...items.splice(from, 1));
    this.groups.set(group, new Map(items.map(item => [pathKey(item.path), item])));
    this.persist(group);
  }

  // 目录改名也要更新未展开的后代。移除引用时仅移除该路径本身。
  rewrite(transform: (path: string) => string): void {
    for (const group of allGroups) {
      const updated = new Map<string, Shortcut>();
      for (const item of this.entries(group)) {
        const path = transform(item.path);
        if (!path) continue;
        const key = pathKey(path);
        updated.set(key, { kind: item.kind, path });
      }
      this.groups.set(group, updated);
    }
    this.persist("workspace");
    this.persist("file");
    this.persist();
  }
}
