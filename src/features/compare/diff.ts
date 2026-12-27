const MAX_CHARS = 8 * 1024 * 1024;
const MAX_LINES = 120_000;
const MAX_PAIRS = 800_000;

export interface DiffRow {
  left: number | null;
  right: number | null;
  group: number;
}

function lines(text: string): string[] {
  if (!text) return [];
  if (text.length > MAX_CHARS) throw new RangeError("单份文本超过 8,388,608 个 UTF-16 代码单元，请分段对比。");
  const result = text.split(/\r\n?|\n/, MAX_LINES + 1);
  if (result.length > MAX_LINES) throw new RangeError("单份文本超过 12 万行，请分段对比。");
  return result;
}

function lowerBound(values: number[], target: number): number {
  let lo = 0, hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Hunt–Szymanski. For dense matches, keep a bounded window along the diagonal.
function align(left: string[], right: string[], start: number, endL: number, endR: number) {
  const matches: [number, number][] = [];
  if (start === endL || start === endR) return { matches, approximate: false };
  const positions = new Map<string, number[]>();
  for (let j = start; j < endR; j++) {
    const list = positions.get(right[j]);
    if (list) list.push(j);
    else positions.set(right[j], [j]);
  }
  let pairs = 0;
  for (let i = start; i < endL; i++) pairs += positions.get(left[i])?.length ?? 0;
  const limit = pairs > MAX_PAIRS ? Math.floor(MAX_PAIRS / (endL - start)) : Infinity;
  const history = new Int32Array(Math.min(pairs, MAX_PAIRS) * 3);
  const tails: number[] = [];
  const pointers: number[] = [];
  let next = 0;
  for (let i = start; i < endL; i++) {
    const list = positions.get(left[i]);
    if (!list) continue;
    let first = 0;
    if (list.length > limit) {
      const center = start + (i - start) * (endR - start) / (endL - start);
      first = Math.max(0, Math.min(list.length - limit, lowerBound(list, center) - Math.floor(limit / 2)));
    }
    for (let k = Math.min(list.length, first + limit) - 1; k >= first; k--) {
      const j = list[k];
      const length = lowerBound(tails, j);
      if (tails[length] === j) continue;
      tails[length] = j;
      pointers[length] = next;
      history[next++] = i;
      history[next++] = j;
      history[next++] = pointers[length - 1] ?? -1;
    }
  }
  for (let at = pointers[tails.length - 1] ?? -1; at >= 0; at = history[at + 2]) {
    matches.push([history[at], history[at + 1]]);
  }
  return { matches: matches.reverse(), approximate: pairs > MAX_PAIRS };
}

export function compareLines(leftText: string, rightText: string) {
  const left = lines(leftText), right = lines(rightText);
  const rows: DiffRow[] = [];
  const groups: number[] = [];
  let added = 0, removed = 0, modified = 0;
  let i = 0, j = 0, endL = left.length, endR = right.length;
  function equal() {
    rows.push({ left: i++, right: j++, group: -1 });
  }
  while (i < endL && j < endR && left[i] === right[j]) equal();
  while (endL > i && endR > j && left[endL - 1] === right[endR - 1]) {
    endL--;
    endR--;
  }
  const { matches, approximate } = align(left, right, i, endL, endR);
  function gap(toL: number, toR: number) {
    while (i < toL || j < toR) {
      if (i < toL && j < toR && left[i] === right[j]) {
        equal();
        continue;
      }
      if (!rows.length || rows[rows.length - 1].group < 0) groups.push(rows.length);
      if (i === toL) added++;
      else if (j === toR) removed++;
      else modified++;
      rows.push({ left: i < toL ? i++ : null, right: j < toR ? j++ : null, group: groups.length - 1 });
    }
  }
  for (const [a, b] of matches) {
    gap(a, b);
    equal();
  }
  gap(endL, endR);
  while (i < left.length) equal();
  return { left, right, rows, groups, added, removed, modified, approximate };
}

export function changedSpan(a: string, b: string) {
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  if (start && /[\uD800-\uDBFF]/.test(a[start - 1])) start--;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  if (endA < a.length && /[\uDC00-\uDFFF]/.test(a[endA])) {
    endA++;
    endB++;
  }
  return { start, endA, endB };
}
