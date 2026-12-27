import type { Terminal } from "@xterm/xterm";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { hasTauriRuntime } from "../../core/format";
import { showToast } from "../../ui/toast";
import "./terminal-clipboard.css";

async function readClipboard(): Promise<string> {
  if (hasTauriRuntime()) {
    try { return await readText(); } catch { /* WebView fallback */ }
  }
  return navigator.clipboard.readText();
}

function confirmPaste(text: string): Promise<boolean> {
  const dialog = document.createElement("dialog");
  dialog.id = "terminalPasteDialog";
  dialog.setAttribute("aria-labelledby", "terminalPasteTitle");
  dialog.innerHTML = `<form method="dialog">
    <h2 id="terminalPasteTitle">确认粘贴到终端？</h2>
    <p>文本包含换行或控制字符，粘贴后可能立即执行命令。请先核对内容。</p>
    <pre tabindex="0"></pre>
    <footer><button value="cancel" autofocus>取消</button><button value="paste" id="terminalPasteConfirm">粘贴</button></footer>
  </form>`;
  dialog.querySelector("pre")!.textContent = text.replace(/\r\n?|\n/g, "↵\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, c => `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`);
  document.body.append(dialog);
  return new Promise(resolve => {
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === "paste");
    };
    dialog.showModal();
  });
}

export function bindTerminalClipboard(host: HTMLElement, terminal: Terminal, currentProcess: () => string | null) {
  let pending = false;
  async function paste(nativeText?: string) {
    const process = currentProcess();
    if (!process || pending) return;
    pending = true;
    const focused = () => currentProcess() === process && document.hasFocus() && host.contains(document.activeElement);
    try {
      const text = nativeText ?? await readClipboard();
      if (!text || !focused()) return;
      if (/[\x00-\x08\x0a-\x1f\x7f]/.test(text) && !await confirmPaste(text)) return;
      // xterm normalizes LF/CRLF and applies bracketed paste when requested by the PTY.
      if (focused()) terminal.paste(text);
    } catch {
      showToast("无法粘贴，请检查剪贴板中是否有文本并重试。", true);
    } finally {
      pending = false;
    }
  }

  async function copy() {
    const text = terminal.getSelection();
    try {
      if (hasTauriRuntime()) await writeText(text);
      else await navigator.clipboard.writeText(text);
      if (host.isConnected && terminal.getSelection() === text) terminal.clearSelection();
    } catch { showToast("无法复制终端选区，请重试。", true); }
  }

  // Capture before xterm's textarea consumes Ctrl+V or emits a control character.
  host.addEventListener("keydown", event => {
    if (event.isComposing || event.altKey || event.metaKey || event.defaultPrevented) return;
    const key = event.key.toLowerCase();
    const insert = key === "insert";
    const isPaste = event.ctrlKey ? key === "v" : event.shiftKey && insert;
    const isCopy = event.ctrlKey && (key === "c" || insert) && terminal.hasSelection();
    if (!isPaste && !isCopy) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) void (isPaste ? paste() : copy());
  }, true);

  host.addEventListener("paste", event => {
    event.preventDefault();
    event.stopPropagation();
    void paste(event.clipboardData?.getData("text/plain"));
  }, true);

  host.addEventListener("contextmenu", event => {
    event.preventDefault();
    event.stopPropagation();
    terminal.focus();
    void paste();
  }, true);
}
