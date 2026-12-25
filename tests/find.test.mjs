import assert from "node:assert/strict";
import test from "node:test";
import { collectTextMatches, MAX_FIND_MATCHES, nextMatchIndex } from "../src/editor/find-matches.ts";
import { PdfFind } from "../src/editor/find-pdf.ts";

test("文本查找按字面量匹配，并保持 CodeMirror 的 UTF-16 偏移", () => {
  const text = "İ😺 a.+[X] A.+[x]";
  assert.deepEqual(collectTextMatches(text, "a.+[X]", false), [{ start: 4, end: 10 }, { start: 11, end: 17 }]);
  assert.deepEqual(collectTextMatches(text, "a.+[X]", true), [{ start: 4, end: 10 }]);
  assert.deepEqual(collectTextMatches(text, "", true), []);
});

test("光标命中首字符，紧邻选区可双向导航并循环", () => {
  const matches = collectTextMatches("猫猫猫", "猫", true);
  assert.equal(nextMatchIndex(matches, 1, { start: 0, end: 0 }), 0);
  assert.equal(nextMatchIndex(matches, 1, matches[0]), 1);
  assert.equal(nextMatchIndex(matches, -1, matches[1]), 0);
  assert.equal(nextMatchIndex(matches, -1, matches[0]), 2);
  assert.equal(nextMatchIndex(matches, 1, matches[2]), 0);
  assert.equal(nextMatchIndex([], 1, matches[2]), -1);
});

test("删除当前匹配和替换为包含查询词的长文本后，从插入末端继续", () => {
  for (const insert of ["", "Axxx", "猫猫"]) {
    const matches = collectTextMatches(insert + "猫猫", "猫", true);
    const cursor = insert.length;
    const index = nextMatchIndex(matches, 1, { start: cursor, end: cursor });
    assert.equal(matches[index].start, cursor);
  }
});

test("额外探测一次可以区分恰好到上限与截断", () => {
  const exact = "a".repeat(MAX_FIND_MATCHES);
  const overflow = exact + "aa";
  assert.equal(collectTextMatches(exact, "a", true, MAX_FIND_MATCHES + 1).length, MAX_FIND_MATCHES);
  assert.equal(collectTextMatches(overflow, "a", true, MAX_FIND_MATCHES + 1).length, MAX_FIND_MATCHES + 1);
  assert.equal(collectTextMatches(overflow, "a", true).length, MAX_FIND_MATCHES);
});

function mockPdf(pages) {
  const calls = [];
  const source = new PdfFind({
    numPages: pages.length,
    async getPage(number) {
      calls.push(number);
      const items = pages[number - 1];
      if (!items) throw Error("page error");
      return { getTextContent: async () => ({ items }) };
    },
  }, new Map());
  return { source, calls };
}

test("PDF 合并行内文字、隔开行和页，跳过故障页后仍定位正确页码", async () => {
  const { source, calls } = mockPdf([
    [{ str: "首" }, { str: "行", hasEOL: true }, { str: "下一行" }],
    null,
    [{ str: "末页" }],
  ]);
  const text = await source.readText();
  assert.equal(text, "首行\n下一行\n\n末页\n");
  assert.equal(source.failedPages, 1);
  const pages = [];
  const handler = { locate: ({ page }) => pages.push(page) };
  source.select(collectTextMatches(text, "首行", true)[0], handler);
  source.select(collectTextMatches(text, "末页", true)[0], handler);
  assert.deepEqual(pages, [1, 3]);
  assert.equal(await source.readText(), text);
  assert.deepEqual(calls, [1, 2, 3]);
});

test("关闭 PDF 查找中止后续提取，重新查找复用已读取的页", async () => {
  const { source, calls } = mockPdf([[{ str: "A" }], [{ str: "B" }]]);
  const first = source.readText();
  source.clear();
  assert.equal(await first, null);
  assert.deepEqual(calls, [1]);
  const second = source.readText();
  source.clear();
  const third = source.readText();
  assert.equal(await second, null);
  assert.equal(await third, "A\nB\n");
  assert.deepEqual(calls, [1, 2]);
});
