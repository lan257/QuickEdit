import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks, stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
const hooks=registerHooks({resolve(spec,ctx,next){
  if(spec.endsWith('.css'))return {shortCircuit:true,url:'data:text/javascript,'};
  return next(spec==='./color-palette'?spec+'.ts':spec,ctx);
}});
const {CollectionStore}=await import('../src/ui/collection-store.ts');
hooks.deregister();
const source=readFileSync(new URL('../src/main.ts',import.meta.url),'utf8');
function block(from,to){const i=source.indexOf(from),j=source.indexOf(to,i);assert.ok(i>=0&&j>i);return source.slice(i,j);}
const code=stripTypeScriptTypes([block('function shortcutActions(', 'async function openShortcut('),block('async function reloadNode(', '// 按树中当前可见'),block('function replacePathPrefix(', 'function renameNode('),block('async function renameDocument(', 'function workspaceRootFor(')].join('\n'));
test('默认、颜色、目录子项实际行菜单均接入，刷新与复制针对所点路径',()=>{
  const c=fixture();
  const pins=readFileSync(new URL('../src/ui/pins.ts',import.meta.url),'utf8');
  const row=pins.slice(pins.indexOf('private row('),pins.indexOf('private matches('));
  Object.assign(c,{
    element:()=>({children:[],style:{},setAttribute(){},append(x){this.children.push(x)}}),
    pathKey:x=>x,showMenu:items=>{c.items=items},
  });
  const rows=vm.runInNewContext(stripTypeScriptTypes(`(class Rows { ${row} })`),c);
  const view=new rows();view.branches=new Map();view.marker=()=>null;view.menu=()=>[{label:'取消置顶'}];
  view.actions={lookup:()=>undefined,icon:()=>({}),documentActions:c.shortcutActions,copy:p=>c.copied=p};
  view.expand=(_,p)=>c.expanded=p;
  for(const [kind,scope,depth] of [['file','file|',0],['file','blue|',0],['file','workspace|',1],['workspace','workspace|',0],['folder','blue|',1]]){
    const path=kind==='file'?c.b.path:'D:/B';
    view.row({kind,path},scope,depth).children[0].oncontextmenu({preventDefault(){}});
    const items=new Map(c.items.map(i=>[i.label,i]));
    assert.ok(items.has('重命名')&&items.has('重新加载')&&items.has('取消置顶'));
    assert.equal(items.has('在另一侧打开'),kind==='file');
    items.get(kind==='file'?'复制文件路径':'复制文件夹路径').action();assert.equal(c.copied,path);
    if(kind!=='file'){items.get('重新加载').action();assert.equal(c.expanded,path);}
  }
});
function fixture(){
  const a={kind:'file',path:'D:/A/a.md',children:[]}, b={...a,path:'D:/B/a.md'};
  const events=[],items=[{node:a,session:{path:a.path}}];
  const ctx={a,b,events,activeNode:a,activeSession:items[0].session,largeText:null,saving:false,roots:[a],tabs:{items,find:p=>items.find(t=>t.node.path===p)},
    samePath:(x,y)=>x.toLowerCase()===y.toLowerCase(), basename:p=>p.split('/').pop(), directoryOf:p=>p.slice(0,p.lastIndexOf('/')),
    invoke:async(_,arg)=>({path:arg.path,isDirectory:false}),findLoadedNode:()=>null,createFileOrFolderNode:m=>({...b,path:m.path}),
    window:{confirm:()=>false},hub:{show:name=>events.push([name,ctx.activeNode.path])},startPair:n=>events.push(['pair',ctx.activeNode.path,n.path]),
    openNode:async(n,opt)=>{events.push([opt?.reload?'reload':'open',n.path]);ctx.activeNode=n;if(!ctx.tabs.find(n.path))items.push({node:n,editor:{},session:{path:n.path}});},
    showToast:m=>events.push(m),failureMessage:e=>e.message,endPair(){},renderTree(){},updateHeader(){},saveWorkspaceState(){}};
  vm.runInNewContext(code,ctx);return ctx;
}
test('置顶文件与目录菜单区分，分栏及对比定位未打开的同名文件',async()=>{
  const c=fixture();assert.deepEqual(Array.from(c.shortcutActions(c.b),x=>x.label),['在另一侧打开','对比文本…','重新加载','重命名']);
  for(const kind of ['folder','workspace'])assert.deepEqual(Array.from(c.shortcutActions({kind,path:'D:/B'}),x=>x.label),['重命名']);
  await c.runShortcut(c.b,'pair');assert.deepEqual(c.events.at(-1),['pair',c.a.path,c.b.path]);
  await c.runShortcut(c.b,'compare');assert.deepEqual(c.events.at(-1),['compare',c.b.path]);
});
test('取消重载保留脏稿，失效目标提示，正常重载命中目标',async()=>{
  const c=fixture();c.a.dirty=true;await c.runShortcut(c.a,'reload');assert.equal(c.events.length,0);assert.ok(c.a.dirty);
  await c.runShortcut(c.b,'reload');assert.deepEqual(c.events[0],['reload',c.b.path]);
  c.invoke=async()=>{throw Error('文件不存在')};await c.runShortcut(c.b,'rename');assert.equal(c.events.at(-1),'文件不存在');
});
test('未展开目录重命名失败不改状态，成功后标签与重启索引保持顺序颜色',async t=>{
  const c=fixture(),data=new Map();Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}});t.after(()=>delete globalThis.localStorage);
  const dir={kind:'folder',path:'D:/B',children:[]};let disk;const store=new CollectionStore(null,s=>disk=structuredClone(s));
  for(const n of [c.a,c.b,dir])store.setPin(n,true);store.mark(c.b,new Set(['blue']));
  c.collections={rewrite:f=>store.rewrite(f),refreshFolder(){}};c.tabs.items.push({node:c.b,session:{path:c.b.path}});
  c.invoke=async()=>{throw Error('重名')};await c.renameDocument(dir,'A');assert.equal(c.b.path,'D:/B/a.md');assert.equal(c.events.at(-1),'重名');
  c.invoke=async()=>({name:'C',path:'D:/C'});await c.renameDocument(dir,'C');const reboot=new CollectionStore(disk);
  assert.deepEqual(reboot.entries('file').map(x=>x.path),['D:/A/a.md','D:/C/a.md']);assert.deepEqual(reboot.colorsFor('D:/C/a.md'),['blue']);assert.equal(c.tabs.items[1].session.path,'D:/C/a.md');assert.equal(reboot.entries('workspace')[0].path,'D:/C');
});
