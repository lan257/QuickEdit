import type { Snapshot } from './store.ts';

const marker = 'quickedit.manual-snapshots.exported.v1';
type Importer = (path: string, rows: (Omit<Snapshot, 'path'> & { text: string })[]) => Promise<void>;

function openLegacy(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('quickedit.manual-snapshots', 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      // New profile: keep this empty database compatible with older builds.
      const db = request.result;
      db.createObjectStore('entries', { keyPath: ['path', 'id'] }).createIndex('path', 'path');
      db.createObjectStore('texts');
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('旧快照库被占用，请关闭其他 QuickEdit 窗口后重试。'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => blocked ? request.result.close() : resolve(request.result);
  });
}

function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function importLegacy(save: Importer) {
  if (typeof indexedDB === 'undefined' || localStorage.getItem(marker) === '1') return;
  const db = await openLegacy();
  try {
    // Load only the metadata in bulk, then at most one document's text.
    const rows: Snapshot[] = await read(db.transaction('entries', 'readonly').objectStore('entries').getAll());
    const documents = new Map<string, Snapshot[]>();
    for (const row of rows) {
      const group = documents.get(row.path) ?? [];
      group.push(row);
      documents.set(row.path, group);
    }
    for (const [path, group] of documents) {
      const texts = db.transaction('texts', 'readonly').objectStore('texts');
      await save(path, await Promise.all(group.map(async ({ id, name, bytes, time }) => {
        const text = await read(texts.get([path, id]));
        if (typeof text !== 'string') throw new Error(`旧快照「${name}」缺少正文，源库已保留。`);
        return { id, name, bytes, time, text };
      })));
    }
    localStorage.setItem(marker, '1');
  } finally {
    db.close();
  }
}
