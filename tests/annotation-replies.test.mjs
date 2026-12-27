import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addAnnotationReply, annotationDocument, isOwnReply, loadAnnotations, persistAnnotations,
  removeAnnotationReply, restoreAnnotationSnapshot, setActiveSourcePath, updateAnnotationText,
} from '../src/annotations/annotation-service.ts';

const path = 'C:/Example/brief.md';
const source = '预算不足';
const legacy = { id: 'n', text: '原因？', scope: 'selection', locator: { start: 0, end: 2, quote: '预算' } };
const first = () => annotationDocument().annotations[0];

async function openMock(t, entry) {
  let disk = { version: 1, target: 'brief.md', annotations: [entry] };
  const storage = new Map();
  const api = { async invoke(name, args) {
    assert.equal(args.targetPath, path);
    if (name === 'save_annotations') disk = structuredClone(args.document);
    else assert.equal(name, 'load_annotations');
    return { document: structuredClone(disk), path: `${path}.qnote` };
  } };
  for (const [name, value] of Object.entries({ window: { __TAURI_INTERNALS__: api },
    localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) } })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  setActiveSourcePath(path);
  await loadAnnotations(path, source);
  return { api, storage };
}

test('旧批注添加回复，编辑父批注、保存重开、删除回复均保留定位', async t => {
  await openMock(t, legacy);
  assert.throws(() => addAnnotationReply('n', '  '));
  assert.equal(first().replies, undefined);
  addAnnotationReply('n', ' 确认\n<预算> ');
  const reply = structuredClone(first().replies[0]);
  assert.equal(reply.text, '确认\n<预算>');
  assert.equal(first().text, legacy.text);
  await updateAnnotationText('n', '请解释');
  assert.ok(await persistAnnotations());
  await loadAnnotations(path, source);
  assert.deepEqual(first().replies, [reply]);
  assert.ok(isOwnReply(first().replies[0]));
  removeAnnotationReply('n', reply.id);
  await persistAnnotations();
  await loadAnnotations(path, source);
  assert.equal(first().replies, undefined);
  assert.equal(first().text, '请解释');
  assert.equal(first().anchor.quote, '预算');
});

test('拒绝删除其他身份和 Agent 回复，保留扩展字段', async t => {
  const other = { id: 'b', text: '说明', source: 'agent', extra: { ref: 2 } };
  const { storage } = await openMock(t, { ...legacy, replies: [other] });
  addAnnotationReply('n', '回复');
  await persistAnnotations();
  storage.clear();
  await loadAnnotations(path, source);
  for (const reply of first().replies) assert.throws(() => removeAnnotationReply('n', reply.id));
  assert.deepEqual(first().replies[0], other);
  assert.equal(first().replies.length, 2);
});

test('保存失败后恢复快照，保留上次成功的回复', async t => {
  const { api } = await openMock(t, legacy);
  addAnnotationReply('n', '第一条');
  await persistAnnotations();
  addAnnotationReply('n', '第二条');
  api.invoke = async () => { throw new Error('只读'); };
  await assert.rejects(persistAnnotations(), /只读/);
  restoreAnnotationSnapshot(source);
  assert.deepEqual(first().replies.map(r => r.text), ['第一条']);
});
