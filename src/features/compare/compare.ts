import { changedSpan, compareLines, type DiffRow } from "./diff";
import "./compare.css";

type Source = { name: string; text: string };
type Result = ReturnType<typeof compareLines>;
const PAGE_SIZE = 300;
const CHUNK = 4096;

function element<T extends keyof HTMLElementTagNameMap>(tag: T, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string, text: string, action: () => void) {
  const control = element("button", "compare-btn", text);
  control.type = "button";
  control.title = label;
  control.setAttribute("aria-label", label);
  control.onclick = action;
  return control;
}

function caption(name: string, side: string, count?: number) {
  const label = element("div", "compare-caption");
  const title = element("bdi", "compare-name", name);
  title.title = name;
  label.append(element("span", "compare-side", side), title);
  if (count !== undefined) label.append(element("span", "compare-count", `${count.toLocaleString()} 行`));
  return label;
}

function boundary(text: string, offset: number) {
  if (offset >= text.length) return text.length;
  return offset > 0 && /[\uD800-\uDBFF]/.test(text[offset - 1]) && /[\uDC00-\uDFFF]/.test(text[offset]) ? offset + 1 : offset;
}

function cell(lines: string[], index: number | null, offset: number, sign: string, start?: number, end?: number) {
  const node = element("div", "compare-cell");
  if (index === null || (offset && offset >= lines[index].length)) {
    node.classList.add("compare-missing");
    return node;
  }
  const text = lines[index];
  const first = boundary(text, offset), last = boundary(text, offset + CHUNK);
  const number = element("span", "compare-number", offset ? "↳" : String(index + 1));
  number.append(element("span", "compare-sign", sign));
  const code = element("span", "compare-code");
  if (start !== undefined && end !== undefined && start < end && end > first && start < last) {
    const a = Math.max(first, start), b = Math.min(last, end);
    code.append(text.slice(first, a), element("mark", "", text.slice(a, b)), text.slice(b, last));
  } else {
    code.textContent = text.slice(first, last);
  }
  node.append(number, code);
  return node;
}

