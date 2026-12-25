import { invoke } from "@tauri-apps/api/core";
import type { DocumentHandler, HandlerBridge, HandlerLocator } from "../../core/handler-registry";
import type { FileMetadata } from "../../core/types";
import { showView } from "../../ui/views";
import { csvMetaElement, csvSearchInput, csvSearchStatusElement, csvViewportElement as viewport } from "../../ui/elements";
import { columnName, mountGrid, type GridAddress } from "../xlsx/grid";
import "./csv.css";

const SHEET = "CSV";
const ROW_HEIGHT = 30;
const COLUMN_WIDTH = 160;
const GUTTER_WIDTH = 64;

interface CsvState {
  path: string;
  matrix: string[][];
  delimiter: string;
  lineEnding: string;
  trailingNewline: boolean;
  bom: boolean;
  size: number;
  modifiedTime: number;
  dirty: boolean;
  columns: number;
}

// Retain overlapping DOM nodes so a scroll event cannot discard a live text selection.
function syncWindow(parent: HTMLElement, first: number, end: number, create: (index: number) => HTMLElement): void {
  let current = parent.firstElementChild as HTMLElement | null;
  if (current?.tagName === "TH" && current.dataset.index == null) current = current.nextElementSibling as HTMLElement | null;
  while (current && Number(current.dataset.index) < first) {
    const old = current;
    current = current.nextElementSibling as HTMLElement | null;
    old.remove();
  }
  for (let index = first; index < end; index++) {
    if (current && Number(current.dataset.index) === index) {
      current = current.nextElementSibling as HTMLElement | null;
    } else {
      const item = create(index);
      item.dataset.index = String(index);
      parent.insertBefore(item, current);
    }
  }
  while (current) {
    const old = current;
    current = current.nextElementSibling as HTMLElement | null;
    old.remove();
  }
}

