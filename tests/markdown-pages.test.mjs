import test from 'node:test';
import assert from 'node:assert/strict';
import MarkdownIt from 'markdown-it';
import { installTablePages } from '../src/features/markdown/table-pages.ts';
import { EditorState } from '@codemirror/state';
import { createCriticTransaction, scanCritic } from '../src/features/markdown/critic-model.ts';

const md = new MarkdownIt();
installTablePages(md);
const table = '| a | b | c | d |\n| - | - | - | - |\n' +
  Array.from({length: 4001}, (_, i) => `| ${i} | x | y | a\\|b |`).join('\n');

test('dense tables preserve subsequent blocks, cell syntax and source line numbers on every page', () => {
  const source = '# start\n\n' + table + '\n\n## after';
  for (const page of [0, 8, 16, 20]) {
    const tokens = md.parse(source, {tablePages: new Map([[2, page]])});
    assert.deepEqual(tokens.find(t => t.type === 'table_open').map, [2, 4005]);
    assert.deepEqual(tokens.at(-3).map, [4006,4007]);
    const rows = tokens.filter(t => t.type === 'tr_open');
    assert.equal(rows.length, page >= 16 ? 2 : 251);
    assert.equal(rows[1].map[0], 4 + Math.min(page,16)*250);
    assert.ok(tokens.some(t=>t.content === 'a|b'));
    assert.ok(tokens.length < 4000);
  }
});

test('normal tables, code fences, indentation and ragged tables retain native parsing', () => {
  const original = new MarkdownIt();
  for (const s of [table.slice(0,1500), '```md\n'+table+'\n```', '    '+table.replaceAll('\n','\n    '), table+'\n| ragged |']) {
    assert.equal(md.render(s), original.render(s));
  }
});

test('review covers all pages and writes only to the requested row', () => {
  let state = EditorState.create({doc:table});
  for (const id of ['4000','2000','0']) {
    const pos = state.doc.toString().indexOf(`| ${id} |`) + 2;
    const change = createCriticTransaction(state, pos, pos+id.length, 'comment', 'check', 'A');
    assert.ok(change);
    state = state.update(change).state;
    assert.ok(state.doc.line(Number(id)+3).text.includes(`{==${id}==}{>>A\\|NOTE: check<<}`));
  }
  assert.deepEqual(scanCritic(state.doc).items.map(t=>t.line), [3,3,2003,2003,4003,4003]);
});
