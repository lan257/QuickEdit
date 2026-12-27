import type { RunnerConfig } from '../runners/runner-service';
import { open } from '@tauri-apps/plugin-dialog';

export interface Profile { id: string; name: string; program: string; args: string[] }
export type Entry = RunnerConfig & { id: string };
export const defaults: Profile[] = [
  { id: 'powershell', name: 'Windows PowerShell', program: 'powershell', args: [] },
  { id: 'cmd', name: 'cmd', program: 'cmd', args: [] },
];
export const presets: Entry[] = defaults.map(p => ({ id:p.id, name:p.name, command:p.program, terminalArgs:p.args,
  extensions:[], shell:'direct', args:['{file}'], terminalDefault:p.id === 'powershell' }));

export function entries(raw: unknown, first = false): Entry[] {
  if (!Array.isArray(raw)) throw new Error('运行器配置必须是 JSON 数组。');
  const ids = new Set<string>();
  const rows = raw.map((p, index): Entry => {
    if (typeof p?.name !== 'string' || !p.name.trim() || !Array.isArray(p.extensions) || typeof p.command !== 'string' || !p.command.trim() || /[\r\n\0]/.test(p.command)) throw new Error(`请检查第 ${index+1} 项的名称、扩展名和程序。`);
    if (p.extensions.some((x: unknown) => typeof x !== 'string')) throw new Error(`第 ${index+1} 项的扩展名应为字符串数组。`);
    const id = typeof p.id === 'string' && p.id && p.id !== 'new' && !ids.has(p.id) ? p.id : `user-${crypto.randomUUID()}`;
    ids.add(id);
    const args = (value: unknown) => {
      if (value == null) return [];
      if (!Array.isArray(value) || value.some(a => typeof a !== 'string' || /[\r\n\0]/.test(a))) throw new Error(`第 ${index+1} 项的参数应为单行字符串组成的数组。`);
      return value as string[];
    };
    return { id, name: p.name, command: p.command.trim(), shell: p.shell === 'cmd' || p.shell === 'direct' ? p.shell : 'powershell',
      extensions: extensions(p.extensions.join(' ')), args: args(p.args), terminalArgs: args(p.terminalArgs), terminalDefault: p.terminalDefault === true, terminalHidden:p.terminalHidden === true };
  });
  if (first) rows.push(...presets.filter(p => !ids.has(p.id) && !rows.some(r => r.command.toLowerCase() === p.command)));
  return rows;
}
// 3.2 assigned fixed IDs only to its own presets. Never remove user-created IDs,
// edited commands, hidden entries, file bindings or the user's preferred shell.
export function startupEntries(raw: unknown, initialized = false, migrated = false): Entry[] {
  const rows = entries(raw, !initialized);
  if (!initialized || migrated) return rows;
  return rows.filter(p => {
    if (!['pwsh','py','git','claude','codex','pg','psql'].includes(p.id)) return true;
    return p.name !== p.id || p.command !== p.id || p.shell !== 'direct' || p.extensions.length ||
      p.terminalDefault || p.terminalHidden || JSON.stringify(p.args) !== '["{file}"]' ||
      JSON.stringify(p.terminalArgs) !== (p.id === 'git' ? '["status"]' : '[]');
  });
}
export function extensions(text: string) {
  return Array.from(new Set(text.toLowerCase().split(/[\s,，;；]+/).filter(Boolean).map(x => x.startsWith('.') ? x : '.' + x)));
}
export function toProfile(row: Entry): Profile {
  return { id:row.id, name:row.name, program:row.command, args:row.terminalArgs || [] };
}
export type Detect = (programs: string[]) => Promise<(string | null)[]>;
export function profileDialog(rows: Entry[], active: string, update: (rows: Entry[]) => Promise<void>, detect: Detect, staging = false) {
  const dialog = document.createElement('dialog');
  dialog.id = 'terminalProfilesDialog';
  dialog.setAttribute('aria-labelledby','terminalProfilesTitle');
  dialog.innerHTML = `<h2 id="terminalProfilesTitle">终端与运行器</h2>
    <p>两处共用程序，可分别设置参数。${staging?'应用后，请在设置页保存。':'保存不会执行程序。'}</p>
    <section><select id="terminalProfilePick" aria-label="选择启动项"></select><button id="terminalProfileAdd">＋ 新增</button></section>
    <section><label>名称<input id="terminalProfileName" placeholder="例如 Python 3"></label><label>程序名或完整路径<input id="terminalProfileProgram" spellcheck="false" placeholder="例如 py、git、C:\\Tools\\app.exe"></label><button id="profileBrowse">浏览…</button></section>
    <output id="terminalDetection"></output>
    <label>终端参数 · 每行一个，含空格无需加引号<textarea id="terminalProfileArgs" rows="2" spellcheck="false" placeholder="例如 git 的 status，留空则直接启动程序"></textarea></label>
    <section><label class="flag"><input type="checkbox" id="terminalProfileVisible">在终端下拉中显示</label><label class="flag"><input type="checkbox" id="terminalProfileDefault">设为默认终端</label></section>
    <section><label>运行文件的扩展名<input id="profileExtensions" placeholder=".py, .pyw　留空不关联"></label><label>运行方式<select id="profileMode"><option value="direct">直接启动</option><option value="powershell">通过 PowerShell</option><option value="cmd">通过 cmd</option></select></label></section>
    <label>运行文件的参数 · 每行一个<textarea id="profileRunArgs" rows="2" spellcheck="false" placeholder="{file}"></textarea></label>
    <p>可用 {file}、{dir}、{name}、{stem}、{workspace}。自定义命令可用 powershell，终端参数分行填 -NoExit、-Command 和命令内容。配置以明文保存，请勿填写密钥。</p>
    <div role="alert"></div><footer><button id="terminalProfileReset">删除</button><button id="profileRestore">恢复此项</button><button id="terminalProfileCancel">取消</button><button id="terminalProfileSave">${staging?'应用':'保存'}</button></footer>`;
  const [pick, mode] = dialog.querySelectorAll('select');
  const [name, program, visible, preferred, ext] = dialog.querySelectorAll('input');
  const [args, runArgs] = dialog.querySelectorAll('textarea');
  const [add, browse, remove, restore, cancel, save] = dialog.querySelectorAll('button');
  const error = dialog.querySelector('[role=alert]')!;
  const info = dialog.querySelector('output')!;
  const lines = (input: HTMLTextAreaElement) => input.value.split('\n').filter(line => line.trim());
  for (const p of rows) pick.add(new Option(`${p.name}${p.extensions.length?' · '+p.extensions.join(' '):''}`,p.id));
  pick.add(new Option('新增启动项','new'));
  let timer = 0, revision = 0;
  function check() {
    const request = ++revision;
    clearTimeout(timer);
    info.textContent = '';
    if (!program.value.trim()) return;
    timer = window.setTimeout(async () => {
      try {
        const [path] = await detect([program.value.trim()]);
        if (revision !== request) return;
        info.textContent = path || '本机未找到，可保存并稍后指定路径。';
        info.title = path || '';
      } catch { if (revision === request) info.textContent = '无法查询本机程序'; }
    },250);
  }
  function show(p?: Entry) {
    pick.value = p?.id ?? 'new';
    name.value = p?.name ?? '';
    program.value = p?.command ?? '';
    args.value = p?.terminalArgs?.join('\n') ?? '';
    runArgs.value = p?.args?.join('\n') ?? '{file}';
    ext.value = p?.extensions.join(', ') ?? '';
    mode.value = p?.shell ?? 'direct';
    preferred.checked = !!p?.terminalDefault;
    visible.checked = !p?.terminalHidden;
    remove.hidden = !p;
    restore.hidden = !presets.some(item => item.id === p?.id);
    error.textContent = '';
    check();
  }
  async function persist(next: Entry[]) {
    save.disabled = remove.disabled = true;
    try { await update(entries(next)); dialog.close(); }
    catch (e) { error.textContent = e instanceof Error ? e.message : String(e); }
    finally { save.disabled = remove.disabled = false; }
  }
  program.oninput = check;
  browse.onclick = async () => {
    try {
      const path = await open({title:'选择启动程序', multiple:false});
      if (!path || !dialog.open) return;
      program.value = path;
      if (!name.value.trim()) name.value = path.split(/[\\/]/).pop()!.replace(/\.(exe|com|cmd|bat)$/i,'');
      check();
    } catch (e) { error.textContent = String(e); }
  };
  preferred.onchange = () => { if (preferred.checked) visible.checked = true; };
  visible.onchange = () => { if (!visible.checked) preferred.checked = false; };
  add.onclick = () => { show(); name.focus(); };
  pick.onchange = () => show(rows.find(p => p.id === pick.value));
  cancel.onclick = () => dialog.close();
  remove.onclick = () => void persist(rows.filter(p => p.id !== pick.value));
  restore.onclick = () => show(presets.find(p => p.id === pick.value));
  save.onclick = () => {
    const id = pick.value === 'new' ? `user-${crypto.randomUUID()}` : pick.value;
    const entry: Entry = { id, name:name.value.trim(), command:program.value.trim().replace(/^"(.*)"$/,'$1'),
      terminalArgs:lines(args), terminalDefault:preferred.checked, terminalHidden:!visible.checked,
      extensions:extensions(ext.value), shell:mode.value as Entry['shell'], args:lines(runArgs) };
    if (!entry.name || !entry.command) { error.textContent = '请填写名称和程序。'; return; }
    const conflicts = rows.filter(p => p.id !== id && p.extensions.some(x => entry.extensions.includes(x)));
    if (conflicts.length && !window.confirm(`将重复的扩展名从「${conflicts.map(p => p.name).join('、')}」转给「${entry.name}」？`)) return;
    const next = rows.map(p => p.id === id ? entry : entry.terminalDefault ? {...p,terminalDefault:false} : p);
    if (pick.value === 'new') next.push(entry);
    void persist(conflicts.length ? next.map(p => p.id === id ? p : {...p,extensions:p.extensions.filter(x => !entry.extensions.includes(x))}) : next);
  };
  dialog.onclose = () => { clearTimeout(timer); dialog.remove(); };
  document.body.append(dialog);
  show(rows.find(p => p.id === active) ?? rows[0]);
  dialog.showModal();
}
