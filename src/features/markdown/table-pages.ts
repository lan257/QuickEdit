import type { MarkdownIt, Token } from 'markdown-it';

// Page before markdown-it allocates three tokens per cell and the browser builds
// a layout object for every cell. Never split lists, quotes or fenced code.
export function installTablePages(md: MarkdownIt, mode: 'preview' | 'ranges' = 'preview') {
  md.block.ruler.before('table', 'paged_table', (state, start, end, silent) => {
    if (silent || state.level || state.parentType !== 'root' || end - start < 64 || state.env.inPage || state.sCount[start] >= 4) return false;
    const line = (i: number) => state.src.slice(state.bMarks[i], state.eMarks[i]);
    const delimiter = line(start + 1);
    if (!/^ {0,3}\|?\s*:?-+/.test(delimiter) || !delimiter.includes('|') || !line(start).includes('|') || state.sCount[start+1] >= 4) return false;
    const cols = delimiter.split('|').filter(v => v.trim()).length;
    if (!cols || (end - start - 2) * cols <= 12000) return false;
    const header = line(start) + '\n' + delimiter + '\n';
    const check: Token[] = [];
    md.block.parse(header, md, { inPage: true }, check);
    if (check[0]?.type !== 'table_open') return false;

    const first = start + 2;
    let stop = first;
    // Only take ordinary rectangular tables. For ambiguous boundaries leave
    // the entire block to the standard rule, including its cell padding limit.
    for (; stop < end && !state.isEmpty(stop); stop++) {
      const raw = line(stop).trim();
      if (state.sCount[stop] >= 4 || (!raw.startsWith('|') && /^([>#`~*+-]|\d+[.)]\s)/.test(raw))) return false;
      const pipes = raw.match(/(?<!\\)\|/g)?.length ?? 0;
      if (!pipes || pipes + 1 - Number(raw.startsWith('|')) - Number(/(?<!\\)\|$/.test(raw)) !== cols) return false;
    }
    const rows = stop - first;
    if (rows * cols <= 12000) return false;
    // Source editing needs the whole range, including rows on other pages,
    // but never needs individual table cells or their inline token trees.
    if (mode === 'ranges') {
      state.push('table_open', 'table', 1).map = [start, stop];
      for (let i = start; i < stop; i++) {
        if (i === start + 1 || (state.env.targetLine !== i && !line(i).includes('{'))) continue;
        state.push('tr_open', 'tr', 1).map = [i, i+1];
        state.push('tr_close', 'tr', -1);
      }
      state.push('table_close', 'table', -1);
      state.line = stop;
      return true;
    }
    const size = Math.max(1, Math.min(250, Math.floor(2400 / cols)));
    const pages = state.env.tablePages as Map<number, number> | undefined;
    const page = Math.min(pages?.get(start) ?? 0, Math.ceil(rows / size) - 1);
    const from = first + size * page, to = Math.min(stop, from + size);
    const tokens: Token[] = [];
    md.block.parse(header + state.src.slice(state.bMarks[from], state.eMarks[to - 1]), md, { inPage: true }, tokens);
    if (tokens[0]?.type !== 'table_open' || tokens[0].map?.[1] !== to - from + 2) return false;
    for (const token of tokens) {
      if (token.map) {
        const offset = token.map[0] >= 2 ? from - 2 : start;
        token.map = [token.map[0] + offset, token.map[1] + offset];
      }
      state.tokens.push(token);
    }
    const table = tokens[0];
    table.map = [start, stop];
    table.attrSet('data-page', String(page));
    table.attrSet('data-page-size', String(size));
    state.line = stop;
    return true;
  });
}

export function visiblePages(root: HTMLElement) {
  const result = new Map<number, number>();
  for (const table of root.querySelectorAll<HTMLElement>('table[data-page]')) {
    result.set(Number(table.dataset.sourceLine), Number(table.dataset.page));
  }
  return result;
}
