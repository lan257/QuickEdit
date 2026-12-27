import test from "node:test";
import assert from "node:assert/strict";
import { EditorSelection, EditorState } from "@codemirror/state";
import { history, redo, undo, undoDepth } from "@codemirror/commands";
import MarkdownIt from "markdown-it";
import {
  MAX_COLS, MAX_ROWS, markdownTable, pasteGrid, prepareTable, readGrid, tableTransaction,
} from "../src/features/markdown/table-model.ts";

const stateAt = (doc, anchor = 0, head = anchor) => EditorState.create({
  doc, selection: { anchor, head }, extensions: [history()],
});
const apply = (state, table) => state.update(tableTransaction(state.doc, table)).state;
const sample = "姓名 | 分组 | 数量 | 备注\n:--- | :---: | ---: | ---\n**小陈** | 甲\\|乙 | 5 | `A\\|B`";

test("insert at an empty cursor, preserve LF boundaries and round-trip all default cells", () => {
  const table = prepareTable(stateAt(""));
  assert.deepEqual([table.rows, table.cols, table.editing], [2, 3, false]);
  const markdown = markdownTable(table);
  assert.equal(markdown, "| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |");
  for (const [left, right, expected] of [
    ["", "", markdown],
    ["前", "后", `前\n\n${markdown}\n\n后`],
    ["🙂\n", "\n段落", `🙂\n\n${markdown}\n\n段落`],
    ["前\n\n", "\n\n后", `前\n\n${markdown}\n\n后`],
    ["", "尾段", `${markdown}\n\n尾段`],
  ]) {
    const before = stateAt(left + right, left.length);
    const after = apply(before, prepareTable(before));
    assert.equal(after.doc.toString(), expected);
    assert.equal(prepareTable(after).editing, true);
    assert.equal(markdownTable(prepareTable(after)), markdown);
  }
});

test("header, delimiter and body detect the same table without outer pipes", () => {
  const doc = `开头\n\n${sample}\n\n下一段`;
  for (const at of ["姓名", "---:", "**小陈**", "`A"]) {
    const state = stateAt(doc, doc.indexOf(at));
    const draft = prepareTable(state);
    assert.equal(draft.editing, true);
    assert.deepEqual(draft.align, ["left", "center", "right", "default"]);
    assert.deepEqual(draft.cells[1], ["**小陈**", "甲|乙", "5", "`A|B`"]);
    draft.cells[1][2] = "6";
    const updated = apply(state, draft);
    assert.equal(updated.doc.toString(), `开头\n\n${markdownTable(draft)}\n\n下一段`);
    assert.deepEqual(prepareTable(updated).cells, draft.cells);
    assert.match(new MarkdownIt().render(updated.doc.toString()), /<td style="text-align:right">6<\/td>/);
  }
});

test("escaping preserves source backslashes and inline code across repeated edits", () => {
  const table = prepareTable(stateAt(""));
  table.cells[1] = ["\\|", "`a|b`", "|a||b|"];
  const raw = markdownTable(table);
  assert.match(raw, /`a\\\|b`/);
  const reopened = prepareTable(stateAt(raw));
  assert.deepEqual(reopened.cells[1], table.cells[1]);
  assert.equal(markdownTable(reopened), raw);
  assert.match(new MarkdownIt().render(raw), /<td><code>a\|b<\/code><\/td>/);
});

test("header-only tables and uneven rows keep all source data", () => {
  const head = prepareTable(stateAt("| 标题 |\n| :---: |"));
  assert.deepEqual([head.rows, head.cols, head.align[0]], [0, 1, "center"]);
  const short = prepareTable(stateAt("A | B\n---|---\n| one |"));
  assert.ok(markdownTable(short).endsWith("| one |  |"));
  assert.throws(() => prepareTable(stateAt("A|B\n---|---\n1|2|3")), /第 3 行/);
});

test("a final newline is retained outside an edited table without introducing an empty data row", () => {
  const source = sample + "\n";
  const state = stateAt(source, sample.length);
  const draft = prepareTable(state);
  assert.equal(draft.rows, 1);
  assert.equal(draft.to, sample.length);
  assert.equal(apply(state, draft).doc.toString(), markdownTable(draft) + "\n");
  assert.equal(prepareTable(stateAt(source, source.length)).editing, false);
});

