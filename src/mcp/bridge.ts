import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { revisionOf, type Context } from './context';
import { guides, guideForUri } from './help';


type Session = {root:string; url:string; client:string; history:boolean};
type Request = {id:string; client:string; method:string; params:Record<string,unknown>};
let session: Session | undefined;
let workspaces = ():string[] => [];
let busy = (_path:string) => false;
let listener: Promise<unknown> | undefined;
export const mcpRoot = () => session?.root ?? '';

function ensureActive(current:Session) {
  if (session !== current || !workspaces().includes(current.root)) throw new Error('工作区授权已失效');
}

async function prepare(current:Session, id:string, path:string): Promise<Context> {
  const load = async () => {
    ensureActive(current);
    const full = await invoke<string>('mcp_validate', {client:current.client, id, path});
    if (busy(full)) throw new Error('文档有未保存的编辑或正在保存');
    const {content} = await invoke<{content:string}>('read_text_file', {path:full});
    const revision = await revisionOf(content);
    ensureActive(current);
    if (busy(full)) throw new Error('请先处理未保存的修改');
    return {path:full, text:content, revision};
  };
  const initial = await load();
  return {...initial, client:current.client, history:current.history, async check() {
    const latest = await load();
    if (initial.path !== latest.path || initial.revision !== latest.revision) throw new Error('正文已变化，请重新读取');
  }};
}

async function dispatch({id,client,method,params}:Request) {
  const current = session;
  if (!current || current.client !== client) throw new Error('连接已失效');
  ensureActive(current);
  if (method === 'resources/read' && typeof params.uri === 'string') {
    return {contents:[{uri:params.uri,mimeType:'text/plain',text:guideForUri(params.uri)}]};
  }
  const {name, arguments:input} = params;
  if (method !== 'tools/call' || (name !== 'qe_annotation' && name !== 'qe_snapshot') ||
      !input || typeof input !== 'object' || Array.isArray(input)) throw new Error('工具或参数无效');
  const args = input as Record<string,unknown>;
  if (args.action === 'help') return {content:[{type:'text',text:guides[name]}]};
  if (typeof args.path !== 'string' || !args.path) throw new Error('请提供工作区相对路径 path');
  const ctx = await prepare(current,id,args.path);
  if (name === 'qe_snapshot' && ['read','diff','request_restore'].includes(String(args.action)) && !current.history) {
    if (!window.confirm(`允许本次 MCP 连接读取工作区历史正文并查看差异？历史可能含未保存的草稿。\n${current.root}`)) throw new Error('未授权访问历史正文');
    await ctx.check();
    current.history = ctx.history = true;
  }
  const result = name === 'qe_snapshot' ? await (await import('./snapshot')).snapshot(args,ctx)
    : await (await import('./annotation')).annotation(args,ctx);
  ensureActive(current);
  return {content:[{type:'text',text:JSON.stringify(result)}]};
}

export function setupMcp(roots:typeof workspaces, dirty:typeof busy) {
  workspaces = roots;
  busy = dirty;
}

function connect() {
  let queue = Promise.resolve();
  return listen<Request>('qe-mcp', ({payload}) => {
    queue = queue.then(async () => {
      const result = await dispatch(payload).catch(error => ({isError:true,content:[{type:'text',
        text:error instanceof Error ? error.message : typeof error === 'string' ? error : '操作失败，请检查应用与工作区状态'}]}));
      await invoke('mcp_reply',{id:payload.id,result});
    }).catch(() => { /* 已撤销或等待超时 */ });
  });
}

const key = 'quickedit.mcp.connection';
async function start(root:string, token:string) {
  if (!workspaces().includes(root)) throw new Error('请先打开工作区');
  await (listener ??= connect().catch(e => {listener = undefined; throw e;}));
  const info = await invoke<{url:string;client:string}>('mcp_start',{root,token});
  session = {...info,root,history:false};
}

export async function setMcp(root:string) {
  if (!root) {
    if (session) await invoke('mcp_stop');
    session = undefined;
    localStorage.removeItem(key);
    return;
  }
  if (session?.root === root) return;
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2,'0')).join('');
  await start(root, token);
  try { localStorage.setItem(key,JSON.stringify({root,token})); }
  catch (error) { await invoke('mcp_stop'); session = undefined; throw error; }
}

export async function restoreMcp() {
  const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
  if (saved && workspaces().includes(saved.root)) await start(saved.root,saved.token);
}

export async function copyMcpAddress() {
  if (!session) throw new Error('请先在设置 → 常用开启 MCP 并保存');
  ensureActive(session);
  await writeText(session.url);
}
