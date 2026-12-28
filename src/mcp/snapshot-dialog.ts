import { invoke } from '@tauri-apps/api/core';
import type { TextDocument } from '../core/types';
import { readSnapshots, saveSnapshot, type Snapshot } from '../features/history/store.ts';
import type { Context } from './context';
import type { changes } from './snapshot';

async function restore(ctx: Context, row: Snapshot, saved: string) {
  const { path, text } = ctx;
  await ctx.check();
  const [current] = await readSnapshots(path, [row.id]);
  if (current !== saved) throw new Error('快照内容发生变化，已停止恢复。');
  const disk = await invoke<TextDocument>('read_text_file', { path });
  if (disk.content !== text) throw new Error('文件已变化，请重新对比。');
  const [backup] = await saveSnapshot(path, text, 'MCP · 恢复前保护快照');
  await ctx.check();
  await invoke('save_text_file', {
    path, content: saved, encoding: disk.encoding,
    expectedSize: disk.size, expectedModifiedTime: disk.modifiedTime,
  });
  window.dispatchEvent(new CustomEvent('qe-mcp-restored', { detail: path }));
  return { status: 'restored', snapshotId: row.id, backupSnapshotId: backup.id };
}

export async function confirmRestore(ctx: Context, row: Snapshot, saved: string, diff: ReturnType<typeof changes>) {
  if (document.querySelector('dialog[open], .overlay:not(.hidden)')) throw new Error('请先关闭 QuickEdit 中的其他对话框。');
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', 'MCP 快照恢复确认');
  dialog.style.cssText = 'width:min(760px,85vw);padding:20px;border:1px solid #8886;border-radius:12px;color:var(--text, CanvasText);background:var(--panel, Canvas);';
  dialog.innerHTML = `<strong>外部 Agent 请求恢复快照</strong>
    <p style="overflow-wrap:anywhere"><bdi></bdi><br><bdi></bdi></p>
    <div></div><pre tabindex="0" style="height:36vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;background:#8881;padding:10px"></pre>
    <p>将先保存保护快照，再覆盖磁盘正文。批注不会回滚。40 秒内未确认将自动取消。</p>
    <footer style="display:flex;justify-content:flex-end;gap:12px">
      <button type="button" autofocus>取消</button>
      <button type="button" style="background:#a8362b;color:white;padding:6px 14px;border-radius:5px">确认覆盖正文</button>
    </footer>`;
  const labels = dialog.querySelectorAll('bdi');
  labels[0].textContent = ctx.path;
  labels[1].textContent = `${row.name} · ${new Date(row.time).toLocaleString()} · ${row.id}`;
  dialog.querySelector('div')!.textContent = `− 当前稿 / + 快照　新增 ${diff.added} 行，删除 ${diff.removed} 行，修改 ${diff.modified} 行。忽略换行符格式${diff.approximate ? '，重复行近似对齐' : ''}`;
  dialog.querySelector('pre')!.textContent = diff.lineEndingOnly ? '仅换行符格式不同。' : diff.text;
  dialog.onkeydown = e => e.stopPropagation();
  const buttons = dialog.querySelectorAll('button');
  document.body.append(dialog);
  try {
    dialog.showModal();
    const approved = await new Promise<boolean>(resolve => {
      const timeout = window.setTimeout(() => resolve(false), 40_000);
      function decide(answer: boolean) {
        window.clearTimeout(timeout);
        resolve(answer);
      }
      dialog.oncancel = event => { event.preventDefault(); decide(false); };
      dialog.onclose = () => decide(false);
      buttons[0].onclick = () => decide(false);
      buttons[1].onclick = () => decide(true);
    });
    if (!approved) return { status: 'cancelled' };
    // Keep the editor inert until the checked write has finished.
    buttons.forEach(button => { button.disabled = true; });
    buttons[1].textContent = '正在恢复…';
    return await restore(ctx, row, saved);
  } finally {
    dialog.close();
    dialog.remove();
  }
}
