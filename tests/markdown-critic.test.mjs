import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { history, redo, undo } from '@codemirror/commands';
import MarkdownIt from 'markdown-it';
import { scanCritic, criticTransaction, createCriticTransaction, criticEditFields, noteTransaction, installCriticPreview } from '../src/features/markdown/critic-model.ts';

const state = doc => EditorState.create({doc});
const scan = doc => scanCritic(state(doc).doc).items;
test('批注与回复保留原始标识、行号和同文不同位置', () => {
  const source = '🙂\n\n{==金额==}{>>thread|甲|ASK[mid=t]: 含税吗<<}{>>thread|乙|REPLY[mid=s;to=t;kind=NOTE]: 是<<}\n\n{>>是<<}{>>是<<}';
  const items = scan(source);
  assert.deepEqual(items.map(x=>x.line),[3,3,3,5,5]);
  assert.match(items[2].note,/to=t/);
  for(const item of items) assert.equal(source.slice(item.from+3,item.to-3),item.note);
});
test('单条采纳/拒绝保留批注、相邻标记和换行，过期快照拒绝写入', () => {
  for (const [token,yes,no] of [['{++a++}','a',''],['{--b--}','','b'],['{~~旧~>新~~}','新','旧']]) {
    const s = state('🙂'+token+'{>>确认<<}\n'); const r = scanCritic(s.doc);
    for (const [action,value] of [['accept',yes],['reject',no]]) {
      const t=s.update(criticTransaction(s,r,r.items[0],action));
      assert.equal(t.newDoc.toString(),'🙂'+value+'{>>确认<<}\n');
      assert.equal(criticTransaction(t.state,r,r.items[0],action),undefined);
      assert.equal(criticTransaction(s,r,r.items[1],action),undefined);
    }
  }
});
test('代码、链接、结案、转义、嵌套、跨行及歧义均跳过',()=>{
  for (const raw of ['`{++x++}`','```\n{++x++}\n```','~~{++x++}~~','\\{++x++}','[文]({++x++})','{=={++x++}==}','{~~a~>b~>c~~}','{++a\nb++}','    {++x++}','<!-- {++x++} -->']) assert.deepEqual(scan(raw),[],raw);
});
test('表格保留转义，行内批注可复读，拒绝在代码或原批注内写入',()=>{
  const s=state('| A | B |\n| --- | --- |\n| 价格 | {~~甲\\|乙~>丙~~} |');
  const from=s.doc.toString().indexOf('价格');
  const next=s.update(noteTransaction(s,from,from+2,'甲','左|右')).newDoc;
  assert.ok(next.toString().includes('{==价格==}{>>甲\\|NOTE: 左\\|右<<}'));
  assert.deepEqual(scanCritic(next).items.map(i=>i.kind),['highlight','comment','replace']);
  for(const raw of ['`价格`','{==价格==}','[链接](价格)','```\n价格\n```']){
    const i=raw.indexOf('价格'); assert.equal(noteTransaction(state(raw),i,i+2,'','说明'),undefined,raw);
  }
});
test('行内预览保留变更双方并转义文本',()=>{
  const md = new MarkdownIt(); installCriticPreview(md);
  assert.match(md.render('{~~原~>新~~}{>>A&B<<}'),/<del>原<\/del><ins>新<\/ins>.*A&amp;B/);
  assert.doesNotMatch(md.render('`{++a++}` ~~{--b--}~~'),/critic-/);
});

function apply(s, spec) {
  assert.ok(spec, 'expected a writable transaction');
  const next = s.update(spec);
  assert.ok(next.docChanged);
  assert.equal(next.isUserEvent('input.critic'), true);
  return next.state;
}

function manage(s, index, action, ...args) {
  const review = scanCritic(s.doc);
  return criticTransaction(s, review, review.items[index], action, ...args);
}

