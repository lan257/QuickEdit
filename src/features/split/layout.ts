import type { EditorView } from '@codemirror/view';
import './split.css';

const el = (id: string) => document.getElementById(id)!;
const deck = el('splitDeck');
const grip = el('splitHandle');
const axis = el('splitAxis');
const sync = el('syncPreview');
const swap = el('swapPreview');
swap.onclick = () => swap.setAttribute('aria-pressed', String(deck.classList.toggle('reversed')));
const preview = el('markdownPreviewPane');
let vertical = false;
let ratio = 50;
let linked = true;
let stopSync: (() => void) | undefined;

function size(next: number) {
  ratio = Math.max(20, Math.min(80, Math.round(next)));
  deck.style.setProperty('--split-ratio', `${ratio}%`);
  grip.setAttribute('aria-valuenow', String(ratio));
  grip.setAttribute('aria-orientation', vertical ? 'horizontal' : 'vertical');
  deck.classList.toggle('stacked', vertical);
  axis.textContent = vertical ? '左右' : '上下';
}
size(50);
axis.onclick = () => { vertical = !vertical; size(ratio); };
grip.ondblclick = () => size(50);
grip.onkeydown = event => {
  if (!['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  size(event.key === 'Home' ? 20 : event.key === 'End' ? 80 : ratio + (['ArrowLeft','ArrowUp'].includes(event.key) ? -5 : 5));
};
grip.onpointerdown = event => {
  if (event.button !== 0) return;
  grip.setPointerCapture(event.pointerId);
  deck.classList.add('moving');
};
grip.onlostpointercapture = () => deck.classList.remove('moving');
grip.onpointermove = event => {
  if (!grip.hasPointerCapture(event.pointerId)) return;
  const box = deck.getBoundingClientRect();
  size(100 * (vertical ? (event.clientY - box.top) / box.height : (event.clientX - box.left) / box.width));
};

// A line can wrap differently in the two panes. Interpolate between block starts,
// using the scroll limits as endpoints so both ends remain reachable.
function syncScroll(view: EditorView) {
  const source = view.scrollDOM;
  let frame = 0;
  let ignore: HTMLElement | undefined;
  let expected = 0;
  let anchors: [number, number][] | undefined;
  const build = () => {
    const maxA = source.scrollHeight - source.clientHeight;
    const maxB = preview.scrollHeight - preview.clientHeight;
    const doc = view.state.doc;
    const points: [number, number][] = [[0, 0]];
    const top = preview.getBoundingClientRect().top - preview.scrollTop;
    for (const block of preview.querySelectorAll<HTMLElement>('[data-source-line]')) {
      const row = Number(block.dataset.sourceLine) + 1;
      if (row > doc.lines || row < 1) continue;
      const a = view.lineBlockAt(doc.line(row).from).top;
      const b = block.getBoundingClientRect().top - top;
      const prev = points[points.length - 1];
      if (a >= maxA || b >= maxB) break;
      if (a > prev[0] && b > prev[1]) points.push([a, b]);
    }
    points.push([maxA, maxB]);
    return points;
  };
  const schedule = (from: HTMLElement) => {
    if (!linked || (ignore === from && Math.abs(from.scrollTop - expected) < 1)) return;
    const i = from === source ? 0 : 1;
    const to = i ? source : preview;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!linked || from.scrollHeight <= from.clientHeight) return;
      const pts = anchors ??= build();
      const pos = from.scrollTop;
      const k = pts.findIndex((p, n) => n > 0 && p[i] >= pos);
      if (k < 1) return;
      const l = pts[k - 1], r = pts[k];
      const fraction = (pos - l[i]) / Math.max(1, r[i] - l[i]);
      to.scrollTop = l[1-i] + (r[1-i] - l[1-i]) * fraction;
      ignore = to;
      expected = to.scrollTop;
    });
  };
  const a = () => schedule(source);
  const b = () => schedule(preview);
  sync.onclick = () => {
    linked = !linked;
    sync.setAttribute('aria-pressed', String(linked));
    if (linked) { ignore = undefined; a(); }
  };
  const resize = new ResizeObserver(() => { anchors = undefined; });
  for (const target of [source, view.contentDOM, preview, el('markdownPreview')]) resize.observe(target);
  const mutations = new MutationObserver(() => { anchors = undefined; });
  mutations.observe(el('markdownPreview'), { childList: true });
  source.addEventListener('scroll', a);
  preview.addEventListener('scroll', b);
  a();
  return () => {
    cancelAnimationFrame(frame);
    source.removeEventListener('scroll', a);
    preview.removeEventListener('scroll', b);
    resize.disconnect(); mutations.disconnect(); sync.onclick = null;
  };
}

export function layout(mode: 'single' | 'markdown' | 'html' | 'pair', editor?: EditorView) {
  stopSync?.();
  stopSync = undefined;
  deck.classList.toggle('split', mode !== 'single');
  deck.classList.toggle('pair', mode === 'pair');
  el('secondPane').classList.toggle('hidden', mode !== 'pair');
  el('splitText').setAttribute('aria-pressed', String(mode === 'pair'));
  el('splitText').querySelector('span')!.textContent = mode === 'pair' ? '结束分屏' : '双文档';
  axis.classList.toggle('hidden', mode === 'single');
  swap.classList.toggle('hidden', mode === 'single' || mode === 'pair');
  sync.classList.toggle('hidden', mode !== 'markdown');
  if (mode === 'markdown' && editor) stopSync = syncScroll(editor);
}
