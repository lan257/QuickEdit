export function clampPinHeight(height: number, available: number): number {
  return Math.min(Math.max(40, Math.round(height)), Math.max(0, available - 56));
}

export function applyPinHeight(root: HTMLElement, height: number | null): void {
  root.classList.toggle('custom-pin-height', height !== null);
  root.style.height = height === null ? '' : `${height}px`;
}

export function bindPinResize(root: HTMLElement, save: (height: number | null) => void): void {
  const handle = document.createElement('div');
  handle.className = 'pin-resizer';
  handle.title = '拖动调整置顶区高度，双击恢复默认';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'horizontal');
  handle.setAttribute('aria-controls', root.id);
  handle.setAttribute('aria-label', '置顶区高度');
  root.after(handle);
  const parent = root.parentElement!;
  const update = () => {
    handle.setAttribute('aria-valuenow', String(Math.round(root.offsetHeight * 100 / Math.max(1, parent.clientHeight))));
  };
  const observer = new ResizeObserver(update);
  observer.observe(root);
  observer.observe(parent);
  const resize = (height: number) => {
    const value = clampPinHeight(height, parent.clientHeight);
    if (value > 0) applyPinHeight(root, value);
  };
  const reset = () => { applyPinHeight(root, null); save(null); };
  handle.ondblclick = reset;
  handle.onkeydown = event => {
    if (event.key === 'Enter') reset();
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      resize(root.offsetHeight + (event.key === 'ArrowUp' ? -12 : 12));
      if (root.style.height) save(parseInt(root.style.height, 10));
    } else return;
    event.preventDefault();
  };
  handle.onpointerdown = down => {
    if (down.button !== 0 || !down.isPrimary || handle.classList.contains('dragging')) return;
    const previous = root.style.height;
    const start = root.offsetHeight;
    handle.setPointerCapture(down.pointerId);
    handle.classList.add('dragging');
    handle.onpointermove = move => {
      if (move.pointerId === down.pointerId) resize(start + move.clientY - down.clientY);
    };
    handle.onpointercancel = event => {
      if (event.pointerId === down.pointerId) applyPinHeight(root, previous ? parseInt(previous, 10) : null);
    };
    handle.onlostpointercapture = event => {
      if (event.pointerId !== down.pointerId) return;
      handle.classList.remove('dragging');
      handle.onpointermove = handle.onpointercancel = handle.onlostpointercapture = null;
      if (root.style.height !== previous && root.style.height) save(parseInt(root.style.height, 10));
    };
  };
}
