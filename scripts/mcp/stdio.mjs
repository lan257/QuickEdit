import { createInterface } from 'node:readline';
import { annotation } from '../../src/mcp/annotation.ts';
import { snapshot } from '../../src/mcp/snapshot.ts';
import { guides, guideForUri } from '../../src/mcp/help.ts';
import { context } from './disk.mjs';

const protocols = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const resources = ['snapshot', 'annotation'].map(name => ({
  uri: `quickedit://help/${name}`, name: `qe_${name}`, mimeType: 'text/plain',
}));
function tool(name, description, actions, fields) {
  const properties = Object.fromEntries(['path', 'cursor', ...fields].map(f => [f, { type: 'string' }]));
  properties.action = { type: 'string', enum: ['help', ...actions] };
  return { name, description: `${description}。推荐本机绝对路径，先用 action=help 查看用法。`,
    inputSchema: { type: 'object', required: ['action'], properties, additionalProperties: false } };
}
const tools = [
  tool('qe_annotation', '查询、添加、更新或解决 QuickEdit 批注', ['list','get','add','update','resolve'],
    ['annotationId','revision','annotationRevision','quote','prefix','suffix','text','status']),
  tool('qe_snapshot', '列出、创建、读取、对比和恢复 QuickEdit 快照', ['list','create','read','diff','request_restore'],
    ['name','snapshotId','otherSnapshotId','revision']),
];
const content = text => [{ type: 'text', text }];
const failure = (code, message) => ({ error: { code, message } });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

async function dispatch({ method, params = {} }) {
  if (!object(params)) return failure(-32602, 'Invalid params');
  switch (method) {
    case 'initialize': return { result: {
      protocolVersion: protocols.includes(params.protocolVersion) ? params.protocolVersion : protocols[0],
      capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'QuickEdit', version: __QE_VERSION__ },
    } };
    case 'ping': return { result: {} };
    case 'tools/list': return { result: { tools } };
    case 'resources/list': return { result: { resources } };
    case 'resources/templates/list': return { result: { resourceTemplates: [] } };
    case 'resources/read': {
      const resource = resources.find(item => item.uri === params.uri);
      if (!resource) return failure(-32002, 'Unknown resource');
      return { result: { contents: [{ uri: params.uri, mimeType: resource.mimeType, text: guideForUri(params.uri) }] } };
    }
    case 'tools/call': {
      const { name, arguments: args } = params;
      const schema = tools.find(item => item.name === name)?.inputSchema.properties;
      if (!schema || !object(args) || !schema.action.enum.includes(args.action) ||
          Object.keys(args).some(k => !Object.hasOwn(schema, k) || typeof args[k] !== 'string')) {
        return failure(-32602, '未知工具或参数无效，请先查看 tools/list。');
      }
      if (args.action === 'help') return { result: { content: content(guides[name]) } };
      try {
        const ctx = await context(args.path, name);
        const value = await (name === 'qe_snapshot' ? snapshot : annotation)(args, ctx);
        return { result: { content: content(JSON.stringify(value)) } };
      } catch (e) {
        return { result: { isError: true, content: content(e.message || '无法访问文档，请核对文件和权限。') } };
      }
    }
    default: return failure(-32601, 'Method not found');
  }
}

function send(id, body) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\n');
}
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  if (!line.trim()) continue;
  let req;
  try { req = JSON.parse(line); } catch { send(null, failure(-32700, 'Parse error')); continue; }
  if (!object(req) || req.jsonrpc !== '2.0' || typeof req.method !== 'string' ||
      ('id' in req && !['number','string'].includes(typeof req.id))) {
    send(null, failure(-32600, 'Invalid Request'));
    continue;
  }
  // Notifications have no response and must never trigger a tool mutation.
  if ('id' in req) send(req.id, await dispatch(req));
}
