import { invoke } from "@tauri-apps/api/core";
import type * as XLSX from "xlsx";
import { readFileBytes } from "../../core/binary-file";
import type { DocumentHandler, HandlerBridge, HandlerLocator } from "../../core/handler-registry";
import type { FileMetadata } from "../../core/types";
import { excelMetaElement, excelTableWrapElement as viewport, sheetTabsElement } from "../../ui/elements";
import { showView } from "../../ui/views";
import { columnName, gridButton, mountGrid, type GridAddress } from "./grid";
import "./xlsx.css";

const PAGE_ROWS = 200;
const PAGE_COLUMNS = 64;

function pager(axis: string, first: number, last: number, offset: number, size: number, change: (offset: number) => void): HTMLElement {
  const group = document.createElement("div");
  group.className = "sheet-pager";
  const pages = Math.ceil((last - first + 1) / size);
  const page = (offset - first) / size + 1;
  const previous = gridButton(`‹ 上一${axis}`, `上一${axis}`, () => change(offset - size));
  previous.disabled = page <= 1;
  const next = gridButton(`下一${axis} ›`, `下一${axis}`, () => change(offset + size));
  next.disabled = page >= pages;
  const input = document.createElement("input");
  input.type = "number";
  input.min = "1";
  input.max = String(pages);
  input.value = String(page);
  input.setAttribute("aria-label", `${axis}序号，共 ${pages} ${axis}`);
  input.onchange = () => {
    const target = Math.min(pages, Math.max(1, Math.floor(input.valueAsNumber || page)));
    input.value = String(target);
    if (target !== page) change(first + (target - 1) * size);
  };
  group.append(previous, input, `/ ${pages}`, next);
  return group;
}