test("reverse selection replaces only its text, first row becomes header, CRLF stays in editor coordinates", () => {
  const selected = "城市\t里程\n上海\t256\n杭州\t0";
  const before = stateAt(`🙂\r\n${selected.replaceAll("\n", "\r\n")}\r\n结尾`, selected.length + 3, 3);
  const table = prepareTable(before);
  assert.deepEqual([table.editing, table.rows, table.cols], [false, 2, 2]);
  assert.deepEqual(table.cells, [["城市", "里程"], ["上海", "256"], ["杭州", "0"]]);
  const after = apply(before, table);
  assert.equal(after.doc.toString(), `🙂\n\n${markdownTable(table)}\n\n结尾`);
  assert.equal(after.selection.main.head, 4 + markdownTable(table).length);
});

test("a selection inside a table updates the entire table, boundary crossing is rejected", () => {
  const doc = `正文\n\n${sample}\n\n后文`;
  for (const [a, b] of [[4, 4 + sample.length + 1], [doc.indexOf("甲"), doc.indexOf("乙") + 1]]) {
    const draft = prepareTable(stateAt(doc, a, b));
    assert.ok(draft.editing);
    assert.equal(doc.slice(draft.from, draft.to), sample);
  }
  assert.throws(() => prepareTable(stateAt(doc, 0, doc.length)), /表格边界/);
  assert.throws(() => prepareTable(stateAt(doc, 5, doc.length)), /表格边界/);
});

test("protect fences, indented code, unclosed final line, nested tables and multiple selections", () => {
  for (const fence of ["```md", "~~~~", "````"]) {
    const doc = `${fence}\n${sample}\n${fence.slice(0, 3)}\n`;
    assert.throws(() => prepareTable(stateAt(doc, doc.indexOf("姓名"))), /代码块/);
    const open = `${fence}\n${sample}\n`;
    assert.throws(() => prepareTable(stateAt(open, open.length)), /代码块/);
  }
  const closed = "```\n代码\n```\n";
  assert.equal(prepareTable(stateAt(closed, closed.length)).editing, false);
  assert.throws(() => prepareTable(stateAt("    code")), /代码块/);
  assert.throws(() => prepareTable(stateAt("> A | B\n> --- | ---")), /引用/);
  const multi = EditorState.create({ doc: "abc", extensions: [EditorState.allowMultipleSelections.of(true)],
    selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(2)]) });
  assert.throws(() => prepareTable(multi), /选区/);
});

test("TSV paste supports quotes, blank cells and grows from the active cell without partial overflows", () => {
  const table = prepareTable(stateAt(""));
  const grid = readGrid('"甲\t乙"\tA\t\r\nB\t"C"\tD\r\n');
  assert.deepEqual(grid, [["甲\t乙", "A", ""], ["B", "C", "D"]]);
  pasteGrid(table, 2, 1, grid);
  assert.deepEqual([table.rows, table.cols, table.cells[3][3]], [3, 4, "D"]);
  const snapshot = structuredClone(table);
  assert.throws(() => pasteGrid(table, MAX_ROWS, 0, grid), /最多/);
  assert.throws(() => pasteGrid(table, 0, MAX_COLS - 1, grid), /最多/);
  assert.deepEqual(table, snapshot);
  assert.throws(() => readGrid('"第一行\n第二行"\tB'), /一行/);
});

test("one undo reverts only the table edit and restores the original selection", () => {
  let state = stateAt("草稿");
  const target = { get state() { return state; }, dispatch(transaction) { state = transaction.state; } };
  state = state.update({ changes: { from: 2, insert: "!" }, selection: { anchor: 3 }, userEvent: "input.type" }).state;
  state = apply(state, prepareTable(state));
  const inserted = state.doc.toString();
  assert.equal(undoDepth(state), 2);
  assert.ok(undo(target));
  assert.equal(state.doc.toString(), "草稿!");
  assert.equal(state.selection.main.head, 3);
  assert.ok(redo(target));
  assert.equal(state.doc.toString(), inserted);
  const table = prepareTable(state);
  table.cells[0][1] = "新标题";
  state = apply(state, table);
  assert.ok(undo(target));
  assert.equal(state.doc.toString(), inserted);
});