test('五种标记在选区写入，光标可插入新增，保持 UTF-16 坐标和相邻批注', () => {
  const s = state('🙂价格{>>旁注<<}');
  for (const [kind, expected] of [
    ['add', '{++价格++}'], ['delete', '{--价格--}'], ['highlight', '{==价格==}'],
    ['replace', '{~~价格~>新值~~}'], ['comment', '{==价格==}{>>甲|NOTE: 新值<<}'],
  ]) {
    const result = apply(s, createCriticTransaction(s, 2, 4, kind, '新值', '甲'));
    assert.equal(result.doc.toString(), `🙂${expected}{>>旁注<<}`);
    assert.equal(result.selection.main.head, 2 + expected.length);
    assert.deepEqual(scanCritic(result.doc).items.map(i => i.kind), kind === 'comment'
      ? ['highlight', 'comment', 'comment'] : [kind, 'comment']);
    if (kind !== 'add') assert.equal(createCriticTransaction(s, 2, 2, kind, '新值'), undefined);
  }
  const add = apply(s, createCriticTransaction(s, 4, 4, 'add', ' 含税'));
  assert.equal(add.doc.toString(), '🙂价格{++ 含税++}{>>旁注<<}');
  const empty = state('');
  assert.equal(apply(empty, createCriticTransaction(empty, 0, 0, 'add', '首字')).doc.toString(), '{++首字++}');
});

test('管理编辑仅改变所选字段，替换保留旧文，署名批注可增改或清空署名', () => {
  const source = '{++甲++}{--乙--}{~~旧~>丙~~}{==丁==}{>>作者|NOTE: 原因<<}';
  const s = state(source);
  const review = scanCritic(s.doc);
  assert.equal(scanCritic(s.doc), review);
  assert.deepEqual(review.items.map(i => criticEditFields(i).text), ['甲','乙','丙','丁','原因']);
  for (const [i, item] of review.items.entries()) {
    const expected = ['{++新++}', '{--新--}', '{~~旧~>新~~}', '{==新==}', '{>>作者|NOTE: 新<<}'][i];
    const result = apply(s, manage(s, i, 'edit', '新'));
    assert.equal(result.doc.toString(), source.slice(0, item.from) + expected + source.slice(item.to));
    assert.equal(criticTransaction(result, review, item, 'edit', '冲突'), undefined);
  }
  const signed = apply(s, manage(s, 4, 'edit', '更改', '乙'));
  assert.equal(signed.doc.toString(), source.replace('作者|NOTE: 原因', '乙|NOTE: 更改'));
  const unsigned = apply(signed, manage(signed, 4, 'edit', '更新', ''));
  assert.equal(unsigned.doc.toString(), source.replace('作者|NOTE: 原因', '更新'));
  assert.equal(apply(unsigned, manage(unsigned, 4, 'edit', '原因', '作者')).doc.toString(), source);
});

test('编辑第三方回复原样保留线程、署名、空白、消息编号和其他批注', () => {
  const source = '{==金额==}{>>thread|甲|ASK[mid=t]: 含税吗<<}{>>thread|乙|REPLY[mid=s;to=t;kind=NOTE]:  是<<}{>>旁注<<}';
  const s = state(source);
  assert.deepEqual(criticEditFields(scanCritic(s.doc).items[2]), { text: '是', author: '乙', lockedAuthor: true });
  assert.equal(apply(s, manage(s, 2, 'edit', '否', '改名')).doc.toString(), source.replace('  是', '  否'));
  assert.equal(apply(s, manage(s, 1, 'remove')).doc.toString(), source.replace('{>>thread|甲|ASK[mid=t]: 含税吗<<}', ''));
  assert.equal(manage(s, 2, 'removePair'), undefined);
});

