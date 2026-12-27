import MarkdownIt, { type Token } from "markdown-it";
import { installImageSyntax } from "../../features/markdown/image-syntax";
import { installCriticPreview, inlinePreviewEnabled, previewNote, type CriticItem } from '../../features/markdown/critic-model';
import { installTablePages, visiblePages } from '../../features/markdown/table-pages';
import type { ResolvedAnnotation, TextRange } from "../types";

// Both DOM Range and the editor address UTF-16 code units. Keep linear runs
// compact; a decoded entity (e.g. &#x1F600;) is one indivisible source span.
interface Span {
  source: TextRange;
  preview: TextRange;
}

const parser = new MarkdownIt({ html: false, linkify: false, typographer: false });
const validateLink = parser.validateLink;
parser.validateLink = (url) => /^file:\/\/\//i.test(url) || validateLink(url);
installImageSyntax(parser);
installCriticPreview(parser, inlinePreviewEnabled);
installTablePages(parser);
parser.core.ruler.disable("text_join"); // retain text_special.markup for entities and escapes

// Markdown-it has line maps for blocks but no offsets on inline tokens. Record
// the parser's next position after variable-length syntax (including link URLs
// and reference labels). At the end of a block the next position is its length.
const nextPosition = new WeakMap<Token, number>();
parser.inline.ruler.before("text", "preview_position", (state, silent) => {
  if (!silent && !state.pending) {
    const last = state.tokens[state.tokens.length - 1];
    if (last && !nextPosition.has(last)) nextPosition.set(last, state.pos);
  }
  return false;
});

// Locate each line of a token within its original line, preserving CRLF,
// blockquote/list prefixes, and the backslashes removed by table parsing.
function blockOffsets(source: string, starts: number[], block: Token, row: number, cellStart: number): Int32Array {
  const offsets = new Int32Array(block.content.length).fill(-1);
  let line = (block.map?.[0] ?? row) + (block.type === "fence" ? 1 : 0);
  let local = 0;
  for (const part of block.content.split("\n")) {
    const from = starts[line];
    if (from === undefined || local >= offsets.length) break;
    const to = starts[line + 1] ?? source.length;
    const raw = source.slice(from, to).replace(/[\r\n]+$/, "").replace(/\0/g, "\uFFFD");
    const cell = !block.map;
    const index = cell ? raw.indexOf(part.replace(/\|/g, "\\|"), cellStart - from) : raw.lastIndexOf(part);
    if (index >= 0) {
      let pos = from + index;
      for (let i = 0; i < part.length; i++) {
        if (cell && part[i] === "|") pos++;
        offsets[local + i] = pos++;
      }
    }
    local += part.length;
    if (local < offsets.length && to > from + raw.length) offsets[local] = to - 1;
    local++;
    line++;
  }
  return offsets;
}

// Autolinks can display decoded UTF-8 sequences and IDN labels. Keep the
// characters on either side of each replacement individually selectable.
function mapAutolink(raw: string, visible: string, pos: number, emit: (text: string, start: number, end: number) => void): void {
  let at = 0;
  let rendered = 0;
  for (const match of raw.matchAll(/%[\da-f]{2}(?:%[89ab][\da-f]){0,3}|xn--[\w-]+/gi)) {
    const index = match.index!;
    rendered += index - at;
    emit(raw.slice(at, index), pos + at, pos + index);
    at = index + match[0].length;
    let value = match[0];
    if (!visible.startsWith(value, rendered)) {
      value = value[0] === "%" ? parser.normalizeLinkText(value) : parser.normalizeLinkText(`http://${value}`).slice(7);
    }
    emit(value, pos + index, pos + at);
    rendered += value.length;
  }
  emit(raw.slice(at), pos + at, pos + raw.length);
}

