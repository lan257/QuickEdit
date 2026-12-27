import type { Token } from 'markdown-it';
import { markdownRenderer as md } from './preview';
import './outline.css';

interface Heading {
  line: number;
  level: number;
  depth: number;
  title: string;
  key: string;
  branch: boolean;
}

// Only parse inline markup in headings. Block parsing handles Setext headings,
// fences, quotes and list containers exactly as in the document preview.
function headings(source: string): Heading[] {
  const blocks: Token[] = [], result: Heading[] = [], parents: Heading[] = [];
  const env = {};
  md.block.parse(source.replace(/\r\n?/g, '\n'), md, env, blocks);
  const occurrences = new Map<string, number>();
  blocks.forEach((block, i) => {
    if (block.type !== 'heading_open' || !block.map) return;
    const level = Number(block.tag[1]);
    while (parents.length && parents[parents.length - 1].level >= level) parents.pop();
    if (parents.length) parents[parents.length - 1].branch = true;
    const raw = blocks[i + 1].content;
    const tokens: Token[] = [];
    md.inline.parse(raw, md, env, tokens);
    const label = tokens.map(t => t.type.endsWith('break') ? ' ' : t.content).join('').trim();
    const title = label || raw || '无标题';
    const id = `${level}:${title}`;
    const n = occurrences.get(id) ?? 0;
    occurrences.set(id, n + 1);
    const item = { level, line: block.map[0] + 1, depth: parents.length, title, key: `${n}:${id}`, branch: false };
    result.push(item);
    parents.push(item);
  });
  return result;
}

const storageKey = 'quickedit.markdown.outline.pinned';
const pageSize = 200;

