import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkSpace, deleteSnapshots, limits, listSnapshots, measure, migrateSnapshots, readSnapshots, saveSnapshot, usage,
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

function define(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
}

function diskStore(t) {
  const files = new Map();
  const api = { async invoke(command, { key, expected, raw }) {
    assert.match(key, /^[0-9a-f]{64}$/);
    const current = files.get(key) ?? null;
    if (command === 'history_read') return current;
    assert.equal(command, 'history_write');
    if (current !== expected) return false;
    files.set(key, raw);
    return true;
  } };
  define(t, 'window', { __TAURI_INTERNALS__: api });
  return { files, api };
}

test('同名文档按路径隔离，列表不返回全文，按选择顺序取稿，删除只处理用户确认的版本', async t => {
  diskStore(t);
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

test('脚本与应用写入同一路径时重新核对可用额度和待删除的编号', async t => {
  const { files, api } = diskStore(t);
  const path = 'C:\\青\\Plan.md', alias = 'c:/青/plan.MD';
  const [old] = await saveSnapshot(path, '稿', '旧');
  assert.deepEqual(await readSnapshots(alias, [old.id]), ['稿']);
  assert.equal(files.size, 1);
  const invoke = api.invoke;
  function concurrentWrite() {
    api.invoke = async (command, args) => {
      if (command === 'history_write') {
        api.invoke = invoke;
        await saveSnapshot(alias, '并发', '另一个进程');
      }
      return invoke(command, args);
    };
  }
  concurrentWrite();
  const rows = await deleteSnapshots(path, [old.id]);
  assert.deepEqual(rows.map(row => row.name), ['另一个进程']);
  for (let i = 1; i < limits.count - 1; i++) await saveSnapshot(path, '稿', String(i));
  concurrentWrite();
  await assert.rejects(saveSnapshot(path, '稿', '多写'), /20 份/);
  assert.equal((await listSnapshots(path)).length, limits.count);
});

test('保留损坏或不兼容的现有快照文件', async t => {
  const { files } = diskStore(t);
  const path = 'D:/test.md';
  await saveSnapshot(path, '稿', '稿');
  const [[key, data]] = files;
  const saved = JSON.parse(data);
  for (const damaged of ['{', { ...saved, version: 9 }, { ...saved, path: 'd:/wrong.md' },
    { ...saved, entries: [{ ...saved.entries[0], bytes: 0 }] }]) {
    const raw = typeof damaged === 'string' ? damaged : JSON.stringify(damaged);
    files.set(key, raw);
    await assert.rejects(saveSnapshot(path, '新稿', '新稿'));
    assert.equal(files.get(key), raw);
  }
});

test('旧库只读迁移，失败重试保留新写入，用户已删除的项目不再导入', async t => {
  diskStore(t);
  const a = 'C:\\甲.md', b = 'D:\\乙.md';
  const rows = [
    { path: a, id: '1', name: '旧', time: 100, bytes: 3 },
    { path: a, id: '2', name: '新', time: 200, bytes: 0 },
    { path: b, id: '3', name: '另一个', time: 300, bytes: 4 },
  ];
  const texts = new Map([['1', '稿'], ['2', '']]);
  const flags = new Map();
  let opens = 0, closes = 0;
  function request(result) {
    const handle = { result };
    queueMicrotask(() => handle.onsuccess());
    return handle;
  }
  define(t, 'indexedDB', {
    open(name, version) {
      opens++;
      assert.equal(name, 'quickedit.manual-snapshots');
      assert.equal(version, 1);
      return request({
        close() { closes++; },
        transaction(store, mode) {
          assert.equal(mode, 'readonly');
          return { objectStore() {
            if (store === 'entries') return { getAll: () => request(rows) };
            assert.equal(store, 'texts');
            return { get: ([, id]) => request(texts.get(id)) };
          } };
        },
      });
    },
  });
  define(t, 'localStorage', { getItem: key => flags.get(key), setItem: (key, value) => flags.set(key, value) });
  const [newRow] = await saveSnapshot('c:/甲.MD', '最新', 'MCP');
  await assert.rejects(migrateSnapshots(), /缺少正文/);
  assert.equal(flags.size, 0);
  assert.deepEqual((await listSnapshots(a)).map(row => row.id), [newRow.id, '2', '1']);
  await deleteSnapshots(a, ['1']);
  texts.set('3', '😀');
  const pending = migrateSnapshots();
  assert.equal(migrateSnapshots(), pending);
  assert.deepEqual(await readSnapshots(b, ['3']), ['😀']);
  await pending;
  await migrateSnapshots();
  assert.equal(opens, 2);
  assert.equal(closes, 2);
  assert.deepEqual((await listSnapshots(a)).map(row => row.id), [newRow.id, '2']);
  assert.deepEqual(await readSnapshots(a, [newRow.id, '2']), ['最新', '']);
  assert.deepEqual(await readSnapshots(b, ['3']), ['😀']);
  assert.equal(texts.get('1'), '稿');
});