function markdownSpans(source: string, text: string, tablePages: Map<number,number>): Span[] {
  const starts = [0];
  for (const match of source.matchAll(/\r\n?|\n/g)) starts.push(match.index! + match[0].length);
  const spans: Span[] = [];
  let dom = 0;
  let row = 0;
  let cellStart = 0;
  for (const block of parser.parse(source, { tablePages })) {
    if (block.type === "tr_open" && block.map) {
      row = block.map[0];
      cellStart = starts[row];
    }
    if (!["inline", "code_block", "fence"].includes(block.type) || !block.content) continue;
    const offsets = blockOffsets(source, starts, block, row, cellStart);
    if (!block.map) cellStart = offsets[offsets.length - 1] + 1;

    function emit(value: string, start: number, end: number): void {
      if (!value || dom < 0) return;
      // The renderer inserts newlines between blocks and table cells. Never
      // skip visible text to find a matching quote in a different block.
      while (text[dom] === "\n" && !text.startsWith(value, dom)) dom++;
      if (!text.startsWith(value, dom)) { dom = -1; return; }
      const append = (a: number, b: number, length: number) => {
        if (offsets[a] >= 0 && offsets[b - 1] >= offsets[a]) {
          spans.push({ source: { start: offsets[a], end: offsets[b - 1] + 1 }, preview: { start: dom, end: dom + length } });
        }
        dom += length;
      };
      if (value.length !== end - start) return append(start, end, value.length);
      let run = start;
      for (let i = start + 1; i < end; i++) {
        if (offsets[i] !== offsets[i - 1] + 1) {
          append(run, i, i - run);
          run = i;
        }
      }
      append(run, end, end - run);
    }

    let pos = 0;
    let urlEnd = -1;
    if (block.type !== "inline") emit(block.content, 0, block.content.length);
    for (const token of block.children ?? []) {
      const next = nextPosition.get(token) ?? block.content.length;
      switch (token.type) {
        case 'critic_preview': {
          const { before, after, note } = token.meta!.item as CriticItem;
          const inner = pos + 3;
          if (before) emit(before, inner, inner + before.length);
          if (after) emit(after, pos + token.markup.length - 3 - after.length, pos + token.markup.length - 3);
          if (note) emit(previewNote(token.meta!.item as CriticItem), inner, pos + token.markup.length - 3);
          pos += token.markup.length;
          break;
        }
        case "text":
          if (urlEnd > pos) {
            mapAutolink(block.content.slice(pos, urlEnd), token.content, pos, emit);
            pos = urlEnd;
            urlEnd = -1;
          } else {
            emit(token.content, pos, pos + token.content.length);
            pos += token.content.length;
          }
          break;
        case "text_special":
          emit(token.content, pos, pos + token.markup.length);
          pos += token.markup.length;
          break;
        case "code_inline": {
          // Inline code may have one space stripped on each side, including
          // when the closing backticks are the last thing inside a link.
          const inner = pos + token.markup.length;
          const padded = !block.content.startsWith(token.markup, inner + token.content.length);
          const start = inner + Number(padded);
          emit(token.content, start, start + token.content.length);
          pos = start + token.content.length + Number(padded) + token.markup.length;
          break;
        }
        case "softbreak": case "hardbreak": {
          const newline = block.content.indexOf("\n", pos);
          emit("\n", newline, newline + 1);
          pos = next;
          break;
        }
        case "link_open":
          pos++;
          if (token.info === "auto") urlEnd = block.content.indexOf(">", pos);
          break;
        case "link_close": case "image": pos = next; break;
        default: pos += token.markup.length;
      }
      if (dom < 0) return [];
    }
    if (dom < 0) return [];
  }
  return /^\s*$/.test(text.slice(dom)) ? spans : [];
}

const cache = new WeakMap<HTMLElement, { source: string; text: string; pages: string; spans: Span[] }>();
export function clearPreviewProjection(root: HTMLElement) { cache.delete(root); }
function projection(root: HTMLElement, source: string): Span[] {
  const text = root.textContent ?? "";
  const previous = cache.get(root);
  const tablePages = visiblePages(root);
  const pages = JSON.stringify([...tablePages]);
  if (previous?.source === source && previous.text === text && previous.pages === pages) return previous.spans;
  const whole = { start: 0, end: text.length };
  const spans = source === text ? [{ source: whole, preview: whole }] : markdownSpans(source, text, tablePages);
  cache.set(root, { source, text, pages, spans });
  return spans;
}

