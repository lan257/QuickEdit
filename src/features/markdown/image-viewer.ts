import { copyPicture } from './clipboard';

// Reuse the actual image, even for a non-cacheable remote resource. Zooming
// never triggers another request, and the placeholder preserves scroll height.
export function zoomImage(img: HTMLImageElement, signal: AbortSignal, onClose: () => void) {
  const dialog = document.createElement('dialog');
  dialog.className = 'md-image-dialog';
  dialog.setAttribute('aria-label', '图片预览');
  dialog.innerHTML = `<header><strong></strong>
    <button type="button" title="缩小 (-)" aria-label="缩小">−</button>
    <output aria-live="polite"></output>
    <button type="button" title="放大 (+)" aria-label="放大">+</button>
    <button type="button" title="适应窗口 (0)">适应</button>
    <button type="button" title="原始尺寸 (1)">1:1</button>
    <button type="button" title="复制图片 (Ctrl+C)">复制图片</button>
    <button type="button" aria-label="关闭图片" title="关闭 (Esc)" autofocus>×</button>
  </header><div tabindex="0" aria-label="滚轮缩放，拖动查看，双击切换原始尺寸"></div>`;
  const stage = dialog.querySelector('div')!;
  const label = dialog.querySelector('strong')!;
  const output = dialog.querySelector('output')!;
  const [minus, plus, fit, original, copy, close] = dialog.querySelectorAll('button');
  copy.onclick = () => void copyPicture(img);
  const w = img.naturalWidth, h = img.naturalHeight;
  label.textContent = `${img.alt || img.title || '图片'} · ${w} × ${h}`;
  label.title = label.textContent;
  const spacer = document.createElement('span');
  const rect = img.getBoundingClientRect();
  spacer.style.cssText = `display:inline-block;vertical-align:middle;width:${rect.width}px;height:${rect.height}px`;
  const focus = img.closest('a') ?? img;
  img.replaceWith(spacer);
  stage.append(img);
  document.body.append(dialog);
  dialog.showModal();
  let scale = 1;
  let fitting = true;
  function resize(value?: number, x = stage.clientWidth / 2, y = stage.clientHeight / 2) {
    const before = img.getBoundingClientRect();
    const bounds = stage.getBoundingClientRect();
    const relX = (bounds.left + x - before.left) / before.width;
    const relY = (bounds.top + y - before.top) / before.height;
    const auto = Math.min(1, stage.clientWidth / w, stage.clientHeight / h);
    fitting = value === undefined;
    scale = value === undefined ? auto : Math.min(16, Math.max(Math.min(auto, .1), value));
    img.style.width = `${w * scale}px`;
    img.style.height = `${h * scale}px`;
    stage.scrollLeft = relX * w * scale - x;
    stage.scrollTop = relY * h * scale - y;
    output.value = `${Math.round(scale * 100)}%`;
    minus.disabled = scale <= Math.min(auto, .1);
    plus.disabled = scale >= 16;
  }
  const observer = new ResizeObserver(() => { if (fitting) resize(); });
  observer.observe(stage);
  resize();
  function dismiss() {
    signal.removeEventListener('abort', dismiss);
    observer.disconnect();
    img.style.removeProperty('width');
    img.style.removeProperty('height');
    spacer.replaceWith(img);
    dialog.close();
    dialog.remove();
    if (!signal.aborted) {
      onClose();
      focus.focus({ preventScroll: true });
    }
  }
  signal.addEventListener('abort', dismiss, { once: true });
  dialog.oncancel = event => { event.preventDefault(); dismiss(); };
  close.onclick = dismiss;
  minus.onclick = () => resize(scale / 1.25);
  plus.onclick = () => resize(scale * 1.25);
  original.onclick = () => resize(1);
  fit.onclick = () => resize();
  dialog.onkeydown = event => {
    if (event.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') copy.click();
    else if (event.key === '+' || event.key === '=') plus.click();
    else if (event.key === '-') minus.click();
    else if (event.key === '0') fit.click();
    else if (event.key === '1') original.click();
    else if (event.key === 'ArrowLeft') stage.scrollLeft -= 64;
    else if (event.key === 'ArrowRight') stage.scrollLeft += 64;
    else if (event.key === 'ArrowUp') stage.scrollTop -= 64;
    else if (event.key === 'ArrowDown') stage.scrollTop += 64;
    else return;
    event.preventDefault();
  };
  stage.onwheel = event => {
    event.preventDefault();
    const b = stage.getBoundingClientRect();
    resize(scale * (event.deltaY > 0 ? .85 : 1 / .85), event.clientX - b.left, event.clientY - b.top);
  };
  stage.ondblclick = () => resize(fitting ? 1 : undefined);
  stage.onpointerdown = event => {
    if (event.button !== 0) return;
    event.preventDefault();
    const x = stage.scrollLeft + event.clientX, y = stage.scrollTop + event.clientY;
    stage.setPointerCapture(event.pointerId);
    stage.onpointermove = move => { stage.scrollLeft = x - move.clientX; stage.scrollTop = y - move.clientY; };
  };
  stage.onlostpointercapture = () => { stage.onpointermove = null; };
}
