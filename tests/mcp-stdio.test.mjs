import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { listSnapshots, readSnapshots, saveSnapshot } from '../src/features/history/store.ts';
import { createHash } from 'node:crypto';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'qe stdio '));
  const data = join(dir, 'QuickEditData');
  const script = join(data, 'mcp', 'quickedit.mjs');
  mkdirSync(join(data, 'mcp'), { recursive: true });
  copyFileSync(new URL('../src-tauri/generated/quickedit.mjs', import.meta.url), script);
  const path = join(dir, '周报 01.md');
  writeFileSync(path, '下周交付😀');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'in'), output = join(dir, 'out');
  function run(...requests) {
    writeFileSync(input, requests.map(r => JSON.stringify({ jsonrpc: '2.0', ...r })).join('\n') + '\n');
    const stdin = openSync(input, 'r'), stdout = openSync(output, 'w');
    try {
      const proc = spawnSync(process.execPath, [script], { cwd: dir, stdio: [stdin, stdout, 'inherit'], timeout: 15000 });
      assert.ifError(proc.error);
      assert.equal(proc.status, 0);
    } finally { closeSync(stdin); closeSync(stdout); }
    return readFileSync(output, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  }
  function call(name, action, args = {}, error) {
    const [response] = run({ id: 1, method: 'tools/call', params: { name, arguments: { path, action, ...args } } });
    assert.ok(response.result, JSON.stringify(response));
    const text = response.result.content[0].text;
    if (error) { assert.ok(response.result.isError); assert.match(text, error); return; }
    assert.ok(!response.result.isError, text);
    return JSON.parse(text);
  }
  return { data, path, run, call };
}

test('stdio discovers both tools without the desktop or installed packages', t => {
  const { run } = fixture(t);
  const [init, tools, help, invalid] = run({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
    { method: 'notifications/initialized' }, { id: 1, method: 'tools/list' },
    { id: 2, method: 'resources/read', params: { uri: 'quickedit://help/snapshot' } },
    { id: 3, method: 'tools/call', params: { name: 'bad', arguments: { action: 'help' } } });
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.deepEqual(tools.result.tools.map(x => x.name), ['qe_annotation', 'qe_snapshot']);
  assert.match(help.result.contents[0].text, /request_restore/);
  assert.equal(invalid.error.code, -32602);
});

test('new script processes share editor sidecars and reject obsolete versions and internal paths', t => {
  const { data, path, call } = fixture(t);
  const note = 'qe_annotation';
  const file = path + '.qnote';
  const user = { id: 'u1', scope: 'general', source: 'user', text: '确认时间', replies: [{ text: '周三' }] };
  writeFileSync(file, JSON.stringify({ version: 2, annotations: [user] }));
  const { revision, annotationRevision, items } = call(note, 'list');
  assert.equal(items[0].summary, user.text);
  const args = { revision, annotationRevision, text: '请复核', quote: '交付' };
  const added = call(note, 'add', args);
  call(note, 'add', args, /变化/);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved.annotations[0], user);
  assert.equal(saved.annotations[1].source, 'agent');
  assert.equal(saved.annotations[1].id, added.annotationId);
  assert.equal(saved.annotations[1].anchor.quote, args.quote);
  assert.equal(readFileSync(path, 'utf8'), '下周交付😀');
  call(note, 'resolve', { revision, annotationRevision: added.annotationRevision, annotationId: 'u1' });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).annotations[0].status, 'resolved');
  call(note, 'list', { path: file }, /普通文档/);
  call(note, 'list', { path: join(data, 'mcp', 'quickedit.mjs') }, /普通文档/);
});

test('desktop snapshot API and independent stdio processes share history and preserve UTF-16 on restore', async t => {
  const { data, path, call } = fixture(t);
  const key = createHash('sha256').update(path.replaceAll('\\', '/').toLowerCase()).digest('hex');
  const file = join(data, 'snapshots', key + '.json');
  const previous = globalThis.window;
  t.after(() => { globalThis.window = previous; });
  globalThis.window = { __TAURI_INTERNALS__: { async invoke(command, args) {
    assert.equal(args.key, key);
    if (command === 'history_read') return readFileSync(file, 'utf8');
    assert.equal(command, 'history_write');
    assert.equal(readFileSync(file, 'utf8'), args.expected);
    writeFileSync(file, args.raw);
    return true;
  } } };
  const tool = 'qe_snapshot';
  const first = call(tool, 'create', { name: '归档' });
  assert.equal((await listSnapshots(path))[0].id, first.snapshotId);
  assert.deepEqual(await readSnapshots(path, [first.snapshotId]), ['下周交付😀']);
  const [manual] = await saveSnapshot(path, '编辑器稿', '手动');
  const snapshotId = manual.id;
  assert.equal(call(tool, 'read', { snapshotId }).text, '编辑器稿');
  writeFileSync(path, Buffer.from('\ufeff原稿\r\n', 'utf16le'));
  call(tool, 'request_restore', { snapshotId, revision: first.revision }, /版本/);
  const { revision, text } = call(tool, 'diff', { snapshotId });
  assert.match(text, /原稿/);
  const result = call(tool, 'request_restore', { snapshotId, revision });
  assert.equal(result.status, 'restored');
  assert.deepEqual(readFileSync(path), Buffer.from('\ufeff编辑器稿', 'utf16le'));
  assert.deepEqual(await readSnapshots(path, [result.backupSnapshotId]), ['原稿\r\n']);
});

test('script honors the saved workspace, custom sidecar and existing Office annotations', t => {
  const { data, path, call } = fixture(t);
  writeFileSync(join(data, 'config.json'), JSON.stringify({ annotations: { extension: '.notes' } }));
  writeFileSync(join(data, 'workspace.json'), JSON.stringify({ workspaces: [{ path: join(data, '..') }] }));
  const sheet = join(data, '..', '物料表.xlsx');
  writeFileSync(sheet, Buffer.from([0x50, 0x4b, 0xff, 0x00]));
  const locator = { sheet: '周报', cell: 'B3' };
  writeFileSync(sheet + '.notes', JSON.stringify({ version: 2, annotations: [
    { id: 'q', scope: 'cell', text: '核对', locator, source: 'user', replies: [{ text: '已确认' }] },
  ] }));
  const args = { path: '物料表.xlsx', annotationId: 'q' };
  const item = call('qe_annotation', 'get', args);
  assert.deepEqual(item.locator, locator);
  assert.equal(item.replies[0].text, '已确认');
  call('qe_annotation', 'resolve', { ...args, revision: item.revision, annotationRevision: item.annotationRevision });
  assert.equal(JSON.parse(readFileSync(sheet + '.notes', 'utf8')).annotations[0].status, 'resolved');
  writeFileSync(path + '.notes', '{');
  call('qe_annotation', 'list', {}, /批注文件格式无效/);
  assert.equal(readFileSync(path + '.notes', 'utf8'), '{');
});
