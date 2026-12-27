import './workspace.css';
import { invoke } from '@tauri-apps/api/core';
import { basename, failureMessage } from '../../core/format';
import { locate, mergeDrafts, type Hit, type Results, type Draft, type Mode } from './results';

export interface Action { title: string; detail?: string; badge?: string; run(): void | Promise<void> }
interface Scope {
  roots: string[]; files: string[]; extensions: string[]; maxBytes: number;
  drafts: Draft[]; notes: boolean;
}
interface Options {
  scope(): Scope;
  commands(compare: boolean): Action[];
  jump(hit: Hit, query: string, sensitive: boolean): Promise<void>;
  error(message: string): void;
}
const modes = {
  file: ['文件', '按文件名或路径查找', 'Ctrl+P'],
  text: ['正文', '输入要在文本文件中查找的字词', 'Ctrl+Shift+F'],
  note: ['批注', '查找批注内容或标签', 'Ctrl+Shift+M'],
  command: ['命令', '搜索操作或快捷键', 'Ctrl+K'],
  compare: ['对比', '选择磁盘版本或另一份文本', 'Ctrl+Shift+D'],
};

function highlighted(tag: string, value: string, query: string, sensitive: boolean) {
  const el = document.createElement(tag);
  const range = locate(value, query, sensitive);
  if (!range) el.textContent = value;
  else {
    const mark = document.createElement('mark');
    mark.textContent = value.slice(range.start, range.end);
    el.append(value.slice(0, range.start), mark, value.slice(range.end));
  }
  return el;
}