test('带时间的留言显示作者，编辑保留日期、回复关系和表格转义', () => {
  const source = '{>>讨论|小林|20261223 08:25|REPLY[mid=w;to=q;kind=NOTE]: 请确认<<}\n\n| 列 |\n| --- |\n| {>>小夏\\|20261224 11:30\\|NOTE: 甲\\|乙<<} |';
  const s = state(source);
  const items = scanCritic(s.doc).items;
  assert.deepEqual(criticEditFields(items[0]), { text: '请确认', author: '小林', lockedAuthor: true });
  assert.deepEqual(criticEditFields(items[1]), { text: '甲|乙', author: '小夏', lockedAuthor: true });
  assert.equal(apply(s, manage(s, 0, 'edit', '已确认')).doc.toString(), source.replace('请确认', '已确认'));
  assert.equal(apply(s, manage(s, 1, 'edit', '丙|丁')).doc.toString(), source.replace('甲\\|乙', '丙\\|丁'));
});

test('单独删除或成对移除只还原目标原文，整次操作可独立撤销与重做', () => {
  const source = '{++前++}{==原文==}{>>作者|NOTE: 意见<<}{>>回复<<}';
  for (const [index, action, expected] of [
    [1, 'remove', '{++前++}原文{>>作者|NOTE: 意见<<}{>>回复<<}'],
    [2, 'remove', '{++前++}{==原文==}{>>回复<<}'],
    [2, 'removePair', '{++前++}原文{>>回复<<}'],
  ]) {
    const s = EditorState.create({ doc: source, extensions: [history()] });
    let current = apply(s, manage(s, index, action));
    assert.equal(current.doc.toString(), expected);
    const dispatch = tr => { current = tr.state; };
    assert.ok(undo({ state: current, dispatch }));
    assert.equal(current.doc.toString(), source);
    assert.ok(redo({ state: current, dispatch }));
    assert.equal(current.doc.toString(), expected);
  }
  assert.equal(manage(state('{==字==} {>>留言<<}'), 1, 'removePair'), undefined);
  assert.equal(manage(state(source), 0, 'remove'), undefined);
});

test('表格操作保留原始转义，不跨单元格，输入与编辑中的竖线只转义一次', () => {
  const source = '| A | B |\n| --- | --- |\n| 甲\\|乙 | {>>t\\|署名\\|ASK[mid=5]: 请求<<} |';
  const s = state(source), from = source.indexOf('甲');
  const replaced = apply(s, createCriticTransaction(s, from, from + 4, 'replace', '新|值'));
  assert.equal(replaced.doc.toString(), source.replace('甲\\|乙','{~~甲\\|乙~>新\\|值~~}'));
  assert.equal(criticEditFields(scanCritic(replaced.doc).items[0]).text, '新|值');
  const edited = apply(replaced, manage(replaced, 0, 'edit', '左|右'));
  assert.equal(apply(edited, manage(edited, 0, 'accept')).doc.toString(), source.replace('甲\\|乙','左\\|右'));
  assert.equal(apply(edited, manage(edited, 0, 'reject')).doc.toString(), source);
  const noted = apply(s, noteTransaction(s, from, from + 4, '甲', '是|否'));
  assert.equal(apply(noted, manage(noted, 1, 'removePair')).doc.toString(), source);
  assert.equal(apply(s, manage(s, 0, 'edit', '保留|回复')).doc.toString(), source.replace('请求','保留\\|回复'));
  assert.equal(createCriticTransaction(s, from, from + 7, 'delete'), undefined);
});

test('保护链接及其地址、代码块、嵌套标记、已划去内容和无效位置', () => {
  for (const raw of ['[价格](x)', '[价格]\n\n[价格]: x', '[文](价格)', '![价格](x)', '![图](价格)',
    '`价格`', '~~~js\n价格\n~~~', '    价格', '<!-- 价格 -->', '~~问题 价格 结案~~', '{--价格--}', '{>>价格<<}', '\\价格']) {
    const i = raw.indexOf('价格');
    for (const kind of ['add','delete','highlight','replace','comment']) {
      assert.equal(createCriticTransaction(state(raw), i, i + 2, kind, '新 内容', '甲'), undefined, `${kind} ${raw}`);
    }
  }
  const s = state('🙂价格\n第二行');
  for (const [from, to] of [[-1, 0], [0, 99], [3, 2], [1, 1], [2, 6], [NaN, 4], [0.2, 2]]) {
    assert.equal(createCriticTransaction(s, from, to, 'add', '值'), undefined);
  }
  for (const bad of ['', '  ', '跨\n行', '嵌{套}', '<b>', '`x`', '[]', '请\\看', '~~', '甲~>乙']) {
    assert.equal(createCriticTransaction(s, 2, 4, 'replace', bad), undefined, bad);
    assert.equal(manage(state('{>>注<<}'), 0, 'edit', bad), undefined, bad);
  }
  assert.equal(noteTransaction(s, 2, 4, '甲|乙', '注'), undefined);
});