function mountResults(dialog: HTMLDialogElement, diff: Result) {
  const { left, right, rows, groups } = diff;
  const viewport = element("div", "compare-viewport");
  viewport.tabIndex = 0;
  viewport.setAttribute("aria-label", "左右文本对照");
  viewport.style.setProperty("--compare-gutter", `${Math.max(2, String(Math.max(left.length, right.length)).length) + 3.5}ch`);
  const footer = element("footer", "compare-footer");
  const hint = element("span", "compare-hint", "已忽略换行符格式");
  if (diff.approximate) {
    hint.classList.add("compare-warning");
    hint.textContent = "重复行较多，部分行采用近似对齐";
  }
  const pageText = element("span", "compare-position");
  const pager = element("div", "compare-pager");
  const back = button("上一页", "上一页", () => render(page - 1));
  const forward = button("下一页", "下一页", () => render(page + 1));
  pager.append(back, pageText, forward);
  footer.append(hint, pager);
  dialog.append(viewport, footer);

  const filter = element("input", "");
  filter.type = "checkbox";
  const toggle = element("label", "compare-filter");
  toggle.append(filter, "只看差异");
  const current = element("span", "compare-position");
  current.setAttribute("aria-live", "polite");
  const prev = button("上一处差异 (Alt + ↑)", "↑", () => jump(selected - 1));
  const next = button("下一处差异 (Alt + ↓)", "↓", () => jump(selected + 1));
  const nav = element("div", "compare-nav");
  nav.append(toggle, prev, current, next);
  const bar = element("div", "compare-toolbar");
  if (groups.length) {
    const stats = element("div", "compare-stats");
    stats.append(element("span", "compare-added", `新增 ${diff.added}`),
      element("span", "compare-removed", `删除 ${diff.removed}`),
      element("span", "compare-modified", `修改 ${diff.modified}`));
    bar.append(stats, nav);
  } else {
    bar.append(element("strong", "compare-same", "✓  两份文本相同"));
  }
  dialog.querySelector(".compare-head")!.after(bar);

  let page = 0, selected = 0;
  const visible: { row: DiffRow; offset: number; span?: ReturnType<typeof changedSpan> }[] = [];
  const targets: number[] = [];
  function rebuild() {
    visible.length = 0;
    for (const row of rows) {
      if (row.group < 0 && filter.checked) continue;
      const a = row.left === null ? "" : left[row.left];
      const b = row.right === null ? "" : right[row.right];
      const span = row.group >= 0 && row.left !== null && row.right !== null ? changedSpan(a, b) : undefined;
      if (row.group >= 0 && rows[groups[row.group]] === row) {
        targets[row.group] = visible.length + Math.floor((span?.start ?? 0) / CHUNK);
      }
      for (let offset = 0; offset < Math.max(a.length, b.length, 1); offset += CHUNK) {
        visible.push({ row, offset, span });
      }
    }
    jump(selected);
  }

  function jump(index: number) {
    selected = groups.length ? (index + groups.length) % groups.length : 0;
    const target = targets[selected] ?? 0;
    render(Math.floor(target / PAGE_SIZE), target);
  }

  function render(index: number, target?: number) {
    page = index;
    const pages = Math.ceil(visible.length / PAGE_SIZE);
    pager.hidden = pages < 2;
    pageText.textContent = `${page + 1} / ${pages}`;
    back.disabled = page === 0;
    forward.disabled = page === pages - 1;
    const start = page * PAGE_SIZE;
    const slice = visible.slice(start, start + PAGE_SIZE);
    if (target === undefined) selected = slice.find(entry => entry.row.group >= 0)?.row.group ?? selected;
    current.textContent = `${selected + 1} / ${groups.length} 处`;
    const fragment = document.createDocumentFragment();
    for (const { row, offset, span } of slice) {
      const line = element("div", "compare-row");
      const changed = row.group >= 0;
      if (changed) line.classList.add("compare-diff");
      if (changed && !offset && rows[groups[row.group]] === row) line.classList.add("compare-group-start");
      if (row.group === selected) line.classList.add("compare-active");
      line.append(cell(left, row.left, offset, changed ? "−" : "", span?.start, span?.endA),
        cell(right, row.right, offset, changed ? "+" : "", span?.start, span?.endB));
      fragment.append(line);
    }
    if (!slice.length) fragment.append(element("div", "compare-empty", "两份文本均为空"));
    viewport.replaceChildren(fragment);
    viewport.scrollTop = 0;
    if (target !== undefined && groups.length) {
      const row = viewport.children[target - start];
      const mark = row.querySelector("mark") ?? row;
      viewport.scrollTop = mark.getBoundingClientRect().top - viewport.getBoundingClientRect().top - viewport.clientHeight / 3;
    }
  }

  filter.onchange = rebuild;
  dialog.addEventListener("keydown", event => {
    if (!groups.length || !event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      jump(selected + (event.key === "ArrowUp" ? -1 : 1));
    }
  });
  rebuild();
  viewport.focus({ preventScroll: true });
}

export function showCompare(left: Source, right: Source): void {
  const dialog = element("dialog", "compare-dialog");
  dialog.setAttribute("aria-label", "文本对比");
  const head = element("header", "compare-head");
  const close = button("关闭对比 (Esc)", "×", () => dialog.close());
  close.classList.add("compare-close");
  head.append(element("span", "compare-icon", "⇄"), element("strong", "", "文本对比"), close);
  const captions = element("div", "compare-captions");
  dialog.append(head, captions);
  dialog.addEventListener("keydown", event => event.stopPropagation());
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  let result: Result;
  try {
    result = compareLines(left.text, right.text);
  } catch (error) {
    if (!(error instanceof RangeError)) {
      dialog.close();
      throw error;
    }
    captions.append(caption(left.name, "左"), caption(right.name, "右"));
    dialog.append(element("div", "compare-empty compare-warning", error.message));
    return;
  }
  captions.append(caption(left.name, "左", result.left.length), caption(right.name, "右", result.right.length));
  mountResults(dialog, result);
}
