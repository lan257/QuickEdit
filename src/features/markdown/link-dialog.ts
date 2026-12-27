import { open } from '@tauri-apps/plugin-dialog';
import type { TextEditor } from '../../editor/text-editor';
import { replaceSelection } from './clipboard';
import { fileDestination, linkMarkup, webUrl } from './targets';
import './link-dialog.css';

export function openLink(editor: TextEditor, path: string, current: () => boolean) {
  const { state } = editor.view;
  const { from, to } = state.selection.main;
  const selection = state.sliceDoc(from, to).trim();
  const dialog = document.createElement('dialog');
  dialog.className = 'md-table-dialog md-link-dialog';
  dialog.setAttribute('aria-labelledby', 'md-link-caption');
  dialog.innerHTML = `<form>
    <header><strong id="md-link-caption">插入链接</strong><button type="button" aria-label="关闭">×</button></header>
    <label>显示文字<input name="label" placeholder="留空时使用地址或文件名"></label>
    <label>链接地址<span><input name="url" placeholder="https://、相对路径或 #标题" required><button type="button" data-action="browse">选文件…</button></span></label>
    <label class="md-link-option"><input type="checkbox" name="image">作为图片插入</label>
    <div class="md-table-status" role="status">网络图片需要在预览中点击加载。</div>
    <footer><button type="button" data-action="cancel">取消</button><button data-action="apply">插入</button></footer>
  </form>`;
  const [label, url, image] = dialog.querySelectorAll('input');
  const [close, browse, cancel] = dialog.querySelectorAll('button');
  const status = dialog.querySelector<HTMLElement>('[role=status]')!;
  const warn = (error: unknown) => {
    status.classList.add('warning');
    status.textContent = error instanceof Error ? error.message : String(error);
  };
  if (webUrl(selection)) url.value = selection;
  else label.value = selection;
  browse.onclick = async () => {
    try {
      const file = await open({ title: '选择链接目标' });
      if (file && typeof file === 'string') {
        url.value = fileDestination(path, file);
        if (!label.value) label.value = file.split(/[\\/]/).pop()!;
      }
    } catch (error) { warn(error); }
  };
  dialog.querySelector('form')!.onsubmit = event => {
    event.preventDefault();
    try {
      if (!current() || state.doc !== editor.view.state.doc || !state.selection.eq(editor.view.state.selection)) throw new Error('文档或选区已变化，请重新插入');
      const text = linkMarkup(path, label.value, url.value, image.checked);
      dialog.close();
      replaceSelection(editor, text);
    } catch (error) { warn(error); }
  };
  close.onclick = cancel.onclick = () => dialog.close();
  dialog.onclose = () => { dialog.remove(); if (current()) editor.focus(); };
  document.body.append(dialog);
  dialog.showModal();
  (url.value ? label : url).focus();
}
