import test from 'node:test';
import assert from 'node:assert/strict';
import { locate, mergeDrafts } from '../src/features/workspace/results.ts';

const disk = { hits: [{path:'D:/A.txt',line:1}, {path:'D:/b.txt',line:3}], scanned:2, skipped:0, truncated:false };
const draft = content => ({path:'d:/a.txt',content});

test('literal search returns UTF-16 offsets even after emoji and dotted I', () => {
  assert.deepEqual(locate('🙂İ中文[*]', '中文[*]', false), { start:3, end:8 });
  assert.equal(locate('abc', '', false), null);
  assert.equal(locate('abc', 'A', true), null);
});

test('draft results replace stale disk rows even after deleting all text', () => {
  assert.deepEqual(mergeDrafts(disk, [draft('')], 'a', false).hits, [disk.hits[1]]);
  assert.equal(mergeDrafts(disk, [draft('a')], '', false), disk);
  assert.equal(mergeDrafts(disk, [], 'a', true), disk);
});

test('one match per line, path and query case handled independently', () => {
  const drafts = [draft('🙂\nA A\n\na\nA'), {path:'D:/A.txt',content:'a'}];
  const result = mergeDrafts(disk, drafts, 'a', false);
  assert.deepEqual(result.hits.map(h => h.line), [2,4,5,3]);
  assert.equal(result.hits[0].snippet, 'A A');
  assert.deepEqual(mergeDrafts(disk, drafts, 'a', true).hits.map(h=>h.line), [4,3]);
});

test('show at most 500 results and preserve the backend truncation flag', () => {
  const many = mergeDrafts(disk, [draft('甲\n'.repeat(501))], '甲', false);
  assert.equal(many.hits.length, 500);
  assert.equal(many.hits.at(-1).line, 500);
  assert.ok(many.truncated);
  assert.ok(mergeDrafts({...disk,truncated:true}, [draft('甲')], '甲', false).truncated);
});
