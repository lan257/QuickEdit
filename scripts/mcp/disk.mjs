import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, realpath, rename, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, parse, relative, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

// The app installs this file under <data_root>/mcp, including portable builds.
const root = fileURLToPath(new URL('../', import.meta.url));
const archives = join(root, 'snapshots');
const denied = '请选择本机普通文档，不能使用网络路径、设备、链接、批注文件或应用数据。';
const conflict = '文件已变化，请重新读取。';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const windows = process.platform === 'win32';

function parseObject(raw, name) {
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Do not echo document fragments into protocol errors. */ }
  throw Error(`${name}格式无效，未覆盖原文件。`);
}

async function optional(path) {
  try {
    if (!(await lstat(path)).isFile()) throw Error(denied);
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(path));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function locked(path, work) {
  const name = path + '.lock';
  for (let attempt = 0; attempt < 50; attempt++) {
    let handle;
    try { handle = await open(name, 'wx'); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      await delay(20);
      continue;
    }
    try { return await work(); }
    finally { await handle.close(); await unlink(name); }
  }
  throw Error(`文件正在写入，请稍后重试。如程序异常退出，请检查 ${name}`);
}

async function replace(path, bytes, check) {
  const tmp = join(dirname(path), `.quickedit-${randomUUID()}.tmp`);
  const handle = await open(tmp, 'wx', 0o600);
  try {
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
    if (check) await check();
    await rename(tmp, path);
  } catch (error) {
    await unlink(tmp).catch(() => {});
    throw error;
  }
}

async function validate(input, extension) {
  if (!input || input.trim() !== input || /[\\/]$/.test(input)) throw Error(denied);
  if (!isAbsolute(input)) {
    if (input.includes(':')) throw Error(denied);
    const workspace = parseObject(await optional(join(root, 'workspace.json')) ?? '{}', '工作区配置');
    const roots = [...new Set(workspace.workspaces?.map(w => w.path).filter(Boolean))];
    if (roots.length !== 1 || !isAbsolute(roots[0])) throw Error('请使用本机绝对路径。');
    input = roots[0] + sep + input;
  }
  if (windows && !/^[a-z]:[\\/]/i.test(input)) throw Error(denied);
  let current = parse(input).root;
  for (const part of input.slice(current.length).split(/[\\/]/)) {
    if (!part) continue;
    if (/[. ]$|[:\0*?"<>|]|^(?:con|aux|nul|prn|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(part)) throw Error(denied);
    current = join(current, part);
    if ((await lstat(current)).isSymbolicLink()) throw Error(denied);
  }
  const path = await realpath(current);
  const rel = relative(root, path);
  if ((!isAbsolute(rel) && !rel.startsWith('..' + sep)) || (windows && !/^[a-z]:\\/i.test(path)) ||
      [extension, '.qnote'].some(ext => path.toLowerCase().endsWith(ext.toLowerCase())) || !(await lstat(path)).isFile()) {
    throw Error(denied);
  }
  return path;
}

const signatures = { 'utf-8-bom': [239,187,191], 'utf-16le': [255,254], 'utf-16be': [254,255], 'utf-8': [] };
function encode(text, encoding) {
  const bytes = Buffer.from(text, encoding.startsWith('utf-16') ? 'utf16le' : 'utf8');
  if (encoding === 'utf-16be') bytes.swap16();
  return Buffer.concat([Buffer.from(signatures[encoding]), bytes]);
}

async function readDocument(path, limit, binary) {
  const stat = await lstat(path, { bigint: true });
  if (!stat.isFile()) throw Error(denied);
  const target = { name: basename(path), size: Number(stat.size), modifiedTime: Number(stat.mtimeNs / 1000000n) };
  if (binary) return { target, revision: hash(`${stat.size}/${stat.mtimeNs}`), content: '' };
  if (stat.size > limit) throw Error('文件超过 QuickEdit 文本大小限制。');
  const bytes = await readFile(path);
  const encoding = Object.keys(signatures).find(k => signatures[k].every((b, i) => bytes[i] === b));
  const decoder = new TextDecoder(encoding === 'utf-8-bom' ? 'utf-8' : encoding, { fatal: true, ignoreBOM: true });
  const content = decoder.decode(bytes.subarray(signatures[encoding].length));
  if (content.includes('\0')) throw Error('不支持此二进制文件。');
  return { target, content, encoding, revision: hash(bytes) };
}

// The stdio loop serializes requests. Each request reopens the current config
// and captures just one validated document for subsequent invoke calls.
let active;
export async function context(input, name) {
  const config = parseObject(await optional(join(root, 'config.json')) ?? '{}', '应用配置');
  const ext = (config.annotations?.extension ?? '.qnote').trim();
  if (!ext || /[\\/:*?"<>|\0]|[. ]$/.test(ext)) throw Error('批注扩展名无效。');
  const extension = ext.startsWith('.') ? ext : '.' + ext;
  const path = await validate(input, extension);
  const binary = name === 'qe_annotation' && /\.(pdf|docx?|pptx?|xlsx?|png|gif|webp|bmp|jpe?g|ico|avif)$/i.test(path);
  const limit = Math.max(1, config.editor?.maxTextFileSizeMb ?? 1) * 1048576;
  const disk = await readDocument(path, limit, binary);
  const check = async () => {
    if (await validate(path, extension) !== path || (await readDocument(path, limit, binary)).revision !== disk.revision) throw Error(conflict);
  };
  active = { path, note: path + extension, disk, check };
  return { path, text: disk.content, revision: disk.revision, check };
}

async function history(command, { key, expected, raw }) {
  if (!/^[0-9a-f]{64}$/.test(key)) throw Error(denied);
  await mkdir(archives, { recursive: true });
  if (!(await lstat(archives)).isDirectory()) throw Error(denied);
  const file = join(archives, key + '.json');
  if (command === 'history_read') return optional(file);
  return locked(file, async () => {
    if (await optional(file) !== expected) return false;
    await replace(file, raw);
    return true;
  });
}

export async function invoke(command, args) {
  if (command === 'history_read' || command === 'history_write') return history(command, args);
  const { path, note, disk, check } = active;
  if ((args.targetPath ?? args.path) !== path) throw Error(denied);
  switch (command) {
    case 'load_annotations': {
      const raw = await optional(note);
      const document = raw === null ? { version: 2, annotations: [] } : parseObject(raw, '批注文件');
      if (![1,2,undefined].includes(document.version) || !Array.isArray(document.annotations) ||
          document.annotations.some(e => typeof e?.id !== 'string' || typeof e.text !== 'string')) {
        throw Error('批注文件格式无效，未覆盖原文件。');
      }
      document.target = disk.target;
      return { document, path: note, original: { path: note, raw } };
    }
    case 'save_annotations': return locked(note, async () => {
      const original = args.expected;
      const verify = async () => {
        await check();
        if (original.path !== note || await optional(note) !== original.raw) throw Error('批注已变化，请重新读取。');
      };
      const document = { ...args.document, target: disk.target, updatedAt: new Date().toISOString() };
      await replace(note, JSON.stringify(document, null, 2), verify);
    });
    case 'read_text_file':
      await check();
      return { ...disk.target, content: disk.content, encoding: disk.encoding };
    case 'save_text_file': return locked(path, async () => {
      if (args.expectedModifiedTime !== disk.target.modifiedTime || args.expectedSize !== disk.target.size || !disk.encoding) throw Error(conflict);
      await replace(path, encode(args.content, disk.encoding), check);
    });
    default: throw Error('未知存储操作。');
  }
}