test('标题、引用、列表、表格仅在正文内加标记，保留块级语法', () => {
  for (const source of ['# 价格 ###', '> 价格', '1. 价格', '- 价格', '| 价格 | 列 |\n| --- | --- |']) {
    const s = state(source), i = source.indexOf('价格');
    assert.equal(createCriticTransaction(s, 0, 0, 'add', '值'), undefined, source);
    assert.equal(createCriticTransaction(s, 0, i+2, 'delete'), undefined, source);
    const result = apply(s, createCriticTransaction(s, i, i+2, 'delete'));
    assert.equal(result.doc.toString(), source.replace('价格', '{--价格--}'));
    assert.equal(scanCritic(result.doc).items.length, 1);
  }
});

test('跨行高亮和批注保留段内软换行，移除组合后逐字还原', () => {
  const original = '开头甲\n乙\n丙末尾';
  const s = state(original);
  const result = apply(s, noteTransaction(s, 2, 7, '林', '待确认'));
  assert.equal(result.doc.toString(), '开头{==甲\n乙\n丙==}{>>林|NOTE: 待确认<<}末尾');
  const items = scanCritic(result.doc).items;
  assert.deepEqual(items.map(i => i.line), [1, 3]);
  assert.equal(manage(result, 0, 'edit', '合并'), undefined);
  assert.equal(apply(result, manage(result, 1, 'removePair')).doc.toString(), original);
  for (const source of ['甲\n\n乙', '甲  \n乙', '甲\n# 乙', '甲\n- 乙', '甲\n`乙`', '甲\n[乙](url)', '甲\n乙\n']) {
    assert.equal(noteTransaction(state(source), 0, source.length, '', '注'), undefined, source);
  }
  for (const kind of ['add','delete','replace']) assert.equal(createCriticTransaction(s,2,7,kind,'新'), undefined);
});

test('预览按设置解析行内标记，切换不改源码，回复不显示内部编号', () => {
  let enabled = false;
  const md = new MarkdownIt();
  installCriticPreview(md, () => enabled);
  const source = '{==甲\n乙==}{>>组|陈|REPLY[mid=2;to=1]: 收到<<}';
  const raw = md.render(source);
  assert.doesNotMatch(raw, /class="critic-/);
  enabled = true;
  assert.match(md.render(source), /critic-highlight[\s\S]+critic-comment">陈 · 收到/);
  assert.doesNotMatch(md.render(source), /mid=/);
  enabled = false;
  assert.equal(md.render(source), raw);
});

test('只读文档和伪造快照禁止写入', () => {
  const source = '字{++新++}{==原文==}{>>注<<}';
  const s = EditorState.create({doc: source, extensions: [EditorState.readOnly.of(true)]});
  assert.equal(createCriticTransaction(s, 0, 1, 'highlight'), undefined);
  for (const action of ['edit','accept','reject','remove','removePair']) {
    for (const i of [0,1,2]) assert.equal(manage(s, i, action, '值'), undefined);
  }
  const writable = state(source), review = scanCritic(writable.doc);
  const fake = { ...review.items[0], from: 0 };
  assert.equal(criticTransaction(writable, review, fake, 'accept'), undefined);
  assert.equal(criticTransaction(writable, { doc: writable.doc, items: [fake] }, fake, 'accept'), undefined);
});
