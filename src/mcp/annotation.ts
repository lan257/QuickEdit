import { invoke } from '@tauri-apps/api/core';
import { annotationPath, hasUnsavedSchemaChanges, loadAnnotations, resolveEntry } from '../annotations/annotation-service.ts';
import { normalizeDocument } from '../annotations/migration.ts';
import { buildAnchor } from '../annotations/text-anchor.ts';
import type { AnnotationEntry, AnnotationState } from '../annotations/types';
import { revisionOf, type Context } from './context.ts';

type Args = Record<string, unknown>;
type Loaded = AnnotationState & { original: { path: string; raw: string | null } };
// A display signature alone cannot confer ownership. Forget ownership on session loss.
const owners = new Map<string, { client: string; fingerprint: string }>();

function field(value: unknown, name: string, limit = 4000) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new Error(`请提供有效的 ${name}（最多 ${limit} 字符）。`);
  return value;
}

function offset(cursor: unknown) {
  if (cursor === undefined) return 0;
  if (typeof cursor !== 'string' || !/^\d{1,9}$/.test(cursor)) throw new Error('cursor 无效。');
  return Number(cursor);
}

function selection(args: Args, source: string) {
  if (args.quote === undefined && args.prefix === undefined && args.suffix === undefined) return { scope: 'general' };
  const quote = field(args.quote, 'quote');
  const { prefix = '', suffix = '' } = args;
  if (typeof prefix !== 'string' || typeof suffix !== 'string' || prefix.length > 4000 || suffix.length > 4000) throw new Error('引用上下文无效。');
  const match = prefix + quote + suffix;
  const index = source.indexOf(match);
  if (index < 0) throw new Error('引用与当前正文不匹配。');
  if (source.indexOf(match, index + 1) >= 0) throw new Error('引用不唯一，请补充 prefix 和 suffix。');
  const start = index + prefix.length;
  const locator = { start, end: start + quote.length };
  return { scope: 'text-range', locator, anchor: buildAnchor(source, locator) };
}

function locate(entry: AnnotationEntry, source: string) {
  if (entry.scope === 'general') return { resolution: 'resolved' };
  if (entry.scope !== 'text-range' || !entry.anchor?.quote) return { resolution: 'orphaned' };
  const { resolution, range } = resolveEntry(source, entry);
  return { resolution, range };
}

function signature(text: unknown, now: string) {
  return `[Agent: QuickEdit MCP, ${now.slice(0, 10)}] ${field(text, 'text').trim()}`;
}

async function load(ctx: Context) {
  const data = await invoke<Loaded>('load_annotations', { targetPath: ctx.path, guarded: true });
  if (!data.original || data.original.path !== data.path || data.document.version > 2) throw new Error('批注版本不兼容。');
  const annotationRevision = await revisionOf(JSON.stringify(data.original));
  const document = normalizeDocument(data.document, ctx.text);
  return { ...data, document, annotationRevision };
}

function samePath(a: string, b: string) {
  const key = (s: string) => s.replace(/\\/g, '/').toLowerCase();
  return key(a) === key(b);
}

function fingerprint(entry: AnnotationEntry) {
  const { anchor, locator } = entry;
  const range = locator && 'start' in locator ? [locator.start, locator.end] : null;
  return revisionOf(JSON.stringify([entry.createdAt, entry.text, entry.source, entry.scope, anchor?.quote, anchor?.prefix, anchor?.suffix, range]));
}

export async function annotation(args: Args, ctx: Context) {
  const { action } = args;
  const state = await load(ctx);
  const { document, annotationRevision } = state;
  const versions = { revision: ctx.revision, annotationRevision };
  const entries = document.annotations;
  if (action === 'list') {
    const start = offset(args.cursor);
    const status = args.status ?? 'open';
    if (status !== 'open' && status !== 'resolved' && status !== 'all') throw new Error('status 应为 open、resolved 或 all。');
    const found = entries.filter(e => status === 'all' || (e.status ?? 'open') === status);
    const items = found.slice(start, start + 10).map(e => ({
      annotationId: e.id, status: e.status ?? 'open', source: e.source ?? 'user',
      scope: e.scope, summary: e.text.slice(0, 160), replies: e.replies?.length ?? 0,
    }));
    return { ...versions, items, cursor: start + 10 < found.length ? String(start + 10) : undefined };
  }
  if (action !== 'get' && action !== 'add' && action !== 'update' && action !== 'resolve') throw new Error('未知批注操作。');
  const now = new Date().toISOString();
  let entry: AnnotationEntry;
  if (action === 'add') {
    entry = { id: crypto.randomUUID(), status: 'open', source: 'agent', createdAt: now, updatedAt: now,
      text: signature(args.text, now), ...selection(args, ctx.text) };
  } else {
    const id = field(args.annotationId, 'annotationId');
    const matches = entries.filter(e => e.id === id);
    if (matches.length !== 1) throw new Error('批注不存在或编号不唯一。');
    entry = matches[0];
  }
  const position = locate(entry, ctx.text);
  if (action === 'get') {
    const start = offset(args.cursor);
    const quote = entry.anchor?.quote ?? '';
    const text = entry.text.slice(start, start + 4000);
    const quoteOffset = Math.max(0, start - entry.text.length);
    const next = start + 4000;
    return { ...versions, annotationId: entry.id, source: entry.source ?? 'user', scope: entry.scope,
      status: entry.status ?? 'open', ...position, text, quote: quote.slice(quoteOffset, quoteOffset + 4000 - text.length),
      cursor: next < entry.text.length + quote.length ? String(next) : undefined };
  }
  if (args.revision !== ctx.revision || args.annotationRevision !== annotationRevision) throw new Error('正文或批注版本已变化，请重新读取。');
  if (position.resolution !== 'resolved') throw new Error('批注定位失效，请在 QuickEdit 中重新定位。');
  const key = JSON.stringify([state.path, entry.id]);
  const owner = owners.get(key);
  const own = !!ctx.client && entry.source === 'agent' && owner?.client === ctx.client && owner.fingerprint === await fingerprint(entry);
  if (action === 'add') {
    entries.push(entry);
  } else if (action === 'update') {
    if (!own) throw new Error('仅允许修改本次连接创建的批注。');
    entry.text = signature(args.text, now);
  } else {
    if (entry.status === 'resolved') return { ...versions, annotationId: entry.id, status: 'resolved' };
    if (!own && !window.confirm(`QuickEdit MCP 请求将以下批注标为已解决。\n文件：${ctx.path}\n批注：${entry.text}\n\n确认标记已解决？`)) {
      return { ...versions, annotationId: entry.id, cancelled: true };
    }
    entry.status = 'resolved';
  }
  entry.updatedAt = now;
  await ctx.check();
  const active = () => samePath(annotationPath(), state.path);
  if (active() && hasUnsavedSchemaChanges()) throw new Error('批注有未保存修改，请稍后重试。');
  await invoke('save_annotations', { targetPath: ctx.path, document, expected: state.original });
  if (action === 'add' || own) owners.set(key, { client: ctx.client, fingerprint: await fingerprint(entry) });
  const result = { revision: ctx.revision, annotationId: entry.id, status: entry.status ?? 'open', saved: true };
  try {
    if (active() && !hasUnsavedSchemaChanges()) await loadAnnotations(ctx.path, ctx.text);
    return { ...result, annotationRevision: (await load(ctx)).annotationRevision };
  } catch {
    return { ...result, warning: '批注已保存，刷新失败，请重新打开文档。' };
  }
}
