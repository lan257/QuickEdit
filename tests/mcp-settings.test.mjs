import assert from 'node:assert/strict';
import test from 'node:test';

test('settings create the shared library on demand and copy only an up-to-date stdio configuration', async t => {
  const controls = { '#mcpCreate': {}, '#mcpCopy': {}, '#mcpStatus': {} };
  const previous = { document: globalThis.document, window: globalThis.window };
  t.after(() => Object.assign(globalThis, previous));
  const path = 'C:\\文件 1\\QuickEditData\\mcp\\quickedit.mjs';
  const config = { mcpServers: { quickedit: { command: 'node', args: [path] } } };
  let current = false, exists = false, writes = 0, clipboard;
  globalThis.document = { querySelector: name => controls[name] };
  globalThis.window = { __TAURI_INTERNALS__: { async invoke(command, args) {
    if (command === 'plugin:clipboard-manager|write_text') {
      clipboard = JSON.parse(args.text);
      return;
    }
    assert.equal(command, 'mcp_library');
    if (args.create) { writes++; current = exists = true; }
    return { current, exists, config, path };
  } } };
  const { refreshLibrary } = await import('../src/mcp/settings.ts');
  await refreshLibrary();
  assert.equal(writes, 0);
  assert.equal(controls['#mcpCopy'].disabled, true);
  await Promise.all([refreshLibrary('create'), refreshLibrary('create')]);
  assert.equal(writes, 1);
  assert.equal(controls['#mcpCopy'].disabled, false);
  assert.ok(controls['#mcpStatus'].textContent.includes(path));
  await refreshLibrary('copy');
  assert.deepEqual(clipboard, config);
  clipboard = undefined;
  current = false;
  await refreshLibrary('copy');
  assert.equal(clipboard, undefined);
  assert.equal(controls['#mcpCreate'].textContent, '更新工具库');
});
