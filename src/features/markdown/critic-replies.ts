import { isolateHistory } from '@codemirror/commands';
import type { EditorState, TransactionSpec } from '@codemirror/state';
import { criticInTable, scanCritic, type CriticItem } from './critic-model.ts';

type Review = ReturnType<typeof scanCritic>;
interface Message {
  thread: string;
  id: string;
  to: string;
  isReply: boolean;
  blocked: boolean;
  children: number;
  parent?: CriticItem;
}

const header = /^((?:[^|\[\]]+\|)*?)([a-zA-Z][\w-]*)(?:\[mid=([^\[\]]+)\])?(?=:)/;
const index = new WeakMap<Review, Map<CriticItem, Message>>();

function parse(note: string): Message {
  const match = header.exec(note);
  const fields = match?.[1] ? match[1].slice(0, -1).split('|') : [];
  if (fields.length > 1 && /^\d{8} \d{2}:\d{2}(?::\d{2})?$/.test(fields[fields.length - 1].trim())) fields.pop();
  fields.pop(); // author
  const [id, ...attributes] = (match?.[3] ?? '').split(';');
  const targets = attributes.filter(a => a.startsWith('to='));
  const to = targets[0]?.slice(3) ?? '';
  const blocked = /[\[\]]/.test(note.slice(match?.[0].length ?? 0)) || targets.length > 1
    || (!!match?.[3] && (!id.trim() || /[|\s]/.test(id) || attributes.some(a => a.startsWith('mid='))));
  return { thread: fields.join('|'), id, to, isReply: !!to || (!!id && match?.[2] === 'REPLY'), blocked, children: 0 };
}

// IDs belong to a discussion. Imported documents may repeat IDs in different threads.
function messages(review: Review) {
  const cached = index.get(review);
  if (cached) return cached;
  const result = new Map<CriticItem, Message>();
  const byId = new Map<string, { item: CriticItem; duplicate: boolean; children: number }>();
  for (const item of review.items) {
    if (item.kind !== 'comment') continue;
    const message = parse(item.note);
    result.set(item, message);
    if (!message.id) continue;
    const key = `${message.thread}\0${message.id}`;
    const same = byId.get(key);
    if (same) same.duplicate = true;
    else byId.set(key, { item, duplicate: false, children: 0 });
  }
  for (const message of result.values()) {
    if (!message.to) continue;
    const parent = byId.get(`${message.thread}\0${message.to}`);
    if (!parent || message.to === message.id) continue;
    if (!parent.duplicate) message.parent = parent.item;
    parent.children++;
  }
  for (const message of result.values()) {
    if (!message.id) continue;
    const own = byId.get(`${message.thread}\0${message.id}`)!;
    if (own.duplicate) message.blocked = true;
    message.children = own.children;
  }
  index.set(review, result);
  return result;
}

export function replyInfo(review: Review, item: CriticItem): Readonly<Message> | undefined {
  return item.kind === 'comment' ? messages(review).get(item) : undefined;
}

const unsafe = /[\r\n{}<>`\[\]\\\0]|~~/;

export function replyTransaction(state: EditorState, review: Review, item: CriticItem,
  text: string, author = ''): TransactionSpec | undefined {
  if (state.readOnly || state.doc !== review.doc || scanCritic(state.doc) !== review) return;
  const info = replyInfo(review, item);
  if (!info || info.blocked || !text.trim() || unsafe.test(text) || unsafe.test(author) || author.includes('|')) return;
  const table = criticInTable(item);
  const encode = (s: string) => table ? s.replace(/\|/g, '\\|') : s;
  const parentId = info.id || `m-${crypto.randomUUID()}`;
  const thread = info.thread || (info.id ? '' : `rc-${crypto.randomUUID()}`);
  const prefix = thread ? `${thread}|` : '';
  const body = `${prefix}${author.trim() || '未署名'}|REPLY[mid=m-${crypto.randomUUID()};to=${parentId};kind=NOTE]: ${text.trim()}`;
  const child = parse(body);
  if (child.to !== parentId || child.thread !== thread || child.blocked) return;
  const reply = encode(`{>>${body}<<}`);
  if (!info.id) {
    // Only add the missing fields. Preserve original spelling, spaces, dates and escaped pipes.
    const raw = state.doc.sliceString(item.from + 3, item.to - 3);
    const match = header.exec(raw);
    const root = match?.[1]
      ? (info.thread ? '' : encode(prefix)) + match[0] + `[mid=${parentId}]` + raw.slice(match[0].length)
      : encode(`${prefix}未署名|NOTE[mid=${parentId}]: `) + raw;
    const insert = `{>>${root}<<}` + reply;
    return change(item.from, item.to, insert);
  }
  // Append after existing contiguous descendants without crossing unrelated text or a cell boundary.
  const descendants = new Set([item]);
  let end = item.to;
  for (let i = review.items.indexOf(item) + 1; i < review.items.length; i++) {
    const next = review.items[i];
    if (next.from !== end) break;
    const parent = replyInfo(review, next)?.parent;
    if (!parent || !descendants.has(parent)) break;
    descendants.add(next);
    end = next.to;
  }
  return change(end, end, reply);
}

function change(from: number, to: number, insert: string): TransactionSpec {
  return { changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true,
    annotations: isolateHistory.of('full'), userEvent: 'input.critic' };
}
