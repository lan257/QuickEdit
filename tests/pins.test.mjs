import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { bindPinResize, clampPinHeight } from '../src/ui/pin-resize.ts';

// Node strips types but doesn't resolve Vite extensionless imports or load styles.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './color-palette.css') return { shortCircuit: true, url: 'data:text/javascript,' };
    return next(specifier === './color-palette' ? './color-palette.ts' : specifier, context);
  },
});
const { CollectionStore } = await import('../src/ui/collection-store.ts');
hooks.deregister();

test('旧置顶迁移到本机索引，重启恢复顺序，清空后不复活旧值', t => {
  const storage = new Map([
    ['quickedit.pinned-files', JSON.stringify(['C:/A', 'C:\\a', 'C:/B'])],
    ['quickedit.pinned-workspaces', JSON.stringify(['C:/W', {kind:'folder', path:'C:/D'}])],
  ]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key), setItem() { throw Error('unavailable'); },
  }});
  t.after(() => { delete globalThis.localStorage; });
  let disk = new CollectionStore().snapshot();
  const restart = () => new CollectionStore(disk, value => { disk = JSON.parse(JSON.stringify(value)); });
  const first = restart();
  assert.deepEqual(first.entries('file').map(e => e.path), ['C:/A', 'C:/B']);
  assert.deepEqual(first.entries('workspace').map(e => e.kind), ['workspace', 'folder']);
  first.setPin({ kind:'file', path:'C:/A' }, false);
  first.setPin({ kind:'file', path:'C:/C' }, true);
  first.move('file', 1, 0);
  first.setHeight(175);
  const second = restart();
  assert.equal(second.height, 175);
  second.setHeight(null);
  assert.equal(restart().height, null);
  assert.deepEqual(restart().entries('file').map(e => e.path), ['C:/C', 'C:/B']);
  second.rewrite(path => path.replace('C:/C', 'C:/Renamed'));
  assert.equal(restart().entries('file')[0].path, 'C:/Renamed');
  for (const item of second.entries('file')) second.setPin(item, false);
  assert.deepEqual(restart().entries('file'), []);
});

test('拖动提交一次高度，取消回滚，双击恢复自适应，窗口缩小时保留普通列表', t => {
  assert.equal(clampPinHeight(-1, 300), 40);
  assert.equal(clampPinHeight(400, 300), 244);
  assert.equal(clampPinHeight(400, 50), 0);
  const classes = new Set();
  const handle = { setAttribute(){}, setPointerCapture(){}, classList: {
    contains: k => classes.has(k), add: k => classes.add(k), remove: k => classes.delete(k),
  }};
  globalThis.document = { createElement: () => handle };
  globalThis.ResizeObserver = class { observe() {} };
  t.after(() => { delete globalThis.document; delete globalThis.ResizeObserver; });
  const root = { id: 'collections', style: {height:''}, offsetHeight: 120, parentElement:{clientHeight:400},
    after(){}, classList:{toggle(){}} };
  const saved = [];
  bindPinResize(root, height => saved.push(height));
  const pointer = {button:0, isPrimary:true, pointerId:1, clientY:160};
  handle.onpointerdown(pointer);
  handle.onpointermove({...pointer, clientY: 230});
  assert.deepEqual(saved, []);
  handle.onlostpointercapture(pointer);
  assert.deepEqual(saved, [190]);
  handle.onpointerdown(pointer);
  handle.onpointermove({...pointer, clientY: 110});
  handle.onpointercancel(pointer);
  handle.onlostpointercapture(pointer);
  assert.equal(root.style.height, '190px');
  handle.ondblclick();
  assert.equal(root.style.height, '');
  assert.deepEqual(saved, [190, null]);
});
