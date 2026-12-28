import { invoke } from '@tauri-apps/api/core';

async function startBackground() {
  const { setupMcp, restoreMcp, mcpRunning } = await import('./mcp/bridge');
  const { enabled } = await invoke<{ enabled: boolean }>('background_status');
  if (!enabled) throw new Error('后台运行已停用');
  const roots: string[] = [];
  try {
    const config = await invoke<{workspace:{restoreLastSession:boolean}}>('load_config');
    if (config.workspace.restoreLastSession) {
      const state = await invoke<{workspaces:{path:string}[]}>('load_workspace');
      for (const { path } of state.workspaces) if (path && !roots.includes(path)) roots.push(path);
    }
  } catch { /* Absolute paths remain usable without workspace state. */ }
  setupMcp(() => roots, () => false);
  await restoreMcp();
  if (!mcpRunning()) throw new Error('MCP 已停用');
}

export const ready = (window as Window & {__QE_MCP_BOOT__?:boolean}).__QE_MCP_BOOT__
  ? startBackground().catch(() => invoke('boot_failed'))
  : import('./main');
