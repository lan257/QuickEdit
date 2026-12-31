import assert from 'node:assert/strict';
import test from 'node:test';
import { setupUpdates, updateMessage } from '../src/ui/updates.ts';

test('selects the highest stable version numerically and never suggests a downgrade', () => {
  const releases = ['3.9.1', '4.0.0-rc.1', '3.10.0', '3.1.4'];
  assert.match(updateMessage('3.9.9', releases), /3\.10\.0.*发现新版本/);
  assert.match(updateMessage('3.10.0', releases), /已是最新版本/);
  assert.match(updateMessage('3.5.0', ['3.4.1']), /无需更新/);
  assert.match(updateMessage('3.5.0', ['3.99.1.exe', '4.0.1-rc.1']), /无法确认/);
  assert.match(updateMessage('3.5.0', []), /无法确认/);
});

test('checks only on request, recovers from network failure and opens only the official site', async t => {
  const calls = [];
  const controls = new Map();
  const dialog = { querySelector(selector) {
    if (!controls.has(selector)) controls.set(selector, { addEventListener(event, callback) { this[event] = callback; } });
    return controls.get(selector);
  } };
  const originalWindow = globalThis.window;
  t.after(() => { globalThis.window = originalWindow; });
  globalThis.window = { __TAURI_INTERNALS__: { async invoke(command, args) {
    calls.push([command, args]);
    if (calls.length === 1) throw new Error('offline');
    return ['3.5.1', 'https://untrusted.invalid'];
  } } };
  setupUpdates(dialog, '3.5.0');
  assert.equal(calls.length, 0);
  const check = controls.get('#checkUpdate');
  const status = controls.get('#updateStatus');
  const pending = check.click();
  assert.equal(check.disabled, true);
  await pending;
  assert.equal(check.disabled, false);
  assert.match(status.textContent, /无法检查/);
  await check.click();
  assert.match(status.textContent, /3\.5\.1/);
  assert.equal(calls.length, 2);
  await controls.get('#openQuickEditSite').click();
  assert.equal(calls[2][0], 'plugin:opener|open_url');
  assert.equal(calls[2][1].url, 'https://app.zephinity.xyz/#quickedit');
});
