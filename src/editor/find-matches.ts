export interface MatchRange {
  start: number;
  end: number;
}

export const MAX_FIND_MATCHES = 2000;

// 忽略大小写交给正则的 i 标志：先整篇 toLocaleLowerCase 再 indexOf，
// 遇到长度会变化的字符（如 İ）会让后续所有偏移整体错位。
export function collectTextMatches(source: string, query: string, caseSensitive: boolean, limit = MAX_FIND_MATCHES): MatchRange[] {
  const matches: MatchRange[] = [];
  if (!query || query.length > source.length) return matches;
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), caseSensitive ? "g" : "gi");
  let result: RegExpExecArray | null;
  while (matches.length < limit && (result = pattern.exec(source))) {
    matches.push({ start: result.index, end: result.index + result[0].length });
  }
  return matches;
}

// 光标所在位置可命中，选区则从边界继续，避免跳过首字符或紧邻的匹配。
export function nextMatchIndex(matches: MatchRange[], direction: 1 | -1, selection: MatchRange): number {
  if (!matches.length) return -1;
  if (direction === 1) {
    const index = matches.findIndex((match) => match.start >= selection.end);
    return index < 0 ? 0 : index;
  }
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    if (matches[index].end <= selection.start) return index;
  }
  return matches.length - 1;
}
