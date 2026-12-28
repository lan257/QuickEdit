import { invoke } from '@tauri-apps/api/core';
import type { TextDocument } from '../core/types';
import type { Context } from './context';
import { compareLines } from '../features/compare/diff.ts';
import { checkSpace, limits, listSnapshots, measure, readSnapshots, saveSnapshot, usage } from '../features/history/store.ts';

type Args = Record<string, unknown>;

function required(args: Args, key: string) {
  const value = args[key];
  if (typeof value !== 'string' || !value.trim() || value.length > 128) throw new Error(`${key} 无效。`);
  return value;
}

function offset(cursor: unknown, length: number) {
  if (cursor === undefined) return 0;
  if (typeof cursor !== 'string' || !/^(0|[1-9]\d*)$/.test(cursor) || Number(cursor) > length) {
    throw new Error('cursor 无效，请从第一页重新读取。');
  }
  return Number(cursor);
}

function page(text: string, cursor: unknown) {
  const start = offset(cursor, text.length);
  if (start && /[\uDC00-\uDFFF]/.test(text.charAt(start))) throw new Error('cursor 无效。');
  let end = Math.min(start + 4000, text.length);
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
  return { text: text.slice(start, end), cursor: end < text.length ? String(end) : undefined };
}

// Keep the application's line alignment and expose changed lines only, with 1-based numbers.
export function changes(before: string, after: string) {
  const { rows, left, right, approximate, added, removed, modified } = compareLines(before, after);
  const lines: string[] = [];
  for (const row of rows) {
    if (row.group < 0) continue;
    if (row.left !== null) lines.push(`-${row.left + 1} ${left[row.left]}`);
    if (row.right !== null) lines.push(`+${row.right + 1} ${right[row.right]}`);
  }
  return { added, removed, modified, approximate, text: lines.join('\n'), lineEndingOnly: !lines.length && before !== after };
}

export async function snapshot(args: Args, ctx: Context) {
  const { path, text, revision } = ctx;
  const { action, cursor } = args;
  if (action === 'list') {
    const rows = await listSnapshots(path);
    const start = offset(cursor, rows.length);
    return {
      revision, remainingBytes: limits.total - usage(rows), remainingCount: limits.count - rows.length,
      items: rows.slice(start, start + 10).map(({ id, name, time, bytes }) => ({ snapshotId: id, name, time, bytes })),
      cursor: start + 10 < rows.length ? String(start + 10) : undefined,
    };
  }
  if (action === 'create') {
    if (args.name !== undefined && typeof args.name !== 'string') throw new Error('name 必须为字符串。');
    await ctx.check();
    const [created] = await saveSnapshot(path, text, args.name ?? '');
    return { snapshotId: created.id, name: created.name, revision };
  }
  if (action !== 'read' && action !== 'diff' && action !== 'request_restore') throw new Error('未知快照操作。');
  const id = required(args, 'snapshotId');
  if (action === 'request_restore' && args.revision !== revision) throw new Error('文档版本已变化，请重新对比。');
  const ids = [id];
  if (action === 'diff' && args.otherSnapshotId !== undefined) ids.push(required(args, 'otherSnapshotId'));
  const [saved, other] = await readSnapshots(path, ids);
  if (action === 'read') return { snapshotId: id, ...page(saved, cursor) };
  if (action === 'diff') {
    const { text: delta, ...summary } = changes(saved, other ?? text);
    return { revision, ...summary, ...page(delta, cursor) };
  }
  if (text === saved) return { status: 'unchanged', snapshotId: id };
  const rows = await listSnapshots(path);
  const row = rows.find(entry => entry.id === id);
  if (!row) throw new Error('快照已被移除。');
  checkSpace(rows, measure(text));
  await ctx.check();
  const [current] = await readSnapshots(path, [id]);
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
  return { status: 'restored', snapshotId: id, backupSnapshotId: backup.id };
}
