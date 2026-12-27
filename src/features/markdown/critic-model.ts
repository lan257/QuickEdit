import { isolateHistory } from "@codemirror/commands";
import type { EditorState, Text, TransactionSpec } from "@codemirror/state";
import MarkdownIt, { type Token } from "markdown-it";
import { installImageSyntax } from "./image-syntax.ts";
import { installTablePages } from './table-pages.ts';

export type CriticKind = "add" | "delete" | "replace" | "highlight" | "comment";
export interface CriticItem {
  from: number;
  to: number;
  line: number;
  kind: CriticKind;
  before: string;
  after: string;
  note: string;
}

const delimiters = new Map<string, [string, CriticKind]>([
  ["++", ["++", "add"]], ["--", ["--", "delete"]], ["~~", ["~~", "replace"]],
  ["==", ["==", "highlight"]], [">>", ["<<", "comment"]],
]);

function decode(raw: string, from: number, table: boolean): CriticItem | undefined {
  const pair = delimiters.get(raw.slice(1, 3));
  if (!pair || !raw.endsWith(pair[0] + "}")) return;
  const kind = pair[1];
  const body = raw.slice(3, -3);
  // Only highlights can span soft breaks in one Markdown paragraph.
  if (body.includes('\n') && (kind !== 'highlight' || table || /\n\s*\n| {2,}\n/.test(body))) return;
  if (!body.trim() || /[\r`{}]|\\(?!\|)/.test(body) || (table && /(?<!\\)\|/.test(body))) return;
  if (/[\[\]]/.test(body) && (kind !== 'comment' || /[\[\]]/.test(body.replace(/\[mid=[^\[\]]+\](?=:)/g, '')))) return;
  const parts = body.split("~>");
  if (parts.length !== (kind === "replace" ? 2 : 1) || parts.some(part => !part.trim() || /[<>]|~~/.test(part))) return;
  return {
    from, to: from + raw.length, line: 0, kind,
    before: kind === "delete" || kind === "replace" ? parts[0] : "",
    after: kind === "add" ? body : kind === "replace" ? parts[1] : "",
    note: kind === "highlight" || kind === "comment" ? body.replace(/\\\|/g, "|") : "",
  };
}

// Both preview and its source mapper use this application preference.
let inlinePreview = false;
export function setInlinePreview(enabled: boolean) { inlinePreview = enabled; }
export const inlinePreviewEnabled = () => inlinePreview;

export function previewNote(item: CriticItem) {
  if (item.kind !== 'comment') return item.note;
  const { author, text } = criticEditFields(item);
  return author ? `${author} · ${text}` : text;
}

// Render literal text only. Reuse the same token in the selection mapper so that
// selecting text after a replacement or comment still maps to the right source.
export function installCriticPreview(md: typeof parser, enabled: () => boolean = () => true) {
  md.inline.ruler.before('text', 'critic_preview', (state, silent) => {
    const { pos, src } = state;
    if (silent || state.linkLevel || src[pos] !== '{' || !enabled() || !delimiters.has(src.slice(pos+1, pos+3))) return false;
    const end = src.indexOf('}', pos + 3);
    if (end < 0 || end >= state.posMax || src.startsWith('~~', pos-2) || src.startsWith('~~', end+1)) return false;
    const raw = src.slice(pos, end+1);
    const item = decode(raw, pos, false);
    if (!item) return false;
    const token = state.push('critic_preview', '', 0);
    token.markup = raw; token.meta = { item };
    state.pos = end+1;
    return true;
  });
  md.renderer.rules.critic_preview = (tokens, i) => {
    const item = tokens[i].meta!.item as CriticItem;
    const escape = md.utils.escapeHtml;
    const removed = item.before ? `<del>${escape(item.before)}</del>` : '';
    const added = item.after ? `<ins>${escape(item.after)}</ins>` : '';
    return `<span class="critic-${item.kind}">${removed}${added}${escape(previewNote(item))}</span>`;
  };
}

// This parser never renders HTML or opens links. Include raw HTML and all URL schemes
// in the syntax it protects, even when the preview would refuse to display them.
const parser = new MarkdownIt({ html: true });
parser.validateLink = () => true;
installImageSyntax(parser);
installTablePages(parser, 'ranges');
parser.inline.ruler.before("text", "critic", (state, silent) => {
  if (silent || state.src[state.pos] !== "{" || state.linkLevel || state.src !== state.env.criticSource) return false;
  const item = (state.env.criticItems as Map<number, CriticItem>).get(state.pos);
  if (!item) return false;
  state.push("critic", "", 0).meta = { item };
  state.pos += item.to - item.from;
  return true;
});

function scanInline(src: string, offset: number, table: boolean, env: Record<string, unknown>, items: CriticItem[], checkSyntax = false) {
  if (!checkSyntax && !src.includes('{')) return;
  const candidates = new Map<number, CriticItem>();
  let depth = 0, start = -1;
  // Discard the entire enclosing group on nesting, including otherwise valid inner edits.
  for (let pos = 0; pos < src.length; pos++) {
    if (src[pos] === "{") start = depth++ === 0 ? pos : -1;
    if (src[pos] !== "}" || !depth || --depth || start < 0) continue;
    if (src.startsWith("~~", start - 2) || src.startsWith("~~", pos + 1)) continue;
    const item = decode(src.slice(start, pos + 1), offset + start, table);
    if (item) candidates.set(start, item);
  }
  if (!checkSyntax && !candidates.size) return;
  const tokens: Token[] = [];
  parser.inline.parse(src, parser, { ...env, criticSource: src, criticItems: candidates }, tokens);
  let strike = 0;
  for (const token of tokens) {
    if (token.tag === "s") strike += token.nesting;
    if (strike || token.type !== "critic") continue;
    const item = token.meta!.item as CriticItem;
    if (table) inTable.add(item);
    items.push(item);
  }
  if (checkSyntax) {
    // A space in a new comment can turn a link destination into ordinary text.
    // Compare the original structure too, including shortcut reference links.
    return JSON.stringify(tokens.filter(t => t.nesting || t.type === 'image' || t.type === 'html_inline')
      .map(t => [t.type, t.attrs, t.content]));
  }
}

interface Review { doc: Text; items: readonly CriticItem[] }
const reviews = new WeakMap<Text, Review>();
const inTable = new WeakSet<CriticItem>();
export function criticInTable(item: CriticItem) { return inTable.has(item); }

function parseBlocks(source: string, targetLine?: number) {
  const env = { targetLine };
  const blocks: Token[] = [];
  parser.block.parse(source, parser, env, blocks);
  return { blocks, env };
}

export function scanCritic(doc: Text): Review {
  const cached = reviews.get(doc);
  if (cached) return cached;
  const items: CriticItem[] = [];
  const source = doc.toString();
  const { blocks, env } = /\{(?:\+\+|--|~~|==|>>)/.test(source) ? parseBlocks(source) : { blocks: [], env: {} };
  // Use original LF/UTF-16 slices instead of rendered token text. In particular the
  // table rule strips the backslashes in \| and omits source maps on individual cells.
  for (const block of blocks) {
    if (!block.map || (block.type !== "inline" && block.type !== "tr_open")) continue;
    const from = doc.line(block.map[0] + 1).from;
    const to = doc.line(block.map[1]).to;
    scanInline(source.slice(from, to), from, block.type === "tr_open", env, items);
  }
  for (const item of items) {
    item.line = doc.lineAt(item.from).number;
    Object.freeze(item);
  }
  const review = Object.freeze({ doc, items: Object.freeze(items) });
  reviews.set(doc, review);
  return review;
}

function change(from: number, to: number, insert: string): TransactionSpec {
  return {
    changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true,
    annotations: isolateHistory.of("full"), userEvent: "input.critic",
  };
}

const unsafe = /[\r\n{}<>`\[\]\\\0]|~~/;
const plain = (value: string) => !!value.trim() && !unsafe.test(value);
const literal = (value: string) => value.replace(/\\\|/g, '|');
const encode = (value: string, table: boolean) => table ? value.replace(/\|/g, '\\|') : value;

function commentFields(body: string) {
  // Author|NOTE: is editable. Treat other protocols, thread IDs and reply IDs as opaque.
  const match = /^((?:[^|\[\]]+\|)*?)([a-zA-Z][\w-]*)(\[mid=[^\[\]]+\])?:[ \t]*/.exec(body);
  if (!match || !(match[1] || match[3])) return { text: body, author: '', lockedAuthor: false, prefix: '' };
  const fields = literal(match[1]).slice(0, -1).split('|');
  // The optional timestamp follows the author, including in threaded replies.
  const dated = fields.length > 1 && /^\d{8} \d{2}:\d{2}(?::\d{2})?$/.test(fields[fields.length - 1].trim());
  const author = fields[fields.length - (dated ? 2 : 1)].trim();
  return { text: body.slice(match[0].length), author,
    lockedAuthor: !!match[3] || fields.length !== 1 || match[2] !== 'NOTE', prefix: match[0] };
}

export function criticEditFields(item: CriticItem) {
  if (item.kind === 'comment') {
    const { text, author, lockedAuthor } = commentFields(item.note);
    return { text, author, lockedAuthor };
  }
  return { text: literal(item.after || item.before || item.note), author: '', lockedAuthor: false };
}

function commentBody(text: string, author: string, table: boolean) {
  if (!plain(text) || unsafe.test(author) || author.includes('|')) return;
  return encode((author.trim() ? `${author.trim()}|NOTE: ` : '') + text.trim(), table);
}

function marker(kind: CriticKind, body: string, before: string): string {
  switch (kind) {
    case 'add': return `{++${body}++}`;
    case 'delete': return `{--${body}--}`;
    case 'replace': return `{~~${before}~>${body}~~}`;
    case 'highlight': return `{==${body}==}`;
    case 'comment': return `{>>${body}<<}`;
  }
}

// Block context is needed for fences, reference links and tables. Only tokenize the
// affected inline block, even when a signed comment needs escaped table pipes.
function insertionContext(doc: Text, from: number, to: number) {
  const line = doc.lineAt(from);
  const { blocks, env } = parseBlocks(doc.toString(), line.number - 1);
  for (const block of blocks) {
    if (!block.map || line.number <= block.map[0] || line.number > block.map[1]) continue;
    if (['code_block', 'fence', 'html_block', 'hr'].includes(block.type)) return;
    if (block.type !== 'inline' && block.type !== 'tr_open') continue;
    const start = doc.line(block.map[0] + 1).from, end = doc.line(block.map[1]).to;
    const table = block.type === 'tr_open';
    if (to > end) return;
    if (to > line.to) {
      // Require a literal substring, without Markdown prefixes stripped by block parsing.
      if (table || !block.content.includes(doc.sliceString(from, to))) return;
      return { start, end, table, env };
    }
    if (table) {
      // Inserting outside a row's outer pipes would shift its columns.
      if (/^\s*\|/.test(line.text) && from <= line.from + line.text.indexOf('|')) return;
      if (/(?<!\\)\|\s*$/.test(line.text) && to > line.from + line.text.lastIndexOf('|')) return;
    } else if (block.content.length !== end - start) {
      // Markdown strips block markers from inline content. Keep list prefixes,
      // quote markers and heading delimiters outside the edited range.
      const value = block.content.split('\n')[line.number - block.map[0] - 1];
      if (!value) return;
      const offset = line.text.lastIndexOf(value);
      if (offset < 0 || (from < line.from + offset && /\S/.test(line.text.slice(0, offset)))) return;
      if (to > line.from + offset + value.length && /\S/.test(line.text.slice(offset + value.length))) return;
    }
    return { start, end, table, env };
  }
  if (!line.text.trim() && /^ {0,3}$/.test(doc.sliceString(line.from, from))) {
    return { start: line.from, end: line.to, table: false, env };
  }
}

export function createCriticTransaction(state: EditorState, from: number, to: number, kind: CriticKind,
  text = '', author = ''): TransactionSpec | undefined {
  const { doc } = state;
  if (state.readOnly || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > doc.length) return;
  const multiline = to > doc.lineAt(from).to;
  if ((from === to && kind !== 'add') || (multiline && kind !== 'comment' && kind !== 'highlight')) return;
  for (const pos of [from, to]) {
    if (pos > 0 && pos < doc.length && /[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(doc.sliceString(pos - 1, pos + 1))) return;
  }
  const original = doc.sliceString(from, to);
  if (original && !plain(literal(original).replace(/\n/g, ' '))) return;
  if (multiline && original.split('\n').some(line => !line.trim())) return;
  if ((!original || kind === 'replace' || kind === 'comment') && !plain(text)) return;
  const context = insertionContext(doc, from, to);
  if (!context) return;
  const { start, end, table, env } = context;
  if (table && /(?<!\\)\|/.test(original)) return;
  const body = kind === 'comment' ? commentBody(text, author, table)
    : kind === 'replace' || !original ? encode(text, table) : original;
  if (!body) return;
  const highlight = kind === 'comment' ? marker('highlight', original, '') : '';
  const insert = highlight + marker(kind, body, original);
  const items: CriticItem[] = [];
  const block = doc.sliceString(start, end);
  const check = /[\[\]_*~<]/.test(block);
  const edited = block.slice(0, from - start) + insert + block.slice(to - start);
  const syntax = scanInline(edited, start, table, env, items, check);
  const i = items.findIndex(item => item.from === from);
  if (i < 0 || (highlight && (items[i].kind !== 'highlight' || items[i].to !== from + highlight.length))) return;
  const item = items[highlight ? i + 1 : i];
  if (item?.kind !== kind || item.from !== from + highlight.length || item.to !== from + insert.length) return;
  if (check && scanInline(block, start, table, env, [], true) !== syntax) return;
  return change(from, to, insert);
}

export function noteTransaction(state: EditorState, from: number, to: number, author: string, text: string) {
  return createCriticTransaction(state, from, to, 'comment', text, author);
}

export function criticTransaction(state: EditorState, review: Review, item: CriticItem,
  action: 'accept' | 'reject' | 'remove' | 'removePair' | 'edit', text = '', author?: string): TransactionSpec | undefined {
  if (state.readOnly || state.doc !== review.doc || reviews.get(state.doc) !== review) return;
  const index = review.items.indexOf(item);
  if (index < 0) return;
  const { from, to, kind } = item;
  if (action === 'accept' || action === 'reject') {
    if (kind === 'comment' || kind === 'highlight') return;
    return change(from, to, action === 'accept' ? item.after : item.before);
  }
  if (action === 'removePair') {
    const prev = review.items[index - 1];
    if (kind !== 'comment' || prev?.kind !== 'highlight' || prev.to !== from) return;
    return change(prev.from, to, state.doc.sliceString(prev.from + 3, prev.to - 3));
  }
  if (action === 'remove') {
    if (kind === 'comment') return change(from, to, '');
    if (kind === 'highlight') return change(from, to, state.doc.sliceString(from + 3, to - 3));
    return;
  }
  if (action !== 'edit' || !plain(text) || item.note.includes('\n')) return;
  const table = inTable.has(item);
  let body: string | undefined = encode(text, table);
  if (kind === 'comment') {
    const raw = state.doc.sliceString(from + 3, to - 3);
    const fields = commentFields(raw);
    if (/[\[\]]/.test(fields.text)) return;
    body = fields.lockedAuthor ? fields.prefix + encode(text.trim(), table)
      : commentBody(text, author ?? criticEditFields(item).author, table);
  }
  if (!body) return;
  const insert = marker(kind, body, item.before);
  if (!decode(insert, from, table) || insert === state.doc.sliceString(from, to)) return;
  return change(from, to, insert);
}
