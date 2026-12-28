import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

test('MCP panel and bridge: opt-in, help parity, dirty buffers and revocation', async t => {
  const hooks = registerHooks({ resolve(spec, ctx, next) {
    if (spec.startsWith('@tauri-apps/') || spec.endsWith('.css')) {
      const source = 'export const {invoke, listen, writeText} = globalThis.qeNativeMock';
      return {url:'data:text/javascript,' + encodeURIComponent(source),shortCircuit:true};
    }
    if (spec === './context' || spec === './help') return next(spec+'.ts',ctx);
    return next(spec,ctx);
  }});
  t.after(() => {hooks.deregister(); delete globalThis.localStorage; delete globalThis.qeNativeMock;});
  let stored, copied, starts = [];
  globalThis.localStorage = {getItem:()=>stored,setItem:(_,v)=>stored=v,removeItem:()=>stored=undefined};
  let handler, respond, dirty = true, reads = 0;
  globalThis.qeNativeMock = {
    writeText: async value => {copied=value;},
    listen: async (name, cb) => {assert.equal(name,'qe-mcp'); handler = cb;},
    invoke: async (cmd,p) => {
      if (cmd==='mcp_start') {starts.push(p.token); return {url:'localhost/'+p.token,client:'session'};}
      if (cmd==='mcp_validate') return 'G:/test/a.md';
      if (cmd==='read_text_file') {reads++; return {content:'hello'};}
      if (cmd==='mcp_reply') respond(p.result);
    }
  };
  const bridge = await import('../src/mcp/bridge.ts');
  bridge.setupMcp(()=>['G:/test'],()=>dirty);
  assert.equal(bridge.mcpRoot(),'');
  await bridge.setMcp('G:/test');
  await bridge.copyMcpAddress();
  assert.match(copied,/^localhost\/[a-f0-9]{64}$/);
  await bridge.restoreMcp();
  assert.equal(starts[0],starts[1]);
  const send = (params, method='tools/call') => new Promise(resolve => {
    respond = resolve; handler({payload:{client:'session',id:'a',method,params}});
  });
  for (const area of ['snapshot','annotation']) {
    const resource = await send({uri:'quickedit://help/'+area},'resources/read');
    const tool = await send({name:'qe_'+area,arguments:{action:'help'}});
    assert.equal(resource.contents[0].text,tool.content[0].text);
    assert.match(tool.content[0].text,/revision/);
  }
  const list = {name:'qe_snapshot',arguments:{path:'a.md',action:'list'}};
  assert.match((await send(list)).content[0].text,/未保存/);
  assert.equal(reads,0);
  dirty=false;
  assert.equal((await send({...list,name:'create_document'})).isError,true);
  await bridge.setMcp('');
  assert.equal(stored,undefined);
  await assert.rejects(bridge.copyMcpAddress());
  assert.match((await send(list)).content[0].text,/失效/);
  assert.equal(reads,0);
});
