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

export function usage(rows: Snapshot[]): number {
  return rows.reduce((sum, row) => sum + row.bytes, 0);
}

export function checkSpace(rows: Snapshot[], bytes: number): void {
  if (rows.length >= limits.count) throw new RangeError('此文档已有 20 份快照，请先删除不再需要的快照。');
  if (usage(rows) + bytes > limits.total) throw new RangeError('保存后将超过此文档的 8 MiB 限额，请先删除部分快照。');
}

// Keep the list small. Read the full text only for the versions being compared.
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('quickedit.manual-snapshots', 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('entries', { keyPath: ['path', 'id'] }).createIndex('path', 'path');
      db.createObjectStore('texts');
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('快照库被占用，请关闭其他 QuickEdit 窗口后重试。'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
}

async function transact<T>(mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(['entries', 'texts'], mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('快照操作已取消。'));
    });
    try {
      const [result] = await Promise.all([work(tx), done]);
      return result;
    } catch (error) {
      try { tx.abort(); } catch { /* Already aborted by IndexedDB. */ }
      throw error;
    }
  } finally {
    db.close();
  }
}

function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function list(tx: IDBTransaction, path: string): Promise<Snapshot[]> {
  const rows: Snapshot[] = await read(tx.objectStore('entries').index('path').getAll(path));
  return rows.sort((a, b) => b.time - a.time);
}

export function listSnapshots(path: string) {
  return transact('readonly', tx => list(tx, path));
}

export async function saveSnapshot(path: string, text: string, name: string): Promise<Snapshot[]> {
  const bytes = measure(text);
  const time = Date.now();
  const title = name.trim() || `快照 ${new Date(time).toLocaleString('zh-CN', { hour12: false })}`;
  if (title.length > limits.name) throw new RangeError('快照名称过长，请缩短名称。');
  const entry: Snapshot = { path, id: crypto.randomUUID(), name: title, time, bytes };
  return transact('readwrite', async tx => {
    // Concurrent windows must check the quota and write in the same transaction.
    const rows = await list(tx, path);
    checkSpace(rows, bytes);
    tx.objectStore('entries').add(entry);
    tx.objectStore('texts').add(text, [path, entry.id]);
    return [entry, ...rows];
  });
}

export function deleteSnapshots(path: string, ids: string[]) {
  return transact('readwrite', async tx => {
    // Remove only the versions the user confirmed, including for “clear”.
    for (const id of ids) {
      tx.objectStore('entries').delete([path, id]);
      tx.objectStore('texts').delete([path, id]);
    }
    return list(tx, path);
  });
}

export function readSnapshots(path: string, ids: string[]) {
  return transact('readonly', tx => Promise.all(ids.map(async id => {
    const text: unknown = await read(tx.objectStore('texts').get([path, id]));
    if (typeof text !== 'string') throw new Error('快照已被移除或无法读取，请重新打开快照窗口。');
    return text;
  })));
}
