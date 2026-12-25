import MarkdownIt from "markdown-it";
import { highlightPreviewAnnotations, mapPreviewSelection } from "../src/annotations/renderers/preview-highlight";
import { buildAnchor } from "../src/annotations/text-anchor";
import type { ResolvedAnnotation, TextRange } from "../src/annotations/types";

// Run in a Vite-served page with (await import('/harness/preview-highlight.test.ts')).runPreviewHighlightTests().
export function runPreviewHighlightTests(): string[] {
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
  const root = document.createElement("div");
  document.body.append(root);
  const selection = document.getSelection()!;
  const previous = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  const passed: string[] = [];
  let source = "";
  function render(markdown: string) {
    source = markdown;
    root.innerHTML = md.render(source);
  }
  function item(id: string, start: number, end: number): ResolvedAnnotation {
    const range = { start, end };
    return {
      entry: { id, text: id, scope: "text-range", locator: range, anchor: buildAnchor(source, range), createdAt: "", updatedAt: "" },
      resolution: "resolved", range,
    };
  }
  function select(first: Node, start: number, last: Node, end: number): TextRange | null {
    selection.setBaseAndExtent(first, start, last, end);
    return mapPreviewSelection(root, source);
  }
  function marked(id: string) {
    return Array.from(root.querySelectorAll(`.md-annotation-hl[data-annotation-id="${id}"]`), el => el.textContent).join("");
  }
  function equal(actual: unknown, expected: unknown) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  }
  function test(name: string, check: () => void) {
    try { check(); passed.push(name); }
    catch (error) { throw new Error(`${name}: ${String(error)}`); }
  }
  try {
    test("重复段落和行内重复，反向选择", () => {
      render("相同 相同\n\n相同 相同");
      const text = root.querySelectorAll("p")[1].firstChild!;
      const start = source.lastIndexOf("相同");
      equal(select(text, 5, text, 3), { start, end: start + 2 });
      highlightPreviewAnnotations(root, [item("last", start, start + 2)], source);
      equal(marked("last"), "相同");
      equal(root.querySelector(".md-annotation-hl")!.previousSibling!.textContent, "相同 ");
      equal(root.querySelector("p")!.querySelector("span"), null);
    });
    test("跨格式、段落、列表和 CRLF", () => {
      render("# 开**始**\r\n\r\n> 中[链接](url)\r\n\r\n- 结`尾`。");
      const start = source.indexOf("始");
      const end = source.indexOf("尾") + 1;
      equal(select(root.querySelector("strong")!, 0, root.querySelector("code")!, 1), { start, end });
      highlightPreviewAnnotations(root, [item("span", start, end)], source);
      equal(marked("span"), "始中链接结尾");
      equal(root.querySelector("a")!.getAttribute("href"), "url");
    });
    test("跨表头和重复单元格，保留转义竖线", () => {
      render("| 名 | 名 |\n| --- | --- |\n| a\\|b | **名** |\n| 名 | 名 |");
      const start = source.indexOf("名", source.indexOf("名") + 1);
      const end = source.lastIndexOf("名") + 1;
      equal(select(root.querySelectorAll("th")[1], 0, root.querySelectorAll("td")[3], 1), { start, end });
      highlightPreviewAnnotations(root, [item("cells", start, end)], source);
      equal(marked("cells"), "名a|b名名名");
      equal(root.querySelectorAll("td .md-annotation-hl").length, 4);
    });
    test("HTML 实体、反斜线、Unicode 和字面下划线", () => {
      render("x &amp; \\* &#x1F600; a_b 👩‍💻");
      const text = root.querySelector("p")!.firstChild as Text;
      const start = source.indexOf("&amp;");
      const end = source.indexOf("; a_b") + 1;
      equal(select(text, 2, text, text.data.indexOf(" a_b")), { start, end });
      highlightPreviewAnnotations(root, [item("entity", start, end), item("literal", end + 1, source.length)], source);
      equal(marked("entity"), "& * 😀");
      equal(marked("literal"), "a_b 👩‍💻");
    });
    test("跳过图片和链接目标，保留链接内代码", () => {
      render("![same](same)[` same `](same)same");
      const text = root.querySelector("p")!.lastChild!;
      equal(select(text, 0, text, 4), { start: source.lastIndexOf("same"), end: source.length });
      const code = root.querySelector("code")!;
      const start = source.indexOf(" same ") + 1;
      equal(select(code, 0, code, 1), { start, end: start + 4 });
      highlightPreviewAnnotations(root, [item("url", source.indexOf("](same)") + 2, source.indexOf("](same)") + 6)], source);
      equal(marked("url"), "");
    });
    test("自动链接的百分号编码和后续文字", () => {
      render("<https://example.com/a%20b%E4%B8%ADc>");
      const link = root.querySelector("a")!.firstChild as Text;
      const start = source.indexOf("b%E4");
      equal(select(link, link.data.indexOf("b中"), link, link.length), { start, end: source.length - 1 });
      highlightPreviewAnnotations(root, [item("decoded", start + 1, start + 10)], source);
      equal(marked("decoded"), "中");
    });
    test("多行代码围栏和硬换行", () => {
      render("abc  \nabc\n\n```md\n**abc**\nabc\n```");
      const code = root.querySelector("code")!.firstChild!;
      equal(select(code, 8, code, 11), { start: source.lastIndexOf("abc"), end: source.lastIndexOf("abc") + 3 });
      highlightPreviewAnnotations(root, [item("all", 0, source.length)], source);
      equal(marked("all"), "abc\nabc**abc**\nabc\n");
    });
    test("交叠、完全重合、二次绘制和清空", () => {
      render("**abcdef**");
      const before = root.textContent;
      const items = [item("a", 2, 6), item("b", 4, 8), item("c", 2, 6)];
      for (let n = 0; n < 2; n++) {
        highlightPreviewAnnotations(root, items, source);
        equal([marked("a"), marked("b"), marked("c")], ["abcd", "cdef", "abcd"]);
        equal(root.textContent, before);
        const strong = root.querySelector("strong")!;
        equal(select(strong, 0, strong, strong.childNodes.length), { start: 2, end: 8 });
      }
      highlightPreviewAnnotations(root, [], source);
      equal(root.innerHTML, md.render(source));
    });
    test("已解析长锚点使用完整范围，跳过歧义和漂移", () => {
      render(`**${"长".repeat(300)}**`);
      const resolved = item("long", 0, source.length);
      resolved.entry.anchor!.quote = source.slice(0, 240); // legacy sidecar
      highlightPreviewAnnotations(root, [resolved, { ...item("ambiguous", 2, 6), resolution: "ambiguous" },
        { ...item("orphaned", 2, 6), resolution: "orphaned" }], source);
      equal(marked("long").length, 300);
      equal([marked("ambiguous"), marked("orphaned")], ["", ""]);
    });
    test("DOCX 纯文本坐标保留 Markdown 字面符号", () => {
      root.innerHTML = "<p>**a**</p><p>**a**<b>尾</b></p>";
      source = root.textContent!;
      equal(select(root.querySelectorAll("p")[1], 0, root.querySelector("b")!, 1), { start: 5, end: 11 });
      highlightPreviewAnnotations(root, [item("docx", 5, 11)], source);
      equal(marked("docx"), "**a**尾");
    });
    test("拒绝折叠、越界和纯空白选区", () => {
      render("a b");
      const text = root.querySelector("p")!.firstChild!;
      equal(select(text, 0, text, 0), null);
      equal(select(text, 1, text, 2), null);
      equal(select(text, 0, document.body, document.body.childNodes.length), null);
    });
    return passed;
  } finally {
    selection.removeAllRanges();
    root.remove();
    if (previous) selection.addRange(previous);
  }
}
