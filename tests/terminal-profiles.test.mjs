import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults, entries, presets, toProfile, startupEntries } from '../src/features/terminal/profiles.ts';
import { buildRunPlan } from '../src/features/runners/runner-service.ts';

test('presets are seeded once, all entries can be removed', () => {
  assert.deepEqual(entries([],true).map(toProfile),defaults);
  assert.deepEqual(entries([]),[]);
  assert.deepEqual(startupEntries([]).map(p=>p.command),['powershell','cmd']);
  assert.deepEqual(startupEntries([],true),[]);
});
test('only untouched old built-ins migrate, independent of whether tools are installed', () => {
  const extras=['pwsh','py','git','claude','codex','pg','psql'].map(id=>({...presets[1],id,name:id,command:id,terminalArgs:id==='git'?['status']:[]}));
  const original=[...presets,...extras];
  assert.deepEqual(startupEntries(original,true),entries(presets));
  assert.deepEqual(startupEntries(original,true,true),entries(original));
  const changes=[{name:'PS7'},{extensions:['.py']},{terminalArgs:[]},{terminalHidden:true},{terminalDefault:true},{id:'user-123'},{command:'custom'}];
  const edited=extras.map((p,i)=>({...p,...changes[i]}));
  assert.deepEqual(startupEntries(edited,true),entries(edited));
});
test('legacy runners survive first load and suppress duplicate commands', () => {
  const rows=entries([{command:'Py',name:'Python',extensions:['PY'],args:['-u','{file}']}],true);
  assert.equal(rows.filter(p=>p.command.toLowerCase()==='py').length,1);
  assert.equal(rows[0].shell,'powershell');
  assert.deepEqual(rows[0].extensions,['.py']);
  assert.deepEqual(entries(JSON.parse(JSON.stringify(rows)))[0],rows[0]);
});
test('any program including absent ones can be reused with independent terminal and runner args', () => {
  const command='D:\\工具 箱\\my-custom.exe';
  const [item]=entries([{...presets[0],name:'自定义',command,extensions:['DOC1，.Doc2','doc1'],terminalArgs:['--prompt','one two'],args:['{file}','{stem}','{workspace}']}]);
  assert.deepEqual(toProfile(item),{id:'powershell',name:'自定义',program:command,args:['--prompt','one two']});
  assert.equal(defaults[0].program,'powershell');
  const name='A $& {dir}.doc2', path='C:\\中文\\'+name;
  assert.deepEqual(buildRunPlan({name,path,extension:'.DOC2'},[item],'C:\\中文'),{shell:'direct',command,args:[path,'A $& {dir}','C:\\中文']});
});
test('duplicate ids are repaired, arbitrary item counts and argument counts survive', () => {
  const rows=entries(Array(200).fill({...presets[1],terminalArgs:Array(150).fill('x')}));
  assert.equal(new Set(rows.map(p=>p.id)).size,200);
  assert.equal(rows[0].terminalArgs.length,150);
});
test('bad advanced settings never replace the saved array', () => {
  assert.throws(()=>entries([{...presets[1],extensions:[false]}]));
  for(const input of [null,{},[{}],[{...presets[0],command:''}],[{...presets[1],args:['a\nb']}],[{...presets[0],terminalArgs:[3]}]]) assert.throws(()=>entries(input));
});
