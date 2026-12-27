import { collectTextMatches } from '../../editor/find-matches.ts';

export type Mode = 'file' | 'text' | 'note' | 'command' | 'compare';
export interface Hit {
  path: string;
  line?: number;
  snippet?: string;
  noteId?: string;
  tags?: string[];
  resolved?: boolean;
  draft?: boolean;
}
export interface Results { hits: Hit[]; scanned: number; truncated: boolean; skipped: number }
export interface Draft { path: string; content: string }

// CodeMirror stores LF and UTF-16 positions. Never apply byte offsets from a disk search.
export function locate(text: string, query: string, sensitive: boolean) {
  return collectTextMatches(text, query, sensitive, 1)[0] ?? null;
}

export function mergeDrafts(result: Results, drafts: Draft[], query: string, sensitive: boolean): Results {
  if (!drafts.length || !query) return result;
  const paths = new Set<string>();
  const hits: Hit[] = [];
  for (const { path, content } of drafts) {
    const key = path.toLowerCase();
    if (paths.has(key)) continue;
    paths.add(key);
    let line = 1;
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), sensitive ? 'g' : 'gi');
    let start = 0;
    while (hits.length <= 500) {
      const match = pattern.exec(content);
      if (!match) break;
      for (let i = start; i < match.index; i++) if (content[i] === '\n') line++;
      const end = content.indexOf('\n', pattern.lastIndex);
      const left = Math.max(start, content.lastIndexOf('\n', match.index) + 1, match.index - 54);
      const right = Math.min(end < 0 ? content.length : end, pattern.lastIndex + 90);
      hits.push({ path, line, snippet: content.slice(left, right), draft: true });
      if (end < 0) break;
      pattern.lastIndex = start = end + 1;
      line++;
    }
    if (hits.length > 500) break;
  }
  hits.push(...result.hits.filter(h => !paths.has(h.path.toLowerCase())));
  return { ...result, hits: hits.slice(0, 500), truncated: result.truncated || hits.length > 500 };
}
