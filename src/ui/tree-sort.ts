import type { MenuItem, TreeNode } from "../core/types";
import type { SidebarCollections } from "./pins";
import { hideMenu, showMenu } from "./context-menu";
import { treeSortButton } from "./elements";
import "./sidebar-browser.css";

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

function heading(label: string): MenuItem {
  return { label, render: () => {
    const title = document.createElement("div");
    title.className = "tree-menu-heading";
    title.textContent = label;
    return title;
  } };
}

export function bindTreeSort(render: () => void, pins: SidebarCollections): void {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (saved && keys.includes(saved.field)) {
      field = saved.field;
      descending = saved.descending === true;
      foldersFirst = saved.foldersFirst === true;
    }
  } catch { /* 使用默认排序。 */ }
  const refresh = () => {
    treeSortButton.classList.toggle("custom-view", pins.byColor || foldersFirst || field !== "name" || descending);
    treeSortButton.title = `排序与置顶分组 · ${fields[field][descending ? 2 : 1]}${foldersFirst ? " · 文件夹优先" : ""} · ${pins.byColor ? "颜色分组" : "默认置顶"}`;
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
    if (treeSortButton.getAttribute("aria-expanded") === "true") return hideMenu();
    const sidebar = document.getElementById("workspaceSidebar")!.getBoundingClientRect();
    const updates: (() => void)[] = [];
    // Keep controls mounted while updating direction labels, checks and the file list.
    function option(label: () => string, checked: () => boolean, applyChoice: () => void, toggle = false): MenuItem {
      return { label: label(), render() {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "tree-menu-option";
        button.setAttribute("role", toggle ? "menuitemcheckbox" : "menuitemradio");
        const update = () => {
          button.textContent = label();
          button.setAttribute("aria-checked", String(checked()));
        };
        updates.push(update);
        update();
        button.onclick = () => {
          applyChoice();
          updates.forEach(sync => sync());
          button.focus({ preventScroll: true });
        };
        return button;
      } };
    }
    const group = (colored: boolean) => { pins.switchMode(colored); refresh(); };
    showMenu([
      heading("文件排序"),
      ...keys.map(key => option(() => fields[key][0], () => field === key,
        () => apply(key, field === key ? descending : key !== "name" && key !== "extension"))),
      { label: "", separator: true },
      option(() => fields[field][1], () => !descending, () => apply(field, false)),
      option(() => fields[field][2], () => descending, () => apply(field, true)),
      { label: "", separator: true },
      option(() => "文件夹优先", () => foldersFirst, () => apply(field, descending, !foldersFirst), true),
      { label: "", separator: true },
      heading("置顶区显示"),
      option(() => "默认置顶", () => !pins.byColor, () => group(false)),
      option(() => "颜色分组", () => pins.byColor, () => group(true)),
    ], sidebar.right + 6, treeSortButton.getBoundingClientRect().top, treeSortButton);
  };
}
