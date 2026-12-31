import { invoke } from '@tauri-apps/api/core';
import { importLegacy } from './legacy.ts';

const MIB = 1024 * 1024;
export const limits = { count: 20, total: 8 * MIB, single: 2 * MIB, lines: 120_000, name: 64 } as const;

export type Snapshot = { id: string; path: string; name: string; time: number; bytes: number };

export function measure(text: string): number {
  const bytes = text.length > limits.single ? Infinity : new TextEncoder().encode(text).length;
  if (bytes > limits.single) throw new RangeError('当前稿超过 2 MiB，无法保存快照。');
  let lines = 1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\r' && text[i + 1] === '\n') i++;
    if ((text[i] === '\r' || text[i] === '\n') && ++lines > limits.lines) {
      throw new RangeError('当前稿超过 12 万行，无法保存快照。');
    }
  }
  return bytes;
}

export function usage(rows: Pick<Snapshot, 'bytes'>[]): number {
  return rows.reduce((sum, row) => sum + row.bytes, 0);
}

export function checkSpace(rows: Pick<Snapshot, 'bytes'>[], bytes: number): void {
  if (rows.length >= limits.count) throw new RangeError('此文档已有 20 份快照，请先删除不再需要的快照。');
  if (usage(rows) + bytes > limits.total) throw new RangeError('保存后将超过此文档的 8 MiB 限额，请先删除部分快照。');
}

type Entry = Omit<Snapshot, 'path'> & { text: string };
type Archive = { version: 1; path: string; entries: Entry[]; imported?: string[] };

function normalize(path: string): string {
  return path.replace(/\\/g, '/').toLowerCase();
}

async function fileKey(path: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalize(path)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function validate(archive: Archive, path: string) {
  const ids = new Set<string>();
  if (archive?.version !== 1 || archive.path !== normalize(path) || !Array.isArray(archive.entries) ||
      (archive.imported !== undefined && (!Array.isArray(archive.imported) || archive.imported.some(id => typeof id !== 'string')))) {
    throw new Error('快照库格式或文档路径不匹配，未覆盖原文件。');
  }
  for (const entry of archive.entries) {
    if (typeof entry?.id !== 'string' || !entry.id || ids.has(entry.id) || !Number.isSafeInteger(entry.time) ||
        typeof entry.name !== 'string' || typeof entry.text !== 'string' || measure(entry.text) !== entry.bytes) {
      throw new Error('快照内容不完整，未覆盖原文件。');
    }
    ids.add(entry.id);
  }
}

// The GUI and the stdio script can read concurrently. Only the conditional
// replacement needs a cross-process lock. Retry against the winning version.
async function access(path: string, change?: (archive: Archive) => void): Promise<Entry[]> {
  const key = await fileKey(path);
  for (let attempt = 0; attempt < 10; attempt++) {
    const expected = await invoke<string | null>('history_read', { key });
    const archive: Archive = expected === null ? { version: 1, path: normalize(path), entries: [] } : JSON.parse(expected);
    validate(archive, path);
    if (!change) return archive.entries;
    change(archive);
    const raw = JSON.stringify(archive);
    if (raw === expected || await invoke<boolean>('history_write', { key, expected, raw })) return archive.entries;
  }
  throw new Error('快照库正在被其他程序修改，请重试。');
}

let migrating: Promise<void> | undefined;

export function migrateSnapshots(): Promise<void> {
  return migrating ??= importLegacy(async (path, rows) => {
    await access(path, archive => {
      // Commit the imported IDs with the data. On interruption a deleted
      // snapshot must stay deleted even if the global marker wasn't written.
      const imported = new Set(archive.imported);
      for (const row of rows) {
        if (imported.has(row.id)) continue;
        archive.entries.push(row);
        imported.add(row.id);
      }
      archive.imported = [...imported];
      archive.entries.sort((a, b) => b.time - a.time);
      validate(archive, path);
    });
  }).finally(() => { migrating = undefined; });
}

function metadata(path: string, entries: Entry[]): Snapshot[] {
  return entries.map(({ id, name, time, bytes }) => ({ path, id, name, time, bytes }));
}

export async function listSnapshots(path: string) {
  await migrating;
  return metadata(path, await access(path)).sort((a, b) => b.time - a.time);
}

export async function saveSnapshot(path: string, text: string, name: string): Promise<Snapshot[]> {
  const bytes = measure(text);
  const time = Date.now();
  const title = name.trim() || `快照 ${new Date(time).toLocaleString('zh-CN', { hour12: false })}`;
  if (title.length > limits.name) throw new RangeError('快照名称过长，请缩短名称。');
  const entry = { id: crypto.randomUUID(), name: title, time, bytes, text };
  await migrating;
  return metadata(path, await access(path, archive => {
    checkSpace(archive.entries, bytes);
    archive.entries.unshift(entry);
  }));
}

export async function deleteSnapshots(path: string, ids: string[]) {
  const confirmed = new Set(ids);
  await migrating;
  return metadata(path, await access(path, archive => {
    archive.entries = archive.entries.filter(row => !confirmed.has(row.id));
  }));
}

export async function readSnapshots(path: string, ids: string[]) {
  await migrating;
  const entries = await access(path);
  return ids.map(id => {
    const row = entries.find(entry => entry.id === id);
    if (!row) throw new Error('快照已被移除或无法读取，请重新打开快照窗口。');
    return row.text;
  });
}
