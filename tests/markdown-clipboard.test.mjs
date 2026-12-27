import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EditorState} from '@codemirror/state';
import {clipboardTable,markdownTable,tableTsv,inCodeOrTable} from '../src/features/markdown/table-model.ts';
import {fileDestination,linkMarkup,imageReference} from '../src/features/markdown/targets.ts';

test('pasted rectangular data, escaped bars, alignment and safer spreadsheet export',()=>{
  const t=clipboardTable('列一\t列二\r\na|b\t=1+1\r\n');
  assert.deepEqual(clipboardTable(tableTsv(t)).cells,[['列一','列二'],['a|b',"'=1+1"]]);
  assert.equal(clipboardTable(tableTsv(clipboardTable('项目\t结余\n收支\t-32.50'))).cells[1][1],'-32.50');
  t.align=['left','center'];
  const text=markdownTable(t);
  assert.deepEqual(clipboardTable(text).cells,t.cells);
  assert.deepEqual(clipboardTable(text).align,t.align);
  for(const value of ['普通文字','a\tb','a\tb\nc','a\nb']) assert.equal(clipboardTable(value),null);
});
test('keep plain paste inside code and existing tables',()=>{
  for(const doc of ['```ts\nabc\n','|a|b|\n|-|-|\n|1|2|','    code']) assert(inCodeOrTable(EditorState.create({doc,selection:{anchor:doc.length}})));
  assert(!inCodeOrTable(EditorState.create({doc:'outside'})));
});
test('local relative references survive spaces and punctuation, unsafe destinations fail',()=>{
  const src='D:\\项目\\讲义.md', file='D:\\项目\\素材\\图 #1.png';
  assert.equal(fileDestination(src,file),'素材/图%20%231.png');
  assert.equal(imageReference(src,file),'![图 #1](<素材/图%20%231.png>)');
  assert.equal(linkMarkup(src,'[说明]','https://example.org/test'),'[\\[说明\\]](<https://example.org/test>)');
  for (const url of ['javascript:alert(1)','\\\\server\\file','data:text/html,x','file://remote/path','https://a\nfoo']) assert.throws(()=>linkMarkup(src,'X',url));
});
