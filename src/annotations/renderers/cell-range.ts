import { buildAnchor, resolveTextAnchor } from "../text-anchor";
import type { CellLocator, TextAnchor } from "../types";

const selector = "td[data-cell-content][data-sheet][data-cell]";

export function selectedCellText(): { locator: CellLocator; anchor: TextAnchor } | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const start = range.startContainer;
  const cell = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>(selector);
  if (!cell || !cell.contains(range.endContainer)) return null;
  const before = document.createRange();
  before.selectNodeContents(cell);
  before.setEnd(start, range.startOffset);
  const offset = before.toString().length;
  const text = range.toString();
  if (!text.trim()) return null;
  const offsets = { start: offset, end: offset + text.length };
  return {
    locator: { sheet: cell.dataset.sheet!, cell: cell.dataset.cell!, range: offsets },
    anchor: buildAnchor(cell.textContent ?? "", offsets),
  };
}

// 保持可编辑单元格 DOM 和序列化值不变，只调整选区。
export function focusCellText(locator: CellLocator, anchor?: TextAnchor | null): boolean {
  const cell = document.querySelector<HTMLElement>(`${selector}[data-sheet="${CSS.escape(locator.sheet)}"][data-cell="${CSS.escape(locator.cell)}"]`);
  if (!cell) return false;
  cell.focus({ preventScroll: true });
  if (!anchor?.quote) return true;
  const result = resolveTextAnchor(cell.textContent || "", locator.range, anchor);
  if (result.resolution !== "resolved" || !result.range) return false;
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let offset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const end = offset + (node.textContent?.length ?? 0);
    if (offset <= result.range.start && result.range.start < end) range.setStart(node, result.range.start - offset);
    if (result.range.end <= end) {
      range.setEnd(node, result.range.end - offset);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      return true;
    }
    offset = end;
  }
  return false;
}
