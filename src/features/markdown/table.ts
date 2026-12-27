import type { TextEditor } from "../../editor/text-editor";
import { showToast } from "../../ui/toast";
import { copyGrid, readTable } from './clipboard';
import {
  MAX_COLS, MAX_ROWS, markdownTable, pasteGrid, prepareTable, readGrid, tableTransaction,
  type Align, type TableDraft,
} from "./table-model";
import "./table.css";

const labels: Record<Align, string> = { default: "默认", left: "左对齐", center: "居中", right: "右对齐" };

function stepper(axis: "row" | "col", title: string) {
  return `<div class="md-table-stepper">
    <button data-action="remove-${axis}" aria-label="减少一${title}" title="移除最后一${title}">−</button>
    <output class="md-table-${axis}-count"></output>
    <button data-action="add-${axis}" aria-label="增加一${title}" title="追加一${title}">+</button>
  </div>`;
}

function makeDialog(editing: boolean): HTMLDialogElement {
  const dialog = document.createElement("dialog");
  dialog.className = "md-table-dialog";
  dialog.setAttribute("aria-labelledby", "md-table-heading");
  dialog.innerHTML = `
    <header>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 10v10M15 10v10"/>
      </svg>
      <strong id="md-table-heading">${editing ? "编辑" : "插入"} Markdown 表格</strong>
      <button data-action="close" aria-label="关闭" title="关闭 (Esc)">×</button>
    </header>
    <div class="md-table-tools">
      ${stepper("row", "行")}${stepper("col", "列")}
      <label><input type="checkbox" class="md-table-toggle"> 预览源码</label>
    </div>
    <div class="md-table-scroll"><table aria-label="表格内容"></table></div>
    <pre class="md-table-source" hidden></pre>
    <div class="md-table-status" role="status"></div>
    <footer>
      <span>Ctrl + Enter 确认</span>
      <button data-action="copy" title="复制所有可见单元格到电子表格">复制表格</button>
      <button data-action="cancel">取消</button>
      <button data-action="apply">${editing ? "应用修改" : "插入表格"}</button>
    </footer>`;
  return dialog;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : "无法处理表格，请检查选区。";
}

