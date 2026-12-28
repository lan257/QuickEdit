import test from 'node:test';
import assert from 'node:assert/strict';
import { annotation } from '../src/mcp/annotation.ts';
import { annotationDocument, loadAnnotations, resetAnnotations, updateAnnotationText } from '../src/annotations/annotation-service.ts';

function setup(t, annotations = []) {
  const ctx = { client: 'one', path: 'G:\\workspace\\test.md', text: '甲方确认，乙方确认', revision: 'r1', check: async () => {} };
  const path = `${ctx.path}.qnote`;
  const disk = { annotations, version: 2, target: {}, updatedAt: 'today' };
  const previous = globalThis.window;
  const api = { async invoke(command, args) {
    assert.equal(args.targetPath, ctx.path);
    const original = { path, raw: JSON.stringify(disk) };
    if (command === 'save_annotations') {
      assert.deepEqual(args.expected.path, path);
      if (args.expected.raw !== original.raw) throw new Error('QNOTE_CONFLICT');
      Object.assign(disk, structuredClone(args.document));
    } else assert.equal(command, 'load_annotations');
    return { document: structuredClone(disk), path, exists: true, original: args.guarded ? original : undefined };
  } };
  globalThis.window = { __TAURI_INTERNALS__: api, confirm: () => false };
  t.after(() => { resetAnnotations(); globalThis.window = previous; });
  const call = (action, fields = {}) => annotation({ ...fields, action }, ctx);
  return { ctx, call, disk };
}

const user = { id: 'old', scope: 'general', text: '复核意见', replies: [{ text: '保留回复' }] };

test('选段批注精确消歧、自动署名、面板更新及跨会话保护', async t => {
  const { call, ctx, disk } = setup(t);
  await loadAnnotations(ctx.path, ctx.text);
  const request = { ...await call('list'), text: '已核对', quote: '确认' };
  await assert.rejects(call('add', request), /不唯一/);
  await assert.rejects(call('add', { ...request, prefix: '丙方' }), /不匹配/);
  const added = await call('add', { ...request, prefix: '乙方' });
  const item = annotationDocument().annotations[0];
  assert.match(item.text, /^\[Agent: QuickEdit MCP, \d{4}-\d\d-\d\d\] 已核对/);
  assert.equal(item.source, 'agent');
  assert.deepEqual(item.locator, { start: 7, end: 9 });
  assert.equal((await call('get', added)).quote, '确认');
  ctx.client = 'two';
  await assert.rejects(call('update', { ...added, text: '跨会话' }), /仅允许/);
  ctx.client = 'one';
  const updated = await call('update', { ...added, text: '已确认' });
  await assert.rejects(call('resolve', added), /版本/);
  await call('resolve', updated);
  assert.equal(disk.annotations[0].status, 'resolved');
  assert.equal((await call('list')).items.length, 0);
});

test('来源缺失或署名可伪造时不能改写，确认后才能解决且保留回复', async t => {
  const { call, disk } = setup(t, [user, { ...user, id: 'fake', source: 'agent', text: '[Agent: QuickEdit MCP, 2026-12-27] 仿冒' }]);
  const request = { ...await call('list'), annotationId: 'old' };
  await assert.rejects(call('update', { ...request, text: '改写' }), /仅允许/);
  await assert.rejects(call('update', { ...request, annotationId: 'fake', text: '改写' }), /仅允许/);
  assert.equal((await call('resolve', request)).cancelled, true);
  assert.equal(disk.annotations[0].status, undefined);
  window.confirm = () => true;
  await call('resolve', request);
  assert.equal(disk.annotations[0].status, 'resolved');
  assert.equal(disk.annotations[0].text, user.text);
  assert.deepEqual(disk.annotations[0].replies, user.replies);
});

test('正文、定位、编辑中批注及确认期间外部改动都阻止写入', async t => {
  const { call, ctx, disk } = setup(t, [{ ...user, scope: 'text-range', anchor: { quote: '已移除' } }]);
  const request = { ...await call('list'), annotationId: 'old' };
  await assert.rejects(call('resolve', request), /定位失效/);
  await assert.rejects(call('add', { ...request, text: '测试', revision: 'old' }), /版本/);
  await loadAnnotations(ctx.path, ctx.text);
  await updateAnnotationText('old', '编辑中');
  await assert.rejects(call('add', { ...request, text: '测试' }), /未保存/);
  resetAnnotations();
  ctx.check = async () => { disk.annotations[0].text = '外部改动'; };
  await assert.rejects(call('add', { ...request, text: '测试' }), /QNOTE_CONFLICT/);
  assert.equal(disk.annotations[0].text, '外部改动');
});

test('列表分页，长批注按需读取且不重复返回上下文', async t => {
  const text = '长'.repeat(4001);
  const { call } = setup(t, Array.from({ length: 11 }, (_, i) => ({ ...user, id: String(i), text })));
  const first = await call('list');
  assert.equal(first.items.length, 10);
  assert.equal(first.items[0].summary.length, 160);
  assert.equal((await call('list', { cursor: first.cursor })).items.length, 1);
  const page = await call('get', { annotationId: '0' });
  assert.equal(page.text.length, 4000);
  assert.equal((await call('get', { annotationId: '0', cursor: page.cursor })).text, '长');
});