export function createHub(options: Options) {
  const dialog = document.createElement('dialog');
  dialog.className = 'qe-hub';
  dialog.setAttribute('aria-label', '全局搜索和命令');
  dialog.innerHTML = `<header><nav></nav><button aria-label="关闭" title="关闭 (Esc)">×</button></header>
    <div class="qe-query"><input role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="qeResults" autocomplete="off" spellcheck="false" maxlength="200" autofocus>
    <label><input type="checkbox">区分大小写</label><label><input type="checkbox" checked>仅未解决</label></div>
    <div class="qe-count" role="status"></div><div id="qeResults" role="listbox" aria-label="结果"></div>
    <footer><span></span>↑ ↓ 选择　Enter 打开　Esc 关闭</footer>`;
  document.body.append(dialog);
  const input = dialog.querySelector('input')!;
  const [sensitive, unresolved] = Array.from(dialog.querySelectorAll<HTMLInputElement>('label input'));
  const status = dialog.querySelector('.qe-count')!;
  const list = dialog.querySelector<HTMLElement>('#qeResults')!;
  const note = dialog.querySelector('footer span')!;
  const queries = { file: '', text: '', note: '', command: '', compare: '' };
  let mode: Mode = 'file';
  let selected = 0;
  let actions: Action[] = [];
  let serial = 0;
  let running: number | undefined;
  let timer: number | undefined;

  function cancel() {
    serial++;
    window.clearTimeout(timer);
    if (running !== undefined) void invoke('cancel_workspace_search', { requestId: running }).catch(() => {});
    running = undefined;
  }
  function close() { cancel(); dialog.close(); }
  function select(index: number) {
    if (!actions.length) return;
    list.children[selected]?.setAttribute('aria-selected', 'false');
    selected = (index + actions.length) % actions.length;
    const row = list.children[selected];
    row.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', row.id);
    row.scrollIntoView({ block: 'nearest' });
  }
  async function run(action?: Action) {
    if (!action) return;
    close();
    try { await action.run(); } catch (e) { options.error(failureMessage(e)); }
  }
  function render(items: Action[], message: string, empty = '没有匹配项，试试更短的关键词') {
    status.textContent = message;
    actions = items;
    selected = 0;
    input.removeAttribute('aria-activedescendant');
    const fragment = document.createDocumentFragment();
    if (!items.length && empty) {
      const tip = document.createElement('p');
      tip.textContent = empty;
      fragment.append(tip);
    }
    items.forEach((item, index) => {
      const row = document.createElement('div');
      row.id = `qeResult${index}`;
      row.setAttribute('role', 'option');
      row.title = [item.title, item.detail].filter(Boolean).join('\n');
      const badge = document.createElement('small');
      badge.textContent = item.badge ?? '';
      const matchCase = !sensitive.parentElement!.hidden && sensitive.checked;
      row.append(highlighted('b', item.title, input.value, matchCase), badge);
      if (item.detail) row.append(highlighted('span', item.detail, input.value, matchCase));
      row.onclick = () => void run(item);
      fragment.append(row);
    });
    list.replaceChildren(fragment);
    list.scrollTop = 0;
    select(0);
  }
  function change() {
    cancel();
    const requestId = serial;
    const query = queries[mode] = input.value;
    note.textContent = '';
    if (mode === 'command' || mode === 'compare') {
      const items = options.commands(mode === 'compare').filter(a =>
        [a.title, a.badge, a.detail].some(s => s?.toLowerCase().includes(query.toLowerCase())));
      render(items, mode === 'compare' ? '只读对比 · 当前编辑内容在右侧' : `${items.length} 个可用操作`,
        mode === 'compare' && !query ? '请先打开一份可编辑的文本文件' : undefined);
      return;
    }
    const { drafts, notes, ...scope } = options.scope();
    note.textContent = `${scope.roots.length} 个工作区 · ${scope.files.length} 个文档或标签`;
    if (mode === 'note' && !notes) return render([], '批注已关闭', '在设置中启用批注后即可查询');
    if (!scope.files.length && !scope.roots.length) return render(options.commands(false).slice(0, 2), '先选择搜索范围');
    if (mode === 'text' && !query) return render([], '逐行匹配 · 包含未保存的文本', `输入关键词即可搜索，每个文件最多 ${scope.maxBytes / 1048576} MiB`);
    render([], '正在搜索…', '');
    const request = { ...scope, query, mode, requestId, caseSensitive: sensitive.checked, openOnly: unresolved.checked };
    timer = window.setTimeout(async () => {
      running = requestId;
      try {
        const disk = await invoke<Results>('workspace_search', { request });
        if (serial !== requestId) return;
        const result = mode === 'text' ? mergeDrafts(disk, drafts, query, request.caseSensitive) : disk;
        const items = result.hits.map(hit => ({
          title: hit.snippet || basename(hit.path),
          detail: [hit.path, ...(hit.tags ?? []).map(tag => `#${tag}`)].join('  '),
          badge: hit.line ? `${hit.draft ? '未保存 · ' : ''}行 ${hit.line}` : hit.noteId ? hit.resolved ? '已解决' : '未解决' : '',
          run: () => options.jump(hit, query, request.caseSensitive),
        }));
        const info = [`${items.length} 条结果`, `扫描 ${result.scanned} 个文件`];
        if (result.skipped) info.push(`跳过 ${result.skipped} 项`);
        if (result.truncated) info.push('已达搜索上限，仅显示部分结果');
        render(items, info.join('  ·  '), mode === 'note' && unresolved.checked ? '没有匹配的未解决批注，可取消勾选查看全部' : undefined);
      } catch (e) {
        if (serial === requestId) render([], '搜索失败', failureMessage(e));
      } finally { if (running === requestId) running = undefined; }
    }, query ? 160 : 0);
  }
  const buttons = (Object.keys(modes) as Mode[]).map(key => {
    const button = document.createElement('button');
    button.textContent = modes[key][0];
    button.title = modes[key][2];
    button.onclick = () => show(key);
    dialog.querySelector('nav')!.append(button);
    return { key, button };
  });
  function show(next: Mode) {
    mode = next;
    buttons.forEach(({key, button}) => button.setAttribute('aria-pressed', String(key === mode)));
    sensitive.parentElement!.hidden = mode === 'command' || mode === 'compare';
    unresolved.parentElement!.hidden = mode !== 'note';
    input.placeholder = modes[mode][1];
    input.setAttribute('aria-label', input.placeholder);
    input.value = mode === 'command' || mode === 'compare' ? '' : queries[mode];
    if (!dialog.open) dialog.showModal();
    input.focus(); input.select();
    change();
  }
  dialog.querySelector<HTMLElement>('header > button')!.onclick = close;
  dialog.oncancel = cancel;
  dialog.onclick = event => { if (event.target === dialog) close(); };
  input.oninput = event => { if (!(event as InputEvent).isComposing) change(); };
  input.addEventListener('compositionstart', () => { cancel(); render([], '输入中…', ''); });
  input.addEventListener('compositionend', change);
  sensitive.onchange = unresolved.onchange = () => { change(); input.focus(); };
  input.onkeydown = e => {
    if (e.isComposing || !['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
    e.preventDefault();
    if (e.key === 'Enter') void run(actions[selected]);
    else select(selected + (e.key === 'ArrowDown' ? 1 : -1));
  };
  return { show, dialog };
}