export function createXlsxHandler(): DocumentHandler {
  let utils: typeof XLSX.utils;
  let workbook: XLSX.WorkBook | null = null;
  let sheetName = "";
  let selected: GridAddress | null = null;
  let session: { path: string; size: number; modifiedTime: number } | null = null;
  let dirty = false;
  let revision = 0;
  let bridge: HandlerBridge;
  let disposed = false;
  let rowOffset = 0;
  let columnOffset = 0;
  let scrollTop = 0;
  let scrollLeft = 0;
  let grid: ReturnType<typeof mountGrid> | null = null;
  const toolbar = document.createElement("div");
  toolbar.className = "xlsx-controls";
  const pages = document.createElement("div");
  pages.className = "xlsx-pages";

  function bounds(name: string): XLSX.Range {
    return utils.decode_range(workbook!.Sheets[name]["!ref"] || "A1");
  }

  function display(cell: XLSX.CellObject | undefined): string {
    if (!cell) return "";
    if (cell.v == null && cell.f) return `=${cell.f}`;
    return utils.format_cell(cell);
  }

  function find(needle: string): GridAddress[] {
    const matches: GridAddress[] = [];
    if (!workbook) return matches;
    for (const sheet of workbook.SheetNames) {
      // Scan actual cells only. A sparse sheet may declare the entire Excel grid in !ref.
      const data = workbook.Sheets[sheet];
      const hits: XLSX.CellAddress[] = [];
      for (const address in data) {
        if (address[0] !== "!" && display(data[address]).toLowerCase().includes(needle)) {
          hits.push(utils.decode_cell(address));
        }
      }
      hits.sort((a, b) => a.r - b.r || a.c - b.c);
      for (const hit of hits) matches.push({ sheet, cell: utils.encode_cell(hit) });
    }
    return matches;
  }

  function changePage(row: number, column: number): void {
    const rowChanged = row !== rowOffset;
    const columnChanged = column !== columnOffset;
    rowOffset = row;
    columnOffset = column;
    selected = null;
    render();
    if (rowChanged) viewport.scrollTop = 0;
    if (columnChanged) viewport.scrollLeft = 0;
    bridge.refreshCursor();
  }

  function render(): void {
    if (!workbook || !grid) return;
    sheetTabsElement.replaceChildren();
    for (const name of workbook.SheetNames) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = `sheet-tab${name === sheetName ? " active" : ""}`;
      tab.textContent = name;
      tab.onclick = () => {
        if (name === sheetName) return;
        sheetName = name;
        const { s } = bounds(name);
        changePage(s.r, s.c);
        viewport.scrollTop = viewport.scrollLeft = 0;
      };
      sheetTabsElement.append(tab);
    }
    sheetTabsElement.querySelector(".active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const sheet = workbook.Sheets[sheetName];
    const { s, e } = bounds(sheetName);
    const lastRow = Math.min(rowOffset + PAGE_ROWS - 1, e.r);
    const lastColumn = Math.min(columnOffset + PAGE_COLUMNS - 1, e.c);
    const table = document.createElement("table");
    const header = table.createTHead().insertRow();
    const corner = document.createElement("th");
    corner.textContent = "#";
    header.append(corner);
    for (let c = columnOffset; c <= lastColumn; c++) {
      const th = document.createElement("th");
      th.textContent = columnName(c);
      header.append(th);
    }
    const body = table.createTBody();
    for (let r = rowOffset; r <= lastRow; r++) {
      const tr = body.insertRow();
      const number = document.createElement("th");
      number.textContent = String(r + 1);
      tr.append(number);
      for (let c = columnOffset; c <= lastColumn; c++) {
        const address = utils.encode_cell({ r, c });
        tr.append(grid.cell(sheetName, address, display(sheet[address])));
      }
    }
    viewport.replaceChildren(table);
    excelMetaElement.textContent = `${workbook.SheetNames.length} 个工作表 · ${sheetName} · 第 ${rowOffset + 1}–${lastRow + 1} 行 · ${columnName(columnOffset)}–${columnName(lastColumn)} 列 · 共 ${e.r - s.r + 1} 行 ${e.c - s.c + 1} 列`;
    pages.replaceChildren();
    if (e.r - s.r >= PAGE_ROWS) pages.append(pager("段", s.r, e.r, rowOffset, PAGE_ROWS, row => changePage(row, columnOffset)));
    if (e.c - s.c >= PAGE_COLUMNS) pages.append(pager("组列", s.c, e.c, columnOffset, PAGE_COLUMNS, col => changePage(rowOffset, col)));
  }

  function locate({ sheet, cell }: HandlerLocator): boolean {
    if (!grid || !workbook || !sheet || !workbook.SheetNames.includes(sheet) || !cell || !/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(cell)) return false;
    const { r, c } = utils.decode_cell(cell);
    const { s, e } = bounds(sheet);
    if (r < s.r || r > e.r || c < s.c || c > e.c) return false;
    const row = s.r + Math.floor((r - s.r) / PAGE_ROWS) * PAGE_ROWS;
    const column = s.c + Math.floor((c - s.c) / PAGE_COLUMNS) * PAGE_COLUMNS;
    if (sheetName !== sheet || row !== rowOffset || column !== columnOffset) {
      sheetName = sheet;
      rowOffset = row;
      columnOffset = column;
      render();
    }
    selected = { sheet, cell };
    return grid.reveal(cell);
  }

  function mount(): void {
    if (!workbook || grid) return;
    const controls = document.createElement("div");
    controls.className = "grid-search";
    const input = document.createElement("input");
    input.type = "search";
    input.id = "xlsxSearchInput";
    input.className = "csv-search";
    input.placeholder = "查找所有工作表";
    input.setAttribute("aria-label", input.placeholder);
    const status = document.createElement("span");
    status.id = "xlsxSearchStatus";
    status.className = "csv-search-status";
    controls.append(input, status);
    toolbar.replaceChildren(controls, pages);
    viewport.before(toolbar);
    grid = mountGrid({
      viewport, input, status, bridge, find, locate,
      select: address => { selected = address; },
      edit: ({ sheet, cell }, text) => {
        const data = workbook!.Sheets[sheet];
        data[cell] = { t: "s", v: text };
        data["!ref"] ??= cell;
        revision++;
        if (!dirty) {
          dirty = true;
          bridge.markDirty();
        }
      },
    });
    showView("xlsx");
    render();
    viewport.scrollTop = scrollTop;
    viewport.scrollLeft = scrollLeft;
    bridge.status("表格编辑", dirty ? "已修改 · 未保存" : `${workbook.SheetNames.length} 个工作表`);
    bridge.refreshCursor();
  }

  function suspend(): void {
    if (!grid) return;
    scrollTop = viewport.scrollTop;
    scrollLeft = viewport.scrollLeft;
    grid.unmount();
    grid = null;
    toolbar.remove();
    toolbar.replaceChildren();
    pages.replaceChildren();
    sheetTabsElement.replaceChildren();
    excelMetaElement.textContent = "";
  }

  return {
    id: "xlsx",
    capabilities: { editable: true, searchable: true, replaceable: false, annotatable: true, spreadsheet: true },
    async open({ node, bridge: handlerBridge }) {
      bridge = handlerBridge;
      disposed = false;
      const [bytes, xlsx] = await Promise.all([readFileBytes(node.path), import("xlsx")]);
      if (disposed) return;
      utils = xlsx.utils;
      workbook = xlsx.read(bytes, { type: "array", cellStyles: true });
      sheetName = workbook.SheetNames[0];
      if (!sheetName || !workbook.Sheets[sheetName]) throw new Error("工作簿中没有可读取的工作表");
      const { s } = bounds(sheetName);
      rowOffset = s.r;
      columnOffset = s.c;
      scrollLeft = scrollTop = 0;
      selected = null;
      dirty = false;
      session = { path: node.path, size: bytes.length, modifiedTime: node.modifiedTime };
      node.size = bytes.length;
      mount();
    },
    suspend,
    resume(node) {
      if (!session) return;
      session.path = node.path;
      mount();
    },
    isDirty: () => dirty,
    async save(): Promise<FileMetadata | null> {
      const xlsx = await import("xlsx");
      if (!workbook || !session) return null;
      const saving = session;
      const savedRevision = revision;
      const output = xlsx.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
      const metadata = await invoke<FileMetadata>("save_binary_file", {
        path: session.path,
        bytes: Array.from(new Uint8Array(output)),
        expectedSize: session.size,
        expectedModifiedTime: session.modifiedTime,
      });
      if (session !== saving) return metadata;
      session.size = metadata.size;
      session.modifiedTime = metadata.modifiedTime;
      dirty = revision !== savedRevision;
      if (grid) bridge.status("表格编辑", dirty ? "已修改 · 未保存" : `${workbook.SheetNames.length} 个工作表`);
      return metadata;
    },
    cursorLabel: () => selected ? `${selected.sheet}!${selected.cell}` : "未选中单元格",
    annotationTarget() {
      if (!selected) return null;
      return { scope: "cell", scopeHint: `单元格 ${selected.sheet}!${selected.cell}`, locator: { ...selected } };
    },
    locate,
    refreshMarkers: () => grid?.refreshMarkers(),
    focusSearch: () => grid?.focusSearch() ?? false,
    dispose() {
      disposed = true;
      suspend();
      workbook = null;
      selected = null;
      session = null;
      dirty = false;
    },
  };
}
