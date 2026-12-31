import type { MarkdownIt, StateInline, Token } from "markdown-it";

interface ImageSpec {
  src: string;
  alt: string;
  end: number;
  title?: string;
  width?: string;
  height?: string;
}

function dimension(value: string | undefined, percent = false): string | undefined {
  if (!value) return;
  if (percent && /^(?:[1-9]\d?|100)%$/.test(value)) return value;
  const pixels = /^(\d{1,5})(?:px)?$/i.exec(value)?.[1];
  if (pixels && +pixels > 0 && +pixels <= 16384) return String(+pixels);
}

// Parse only the data of a single img. Never enable raw HTML or copy attributes
// supplied by a document into the webview, including srcset and inline styles.
function htmlImage(md: MarkdownIt, input: string): ImageSpec | undefined {
  if (!/^<img\s/i.test(input)) return;
  const fields = new Map<string, string>();
  const attribute = /([\w:.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/y;
  let i = 4;
  while (i < input.length) {
    while (/\s/.test(input[i])) i++;
    if (input[i] === '>' || input.startsWith('/>', i)) {
      const src = fields.get('src')?.trim();
      if (!src) return;
      return { src, alt: fields.get('alt') ?? '', title: fields.get('title'),
        width: fields.get('width'), height: fields.get('height'), end: i + (input[i] === '/' ? 2 : 1) };
    }
    attribute.lastIndex = i;
    const match = attribute.exec(input);
    if (!match) return;
    i = attribute.lastIndex;
    const name = match[1].toLowerCase();
    if (['src', 'alt', 'title', 'width', 'height'].includes(name) && !fields.has(name)) {
      fields.set(name, md.utils.unescapeAll(match[2] ?? match[3] ?? match[4] ?? ''));
    }
  }
}

function wikiImage(input: string): ImageSpec | undefined {
  const match = /^!\[\[([^\]\n|]+?\.(?:png|jpe?g|gif|webp|bmp|avif))(?:\|([^\]\n]*))?\]\]/i.exec(input);
  if (!match) return;
  const size = /^(\d{1,5}%?)(?:x(\d{1,5}))?$/i.exec(match[2] ?? '');
  return { src: match[1], alt: size ? '' : match[2] ?? '', end: match[0].length,
    width: size?.[1], height: size?.[2] };
}

// Fallback only after CommonMark rejects the image. Accept literal spaces and
// balanced parentheses in local filenames, plus the common '=320x180' suffix.
function looseImage(md: MarkdownIt, input: string): ImageSpec | undefined {
  const label = /^!\[((?:[^\[\]\\\n]|\\.)*)\]\(/.exec(input);
  if (!label) return;
  let depth = 0;
  let end = label[0].length;
  for (; end < input.length; end++) {
    const ch = input[end];
    if (ch === '\n') return;
    if (ch === '\\' && /[()]/.test(input[end + 1])) { end++; continue; }
    if (ch === '(') depth++;
    if (ch === ')' && !depth--) break;
  }
  if (end >= input.length) return;
  let src = input.slice(label[0].length, end).trim();
  const size = /\s+=(\d{1,5}%?)(?:x(\d{0,5}))?$/i.exec(src);
  if (size) src = src.slice(0, size.index).trimEnd();
  const title = /\s+(["'])([^"']*)\1$/.exec(src);
  if (title) src = src.slice(0, title.index).trimEnd();
  if (src.startsWith('<') && src.endsWith('>')) src = src.slice(1, -1);
  if (!src || /[<>\n"]/.test(src)) return;
  return { src: md.utils.unescapeAll(src.replace(/\\ /g, ' ')), alt: md.utils.unescapeAll(label[1]),
    end: end + 1, title: title?.[2], width: size?.[1], height: size?.[2] };
}

function extraImage(state: StateInline, silent: boolean): boolean {
  const { src, pos, md } = state;
  if (src[pos] !== '<' && !src.startsWith('![', pos)) return false;
  const input = src.slice(pos, Math.min(state.posMax, pos + 8192));
  const spec = src[pos] === '<' ? htmlImage(md, input) : wikiImage(input) ?? looseImage(md, input);
  if (!spec) return false;
  const href = md.normalizeLink(spec.src);
  if (!md.validateLink(href)) return false;
  if (!silent) {
    const token = state.push('image', 'img', 0);
    const text = new state.Token('text', '', 0);
    text.content = token.content = spec.alt;
    token.children = [text];
    token.attrs = [['src', href], ['alt', '']];
    if (spec.title) token.attrSet('title', spec.title);
    sizeImage(token, spec.width, spec.height);
  }
  state.pos += spec.end;
  return true;
}

function sizeImage(token: Token, width?: string, height?: string): void {
  const w = dimension(width, true);
  const h = dimension(height);
  if (w) token.attrSet('width', w);
  if (h) token.attrSet('height', h);
}

// The annotation parser must consume the same number of source characters as
// the preview. Both use this plugin. Fences, inline code and links stay native.
export function installImageSyntax(md: MarkdownIt): void {
  md.inline.ruler.after('image', 'local_image', extraImage);
  md.core.ruler.push('inert_images', ({ tokens }) => {
    for (const block of tokens) for (const token of block.children ?? []) {
      if (token.type !== 'image' || !token.attrs) continue;
      const index = token.attrIndex('src');
      if (index >= 0) token.attrs[index][0] = 'data-md-src';
      const title = token.attrIndex('title');
      if (title >= 0) token.attrs[title][0] = 'aria-description';
      const last = token.children?.[token.children.length - 1];
      if (last?.type !== 'text' || token.attrIndex('width') >= 0) continue;
      const suffix = /\|(\d{1,5}%?)(?:x(\d{1,5}))?$/i.exec(last.content);
      if (suffix && dimension(suffix[1], true)) {
        last.content = last.content.slice(0, suffix.index);
        sizeImage(token, suffix[1], suffix[2]);
      }
    }
  });
}
