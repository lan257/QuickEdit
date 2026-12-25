import "./list-reorder.css";

type Move = (fromIndex: number, toIndex: number) => void;

export function bindReorder(list: HTMLElement, onMove: Move): void {
  const items = Array.from(list.children) as HTMLElement[];
  items.forEach((item, from) => {
    const line = item.firstElementChild!;
    const group = line.tagName === "SUMMARY";
    const grip = line.querySelector<HTMLElement>(group ? ".collection-stripe" : ".tree-icon")!;
    const control = grip.parentElement!;
    grip.classList.add("reorder-handle");
    grip.title = group ? "拖动色条调整颜色顺序，单击折叠或展开" : "拖动图标排序，或聚焦后按 ↑ ↓ 移动";
    control.setAttribute("aria-keyshortcuts", "ArrowUp ArrowDown");
    control.onkeydown = event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      event.stopPropagation();
      const step = event.key === "ArrowUp" ? -1 : 1;
      if (!items[from + step]) return;
      // 移动整组时，随组移动的子项数量可能不同。
      const selector = group ? ".collection-stripe" : ".tree-icon";
      const grips = () => Array.from(document.querySelectorAll<HTMLElement>(`#collections ${selector}.reorder-handle`));
      const index = grips().indexOf(grip);
      onMove(from, from + step);
      if (index >= 0) grips()[index + step]?.parentElement?.focus();
    };
    grip.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      event.stopPropagation();
      drag(event, grip, items, from, onMove);
    };
  });
}

function drag(start: PointerEvent, grip: HTMLElement, items: HTMLElement[], from: number, onMove: Move): void {
  const scroller = grip.closest<HTMLElement>("#collections");
  const { pointerId } = start;
  grip.setPointerCapture(pointerId);
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  let y = start.clientY;
  let frame = 0;
  let target = from;
  let moving = false;

  function mark(): void {
    // 整项（含展开的子树）只占一个位置，越过源项时扣除其原来的位置。
    let low = 0, high = items.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const rect = items[mid].getBoundingClientRect();
      if (y < (rect.top + rect.bottom) / 2) high = mid;
      else low = mid + 1;
    }
    const next = low > from ? low - 1 : low;
    if (next === target) return;
    delete items[target].dataset.reorderEdge;
    target = next;
    if (target !== from) items[target].dataset.reorderEdge = target < from ? "before" : "after";
  }

  function update(): void {
    frame = 0;
    if (!grip.isConnected) return cancel();
    if (scroller) {
      const { top, bottom } = scroller.getBoundingClientRect();
      const distance = Math.min(0, y - top - 32) + Math.max(0, y - bottom + 32);
      if (distance) {
        // 只滚动到本组的边界，避免指针停在边缘时把整组滚出视口。
        const edge = distance < 0 ? items[0] : items[items.length - 1];
        const bounds = edge.getBoundingClientRect();
        const remaining = distance < 0 ? top - bounds.top : bounds.bottom - bottom;
        const before = scroller.scrollTop;
        if (remaining > 0) scroller.scrollTop += Math.sign(distance) * Math.min(12, remaining, Math.abs(distance) / 2);
        if (scroller.scrollTop !== before) frame = requestAnimationFrame(update);
      }
    }
    mark();
  }

  function cancel(): void {
    controller.abort();
    cancelAnimationFrame(frame);
    delete items[target].dataset.reorderEdge;
    items[from].classList.remove("reorder-source");
    if (grip.hasPointerCapture(pointerId)) grip.releasePointerCapture(pointerId);
  }

  window.addEventListener("pointermove", event => {
    if (event.pointerId !== pointerId) return;
    y = event.clientY;
    if (!moving && Math.abs(y - start.clientY) < 4) return;
    moving = true;
    items[from].classList.add("reorder-source");
    if (!frame) frame = requestAnimationFrame(update);
  }, options);
  window.addEventListener("pointerup", event => {
    if (event.pointerId !== pointerId) return;
    y = event.clientY;
    if (moving && grip.isConnected) mark();
    cancel();
    if (!moving) return;
    // 重绘后原手柄已离开 DOM，拦截本次释放紧随的合成点击。
    const suppress = (click: MouseEvent) => {
      if (click.detail && (!(click instanceof PointerEvent) || click.pointerId === pointerId)) {
        click.preventDefault();
        click.stopPropagation();
      }
    };
    window.addEventListener("click", suppress, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", suppress, true), 0);
    if (target !== from && grip.isConnected) onMove(from, target);
  }, options);
  const interrupted = (event: PointerEvent) => { if (event.pointerId === pointerId) cancel(); };
  window.addEventListener("pointercancel", interrupted, options);
  window.addEventListener("lostpointercapture", interrupted, options);
  window.addEventListener("blur", cancel, options);
  window.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }, options);
}
