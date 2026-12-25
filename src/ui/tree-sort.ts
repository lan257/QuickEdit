import type { TreeNode } from "../core/types";
import { showMenu } from "./context-menu";
import { treeSortButton } from "./elements";

const fields = {
  name: ["名称", "名称升序", "名称降序"],
  modifiedTime: ["修改时间", "最早修改", "最近修改"],
  createdTime: ["创建时间", "最早创建", "最近创建"],
  size: ["大小", "从小到大", "从大到小"],
  extension: ["类型", "类型升序", "类型降序"],
} as const;
type Field = keyof typeof fields;
const keys = Object.keys(fields) as Field[];
const storageKey = "quickedit.treeSort";
const compareNames = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" }).compare;
let field: Field = "name";
let descending = false;
let foldersFirst = false;

export function sortTreeNodes(nodes: TreeNode[]): TreeNode[] {
  return nodes.sort((a, b) => {
    if (foldersFirst && (a.kind === "file") !== (b.kind === "file")) return a.kind === "file" ? 1 : -1;
    let result: number;
    if (field === "name" || field === "extension") result = compareNames(a[field], b[field]);
    else if (field === "size" && (a.kind !== "file" || b.kind !== "file")) {
      // 文件夹没有递归统计的大小，单独按名称列在文件后面。
      if (a.kind !== b.kind) return a.kind === "file" ? -1 : 1;
      result = 0;
    } else result = a[field] - b[field];
    return (descending ? -result : result) || compareNames(a.name, b.name);
  });
}

export function bindTreeSort(render: () => void): void {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (saved && keys.includes(saved.field)) {
      field = saved.field;
      descending = saved.descending === true;
      foldersFirst = saved.foldersFirst === true;
    }
  } catch { /* 使用默认排序。 */ }
  const refresh = () => {
    treeSortButton.textContent = `${fields[field][0]} ${descending ? "↓" : "↑"}`;
    treeSortButton.title = `排序方式 · ${fields[field][descending ? 2 : 1]}${foldersFirst ? " · 文件夹优先" : ""}`;
    treeSortButton.setAttribute("aria-label", treeSortButton.title);
  };
  refresh();
  const apply = (next: Field, desc: boolean, first = foldersFirst) => {
    field = next;
    descending = desc;
    foldersFirst = first;
    try { localStorage.setItem(storageKey, JSON.stringify({field, descending, foldersFirst})); } catch { /* 仍在当前窗口生效。 */ }
    refresh();
    render();
  };
  treeSortButton.onclick = () => {
    const rect = treeSortButton.getBoundingClientRect();
    const checked = (active: boolean, label: string) => `${active ? "✓" : "　"}　${label}`;
    showMenu([
      ...keys.map(key => ({label: checked(field === key, fields[key][0]), action: () => apply(key, field === key ? descending : key !== "name" && key !== "extension")})),
      { label: "", separator: true },
      { label: checked(!descending, fields[field][1]), action: () => apply(field, false) },
      { label: checked(descending, fields[field][2]), action: () => apply(field, true) },
      { label: "", separator: true },
      { label: checked(foldersFirst, "文件夹优先"), action: () => apply(field, descending, !foldersFirst) },
    ], rect.right - 168, rect.bottom + 4);
  };
}
