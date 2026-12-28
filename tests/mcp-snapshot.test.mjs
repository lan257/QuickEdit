import assert from 'node:assert/strict';
import test from 'node:test';
import { snapshot } from '../src/mcp/snapshot.ts';

const ctx = { path: 'D:\\test\\稿.md', revision: 'rev', text: '当前稿', async check() {} };

// No modal or browser document is needed to restore a snapshot.
function fixture(t) {
  const entries = new Map(), texts = new Map(), writes = [];
  function request(result) {
    const handle = { result };
    queueMicrotask(() => handle.onsuccess());
    return handle;
  }
  function transaction() {
    const tx = {
      abort() { clearImmediate(done); tx.onabort(); },
      objectStore(name) {
        const store = name === 'entries' ? entries : texts;
        return {
          index: () => ({ getAll: path => request([...entries.values()].filter(entry => entry.path === path)) }),
          get: key => request(store.get(JSON.stringify(key))),
          add(value, key = [value.path, value.id]) { store.set(JSON.stringify(key), value); },
        };
      },
    };
    const done = setImmediate(() => tx.oncomplete());
    return tx;
  }
  const environment = {
    indexedDB: { open: () => request({ transaction, close() {} }) },
    window: { dispatchEvent() {}, __TAURI_INTERNALS__: {
      async invoke(command, args) {
        if (command === 'read_text_file') return { content: ctx.text, encoding: 'utf8', size: 9, modifiedTime: 123 };
        assert.equal(command, 'save_text_file');
        assert.equal([...texts.values()].at(-1), ctx.text);
        writes.push(args);
      },
    } },
  };
  for (const [key, value] of Object.entries(environment)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  return { writes, entries };
}

test('MCP 快照拒绝过期版本和脏稿', async () => {
  await assert.rejects(snapshot({ action: 'request_restore', snapshotId: 's', revision: 'old' }, ctx), /版本/);
  await assert.rejects(snapshot({ action: 'create' }, { ...ctx, check: async () => { throw Error('脏稿'); } }), /脏稿/);
});

test('MCP 快照分页无路径和正文泄漏，代理对完整，差异方向正确', async t => {
  fixture(t);
  const text = 'a'.repeat(3999) + '😀段落';
  const { snapshotId } = await snapshot({ action: 'create' }, { ...ctx, text });
  const first = await snapshot({ action: 'read', snapshotId }, ctx);
  const second = await snapshot({ action: 'read', snapshotId, cursor: first.cursor }, ctx);
  assert.equal(first.text.length, 3999);
  assert.equal(first.text + second.text, text);
  const { snapshotId: otherSnapshotId } = await snapshot({ action: 'create' }, { ...ctx, text: '旧稿' });
  const diff = await snapshot({ action: 'diff', snapshotId: otherSnapshotId }, ctx);
  assert.equal(diff.text, '-1 旧稿\n+1 当前稿');
  const both = await snapshot({ action: 'diff', snapshotId: otherSnapshotId, otherSnapshotId: snapshotId }, ctx);
  assert.ok(both.text.startsWith('-1 旧稿\n+1 aaa'));
  for (let i = 0; i < 9; i++) await snapshot({ action: 'create' }, ctx);
  const list = await snapshot({ action: 'list' }, ctx);
  assert.equal(list.items.length, 10);
  assert.equal(list.remainingCount, 9);
  assert.ok(list.items.every(item => !('path' in item) && !('text' in item)));
  assert.equal((await snapshot({ action: 'list', cursor: list.cursor }, ctx)).items.length, 1);
});

test('不同目录的同名文件独立保存和读取', async t => {
  fixture(t);
  const other = { ...ctx, path: 'E:\\other\\稿.md', text: '另一份稿' };
  const a = await snapshot({ action: 'create' }, ctx);
  const b = await snapshot({ action: 'create' }, other);
  for (const [doc, item] of [[ctx, a], [other, b]]) {
    const rows = await snapshot({ action: 'list' }, doc);
    assert.deepEqual(rows.items.map(s => s.snapshotId), [item.snapshotId]);
    assert.equal((await snapshot({ action: 'read', snapshotId: item.snapshotId }, doc)).text, doc.text);
  }
});

for (const mode of ['内容相同', '直接恢复', '超额', '全局关闭']) {
  test(`MCP 恢复快照 · ${mode}`, async t => {
    const { entries, writes } = fixture(t);
    const { snapshotId } = await snapshot({ action: 'create' }, { ...ctx, text: mode === '内容相同' ? ctx.text : '旧稿' });
    const args = { action: 'request_restore', snapshotId, revision: ctx.revision };
    if (mode === '超额') {
      for (let i = 0; i < 19; i++) await snapshot({ action: 'create' }, ctx);
      await assert.rejects(snapshot(args, ctx), /20 份/);
    } else if (mode === '全局关闭') {
      let checks = 0;
      await assert.rejects(snapshot(args, { ...ctx, async check() { if (++checks > 1) throw Error('撤销'); } }), /撤销/);
    } else {
      const result = await snapshot(args, ctx);
      assert.equal(result.status, mode === '直接恢复' ? 'restored' : 'unchanged');
    }
    if (mode === '直接恢复') {
      assert.equal(entries.size, 2);
      assert.deepEqual(writes, [{ path: ctx.path, content: '旧稿', encoding: 'utf8', expectedSize: 9, expectedModifiedTime: 123 }]);
    } else assert.equal(writes.length, 0);
  });
}
