import { isolateHistory } from "@codemirror/commands";
import type { EditorState, Text, TransactionSpec } from "@codemirror/state";
import MarkdownIt, { type Token } from "markdown-it";
import Papa from "papaparse";
import { installTablePages } from './table-pages.ts';

const parser = new MarkdownIt({ html: false });
installTablePages(parser, 'ranges');
export const MAX_ROWS = 100; // Body rows, excluding the header.
export const MAX_COLS = 24;
const MAX_INPUT = 256 * 1024;
export const alignment = { default: "---", left: ":---", center: ":---:", right: "---:" };
export type Align = keyof typeof alignment;

export interface TableDraft {
  from: number;
  to: number;
  editing: boolean;
  rows: number;
  cols: number;
  cells: string[][];
  align: Align[];
}

function checkSize(rows: number, cols: number): void {
  if (rows > MAX_ROWS || cols > MAX_COLS || rows < 0 || cols < 1) {
    throw new Error(`表格最多支持 ${MAX_ROWS} 行数据和 ${MAX_COLS} 列。`);
  }
}

// markdown-it treats a pipe following a backslash as literal, removing exactly one backslash.
function readRow(line: string): string[] {
  const cells = line.trim().split(/(?<!\\)\|/);
  if (cells[0] === "") cells.shift();
  if (cells[cells.length - 1] === "") cells.pop();
  return cells.map(cell => cell.trim().replace(/\\\|/g, "|"));
}

function readTable(doc: Text, start: number, end: number): TableDraft {
  const from = doc.line(start).from;
  const to = doc.line(end).to;
  if (to - from > MAX_INPUT) throw new Error("表格过大，请直接在源码中编辑。");
  const header = readRow(doc.line(start).text);
  const rows = end - start - 1;
  const cols = header.length;
  checkSize(rows, cols);
  const align = readRow(doc.line(start + 1).text).map((marker): Align => {
    if (marker.startsWith(":")) return marker.endsWith(":") ? "center" : "left";
    return marker.endsWith(":") ? "right" : "default";
  });
  const cells = [header];
  for (let line = start + 2; line <= end; line++) {
    const row = readRow(doc.line(line).text);
    if (row.length > cols) throw new Error(`第 ${line} 行比表头多出单元格，请先在源码中调整。`);
    cells.push(row);
  }
  return { from, to, editing: true, rows, cols, cells, align };
}

export function readGrid(source: string): string[][] {
  if (source.length > MAX_INPUT) throw new Error("选中或粘贴的内容过大，请分批处理。");
  const text = source.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  if (!text.includes("\t")) return text.split("\n").map(value => [value]);
  const result = Papa.parse<string[]>(text, { delimiter: "\t", newline: "\n" });
  if (result.errors.length || result.data.some(row => row.some(value => value.includes("\n")))) {
    throw new Error("请检查制表符分隔的数据，每个单元格只支持一行。");
  }
  return result.data;
}

export function asTable(cells: string[][], from = 0, to = from): TableDraft {
  const draft: TableDraft = { from, to, editing: false, cells: [], rows: 0, cols: 1, align: [] };
  pasteGrid(draft, 0, 0, cells);
  return draft;
}

export function tableTsv(table: TableDraft): string {
  return Papa.unparse(Array.from({ length: table.rows + 1 }, (_, y) =>
    Array.from({ length: table.cols }, (_, x) => table.cells[y]?.[x] ?? '')),
    { delimiter: '\t', newline: '\r\n', escapeFormulae: /^[=+@\t\r]|^-(?!\d+(?:\.\d+)?$)/ });
}

export function clipboardTable(text: string): TableDraft | null {
  if (text.length > MAX_INPUT) return null;
  const source = text.replace(/\r\n?/g, '\n').trimEnd();
  if (source.includes('|') && /^ *\|? *:?-+:? *(?:\||$)/.test(source.split('\n', 2)[1] ?? '')) {
    const tokens: Token[] = [];
    parser.block.parse(source, parser, {}, tokens);
    const lines = source.split('\n');
    const first = tokens[0];
    if (first?.type === 'table_open' && first.map?.[0] === 0 && first.map[1] === lines.length) {
      const table = asTable([lines[0], ...lines.slice(2)].map(readRow));
      table.align = readRow(lines[1]).map(a => a.startsWith(':') ? (a.endsWith(':') ? 'center' : 'left') : a.endsWith(':') ? 'right' : 'default');
      return table;
    }
  }
  if (!text.includes('\t')) return null;
  const grid = readGrid(text);
  if (grid.length < 2 || grid[0].length < 2 || grid.some(row => row.length !== grid[0].length)) return null;
  return asTable(grid);
}

