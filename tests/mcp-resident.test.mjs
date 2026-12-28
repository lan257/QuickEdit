import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

// Exercise the actual event handlers without opening a desktop, registering a
// Windows task or touching the user's MCP profile. Fail if the anchors move.
const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8').replaceAll('\r\n','\n');
function section(from, until) {
  const start = source.indexOf(from);
  const end = source.indexOf(until, start);
  assert.ok(start >= 0 && end > start, `Missing ${from} or ${until}`);
  return source.slice(start, end);
}
const handlers = stripTypeScriptTypes([
  section('const mcpEnabled =', 'function openSettings()'),
  section('const appWindow = getCurrentWindow();\n    let closing', 'winMinimizeButton.addEventListener'),
  '({saveMcpOptions, syncBackgroundControls, closeEditor, setStatus: s => background=s})',
].join('\n'));

function simulated({available=true, running=false, resident=false, fail=false}={}) {
  const calls = [];
  const controls = {};
  const byId = id => controls[id] ??= {
    checked: false, addEventListener(type,fn) { this[type]=fn; },
    classList:{ toggle(name,state) { controls[id][name]=state; } }
  };
  const app = {onCloseRequested: f => app.close=f, hide: () => calls.push('hide'),destroy: () => calls.push('destroy')};
  const state = {
    byId, getCurrentWindow: () => app, winCloseButton:{}, saving:false, settingsSaveButton:{disabled:false},
    mcpRunning:()=>running, setMcp: async enabled => {running=enabled;calls.push(`global:${enabled}`);},
    invoke: async (name,args) => {
      if (name==='background_status') return {available,enabled:resident};
      assert.equal(name,'background_set'); calls.push(`startup:${args.enabled}`);
      if (fail) throw Error('simulated error');
      resident=args.enabled;
    },
    tabs:{items:[]}, window:{confirm:()=>false}, config:{editor:{confirmBeforeCloseUnsaved:true}},
    collections:{flushPins:async()=>calls.push('flush')},failureMessage:String,showToast:msg=>calls.push(msg)
  };
  const api = runInNewContext(handlers,state);
  api.setStatus({available,enabled:resident});
  controls.mcpEnabled.checked=running;controls.mcpBackground.checked=resident;
  api.syncBackgroundControls();
  return {calls,controls,api,state,close:()=>app.close({preventDefault:()=>calls.push('prevent')})};
}

test('resident: opt in only after global enable, ordinary close hides, explicit exit destroys', async () => {
  const {calls,controls,api,close}=simulated();
  assert.equal(controls.mcpBackground.disabled,true);
  controls.mcpEnabled.checked=true;controls.mcpEnabled.change();
  assert.equal(controls.mcpBackground.disabled,false);
  controls.mcpBackground.checked=true;await api.saveMcpOptions();
  assert.equal(controls.backgroundExitRow.hidden,false);
  await close();
  assert.deepEqual(calls,['global:true','startup:true','prevent','flush','hide']);
  controls.backgroundExit.click();await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.slice(5),['flush','destroy']);
});

test('resident: disable startup alone keeps global enabled and normal exit',async()=>{
  const {calls,controls,api,close}=simulated({running:true,resident:true});
  controls.mcpBackground.checked=false;await api.saveMcpOptions();await close();
  assert.deepEqual(calls,['global:true','startup:false','prevent','flush','destroy']);
});

test('resident: global revocation precedes task cleanup even if cleanup fails',async()=>{
  const {calls,controls,api,close}=simulated({running:true,resident:true,fail:true});
  controls.mcpEnabled.checked=false;controls.mcpEnabled.change();
  await assert.rejects(api.saveMcpOptions(),/未运行/);await close();
  assert.deepEqual(calls,['global:false','startup:false','prevent','flush','destroy']);
  assert.equal(controls.backgroundWarning.hidden,false);
  assert.equal(controls.mcpBackground.checked,false);
});

test('resident: cancelled registration leaves global setting on, startup off',async()=>{
  const {calls,controls,api,close}=simulated({running:true,fail:true});
  controls.mcpBackground.checked=true;
  await assert.rejects(api.saveMcpOptions(),/已启用/);await close();
  assert.equal(controls.mcpBackground.checked,false);
  assert.deepEqual(calls,['global:true','startup:true','prevent','flush','destroy']);
});

test('resident: saving, dirty cancel and repeated close preserve the editor',async()=>{
  const {calls,state,api,close}=simulated({running:true,resident:true});
  state.saving=true;await close();state.saving=false;
  state.tabs.items=[{node:{dirty:true}}];await close();await api.closeEditor(true);
  assert.deepEqual(calls,['prevent','prevent']);
  state.window.confirm=()=>true;
  await Promise.all([close(),close()]);
  assert.deepEqual(calls.slice(2),['prevent','flush','prevent','hide']);
});

test('resident: portable never requests task registration',async()=>{
  const {calls,controls,api,close}=simulated({running:true,available:false});
  assert.equal(controls.backgroundOptions.hidden,true);
  controls.mcpBackground.checked=true;await api.saveMcpOptions();await close();
  assert.deepEqual(calls,['global:true','prevent','flush','destroy']);
});