export function createOutline({ jump }: { jump: (line: number) => void }) {
  const deck = document.getElementById('splitDeck')!;
  const content = deck.parentElement!;
  const picker = document.getElementById('mdOutline')!;
  const pin = document.createElement('button');
  pin.id = 'mdOutlinePin';
  pin.type = 'button';
  pin.setAttribute('aria-controls', 'mdOutlinePanel');
  pin.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M14 3l7 7-4 1-4 5-.5 4L4 11.5l4-.5 5-4zM8 16l-5 5"/></svg>';
  picker.after(pin);

  const shell = document.createElement('div');
  shell.className = 'md-outline-shell';
  shell.innerHTML = `<div class="md-outline-body">
    <nav id="mdOutlinePanel" aria-label="文档大纲" hidden>
      <div class="md-outline-tools">
        <strong>大纲</strong><small></small>
        <button id="mdOutlineSearch" type="button" title="筛选标题" aria-label="筛选标题" aria-expanded="false" aria-controls="mdOutlineFilter">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 5 5"/></svg>
        </button>
        <button class="md-outline-close" type="button" title="取消固定大纲" aria-label="取消固定大纲">×</button>
        <input id="mdOutlineFilter" type="search" placeholder="筛选标题" aria-label="筛选标题" autocomplete="off" hidden />
      </div>
      <div class="md-outline-list"></div>
    </nav>
  </div>`;
  deck.before(shell);
  shell.firstElementChild!.append(deck);
  const panel = shell.querySelector('nav')!;
  const search = panel.querySelector<HTMLButtonElement>('#mdOutlineSearch')!;
  const filter = panel.querySelector('input')!;
  const count = panel.querySelector('small')!;
  const list = panel.querySelector<HTMLElement>('.md-outline-list')!;
  let pinned = false;
  const minPinnedWidth = 720;
  let compact = content.clientWidth < minPinnedWidth;
  try { pinned = localStorage.getItem(storageKey) === '1'; } catch { /* Session only. */ }
  let path: string | null = null, source = '', current = '';
  let items: Heading[] = [], limit = pageSize, timer = 0;
  const collapsed = new Set<string>();

  function render() {
    const query = filter.value.trim().toLowerCase();
    const fragment = document.createDocumentFragment();
    let hiddenBelow = Infinity, matches = 0;
    for (const item of items) {
      if (query && !item.title.toLowerCase().includes(query)) continue;
      if (item.depth > hiddenBelow) continue;
      const closed = !query && collapsed.has(item.key);
      hiddenBelow = closed ? item.depth : Infinity;
      if (++matches > limit) continue;
      const row = document.createElement('div');
      row.className = 'md-outline-row';
      row.style.paddingLeft = `${query ? 0 : item.depth * 10}px`;
      if (item.branch && !query) {
        const fold = document.createElement('button');
        fold.type = 'button';
        fold.className = 'md-outline-fold';
        fold.setAttribute('aria-label', `${closed ? '展开' : '折叠'} ${item.title}`);
        fold.setAttribute('aria-expanded', String(!closed));
        fold.dataset.line = String(item.line);
        fold.onclick = () => {
          if (closed) collapsed.delete(item.key); else collapsed.add(item.key);
          render();
          list.querySelector<HTMLButtonElement>(`[data-line="${item.line}"]`)?.focus({ preventScroll: true });
        };
        row.append(fold);
      }
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'md-outline-heading';
      link.title = `${item.title} · 第 ${item.line} 行`;
      const level = document.createElement('small');
      level.textContent = `H${item.level}`;
      const name = document.createElement('span');
      name.textContent = item.title;
      link.append(level, name);
      if (current === item.key) link.setAttribute('aria-current', 'location');
      link.onclick = () => {
        // A click can arrive while a text change is still being debounced.
        if (timer) refresh();
        const target = items.find(h => h.key === item.key);
        if (!target) return;
        current = target.key;
        list.querySelector('[aria-current]')?.removeAttribute('aria-current');
        if (link.isConnected) link.setAttribute('aria-current', 'location'); else render();
        jump(target.line);
      };
      row.append(link);
      fragment.append(row);
    }
    count.textContent = query ? `${matches}/${items.length}` : String(items.length);
    if (!matches) {
      const empty = document.createElement('div');
      empty.className = 'md-outline-empty';
      empty.textContent = query ? '没有匹配的标题' : '输入 # 和空格创建标题';
      fragment.append(empty);
    } else if (matches > limit) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'md-outline-more';
      more.textContent = `显示更多（剩余 ${matches - limit}）`;
      more.onclick = () => { limit += pageSize; render(); };
      fragment.append(more);
    }
    list.replaceChildren(fragment);
  }

  function refresh() {
    window.clearTimeout(timer);
    timer = 0;
    const next = headings(source);
    if (next.length === items.length && next.every((h, i) => h.key === items[i].key && h.line === items[i].line)) return;
    items = next;
    render();
  }

  function display() {
    const visible = !compact && pinned && path !== null;
    if (compact && (panel.contains(document.activeElement) || document.activeElement === pin)) picker.focus();
    pin.hidden = compact;
    shell.classList.toggle('is-pinned', visible);
    panel.hidden = !visible;
    pin.setAttribute('aria-pressed', String(pinned));
    pin.title = pinned ? '取消固定大纲' : '固定大纲';
    pin.setAttribute('aria-label', pin.title);
    if (visible) {
      items = headings(source);
      render();
    } else {
      window.clearTimeout(timer);
      timer = 0;
      items = [];
      list.replaceChildren();
    }
  }

  function update(nextPath: string | null, nextSource: string) {
    if (path === nextPath && source === nextSource) return;
    source = nextPath === null ? '' : nextSource;
    if (path !== nextPath) {
      path = nextPath;
      current = '';
      setFiltering(false);
      collapsed.clear();
      limit = pageSize;
      list.scrollTop = 0;
      display();
    } else if (!panel.hidden) {
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 240);
    }
  }

  function toggle() {
    if (compact) return;
    pinned = !pinned;
    try { localStorage.setItem(storageKey, pinned ? '1' : '0'); } catch { /* Session only. */ }
    display();
  }
  function setFiltering(open: boolean) {
    search.setAttribute('aria-expanded', String(open));
    filter.hidden = !open;
    if (open) filter.focus();
    else filter.value = '';
  }
  function applyFilter() {
    limit = pageSize;
    list.scrollTop = 0;
    render();
  }
  pin.onclick = toggle;
  panel.querySelector<HTMLButtonElement>('.md-outline-close')!.onclick = () => { toggle(); pin.focus(); };
  search.onclick = () => {
    setFiltering(!!filter.hidden);
    if (filter.hidden) applyFilter();
  };
  filter.oninput = applyFilter;
  filter.onkeydown = event => {
    if (event.isComposing) return;
    const first = list.querySelector<HTMLButtonElement>('.md-outline-heading');
    if (event.key === 'Enter') first?.click();
    else if (event.key === 'ArrowDown') first?.focus();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  panel.onkeydown = event => {
    if (event.key !== 'Escape' || event.isComposing || filter.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    setFiltering(false);
    applyFilter();
    search.focus();
  };
  // Observe the whole document area so the outline itself cannot trigger a breakpoint loop.
  new ResizeObserver(([entry]) => {
    const next = entry.contentRect.width < minPinnedWidth;
    if (compact === next) return;
    compact = next;
    display();
  }).observe(content);
  display();
  return { update, toggle, get canPin() { return !compact; } };
}