function convert(spans: Span[], range: TextRange, from: keyof Span): TextRange | null {
  if (range.end <= range.start) return null;
  const to = from === "source" ? "preview" : "source";
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (spans[mid][from].end <= range.start) low = mid + 1;
    else high = mid;
  }
  const first = spans[low];
  if (!first || first[from].start >= range.end) return null;
  while (low + 1 < spans.length && spans[low + 1][from].start < range.end) low++;
  const last = spans[low];
  const linear = (s: Span) => s.source.end - s.source.start === s.preview.end - s.preview.start;
  return {
    start: first[to].start + (linear(first) ? Math.max(0, range.start - first[from].start) : 0),
    end: last[to].end - (linear(last) ? Math.max(0, last[from].end - range.end) : 0),
  };
}

export function previewTarget(root: HTMLElement, source: string, range: TextRange) {
  const offset = convert(projection(root, source), range, 'source')?.start;
  if (offset == null) return null;
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let at = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    at += node.nodeValue?.length ?? 0;
    if (at > offset) return node.parentElement;
  }
  return null;
}

export function mapPreviewSelection(root: HTMLElement, source: string): TextRange | null {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  // Range.toString(), unlike Selection.toString(), counts exactly the same
  // characters as textContent, including neither synthetic tabs nor block breaks.
  const selected = range.toString();
  if (!selected.trim()) return null;
  const prefix = root.ownerDocument.createRange();
  prefix.selectNodeContents(root);
  prefix.setEnd(range.startContainer, range.startOffset);
  const start = prefix.toString().length;
  return convert(projection(root, source), { start, end: start + selected.length }, "preview");
}

export function highlightPreviewAnnotations(root: HTMLElement, items: ResolvedAnnotation[], source: string): void {
  const old = root.querySelectorAll(".md-annotation-hl[data-annotation-id]");
  old.forEach((mark) => mark.replaceWith(...Array.from(mark.childNodes)));
  if (old.length) root.normalize();
  const edges: Array<{ at: number; item: ResolvedAnnotation; opening: boolean }> = [];
  let spans: Span[] | undefined;
  for (const item of items) {
    if (item.entry.scope !== "text-range" || item.resolution !== "resolved" || !item.range) continue;
    spans ??= projection(root, source);
    const range = convert(spans, item.range, "source");
    if (!range) continue;
    edges.push({ at: range.start, item, opening: true }, { at: range.end, item, opening: false });
  }
  if (!edges.length) return;
  edges.sort((a, b) => a.at - b.at);

  // Sweep the original nodes once. Nested spans give each annotation a jump
  // target even when two ranges are identical or only partially overlap.
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const active = new Set<ResolvedAnnotation>();
  let edge = 0;
  let pos = 0;
  let node = walker.nextNode() as Text | null;
  while (node && edge < edges.length) {
    const next = walker.nextNode() as Text | null;
    const start = pos;
    const end = pos + node.length;
    if ((active.size || edges[edge].at < end) && node.length) {
      const fragment = doc.createDocumentFragment();
      while (pos < end) {
        while (edge < edges.length && edges[edge].at === pos) {
          const { item, opening } = edges[edge++];
          if (opening) active.add(item);
          else active.delete(item);
        }
        const stop = Math.min(end, edges[edge]?.at ?? end);
        const value = node.data.slice(pos - start, stop - start);
        let part: Node = doc.createTextNode(value);
        if (value !== "\n") for (const { entry } of active) {
          const mark = doc.createElement("span");
          mark.className = "md-annotation-hl";
          mark.dataset.annotationId = entry.id;
          mark.title = entry.text;
          mark.appendChild(part);
          part = mark;
        }
        fragment.appendChild(part);
        pos = stop;
      }
      node.replaceWith(fragment);
    }
    pos = end;
    node = next;
  }
}
