import type { TextEditor, TextRange } from '../../editor/text-editor';
import { showToast } from '../../ui/toast';
import { scanCritic, createCriticTransaction, criticTransaction, criticEditFields, type CriticKind, type CriticItem } from './critic-model';
import { replyInfo, replyTransaction } from './critic-replies';
import './critic.css';

const names = { add: '新增', delete: '删除', replace: '替换', highlight: '高亮', comment: '批注' };
const actions = { add: '标为新增', delete: '建议删除', replace: '建议替换', highlight: '高亮', comment: '写批注' };
const prompts = { add: '输入建议新增的文字', delete: '输入建议删除的文字', replace: '输入替换后的文字', highlight: '输入高亮文字', comment: '填写单行批注' };
const selectionHelp = '批注和高亮可以跨同一段内的多行普通文字。增删和替换请选同一行。';
const stale = '文档已变化，请重新打开行内审阅。';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(action: string, title: string, run: () => void, hint = '') {
  const node = element('button', title);
  node.type = 'button'; node.dataset.action = action;
  if (hint) node.title = hint;
  node.onclick = run;
  return node;
}

function panel(title: string, className: string) {
  const box = element('dialog', '', `md-critic-dialog ${className}`);
  box.setAttribute('aria-label', title);
  const header = element('header');
  const close = button('close', '×', () => box.close(), '关闭 (Esc)');
  close.setAttribute('aria-label', '关闭');
  header.append(title, close);
  box.append(header);
  box.onclose = () => box.remove();
  document.body.append(box);
  return box;
}

function field(name: string, placeholder: string, value = '') {
  const input = element('input');
  input.name = name; input.placeholder = placeholder; input.value = value;
  input.autocomplete = 'off'; input.setAttribute('aria-label', placeholder);
  return input;
}

function compose(kind: CriticKind, snippet: string, save: (text: string, author?: string) => string | undefined, item?: CriticItem, reply = false) {
  const comment = kind === 'comment';
  const title = reply ? (item ? '编辑回复' : '回复批注') : item ? `编辑${names[kind]}${item.note ? '' : '建议'}`
    : comment ? '写入 Markdown 行内批注' : kind === 'add' ? '在光标处建议新增' : '建议替换';
  const box = panel(title, comment ? 'md-critic-editor md-inline-note' : 'md-critic-editor');
  box.dataset.kind = kind;
  if (snippet) box.append(element('blockquote', snippet));
  const fields = item && criticEditFields(item);
  const author = field('author', '署名（选填）', fields?.author);
  if (comment) {
    author.maxLength = Math.max(64, author.value.length);
    author.readOnly = !!fields?.lockedAuthor;
    if (author.readOnly) author.title = '保留原批注的署名和附加信息';
    box.append(author);
  }
  const prompt = reply ? '填写单行回复' : prompts[kind];
  const text = field('text', prompt, fields?.text);
  text.maxLength = Math.max(4096, text.value.length);
  const help = element('small');
  if (reply && !item) help.textContent = '回复将随正文保存。首次回复时会为原批注补上消息编号。';
  else if (comment) help.textContent = item ? (author.readOnly ? '仅修改留言，保留原署名和批注信息。' : '修改署名或留言会更新正文中的批注。')
    : '所选文字会高亮。批注写入 Markdown 正文，保存后随文件分享。';
  else if (kind === 'delete' || kind === 'highlight') help.textContent = '编辑这里的文字会直接修改原文。';
  else help.textContent = kind === 'replace' ? '接受后用新文字替换原文，拒绝则保留原文。' : '接受后保留新增文字，拒绝则移除。';
  const error = element('small', '', 'md-critic-error'); error.setAttribute('role', 'alert');
  function submit() {
    if (fields && fields.author === author.value.trim() && (fields.text === text.value || (comment && fields.text === text.value.trim()))) {
      box.close(); return;
    }
    if (!text.value.trim()) { error.textContent = prompt; text.focus(); return; }
    if (comment && !author.readOnly && author.value.includes('|')) { error.textContent = '署名不能包含竖线。'; author.focus(); return; }
    const problem = save(text.value, comment && !author.readOnly ? author.value : undefined);
    if (problem) { error.textContent = problem; return; }
    box.close();
  }
  text.onkeydown = e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault(); submit();
  };
  author.onkeydown = e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault(); text.focus();
  };
  const footer = element('footer');
  footer.append(button('cancel', '取消', () => box.close()), button('write', item ? '应用修改' : reply ? '写入回复' : '写入正文', submit));
  box.append(text, help, error, footer);
  box.showModal(); text.focus();
}

function selectable(editor: TextEditor, { start, end }: TextRange, kind: CriticKind) {
  return start < end && (kind === 'comment' || kind === 'highlight' || editor.lineOf(start) === editor.lineOf(end))
    && !!editor.view.state.sliceDoc(start, end).trim();
}

export function inlineNote(editor: TextEditor, range: TextRange) {
  createCritic(editor, 'comment', range);
}