export function inCodeOrTable(state: EditorState): boolean {
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from).number, end = state.doc.lineAt(to).number;
  const tokens: Token[] = [];
  parser.block.parse(state.doc.toString() + (from === state.doc.length && !state.doc.line(line).length ? '\u200b' : ''), parser, {}, tokens);
  return tokens.some(t => t.map && ['fence', 'code_block', 'table_open'].includes(t.type) && t.map[0] < end && t.map[1] >= line);
}

// Keep hidden cells until the dialog closes so resizing back restores the user's entries.
export function pasteGrid(table: TableDraft, row: number, col: number, grid: string[][]): void {
  const rows = Math.max(table.rows, row + grid.length - 1);
  const cols = grid.reduce((max, values) => Math.max(max, col + values.length), table.cols);
  checkSize(rows, cols);
  table.rows = rows;
  table.cols = cols;
  grid.forEach((values, y) => {
    const target = table.cells[row + y] ??= [];
    values.forEach((value, x) => { target[col + x] = value; });
  });
}

export function prepareTable(state: EditorState): TableDraft {
  const { doc, selection } = state;
  if (selection.ranges.length !== 1) throw new Error("请只保留一个选区。");
  const { from, to } = selection.main;
  const first = doc.lineAt(from).number;
  const last = doc.lineAt(Math.max(from, to - 1)).number;
  const tokens: Token[] = [];
  // A sentinel protects the final cursor in an unclosed fence. Don't let the parser
  // interpret that sentinel as an extra body row when editing a table at EOF.
  const source = doc.toString();
  const emptyLastLine = from === doc.length && source.endsWith("\n");
  parser.block.parse(emptyLastLine ? source + "\u200b" : source, parser, {}, tokens);
  for (const token of tokens) {
    if (!token.map || token.map[0] >= last || token.map[1] < first) continue;
    if (token.type === "fence" || token.type === "code_block") {
      throw new Error("请将光标移到代码块外，再插入表格。");
    }
    if (token.type !== "table_open" || emptyLastLine) continue;
    if (token.level !== 0) throw new Error("列表或引用中的表格请直接在源码中编辑。");
    const [start, end] = token.map;
    if (first <= start || last > end) throw new Error("选区跨越了表格边界，请将光标放在一张表格内。");
    return readTable(doc, start + 1, end);
  }
  const table: TableDraft = { from, to, editing: false, rows: 2, cols: 3,
    cells: [["列 1", "列 2", "列 3"]], align: [] };
  if (from !== to) {
    if (to - from > MAX_INPUT) throw new Error("选区过大，请分批转换为表格。");
    const grid = readGrid(doc.sliceString(from, to));
    table.rows = 0;
    table.cols = 1;
    table.cells = [];
    pasteGrid(table, 0, 0, grid);
  }
  return table;
}

export function markdownTable(table: TableDraft): string {
  const line = (value: (col: number) => string) =>
    "| " + Array.from({ length: table.cols }, (_, col) => value(col)).join(" | ") + " |";
  const rows = Array.from({ length: table.rows + 1 }, (_, row) =>
    line(col => (table.cells[row]?.[col] ?? "").trim().replace(/\|/g, "\\|")));
  rows.splice(1, 0, line(col => alignment[table.align[col] ?? "default"]));
  return rows.join("\n");
}

export function tableTransaction(doc: Text, table: TableDraft): TransactionSpec {
  const { from, to } = table;
  const body = markdownTable(table);
  if (body.length > MAX_INPUT) throw new Error("表格过大，请缩小后再试。");
  // CodeMirror uses LF internally. Keep existing separators and add only missing blank lines.
  const left = doc.sliceString(Math.max(0, from - 2), from);
  const right = doc.sliceString(to, to + 2);
  const before = table.editing || !left || left === "\n\n" ? "" : left.endsWith("\n") ? "\n" : "\n\n";
  const after = table.editing || !right || right === "\n\n" ? "" : right.startsWith("\n") ? "\n" : "\n\n";
  return {
    changes: { from, to, insert: before + body + after },
    selection: { anchor: from + before.length + body.length },
    annotations: isolateHistory.of("full"), userEvent: "input.table", scrollIntoView: true,
  };
}
