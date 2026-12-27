import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkSpace, deleteSnapshots, limits, listSnapshots, measure, readSnapshots, saveSnapshot, usage,
} from '../src/features/history/store.ts';

test('快照按 UTF-8 字节计费，空稿、中文、换行与代理对均不丢失', () => {
  assert.equal(measure(''), 0);
  assert.equal(measure('稿😀\r\n'), 9);
  assert.equal(measure('a'.repeat(limits.single)), 2 * 1024 * 1024);
  assert.throws(() => measure('a'.repeat(limits.single + 1)), /2 MiB/);
  assert.throws(() => measure('中'.repeat(700000)), /2 MiB/);
});

test('对比行数边界兼容 CR、LF 与 CRLF，末尾空行也计入', () => {
  for (const newline of ['\r', '\n', '\r\n']) {
    assert.doesNotThrow(() => measure(newline.repeat(119999)));
    assert.throws(() => measure(newline.repeat(120000)), /12 万行/);
  }
});

test('达到数量或空间上限时拒绝追加，保留全部已有快照', () => {
  const versions = Array.from({ length: 20 }, () => ({ bytes: 0 }));
  assert.doesNotThrow(() => checkSpace(versions.slice(1), 0));
  assert.throws(() => checkSpace(versions, 0), /20 份/);
  assert.equal(versions.length, 20);
  const full = Array.from({ length: 4 }, () => ({ bytes: limits.single }));
  assert.equal(usage(full), 8 * 1024 * 1024);
  assert.doesNotThrow(() => checkSpace(full.slice(1), limits.single));
  assert.throws(() => checkSpace(full, 1), /8 MiB/);
  assert.equal(usage(full), limits.total);
});

test('超限名称及正文在打开本机存储之前拒绝', async () => {
  await assert.rejects(saveSnapshot('x', '稿', '名'.repeat(limits.name + 1)), /名称/);
  await assert.rejects(saveSnapshot('x', '中'.repeat(limits.single), '测试'), /2 MiB/);
});

// Node has no IndexedDB. Exercise the store's request keys and ordering without a browser.
function memoryDatabase() {
  const entries = new Map(), texts = new Map();
  function request(result) {
    const handle = { result };
    queueMicrotask(() => handle.onsuccess());
    return handle;
  }
  function objectStore(name) {
    const store = name === 'entries' ? entries : texts;
    return {
      add(value, key = [value.path, value.id]) { store.set(JSON.stringify(key), value); },
      get(key) { return request(store.get(JSON.stringify(key))); },
      delete(key) { store.delete(JSON.stringify(key)); },
      index(field) {
        return { getAll: path => request([...store.values()].filter(row => row[field] === path)) };
      },
    };
  }
  return {
    open: () => request({
      close() {},
      transaction() {
        const tx = { objectStore, abort() { clearImmediate(handle); tx.onabort(); } };
        const handle = setImmediate(() => tx.oncomplete());
        return tx;
      },
    }),
  };
}

test('同名文档按路径隔离，列表不读全文，按选择顺序取稿，删除只处理用户确认的版本', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: memoryDatabase() });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'indexedDB', original);
    else delete globalThis.indexedDB;
  });
  const a = 'D:\\甲\\说明.md', b = 'D:\\乙\\说明.md';
  assert.deepEqual(await listSnapshots(a), []);
  const [first] = await saveSnapshot(a, '中文\r\n😀', '  初稿  ');
  const [second] = await saveSnapshot(a, '', '  ');
  const [other] = await saveSnapshot(b, '独立', '初稿');
  assert.equal(first.name, '初稿');
  assert.match(second.name, /^快照 /);
  const visible = await listSnapshots(a);
  assert.equal(visible.length, 2);
  assert.ok(visible.every(row => !('text' in row)));
  assert.deepEqual(await readSnapshots(a, [second.id, first.id]), ['', '中文\r\n😀']);
  await assert.rejects(readSnapshots(b, [first.id]), /无法读取/);
  await deleteSnapshots(a, [other.id, first.id]);
  await assert.rejects(readSnapshots(a, [first.id]), /无法读取/);
  assert.deepEqual(await listSnapshots(a), [second]);
  const [later] = await saveSnapshot(a, '后来新增', '第三份');
  assert.deepEqual(await deleteSnapshots(a, visible.map(row => row.id)), [later]);
  assert.deepEqual(await readSnapshots(b, [other.id]), ['独立']);
});