export function openTable(editor: TextEditor): void {
  const { view } = editor;
  if (editor.isReadonly || view.state.readOnly) return showToast("当前文档只读，无法编辑表格。", true);
  if (document.querySelector(".md-table-dialog[open]")) return;
  const doc = view.state.doc;
  let draft: TableDraft;
  try {
    draft = prepareTable(view.state);
  } catch (error) {
    return showToast(message(error), true);
  }

  const dialog = makeDialog(draft.editing);
  const table = dialog.querySelector("table")!;
  const scroll = dialog.querySelector<HTMLElement>(".md-table-scroll")!;
  const preview = dialog.querySelector("pre")!;
  const toggle = dialog.querySelector<HTMLInputElement>(".md-table-toggle")!;
  const status = dialog.querySelector<HTMLElement>(".md-table-status")!;
  const button = (action: string) => dialog.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;
  const cell = (row: number, col: number) =>
    table.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-col="${col}"]`)!;
  const hint = draft.editing ? "可直接输入竖线 |，保存时会自动转义。" : draft.from === draft.to
    ? "在任一格粘贴电子表格数据，行列会自动扩展。" : "将用表格替换选区，第一行作为表头。";

  function update(error?: string) {
    if (!preview.hidden) preview.textContent = markdownTable(draft);
    const hidden = draft.cells.some((row, y) => row.some((value, x) => value && (y > draft.rows || x >= draft.cols)));
    status.textContent = error || (hidden ? "确认后会移除隐藏的内容，增加行列可恢复。" : hint);
    status.classList.toggle("warning", !!error || hidden);
  }

  function draw() {
    dialog.querySelector(".md-table-row-count")!.textContent = `${draft.rows} 数据行`;
    dialog.querySelector(".md-table-col-count")!.textContent = `${draft.cols} 列`;
    button("remove-row").disabled = draft.rows === 0;
    button("remove-col").disabled = draft.cols === 1;
    button("add-row").disabled = draft.rows === MAX_ROWS;
    button("add-col").disabled = draft.cols === MAX_COLS;
    const head = document.createElement("thead");
    const body = document.createElement("tbody");
    const columns = document.createElement("colgroup");
    columns.appendChild(document.createElement("col")).style.width = "52px";
    columns.appendChild(document.createElement("col")).span = draft.cols;
    table.style.minWidth = `${52 + draft.cols * 144}px`;
    for (let y = 0; y <= draft.rows; y++) {
      const row = (y === 0 ? head : body).insertRow();
      const label = document.createElement("th");
      label.scope = "row";
      label.textContent = y === 0 ? "表头" : String(y);
      row.append(label);
      for (let x = 0; x < draft.cols; x++) {
        const td = document.createElement(y === 0 ? "th" : "td");
        const input = document.createElement("input");
        input.className = "md-table-cell";
        input.value = draft.cells[y]?.[x] ?? "";
        input.placeholder = y === 0 ? `列 ${x + 1}` : "";
        input.setAttribute("aria-label", `${y === 0 ? "表头" : `第 ${y} 行`}第 ${x + 1} 列`);
        input.spellcheck = false;
        input.dataset.row = String(y);
        input.dataset.col = String(x);
        td.append(input);
        if (y === 0) {
          const select = document.createElement("select");
          select.className = "md-table-align";
          select.dataset.col = String(x);
          select.setAttribute("aria-label", `第 ${x + 1} 列对齐方式`);
          for (const [value, name] of Object.entries(labels)) select.add(new Option(name, value));
          select.value = draft.align[x] ?? "default";
          td.append(select);
        }
        row.append(td);
      }
    }
    table.replaceChildren(columns, head, body);
    for (let x = 0; x < draft.cols; x++) alignColumn(x);
    update();
  }

  function alignColumn(col: number) {
    for (const input of table.querySelectorAll<HTMLInputElement>(`input[data-col="${col}"]`)) {
      input.style.textAlign = (draft.align[col] === "default" ? "left" : draft.align[col]) ?? "left";
    }
  }

  function apply() {
    if (view.state.doc !== doc || !view.dom.isConnected || editor.isReadonly || view.state.readOnly) {
      return update("文档已切换、修改或变为只读，请关闭后重新打开表格。");
    }
    try {
      view.dispatch(tableTransaction(doc, draft));
      dialog.close();
    } catch (error) {
      update(message(error));
    }
  }

  table.addEventListener("input", ({ target }) => {
    if (!(target instanceof HTMLInputElement)) return;
    const row = draft.cells[Number(target.dataset.row)] ??= [];
    row[Number(target.dataset.col)] = target.value;
    update();
  });
  table.addEventListener("change", ({ target }) => {
    if (!(target instanceof HTMLSelectElement)) return;
    const x = Number(target.dataset.col);
    draft.align[x] = target.value as Align;
    alignColumn(x);
    update();
  });
  table.addEventListener("paste", event => {
    if (!(event.target instanceof HTMLInputElement)) return;
    if (!event.clipboardData) return;
    const text = event.clipboardData.getData("text/plain");
    if (!/[\t\r\n]/.test(text) && !/<table[\s>]/i.test(event.clipboardData.getData('text/html'))) return;
    event.preventDefault();
    const x = Number(event.target.dataset.col);
    const y = Number(event.target.dataset.row);
    try {
      const grid = readTable(event.clipboardData);
      pasteGrid(draft, y, x, grid?.cells ?? readGrid(text));
      if (grid?.align.length && y === 0) grid.align.forEach((a, i) => draft.align[x + i] = a);
      draw();
      cell(y, x).select();
    } catch (error) {
      update(message(error));
    }
  });
  dialog.addEventListener("keydown", event => {
    if (event.isComposing || event.key !== "Enter") return;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      apply();
    } else if (event.target instanceof HTMLInputElement && event.target.matches(".md-table-cell")) {
      event.preventDefault();
      const next = Number(event.target.dataset.row) + (event.shiftKey ? -1 : 1);
      if (next >= 0 && next <= draft.rows) cell(next, Number(event.target.dataset.col)).select();
    }
  });
  toggle.onchange = () => { preview.hidden = !toggle.checked; update(); };
  for (const [action, dimension, delta] of [
    ["add-row", "rows", 1], ["remove-row", "rows", -1],
    ["add-col", "cols", 1], ["remove-col", "cols", -1],
  ] as const) {
    button(action).onclick = () => {
      draft[dimension] += delta;
      draw();
      if (dimension === "cols") scroll.scrollLeft = scroll.scrollWidth;
      else scroll.scrollTop = scroll.scrollHeight;
    };
  }
  button("apply").onclick = apply;
  button('copy').onclick = () => void copyGrid(draft);
  button("cancel").onclick = button("close").onclick = () => dialog.close();
  dialog.onclose = () => {
    dialog.remove();
    if (view.dom.isConnected) editor.focus();
  };
  draw();
  document.body.append(dialog);
  dialog.showModal();
  cell(0, 0).select();
}