export function createCritic(editor: TextEditor, kind: CriticKind, range = editor.selectionRange()) {
  const { start, end } = range;
  const { view } = editor;
  const { doc } = view.state;
  if (editor.isReadonly) { showToast('只读文档无法写入审阅标记。', true); return; }
  if (start < 0 || end > doc.length || end < start || (!(kind === 'add' && start === end) && !selectable(editor, range, kind))) {
    showToast(selectionHelp, true); return;
  }
  function write(text: string, author?: string) {
    if (!view.dom.isConnected || view.state.doc !== doc || editor.isReadonly) return stale;
    const change = createCriticTransaction(view.state, start, end, kind, text, author);
    if (!change) return '请选同一段内的普通文字，避开空行、强制换行、代码、链接和已有标记。留言请使用单行纯文本。';
    view.dispatch(change);
    // Return focus after the modal closes and restores the previous focus target.
    queueMicrotask(() => { if (view.dom.getClientRects().length) editor.focus(); });
  }
  if (kind === 'comment' || kind === 'replace' || start === end) compose(kind, plain(doc.sliceString(start, end)), write);
  else {
    const problem = write('');
    if (problem) showToast(problem, true);
  }
}

function plain(text: string) { return text.replace(/\\\|/g, '|'); }

function quote(item: CriticItem) {
  const { author, text } = criticEditFields(item);
  return `${author || '未署名'} · ${text.length > 120 ? text.slice(0, 120) + '…' : text}`;
}

function describe(item: CriticItem) {
  const body = element('div', '', 'md-critic-body');
  if (item.before) body.append(element('del', plain(item.before)));
  if (item.after) body.append(element('ins', plain(item.after)));
  if (item.kind === 'highlight') body.append(element('mark', item.note));
  if (item.kind === 'comment') {
    const { author, text, lockedAuthor } = criticEditFields(item);
    if (author) body.append(element('strong', author));
    body.append(element('span', text));
    if (lockedAuthor) body.title = item.note;
  }
  return body;
}

