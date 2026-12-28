import {registerHooks} from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';

test('MCP boot uses the existing bridge without loading the editor', async t => {
  const hooks = registerHooks({resolve(spec,ctx,next) {
    const source = {
      '@tauri-apps/api/core':'export const invoke = (...args) => globalThis.native(...args)',
      './mcp/bridge':'export const setupMcp = (roots,busy) => globalThis.state = [roots(),busy("a")]; export const restoreMcp = () => globalThis.restore(); export const mcpRunning = () => globalThis.active;',
      './main':'globalThis.editor = true;'
    }[spec];
    return source ? {url:'data:text/javascript,' + encodeURIComponent(source),shortCircuit:true} : next(spec,ctx);
  }});
  t.after(() => {hooks.deregister(); for (const key of ['window','state','native','restore','active','editor']) delete globalThis[key];});
  globalThis.window = {__QE_MCP_BOOT__:true};
  const calls = [];
  let enabled = true;
  globalThis.native = async name => {
    calls.push(name);
    if (name === 'background_status') return {enabled};
    if (name === 'load_config') return {workspace:{restoreLastSession:true}};
    if (name === 'load_workspace') return {workspaces:[{path:'C:/a'},{path:'D:/b'}]};
  };
  globalThis.restore = () => calls.push('restore');
  globalThis.active = true;
  const run = async id => {calls.length=0; await (await import(`../src/entry.ts?case=${id}`)).ready;};
  await run(1);
  assert.deepEqual(calls,['background_status','load_config','load_workspace','restore']);
  assert.deepEqual(globalThis.state,[['C:/a','D:/b'],false]);
  globalThis.active = false;
  await run(2);
  assert.equal(calls.at(-1),'boot_failed');
  globalThis.restore = () => {throw Error('port unavailable');};
  await run(3);
  assert.equal(calls.at(-1),'boot_failed');
  enabled = false;
  await run(4);
  assert.deepEqual(calls,['background_status','boot_failed']);
  assert.equal(globalThis.editor,undefined);
  globalThis.window = {};
  await run(5);
  assert.equal(globalThis.editor,true);
  assert.deepEqual(calls,[]);
});
