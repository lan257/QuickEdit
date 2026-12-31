import { invoke } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { migrateSnapshots } from '../features/history/store.ts';
import { failureMessage } from '../core/format.ts';

type Library = { path: string; exists: boolean; current: boolean; config: object };
const create = document.querySelector<HTMLButtonElement>('#mcpCreate')!;
const copy = document.querySelector<HTMLButtonElement>('#mcpCopy')!;
const status = document.querySelector<HTMLElement>('#mcpStatus')!;
let busy = false;

export async function refreshLibrary(action: 'inspect' | 'create' | 'copy' = 'inspect') {
  if (busy) return;
  busy = create.disabled = copy.disabled = true;
  try {
    if (action !== 'inspect') await migrateSnapshots();
    const info = await invoke<Library>('mcp_library', { create: action === 'create' });
    create.textContent = info.current ? '重新生成' : info.exists ? '更新工具库' : '创建工具库';
    copy.disabled = !info.current;
    if (!info.current) {
      status.textContent = info.exists ? '脚本已变化，更新后请重启客户端连接。' : '创建后复制配置到可信的本机客户端，连接方式选 stdio。';
    } else {
      if (action === 'copy') await writeText(JSON.stringify(info.config, null, 2));
      const message = action === 'copy' ? '已复制 stdio 配置' : action === 'create' ? '工具库已生成，可复制配置' : '脚本位置';
      status.textContent = `${message} · ${info.path}`;
    }
  } catch (error) {
    status.textContent = failureMessage(error);
  } finally {
    create.disabled = busy = false;
  }
}

create.onclick = () => void refreshLibrary('create');
copy.onclick = () => void refreshLibrary('copy');
