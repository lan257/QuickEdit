import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { history, redo, undo } from '@codemirror/commands';
import { scanCritic, criticEditFields, criticTransaction } from '../src/features/markdown/critic-model.ts';
import { replyInfo, replyTransaction } from '../src/features/markdown/critic-replies.ts';

const state = doc => EditorState.create({ doc, extensions: [history()] });
const review = s => scanCritic(s.doc);
const message = (s, i) => review(s).items[i];
const info = (s, i) => replyInfo(review(s), message(s, i));
const fields = (s, i) => criticEditFields(message(s, i));
function reply(s, i, text = '收到', author = '') {
  const change = replyTransaction(s, review(s), message(s, i), text, author);
  assert.ok(change);
  return s.update(change).state;
}

test('无署名、署名、日期和外部批注补编号，一步撤销和重做', () => {
  for (const note of ['问题', 'Ada|NOTE: 问题', 'Ada|20261209 08:05|EDIT: 问题', 'rc-1|Ada|20261209 08:05|ASK: 问题']) {
    const s = state(`{==摘录==}{>>${note}<<}{>>相邻<<}`);
    let current = reply(s, 1, '答复', '乙');
    const after = current.doc.toString();
    assert.equal(fields(current, 1).text, '问题');
    assert.equal(fields(current, 1).author, note === '问题' ? '未署名' : 'Ada');
    if (note.includes('|')) assert.ok(after.includes(note.split(': 问题')[0] + '[mid='));
    assert.ok(after.endsWith('答复<<}{>>相邻<<}'));
    assert.equal(info(current, 1).children, 1);
    assert.equal(info(current, 2).parent, message(current, 1));
    assert.deepEqual(fields(current, 2), { text: '答复', author: '乙', lockedAuthor: true });
    const dispatch = tr => { current = tr.state; };
    assert.ok(undo({ state: current, dispatch }));
    assert.equal(current.doc.toString(), s.doc.toString());
    assert.ok(redo({ state: current, dispatch }));
    assert.equal(current.doc.toString(), after);
  }
});

test('公开样例的回复关系和分支顺序，编辑、删除叶子后保留原始字节', () => {
  const original = '{==预算金额==}{>>rc-demo-review|Ada|20261208 09:30|ASK[mid=m-root]: 预算是否包含税费？<<}'
    + '{>>rc-demo-review|Bo|20261209 09:50|REPLY[mid=m-child;to=m-root;kind=NOTE]: 包含税费，已更新说明。<<}'
    + '{>>rc-demo-review|Cy|20261209 10:05|REPLY[mid=m-branch;to=m-child;kind=EDIT]: 请在表格里分列列出未税金额。<<}'
    + '{>>rc-demo-review|Dee|20261209 10:12|REPLY[mid=m-sibling;to=m-root;kind=PRAISE]: 同意在摘要标注预算口径。<<}。';
  const s = state(original);
  assert.equal(info(s, 1).children, 2);
  assert.equal(info(s, 2).children, 1);
  assert.equal(info(s, 3).parent, message(s, 2));
  const added = reply(s, 2, '已确认', 'Lin');
  assert.equal(info(added, 4).parent, message(added, 2));
  assert.equal(info(added, 2).children, 2);
  assert.match(message(added, 4).note, /^rc-demo-review\|Lin\|REPLY\[mid=[^;]+;to=m-child;kind=NOTE\]: 已确认$/);
  const edited = added.update(criticTransaction(added, review(added), message(added, 4), 'edit', '改正')).state;
  assert.equal(edited.doc.toString(), added.doc.toString().replace('已确认', '改正'));
  assert.equal(edited.update(criticTransaction(edited, review(edited), message(edited, 4), 'remove')).newDoc.toString(), original);
  const branch = reply(added, 4);
  assert.equal(info(branch, 5).parent, message(branch, 4));
  assert.equal(info(branch, 4).children, 1);
  assert.equal(info(branch, 6).parent, message(branch, 1));
});

test('表格中补编号、嵌套回复及内容内的竖线只转义一次', () => {
  for (const note of ['普通批注', 'Ada\\|20261209 10:20\\|NOTE: 左\\|右', 't\\|Ada\\|ASK[mid=n]: 左\\|右']) {
    const s = state(`| A | B |\n| --- | --- |\n| {>>${note}<<} | 一 |`);
    const next = reply(reply(s, 0, '甲|乙'), 1, '右|左', 'Bo');
    const row = next.doc.line(3).text;
    assert.equal(row.match(/(?<!\\)\|/g).length, 3);
    assert.ok(!row.includes('\\\\|'));
    assert.equal(fields(next, 0).text, note === '普通批注' ? note : '左|右');
    assert.equal(fields(next, 1).text, '甲|乙');
    assert.equal(fields(next, 2).text, '右|左');
    assert.equal(info(next, 2).parent, message(next, 1));
  }
});

test('有编号的原留言保持不动，不串联其他讨论中的同名编号', () => {
  for (const note of ['NOTE[mid=x]: 原文', '甲|ASK[mid=x]: 原文', 'rc-a|甲|ASK[mid=x]: 原文']) {
    const source = `{>>rc-b|乙|ASK[mid=x]: 其他<<}{>>${note}<<}`;
    const next = reply(state(source), 1);
    assert.ok(next.doc.toString().startsWith(source));
    assert.equal(info(next, 0).children, 0);
    assert.equal(info(next, 1).children, 1);
    assert.equal(info(next, 2).parent, message(next, 1));
  }
});

test('拒绝重复编号、只读、过期或伪造快照和会破坏标记的回复', () => {
  const doc = '{>>甲|ASK[mid=q]: 内容<<}{==高亮==}';
  const s = state(doc), r = review(s), item = message(s, 0);
  const duplicate = state(doc + doc);
  assert.equal(replyTransaction(duplicate, review(duplicate), message(duplicate, 0), '答'), undefined);
  const ambiguous = state(doc + doc + '{>>Bo|REPLY[mid=t;to=q;kind=NOTE]: 答<<}');
  assert.equal(info(ambiguous, 4).parent, undefined);
  assert.equal(info(ambiguous, 0).children, 1);
  assert.equal(info(ambiguous, 2).children, 1);
  const locked = EditorState.create({ doc, extensions: [EditorState.readOnly.of(true)] });
  assert.equal(replyTransaction(locked, review(locked), message(locked, 0), '答'), undefined);
  assert.equal(replyTransaction(reply(s, 0), r, item, '答'), undefined);
  assert.equal(replyTransaction(s, { ...r }, item, '答'), undefined);
  assert.equal(replyTransaction(s, r, { ...item }, '答'), undefined);
  assert.equal(replyTransaction(s, r, message(s, 1), '答'), undefined);
  assert.equal(replyTransaction(s, r, item, '答', '甲|乙'), undefined);
  for (const bad of [' ', 'a\nb', '`', '\\', '{}', '<<', '[mid=x]', '~~']) {
    assert.equal(replyTransaction(s, r, item, bad), undefined);
  }
});
