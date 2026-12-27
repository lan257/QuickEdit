import { invoke } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { isolateHistory } from '@codemirror/commands';
import type { TextEditor } from '../../editor/text-editor';
import type { MenuItem } from '../../core/types';
import { hasTauriRuntime } from '../../core/format';
import { showToast } from '../../ui/toast';
import { asTable, clipboardTable, inCodeOrTable, tableTransaction, tableTsv, type TableDraft, MAX_COLS, MAX_ROWS } from './table-model';
import { imageReference, linkMarkup, webUrl } from './targets';

export function readTable(data: DataTransfer): TableDraft | null {
  const html = data.getData('text/html');
  if (!/<table[\s>]/i.test(html)) return clipboardTable(data.getData('text/plain'));
  if (html.length > 4 * 1024 * 1024) throw new Error('剪贴板表格过大，请分批粘贴');
  // Templates keep clipboard markup inert, including scripts and third-party images.
  const template = document.createElement('template');
  template.innerHTML = html;
  const root = template.content;
  root.querySelectorAll('script,style,head,noscript').forEach(e => e.remove());
  const tables = root.querySelectorAll('table');
  if (tables.length !== 1) return null;
  const table = tables[0];
  table.remove();
  if (root.textContent?.trim()) return null;
  if (table.rows.length > MAX_ROWS + 1) throw new Error('表格超过 100 数据行，请分批粘贴');
  const cells: string[][] = [];
  for (const row of Array.from(table.rows)) {
    const y = row.rowIndex;
    const line = cells[y] ??= [];
    let x = 0;
    for (const cell of Array.from(row.cells)) {
      while (line[x] !== undefined) x++;
      const end = Math.min(table.rows.length, y + (cell.rowSpan || table.rows.length));
      if (x + cell.colSpan > MAX_COLS) throw new Error('表格超过 24 列，请分批粘贴');
      for (let i = y; i < end; i++) {
        const covered = cells[i] ??= [];
        for (let j = x; j < x + cell.colSpan; j++) covered[j] = '';
      }
      cell.querySelectorAll('br').forEach(br => br.replaceWith(' '));
      line[x] = (cell.textContent ?? '').replace(/[\t\r\n]+/g,' ').trim();
    }
  }
  if (!cells.length || cells.every(row => row.length <= 1) && cells.length === 1) return null;
  return asTable(cells);
}

export function replaceSelection(editor: TextEditor, insert: string) {
  const { view } = editor;
  const { from, to } = view.state.selection.main;
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length },
    scrollIntoView: true, annotations: isolateHistory.of('full') });
  editor.focus();
}

async function pastePictures(files: File[], editor: TextEditor, path: string, valid: () => boolean) {
  const refs: string[] = [];
  try {
    if (!hasTauriRuntime()) throw new Error('请在桌面版中粘贴图片');
    if (files.length > 16 || files.some(f => f.size > 32 * 1024 * 1024)) throw new Error('最多一次粘贴 16 张图片，单张不超过 32 MiB');
    for (const file of files) {
      const bytes = await new Blob([path, '\0', file]).arrayBuffer();
      if (!valid()) throw new Error('文档或选区已变化，请重新粘贴');
      const name = await invoke<string>('paste_markdown_image', bytes);
      refs.push(imageReference(path, name));
    }
    if (!valid()) throw new Error('文档或选区已变化，已保存的图片保留在 .assets 目录');
    replaceSelection(editor, refs.join('\n\n'));
    showToast(`已插入 ${refs.length} 张图片，文件保存在文档旁的 .assets 目录`);
  } catch (e) { showToast(String(e), true); }
}

export function pasteMarkdown(event: ClipboardEvent, editor: TextEditor, path: string, current: () => boolean) {
  const { contentDOM, state } = editor.view;
  const data = event.clipboardData;
  if (!data || event.defaultPrevented || !contentDOM.contains(event.target as Node) || editor.isReadonly || state.readOnly || state.selection.ranges.length !== 1) return;
  const { from, to } = state.selection.main;
  const text = data.getData('text/plain');
  const files = Array.from(data.files).filter(file => file.type.startsWith('image/'));
  const url = from !== to && !/\s/.test(text.trim()) && webUrl(text.trim());
  const stop = () => { event.preventDefault(); event.stopPropagation(); };
  try {
    if (!url && !files.length && !text.includes('\t') && !/<table[\s>]/i.test(data.getData('text/html'))) return;
    if (inCodeOrTable(state)) return;
    const grid = readTable(data);
    if (grid) {
      stop();
      editor.view.dispatch(tableTransaction(state.doc, { ...grid, from, to }));
    } else if (files.length && (!text.trim() || /^https?:\/\/\S+$/i.test(text.trim()))) {
      stop();
      void pastePictures(files, editor, path, () => current() && state.doc === editor.view.state.doc && state.selection.eq(editor.view.state.selection));
    } else if (url && state.doc.lineAt(from).number === state.doc.lineAt(to).number) {
      stop();
      replaceSelection(editor, linkMarkup(path, state.sliceDoc(from, to), text));
    }
  } catch (e) { stop(); showToast(e instanceof Error ? e.message : String(e), true); }
}

async function plain(text: string) {
  if (hasTauriRuntime()) await writeText(text);
  else await navigator.clipboard.writeText(text);
}

export async function copyPicture(img: HTMLImageElement) {
  try {
    const canvas = document.createElement('canvas');
    if (!img.naturalWidth || img.naturalWidth * img.naturalHeight > 32_000_000) throw new Error('图片过大或未加载');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d')!.drawImage(img, 0, 0);
    const png = new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(), 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    showToast('已复制图片');
  } catch { showToast('无法复制图片，请检查图片大小、跨域限制和剪贴板权限', true); }
}

export async function copyGrid(grid: TableDraft) {
  try {
    const text = tableTsv(grid);
    const table = document.createElement('table');
    for (let y = 0; y <= grid.rows; y++) {
      const row = table.insertRow();
      for (let x = 0; x < grid.cols; x++) {
        const cell = row.insertCell();
        const val = grid.cells[y]?.[x] ?? '';
        cell.textContent = /^[=+@\t\r]|^-(?!\d+(?:\.\d+)?$)/.test(val) ? "'" + val : val;
      }
    }
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': new Blob([table.outerHTML], { type: 'text/html' }) })]);
    } catch { await plain(text); }
    showToast('已复制表格，可粘贴到电子表格或 Markdown');
  } catch { showToast('无法复制表格', true); }
}

export function previewMenu(target: Element, source: string): MenuItem[] {
  const items: MenuItem[] = [];
  const img = target.closest<HTMLImageElement>('img.md-zoomable');
  if (img) items.push({ label: '复制图片', action: () => void copyPicture(img) });
  const table = target.closest('table');
  if (table) {
    const start = Number(table.dataset.sourceLine), end = Number(table.dataset.sourceEnd);
    items.push({ label: table.hasAttribute('data-page') ? '复制当前页 · Excel' : '复制表格 · Excel', action: () => {
      const rows = Array.from(table.rows, row => Array.from(row.cells, cell => cell.innerText));
      void copyGrid({ cells: rows, rows: rows.length - 1, cols: rows[0].length, editing: false, from: 0, to: 0, align: [] });
    } }, { label: '复制表格 · Markdown', action: () => void plain(source.split(/\r?\n/).slice(start,end).join('\n'))
      .then(() => showToast('已复制 Markdown 表格'), () => showToast('复制失败', true)) });
  }
  return items;
}
