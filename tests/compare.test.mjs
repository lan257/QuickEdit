import assert from "node:assert/strict";
import test from "node:test";
import { changedSpan, compareLines } from "../src/features/compare/diff.ts";

test("忽略换行格式，保留空白、空行与文件末尾换行的差异", () => {
  assert.deepEqual(compareLines("", "").rows, []);
  const same = compareLines("甲\r\n\r乙\r", "甲\n\n乙\n");
  assert.deepEqual(same.groups, []);
  assert.deepEqual(same.left, ["甲", "", "乙", ""]);
  assert.equal(compareLines("", "一\n二").added, 2);
  assert.equal(compareLines("甲\n", "甲").removed, 1);
  assert.equal(compareLines("甲\t", "甲 ").modified, 1);
});

test("左右行号与连续差异块对应，新增、删除和修改互不重复", () => {
  const diff = compareLines("a\nb\nc\nd\ne", "a\nB\n+\nc\ne");
  assert.deepEqual(diff.rows.map(row => [row.left, row.right, row.group]), [
    [0, 0, -1], [1, 1, 0], [null, 2, 0], [2, 3, -1], [3, null, 1], [4, 4, -1],
  ]);
  assert.deepEqual(diff.groups, [1, 4]);
  assert.deepEqual([diff.added, diff.removed, diff.modified], [1, 1, 1]);
});

test("重排行与重复行按最长公共子序列对齐", () => {
  const diff = compareLines("x\nx\ny\nx\nz", "z\nx\nx\ny\nx");
  assert.deepEqual([diff.added, diff.removed, diff.modified], [1, 1, 0]);
  assert.deepEqual(diff.groups, [0, 5]);
});

test("穷举短重复序列，验证对齐长度与独立动态规划结果一致且可还原双方", () => {
  const sequences = Array.from({ length: 63 }, (_, i) => (i + 1).toString(2).slice(1).split(""));
  for (const a of sequences) for (const b of sequences) {
    const dp = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
    a.forEach((x, i) => b.forEach((y, j) => {
      dp[i + 1][j + 1] = x === y ? 1 + dp[i][j] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }));
    const { rows } = compareLines(a.join("\n"), b.join("\n"));
    assert.deepEqual(rows.filter(r => r.left !== null).map(r => r.left), a.map((_, i) => i));
    assert.deepEqual(rows.filter(r => r.right !== null).map(r => r.right), b.map((_, i) => i));
    const matches = rows.filter(r => r.group < 0);
    assert.equal(matches.length, dp[a.length][b.length]);
    for (const r of matches) assert.equal(a[r.left], b[r.right]);
  }
});

test("行内标记避开代理对边界，并允许只在一侧插入字符", () => {
  assert.deepEqual(changedSpan("a😺b", "a😸b"), { start: 1, endA: 3, endB: 3 });
  assert.deepEqual(changedSpan("😀日", "🨀日"), { start: 0, endA: 2, endB: 2 });
  assert.deepEqual(changedSpan("天气", "天气好"), { start: 2, endA: 2, endB: 3 });
  assert.deepEqual(changedSpan("<script>", "<b>"), { start: 1, endA: 7, endB: 2 });
});

test("密集重复行限制匹配数量，且仍保留每一行", () => {
  const body = "x\n".repeat(50_000);
  const diff = compareLines(`a\n${body}b`, `c\n${body}d`);
  assert.equal(diff.approximate, true);
  assert.deepEqual(diff.groups, [0, 50_001]);
  assert.equal(diff.rows.length, 50_002);
  assert.equal(diff.modified, 2);
});

test("超出上限时拒绝截断后比较", () => {
  assert.throws(() => compareLines("\n".repeat(120_000), ""), /12 万行/);
  assert.throws(() => compareLines("", "x".repeat(8 * 1024 * 1024 + 1)), /分段对比/);
});