export function openCritic(editor: TextEditor, range = editor.selectionRange(), jumpPreview?: (item: CriticItem) => void) {
  const { view } = editor;
  const box = panel('行内审阅 · CriticMarkup', 'md-critic-manager');
  const tools = element('div', '', 'md-critic-tools');
  const bar = element('div', '', 'md-critic-bar');
  const search = field('search', '搜索正文、署名或批注'); search.type = 'search';
  const filter = element('select', '', 'md-critic-filter'); filter.setAttribute('aria-label', '审阅类型');
  for (const [key, label] of Object.entries({ all: '全部类型', ...names })) filter.add(new Option(label, key));
  const count = element('small'); count.setAttribute('aria-live', 'polite');
  bar.append(search, filter, count);
  const list = element('section');
  const tip = element('small', editor.isReadonly ? '只读文档 · 点击行号定位原文。' : '点击行号定位原文。修改直接写入正文，关闭后可用 Ctrl+Z 撤销、Ctrl+S 保存。');
  box.append(tools, bar, list, tip);
  let review = scanCritic(view.state.doc);
  let limit = 150;
  function current() { return view.dom.isConnected && view.state.doc === review.doc; }
  // A preview selection has no focused editor for the native dialog to restore.
  // Return keyboard shortcuts to this document unless another dialog took over.
  box.addEventListener('close', () => {
    if (!jumpPreview && current() && !document.querySelector('dialog[open]')) editor.focus();
  });
  function renderTools() {
    tools.replaceChildren();
    tools.hidden = editor.isReadonly;
    if (editor.isReadonly) return;
    const selected = selectable(editor, range, 'comment');
    const cursor = range.start === range.end;
    const first = editor.lineOf(range.start), last = editor.lineOf(range.end);
    const help = selected ? `已选第 ${first === last ? first : `${first}–${last}`} 行` : jumpPreview ? '预览' : `光标在第 ${first} 行`;
    tools.append(element('strong', help));
    for (const kind of Object.keys(actions) as CriticKind[]) {
      const insert = !jumpPreview && cursor && kind === 'add';
      const available = insert || selectable(editor, range, kind);
      const action = button(`create-${kind}`, insert ? '在此新增' : actions[kind], () => {
        box.close();
        if (current()) createCritic(editor, kind, range);
        else showToast(stale, true);
      }, available ? '' : selectionHelp);
      action.disabled = !available;
      tools.append(action);
    }
    if (selected) {
      const excerpt = plain(review.doc.sliceString(range.start, Math.min(range.end, range.start + 180)));
      tools.append(element('small', `“${excerpt}${range.end - range.start > 180 ? '…' : ''}”`, 'md-critic-selection'));
    } else {
      tools.append(button('select', '去选文字', () => box.close()));
      tools.append(element('small', selectionHelp));
    }
  }
  function apply(item: CriticItem, index: number, action: 'edit' | 'remove' | 'removePair' | 'accept' | 'reject' | 'reply', text?: string, author?: string) {
    if (!current() || editor.isReadonly) return stale;
    if ((action === 'remove' || action === 'removePair') && replyInfo(review, item)?.children) return '请先处理这条留言下的回复。';
    const change = action === 'reply' ? replyTransaction(view.state, review, item, text ?? '', author)
      : criticTransaction(view.state, review, item, action, text, author);
    if (!change) return '无法修改该标记。请检查文字及相邻的 Markdown 格式。';
    view.dispatch(change);
    range = editor.selectionRange();
    review = scanCritic(view.state.doc);
    renderTools(); fill();
    queueMicrotask(() => {
      if (!box.open) return;
      const next = list.children[Math.min(index, list.childElementCount - 1)]?.querySelector<HTMLButtonElement>('[data-action=jump]');
      (next ?? search).focus({ preventScroll: true });
    });
  }
  function controls(item: CriticItem, index: number, paired?: CriticItem) {
    const group = element('div', '', 'md-critic-actions');
    const thread = replyInfo(review, item);
    const run = (action: 'accept' | 'reject' | 'remove' | 'removePair') => {
      const problem = apply(item, index, action);
      if (problem) { box.close(); showToast(problem, true); }
    };
    // A single-line field would silently drop line breaks in a multiline highlight.
    if (!item.note.includes('\n')) group.append(button('edit', '编辑', () => compose(item.kind, thread?.parent ? quote(thread.parent) : paired?.note || plain(item.before),
      (text, author) => apply(item, index, 'edit', text, author), item, thread?.isReply)));
    if (item.kind === 'comment') {
      const reply = button('reply', '回复', () => compose('comment', quote(item),
        (text, author) => apply(item, index, 'reply', text, author), undefined, true));
      if (thread?.blocked) { reply.disabled = true; reply.title = '无法确定消息编号，请先检查原文中的标记。'; }
      group.append(reply);
      function removal(action: 'remove' | 'removePair', label: string, hint: string) {
        const node = button(action, label, () => run(action), hint);
        if (thread?.children) { node.disabled = true; node.title = '请先处理这条留言下的回复。'; }
        group.append(node);
      }
      removal('remove', thread?.isReply ? '删除回复' : '删除批注', '仅删除这条留言，保留正文和高亮');
      if (paired) removal('removePair', '删除批注并取消高亮', '删除批注并取消前一处高亮，保留原文');
    } else if (item.kind === 'highlight') {
      group.append(button('remove', '取消高亮', () => run('remove'), '保留原文和相邻批注'));
    } else {
      group.append(button('accept', '接受', () => run('accept'), item.kind === 'delete' ? '删除原文' : '保留建议文字'),
        button('reject', '拒绝', () => run('reject'), item.kind === 'add' ? '移除新增文字' : '保留原文'));
    }
    return group;
  }
  function fill() {
    const query = search.value.toLowerCase().trim();
    const scroll = list.scrollTop;
    list.replaceChildren();
    let matches = 0;
    for (const [index, item] of review.items.entries()) {
      if (filter.value !== 'all' && filter.value !== item.kind) continue;
      const previous = review.items[index - 1];
      const paired = item.kind === 'comment' && previous?.kind === 'highlight' && previous.to === item.from ? previous : undefined;
      if (query && !`${plain(item.before)} ${plain(item.after)} ${item.note} ${paired?.note ?? ''}`.toLowerCase().includes(query)) continue;
      if (++matches > limit) continue;
      const row = element('article', '', 'md-critic-item'); row.dataset.kind = item.kind;
      const thread = replyInfo(review, item);
      const jump = button('jump', `${thread?.isReply ? '回复' : names[item.kind]} · L${item.line}`, () => {
        box.close();
        if (!current()) showToast(stale, true);
        else if (jumpPreview) jumpPreview(item);
        else editor.selectRange({ start: item.from, end: item.to });
      }, `跳到第 ${item.line} 行`);
      const body = describe(item);
      if (thread?.isReply) {
        row.dataset.reply = 'true';
        const context = thread.parent ? `回复 ${quote(thread.parent)}` : '未找到唯一的原留言';
        const target = element('small', context, 'md-critic-context md-critic-parent');
        target.title = context;
        body.prepend(target);
      }
      if (thread?.children) body.append(element('small', `${thread.children} 条直接回复`, 'md-critic-children'));
      if (paired) body.prepend(element('small', paired.note, 'md-critic-context'));
      row.append(jump, body);
      if (!editor.isReadonly) row.append(controls(item, matches - 1, paired));
      list.append(row);
    }
    count.textContent = `${matches} / ${review.items.length}`;
    if (!matches) {
      const empty = element('div', '', 'md-critic-empty');
      empty.append(element('strong', review.items.length ? '没有匹配项' : '暂无行内审阅'));
      empty.append(element('small', review.items.length ? '试试其他关键词或切换类型。' : '选中普通文字即可添加批注。代码、嵌套和已划去的记录会跳过。'));
      list.append(empty);
    }
    if (matches > limit) list.append(button('more', '显示更多', () => { limit += 150; fill(); }));
    list.scrollTop = scroll;
  }
  search.oninput = filter.onchange = () => { limit = 150; list.scrollTop = 0; fill(); };
  renderTools(); fill(); box.showModal(); search.focus();
}