export function createCsvHandler(): DocumentHandler {
  let state: CsvState | null = null;
  let bridge: HandlerBridge;
  let grid: ReturnType<typeof mountGrid> | null = null;
  let selected: GridAddress | null = null;
  let disposed = false;
  let revision = 0;
  let scrollTop = 0;
  let scrollLeft = 0;
  let observer: ResizeObserver | null = null;
  const table = document.createElement("table");
  table.className = "csv-table";
  const header = table.createTHead();
  header.className = "csv-head";
  const headings = header.insertRow();
  const corner = document.createElement("th");
  corner.className = "csv-corner";
  corner.textContent = "#";
  headings.append(corner);
  const body = table.createTBody();
  body.className = "csv-body";

  function renderWindow(): void {
    if (!state || !grid) return;
    const top = Math.max(0, Math.floor(viewport.scrollTop / ROW_HEIGHT) - 10);
    const bottom = Math.min(state.matrix.length, Math.ceil((viewport.scrollTop + viewport.clientHeight) / ROW_HEIGHT) + 10);
    const left = Math.max(0, Math.floor(viewport.scrollLeft / COLUMN_WIDTH) - 3);
    const right = Math.min(state.columns, Math.ceil((viewport.scrollLeft + viewport.clientWidth) / COLUMN_WIDTH) + 3);
    table.style.setProperty("--csv-offset", `${left * COLUMN_WIDTH}px`);
    body.style.transform = `translateY(${top * ROW_HEIGHT}px)`;
    syncWindow(headings, left, right, column => {
      const th = document.createElement("th");
      th.className = "csv-head-cell";
      th.textContent = columnName(column);
      return th;
    });
    syncWindow(body, top, bottom, row => {
      const line = document.createElement("tr");
      line.className = "csv-row";
      const number = document.createElement("th");
      number.className = "csv-row-number";
      number.textContent = String(row + 1);
      line.append(number);
      return line;
    });
    for (const line of Array.from(body.rows)) {
      const row = Number(line.dataset.index);
      const cells = state.matrix[row];
      syncWindow(line, left, right, column => {
        const td = grid!.cell(SHEET, `${columnName(column)}${row + 1}`, cells[column] ?? "");
        td.classList.add("csv-cell");
        return td;
      });
    }
  }

  function updateStatus(): void {
    if (!state || !grid) return;
    const size = `${state.matrix.length} 行 · ${state.columns} 列`;
    bridge.status("表格编辑", state.dirty ? "已修改 · 未保存" : size);
    csvMetaElement.textContent = `${size}${state.dirty ? " · 未保存" : ""}`;
  }

  function find(needle: string): GridAddress[] {
    const matches: GridAddress[] = [];
    if (!state) return matches;
    state.matrix.forEach((cells, row) => cells.forEach((value, column) => {
      if (value.toLowerCase().includes(needle)) matches.push({ sheet: SHEET, cell: `${columnName(column)}${row + 1}` });
    }));
    return matches;
  }

  function position(cell: string): { row: number; column: number } | null {
    const match = /^([A-Z]+)([1-9]\d*)$/.exec(cell);
    if (!match) return null;
    let column = 0;
    for (const char of match[1]) column = column * 26 + char.charCodeAt(0) - 64;
    return { row: Number(match[2]) - 1, column: column - 1 };
  }

  function locate({ sheet, cell }: HandlerLocator): boolean {
    if (!state || !grid || sheet !== SHEET || !cell) return false;
    const target = position(cell);
    if (!target || target.row >= state.matrix.length || target.column >= state.columns) return false;
    selected = { sheet, cell };
    viewport.scrollTop = Math.max(0, (target.row + 1.5) * ROW_HEIGHT - viewport.clientHeight / 2);
    viewport.scrollLeft = Math.max(0, GUTTER_WIDTH + (target.column + .5) * COLUMN_WIDTH - viewport.clientWidth / 2);
    renderWindow();
    return grid.reveal(cell);
  }

  function mount(): void {
    if (!state || grid) return;
    grid = mountGrid({
      viewport, input: csvSearchInput, status: csvSearchStatusElement, bridge, find, locate,
      select: address => { selected = address; },
      edit: ({ cell }, text) => {
        if (!state) return;
        const { row, column } = position(cell)!;
        const cells = state.matrix[row];
        while (cells.length <= column) cells.push("");
        cells[column] = text;
        revision++;
        if (!state.dirty) {
          state.dirty = true;
          bridge.markDirty();
          updateStatus();
        }
      },
    });
    showView("csv");
    table.style.height = `${(state.matrix.length + 1) * ROW_HEIGHT}px`;
    table.style.width = `${GUTTER_WIDTH + state.columns * COLUMN_WIDTH}px`;
    viewport.replaceChildren(table);
    viewport.scrollTop = scrollTop;
    viewport.scrollLeft = scrollLeft;
    renderWindow();
    viewport.onscroll = renderWindow;
    observer = new ResizeObserver(renderWindow);
    observer.observe(viewport);
    updateStatus();
    bridge.refreshCursor();
  }

  function suspend(): void {
    if (!grid) return;
    scrollTop = viewport.scrollTop;
    scrollLeft = viewport.scrollLeft;
    viewport.onscroll = null;
    observer?.disconnect();
    observer = null;
    grid.unmount();
    grid = null;
    headings.replaceChildren(corner);
    body.replaceChildren();
    csvMetaElement.textContent = "";
  }

  return {
    id: "csv",
    capabilities: { editable: true, searchable: true, replaceable: false, annotatable: true, spreadsheet: true },
    async open({ node, bridge: handlerBridge }) {
      disposed = false;
      bridge = handlerBridge;
      const [documentModel, { default: Papa }] = await Promise.all([
        invoke<{ path: string; content: string; encoding: string; size: number; modifiedTime: number }>("read_text_file", { path: node.path }),
        import("papaparse"),
      ]);
      if (disposed) return;
      const raw = documentModel.content;
      const parsed = Papa.parse<string[]>(raw, { skipEmptyLines: false });
      const matrix = parsed.data;
      const trailingNewline = /[\r\n]$/.test(raw);
      if (trailingNewline && matrix.length > 0 && matrix[matrix.length - 1].length === 1 && matrix[matrix.length - 1][0] === "") matrix.pop();
      state = {
        path: documentModel.path,
        matrix,
        delimiter: parsed.meta.delimiter,
        lineEnding: parsed.meta.linebreak || "\n",
        trailingNewline,
        bom: raw.charCodeAt(0) === 0xFEFF,
        size: documentModel.size,
        modifiedTime: documentModel.modifiedTime,
        dirty: false,
        columns: matrix.reduce((max, row) => Math.max(max, row.length), 1),
      };
      node.content = raw;
      node.encoding = documentModel.encoding;
      node.size = documentModel.size;
      node.modifiedTime = documentModel.modifiedTime;
      node.dirty = false;
      selected = null;
      scrollTop = scrollLeft = 0;
      mount();
    },
    suspend,
    resume(node) {
      if (!state) return;
      state.path = node.path;
      mount();
    },
    async save(): Promise<FileMetadata | null> {
      const { default: Papa } = await import("papaparse");
      if (!state) return null;
      const saving = state;
      const savedRevision = revision;
      let text = Papa.unparse(state.matrix, { newline: state.lineEnding, delimiter: state.delimiter });
      if (state.trailingNewline) text += state.lineEnding;
      const bytes = Array.from(new TextEncoder().encode(state.bom ? `\uFEFF${text}` : text));
      const metadata = await invoke<FileMetadata>("save_binary_file", {
        path: state.path,
        bytes,
        expectedSize: state.size,
        expectedModifiedTime: state.modifiedTime,
      });
      if (state !== saving) return metadata;
      state.size = metadata.size;
      state.modifiedTime = metadata.modifiedTime;
      state.dirty = revision !== savedRevision;
      updateStatus();
      return metadata;
    },
    isDirty: () => state?.dirty ?? false,
    cursorLabel: () => selected ? `${SHEET}!${selected.cell}` : "未选中单元格",
    annotationTarget() {
      if (!selected) return null;
      return { scope: "cell", scopeHint: `单元格 ${SHEET}!${selected.cell}`, locator: { ...selected } };
    },
    locate,
    refreshMarkers: () => grid?.refreshMarkers(),
    focusSearch: () => grid?.focusSearch() ?? false,
    dispose() {
      disposed = true;
      suspend();
      state = null;
      selected = null;
    },
  };
}
