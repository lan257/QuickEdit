import { showCompare } from '../compare/compare';
import { deleteSnapshots, limits, listSnapshots, readSnapshots, saveSnapshot, usage, type Snapshot } from './store';
import './history.css';

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function errorText(error: unknown): string {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') return '本机存储空间不足，请释放空间后重试。';
  if (error instanceof Error && !(error instanceof DOMException || error instanceof ReferenceError)) return error.message;
  return '无法访问本机快照库，请检查应用存储权限和可用空间。';
}

export function openHistory(doc: { path: string; text: string }): void {
  if (!doc.path || document.querySelector('dialog[open], .overlay:not(.hidden)')) return;
  const { path, text } = doc;
  const file = path.split(/[\\/]/).pop() || path;
  const dialog = document.createElement('dialog');
  dialog.id = 'historyDialog';
  dialog.setAttribute('aria-labelledby', 'historyTitle');
  dialog.innerHTML = `
    <header>
      <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M3 11a9 9 0 1 1 2.3 7M3 5v6h6M12 7v5l3 2"/>
      </svg>
      <div><strong id="historyTitle">手动快照</strong><bdi id="historyPath"></bdi></div>
      <button id="historyClose" aria-label="关闭快照" title="关闭 (Esc)">×</button>
    </header>
    <section id="historyMain">
      <div class="history-new">
        <input id="historyName" maxlength="${limits.name}" autocomplete="off" spellcheck="false" autofocus
          aria-label="快照名称" placeholder="快照名称，留空使用当前时间">
        <button id="historySave" class="history-primary">保存快照</button>
      </div>
      <div class="history-summary"><strong>此文档的快照</strong><span id="historyUsage"></span>
        <button id="historyClear" class="history-danger">全部清空</button>
      </div>
      <div class="history-table">
        <div class="history-columns"><span>选择要对比的版本</span><span>左侧</span><span>右侧</span></div>
        <div class="history-columns history-draft"><strong>当前稿</strong><span aria-hidden="true">—</span>
          <input type="radio" id="historyCurrent" name="historyRight" value="" checked aria-label="右侧使用当前稿">
        </div>
        <div id="historyList"></div>
      </div>
      <div class="history-controls"><span id="historyStatus" role="status"></span>
        <button id="historyCompare" class="history-primary">对比所选版本</button>
      </div>
      <p>保存快照会将当前稿全文、路径、名称和时间以明文写入本机共享快照库。QuickEdit 和本机 MCP 脚本都能读取。每份最多 2 MiB、12 万行。清除应用数据会丢失快照。</p>
    </section>
    <section id="historyQuestion" hidden role="group" aria-labelledby="historyPrompt">
      <strong id="historyPrompt"></strong><p>删除后无法恢复，当前稿和磁盘文件保持不变。</p>
      <div class="history-controls"><button id="historyCancel">取消</button><button id="historyConfirm" class="history-danger">确认删除</button></div>
    </section>`;

  const el = <T extends HTMLElement = HTMLElement>(id: string) => dialog.querySelector<T>(`#history${id}`)!;
  const main = el('Main'), question = el('Question'), list = el('List'), status = el('Status');
  const name = el<HTMLInputElement>('Name'), current = el<HTMLInputElement>('Current');
  const clear = el<HTMLButtonElement>('Clear'), compare = el<HTMLButtonElement>('Compare');
  el('Path').textContent = path;
  el('Path').title = path;
  let rows: Snapshot[] = [];
  let busy = false;
  let pending: Snapshot[] = [];
  let previous: HTMLElement | null = null;

  function message(value: string, error = false) {
    status.classList.toggle('history-error', error);
    status.textContent = value;
  }

  async function run(action: () => Promise<void>, focus: HTMLElement = name) {
    if (busy || !dialog.open) return;
    busy = true;
    main.inert = question.inert = true;
    dialog.setAttribute('aria-busy', 'true');
    try {
      await action();
    } catch (error) {
      question.hidden = true;
      main.hidden = false;
      message(errorText(error), true);
    } finally {
      busy = false;
      dialog.removeAttribute('aria-busy');
      main.inert = question.inert = false;
      if (dialog.open && focus.isConnected) focus.focus({ preventScroll: true });
    }
  }

  function selected(side: 'Left' | 'Right') {
    const id = dialog.querySelector<HTMLInputElement>(`[name=history${side}]:checked`)?.value;
    return rows.find(row => row.id === id);
  }

  function updateChoice() {
    const left = selected('Left'), right = selected('Right');
    compare.disabled = !left || left === right;
    if (left && left === right) message('请在左右两侧选择不同的版本。', true);
    else message(left ? (right ? '对比两份快照' : '将左侧快照与当前稿对比') : '保存一份快照后，即可与当前稿对比。');
  }

  function render(next: Snapshot[]) {
    rows = next;
    el('Usage').textContent = `${rows.length} / ${limits.count} 份 · ${size(usage(rows))} / 8 MiB`;
    clear.disabled = !rows.length;
    current.checked = true;
    list.replaceChildren();
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = '还没有快照';
      list.append(empty);
    }
    for (const row of rows) {
      const item = document.createElement('div');
      item.className = 'history-row history-columns';
      item.innerHTML = `<div><bdi></bdi><small></small></div>
        <input type="radio" class="history-left" name="historyLeft">
        <input type="radio" class="history-right" name="historyRight">
        <button class="history-delete history-danger">删除</button>`;
      const label = item.querySelector('bdi')!;
      label.textContent = label.title = row.name;
      const stamp = new Date(row.time).toLocaleString('zh-CN', { hour12: false });
      item.querySelector('small')!.textContent = `${stamp} · ${size(row.bytes)}`;
      const [left, right] = item.querySelectorAll('input');
      left.value = right.value = row.id;
      left.checked = row === rows[0];
      left.setAttribute('aria-label', `左侧使用 ${row.name}，${stamp}`);
      right.setAttribute('aria-label', `右侧使用 ${row.name}，${stamp}`);
      const remove = item.querySelector('button')!;
      remove.setAttribute('aria-label', `删除 ${row.name}，${stamp}`);
      remove.onclick = () => ask(remove, row);
      list.append(item);
    }
    list.scrollTop = 0;
    updateChoice();
  }

  function ask(button: HTMLElement, row?: Snapshot) {
    previous = button;
    pending = row ? [row] : rows;
    el('Prompt').textContent = row ? `删除快照「${row.name}」？` : `清空「${file}」的全部 ${pending.length} 份快照？`;
    main.hidden = true;
    question.hidden = false;
    el('Cancel').focus();
  }

  function cancel() {
    pending = [];
    question.hidden = true;
    main.hidden = false;
    previous?.focus();
  }

  el('Cancel').onclick = cancel;
  el('Confirm').onclick = () => void run(async () => {
    const next = await deleteSnapshots(path, pending.map(row => row.id));
    pending = [];
    question.hidden = true;
    main.hidden = false;
    render(next);
    message('已删除所选快照。');
  });
  clear.onclick = () => ask(clear);
  el('Save').onclick = () => void run(async () => {
    render(await saveSnapshot(path, text, name.value));
    name.value = '';
    message('快照已保存。');
  });
  main.onchange = event => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'radio') updateChoice();
  };
  compare.onclick = () => void run(async () => {
    const left = selected('Left'), right = selected('Right');
    if (!left || left === right) return;
    const [a, b] = await readSnapshots(path, right ? [left.id, right.id] : [left.id]);
    if (!dialog.open) return;
    dialog.close();
    showCompare({ name: `${file} · ${left.name}`, text: a },
      { name: `${file} · ${right?.name ?? '当前稿'}`, text: right ? b : text });
  }, compare);

  dialog.onkeydown = event => event.stopPropagation();
  dialog.oncancel = event => {
    if (!question.hidden && !busy) {
      event.preventDefault();
      cancel();
    }
  };
  el('Close').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  clear.disabled = compare.disabled = true;
  message('正在读取快照…');
  void run(async () => render(await listSnapshots(path)));
}
