import "./terminal.css";
import { invoke } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { bindTerminalClipboard } from "./terminal-clipboard";
import type { TerminalContext, TerminalOutputEvent, TerminalExitEvent, TerminalSession as BaseSession, TreeNode } from "../../core/types";
import { defaults, presets, profileDialog, toProfile, type Entry, type Profile } from "./profiles";
type TerminalSession = Omit<BaseSession, "shell"> & { profile: Profile };
import { basename, failureMessage, hasTauriRuntime } from "../../core/format";
import { showToast } from "../../ui/toast";
import {
  terminalAddButton, terminalCloseButton, terminalHostElement, terminalListElement, terminalPanelElement,
  terminalResizeHandle, terminalRestartButton, terminalShellSelect, terminalStatusElement, terminalTitleElement,
  terminalToggleButton,
} from "../../ui/elements";

// 终端面板固定深底（见 --term-bg）。必须自带 16 色板：控制台程序输出的灰、蓝、青等
// 颜色沿用 Windows 深色调色板，在浅底上几乎不可读。
const terminalTheme = {
  background: "#14181f",
  foreground: "#dfe4ee",
  cursor: "#7c93ff",
  cursorAccent: "#14181f",
  selectionBackground: "rgba(124, 147, 255, 0.3)",
  black: "#7c8494",
  red: "#e5636c",
  green: "#9ccf79",
  yellow: "#e5c07b",
  blue: "#6ba7f2",
  magenta: "#c678dd",
  cyan: "#56b6c2",
  white: "#c8cfdb",
  brightBlack: "#98a2b5",
  brightRed: "#ff8a92",
  brightGreen: "#b7e29a",
  brightYellow: "#f2d391",
  brightBlue: "#8cc2ff",
  brightMagenta: "#dda0f0",
  brightCyan: "#7fd8e8",
  brightWhite: "#f2f5fa",
  scrollbarSliderBackground: "#394457",
  scrollbarSliderHoverBackground: "#53617d",
  scrollbarSliderActiveBackground: "#7383a5",
};

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export interface TerminalFeatureDeps {
  contextFor(target: TreeNode | null): Promise<TerminalContext>;
  saveProfiles(rows: Entry[]): Promise<void>;
}

export interface TerminalFeature {
  bindEvents(): void;
  fit(): void;
  openFor(target: TreeNode | null): Promise<void>;
  toggle(force?: boolean): Promise<void>;
  runCommand(target: TreeNode | null, shell: Entry['shell'], command: string, cwd: string, args?: string[]): Promise<void>;
  setProfiles(rows: Entry[]): void;
  handleOutput(payload: TerminalOutputEvent): void;
  handleExit(payload: TerminalExitEvent): void;
}

export function createTerminalFeature(deps: TerminalFeatureDeps): TerminalFeature {
  let rows = presets, profiles = defaults, preferred = defaults[0];
  const detect = (programs: string[]) => invoke<(string|null)[]>('terminal_programs', {programs});
  function setProfiles(next: Entry[]) {
    rows = next;
    profiles = rows.filter(p => !p.terminalHidden).map(toProfile);
    preferred = profiles.find(p => p.id === rows.find(r => r.terminalDefault && !r.terminalHidden)?.id) ?? defaults[0];
    const placeholder = new Option('新开会话…', '');
    placeholder.disabled = true;
    const options = profiles.map(p => new Option(p.name,p.id));
    terminalShellSelect.replaceChildren(placeholder, ...options);
    terminalAddButton.title = `新建 ${preferred.name} 会话`;
    updateHeader();
    if (hasTauriRuntime()) void detect(profiles.map(p => p.program)).then(paths => {
      if (rows !== next) return;
      options.forEach((opt,i) => {
        opt.title = paths[i] ?? profiles[i].program;
        if (!paths[i]) opt.text += ' · 未找到';
      });
    }).catch(() => {});
  }
  let sessions: TerminalSession[] = [];
  let activeId: string | null = null;
  let visible = false;
  let sequence = 0;
  const listToggle = terminalPanelElement.querySelector<HTMLButtonElement>("#terminalListToggle")!;
  const listPanel = terminalPanelElement.querySelector<HTMLElement>("#terminalSessions")!;
  const count = terminalPanelElement.querySelector<HTMLElement>("#terminalSessionCount")!;
  const end = terminalPanelElement.querySelector<HTMLButtonElement>("#terminalEndButton")!;
  const pending = new Set<TerminalSession>();
  let compact = false;
  let expanded = true;

  function setListExpanded(show: boolean): void {
    terminalPanelElement.classList.toggle("list-collapsed", !show);
    listPanel.classList.toggle("hidden", !show);
    listToggle.setAttribute("aria-expanded", String(show));
    listToggle.title = show ? "收起会话列表" : "展开会话列表";
    listToggle.setAttribute("aria-label", listToggle.title);
    requestAnimationFrame(fit);
  }

  function state(session: TerminalSession): string {
    if (session.spawning || pending.has(session)) return "pending";
    if (session.running) return "running";
    return session.status === "启动失败" ? "failed" : "exited";
  }

  function busy(session: TerminalSession): boolean {
    return session.spawning || pending.has(session);
  }

  function activeSession(): TerminalSession | null {
    return sessions.find((session) => session.id === activeId) || null;
  }

  function updateHeader(): void {
    const session = activeSession();
    terminalTitleElement.textContent = session ? `${session.title} · ${session.scopeLabel}` : "终端";
    terminalTitleElement.title = session?.cwd || session?.scopeLabel || "";
    terminalRestartButton.disabled = end.disabled = !session || busy(session);
    terminalShellSelect.disabled = !profiles.length;
    terminalShellSelect.value = "";
    terminalStatusElement.dataset.state = session ? state(session) : "";
    terminalStatusElement.textContent = session ? session.status || (session.running ? "运行中" : "已退出") : "";
    count.textContent = String(sessions.length);
    end.title = session?.running ? "结束当前进程并移除会话" : "移除已退出的会话";
    terminalRestartButton.title = session?.running ? "结束当前进程，重新启动 Shell" : "重新启动当前 Shell";
  }

  function renderList(): void {
    terminalListElement.replaceChildren();
    if (sessions.length === 0) {
      const empty = document.createElement("div");
      empty.className = "terminal-list-empty";
      empty.textContent = "暂无终端，点击右上角＋新建。";
      terminalListElement.append(empty);
      updateHeader();
      return;
    }
    for (const session of sessions) {
      const item = document.createElement("div");
      item.className = `terminal-list-item${session.id === activeId ? " active" : ""}`;
      item.dataset.state = state(session);
      const main = document.createElement("button");
      main.type = "button";
      main.title = `${session.title} · ${session.profile.program}\n${session.cwd || session.scopeLabel}`;
      main.setAttribute("aria-pressed", String(session.id === activeId));
      main.className = "terminal-list-item-main";
      const title = document.createElement("span");
      title.className = "terminal-list-item-title";
      title.textContent = `${session.title}${session.spawning ? " · 正在启动…" : session.running ? "" : " · 已退出"}`;
      const scope = document.createElement("span");
      scope.className = "terminal-list-item-scope";
      scope.textContent = session.scopeLabel;
      main.append(title, scope);
      const close = document.createElement("button");
      close.type = "button";
      close.className = "terminal-list-item-close";
      close.disabled = busy(session);
      close.title = session.running ? `结束 ${session.title} 并移除会话` : `移除 ${session.title}`;
      close.setAttribute("aria-label", close.title);
      close.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg>';
      close.addEventListener("click", (event) => {
        event.stopPropagation();
        void closeSession(session.id);
      });
      item.append(main, close);
      item.addEventListener("click", () => activate(session.id));
      terminalListElement.append(item);
    }
    updateHeader();
  }

  function setVisible(next: boolean): void {
    visible = next;
    terminalPanelElement.classList.toggle("hidden", !next);
    terminalToggleButton.classList.toggle("active", next);
    terminalToggleButton.setAttribute("aria-expanded", String(next));
    terminalToggleButton.title = next ? "隐藏终端面板（Ctrl+`）" : "显示终端面板（Ctrl+`）";
    if (next) {
      renderList();
      requestAnimationFrame(fit);
    }
  }

  function fit(): void {
    const session = activeSession();
    if (!session || !visible) return;
    try {
      session.fitAddon.fit();
    } catch {
      /* 面板尺寸为 0 时忽略 */
    }
  }

  async function spawn(session: TerminalSession): Promise<void> {
    if (!hasTauriRuntime() || busy(session) || session.running) return;
    if (visible && activeId === session.id) fit();
    session.spawning = true;
    session.status = "正在启动…";
    const processId = `${session.id}-run-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    session.processId = processId;
    renderList();
    try {
      await invoke("terminal_spawn", {
        sessionId: processId,
        cwd: session.cwd,
        shell: session.profile.program,
        args: session.profile.args,
        rows: session.terminal.rows,
        cols: session.terminal.cols,
      });
      if (session.processId !== processId) return;
      session.running = true;
      session.status = "";
    } catch (error) {
      session.processId = null;
      session.status = "启动失败";
      session.terminal.writeln(failureMessage(error).replace(/[\x00-\x1f\x7f-\x9f]/g, " "));
      showToast(failureMessage(error), true);
    } finally {
      session.spawning = false;
      renderList();
    }
  }

  async function kill(session: TerminalSession): Promise<void> {
    const processId = session.processId;
    if (hasTauriRuntime() && processId && (session.running || session.spawning)) {
      try {
        await invoke("terminal_kill", { sessionId: processId });
      } catch {
        /* 终端已退出时忽略 */
      }
    }
    session.processId = null;
    session.running = false;
    session.spawning = false;
    session.status = "已退出";
  }

  function createSession(context: TerminalContext, profile: Profile = defaults[0]): TerminalSession {
    sequence += 1;
    const host = document.createElement("div");
    host.className = "terminal-instance-host hidden";
    terminalHostElement.append(host);
    const terminal = new Terminal({
      fontFamily: '"Cascadia Code", Consolas, "Microsoft YaHei", monospace',
      fontSize: 13,
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: 5000,
      theme: terminalTheme,
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    const session: TerminalSession = {
      id: `terminal-${Date.now()}-${sequence}`,
      processId: null,
      title: `${profile.name} ${sequence}`,
      scopeKey: context.scopeKey,
      scopeLabel: context.scopeLabel,
      cwd: context.cwd,
      profile,
      terminal,
      fitAddon,
      host,
      running: false,
      spawning: false,
      status: "",
    };
    terminal.onData((data) => {
      const processId = session.processId;
      if (!session.running || !processId) return;
      void invoke("terminal_write", { sessionId: processId, data }).catch((error) => showToast(failureMessage(error), true));
    });
    terminal.onResize(({ rows, cols }) => {
      const processId = session.processId;
      if (!session.running || !processId) return;
      void invoke("terminal_resize", { sessionId: processId, rows, cols }).catch(() => undefined);
    });
    terminal.open(host);
    bindTerminalClipboard(host, terminal, () =>
      visible && activeId === session.id && session.running && !busy(session) ? session.processId : null);
    sessions.push(session);
    renderList();
    return session;
  }

  function activate(id: string): void {
    const session = sessions.find((item) => item.id === id);
    if (!session) return;
    activeId = id;
    if (compact) setListExpanded(false);
    for (const item of sessions) item.host.classList.toggle("hidden", item.id !== id);
    setVisible(true);
    requestAnimationFrame(() => {
      if (!visible || activeId !== id) return;
      terminalListElement.querySelector(".active")?.scrollIntoView({ block: "nearest" });
      session.terminal.focus();
    });
  }

  async function closeSession(id: string): Promise<void> {
    const session = sessions.find(item => item.id === id);
    if (!session || busy(session)) return;
    pending.add(session);
    renderList();
    await kill(session);
    pending.delete(session);
    const index = sessions.indexOf(session);
    session.terminal.dispose();
    session.host.remove();
    sessions.splice(index, 1);
    if (activeId === id) {
      const next = sessions[index] || sessions[index - 1];
      activeId = next?.id || null;
      if (activeId && visible) {
        activate(activeId);
      } else {
        setVisible(false);
        renderList();
      }
    } else {
      renderList();
    }
  }

  async function openFor(target: TreeNode | null): Promise<void> {
    try {
      const context = await deps.contextFor(target);
      let session = sessions.find((item) => item.scopeKey === context.scopeKey && item.profile === preferred);
      if (!session) session = createSession(context, preferred);
      activate(session.id);
      await spawn(session);
      if (visible && activeId === session.id) session.terminal.focus();
    } catch (error) {
      showToast(failureMessage(error), true);
    }
  }

  async function addManual(profile = preferred, origin?: TerminalSession): Promise<void> {
    try {
      const context = origin || await deps.contextFor(null);
      const session = createSession(context, profile);
      activate(session.id);
      await spawn(session);
      if (visible && activeId === session.id) session.terminal.focus();
    } catch (error) {
      showToast(failureMessage(error), true);
    }
  }

  async function restart(): Promise<void> {
    const session = activeSession();
    if (!session || busy(session)) return;
    pending.add(session);
    session.status = "重启中…";
    renderList();
    await kill(session);
    session.terminal.reset();
    pending.delete(session);
    await spawn(session);
    if (visible && activeId === session.id) session.terminal.focus();
  }

  // §3.4/§12: only ever invoked from an explicit user click. 每次运行都新建终端，
  // cwd 固定为脚本自身所在目录：复用旧终端会停在别的工作目录，相对路径必然出错。
  async function runCommand(target: TreeNode | null, shell: Entry['shell'], command: string, cwd: string, args: string[] = []): Promise<void> {
    try {
      const session = createSession({
        cwd: cwd || undefined,
        scopeKey: `run:${Date.now()}-${sequence}`,
        scopeLabel: cwd ? basename(cwd) : "默认目录",
      });
      if (target?.name) session.title = `运行 ${target.name}`;
      session.profile = shell === 'direct' ? {id:'',name:session.title,program:command,args} : defaults.find(item => item.id === shell)!;
      activate(session.id);
      await spawn(session);
      const processId = session.processId;
      if (shell === 'direct' || !session.running || !processId) return;
      renderList();
      // 新 shell 打印提示符需要时间，立刻写入会被初始化流程吞掉。
      window.setTimeout(() => {
        if (session.processId !== processId || !session.running || pending.has(session)) return;
        void invoke("terminal_write", { sessionId: processId, data: `${command}\r` }).catch((error) => showToast(failureMessage(error), true));
      }, 350);
    } catch (error) {
      showToast(failureMessage(error), true);
    }
  }

  function bindResizeDrag(): void {
    let startY = 0;
    let startHeight = 0;
    const onMove = (event: MouseEvent) => {
      const height = Math.min(Math.max(startHeight + (startY - event.clientY), 120), Math.floor(window.innerHeight * 0.75));
      terminalPanelElement.style.height = `${height}px`;
      fit();
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      fit();
    };
    terminalResizeHandle.addEventListener("mousedown", (event) => {
      event.preventDefault();
      startY = event.clientY;
      startHeight = terminalPanelElement.getBoundingClientRect().height;
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });
  }

  function bindEvents(): void {
    terminalToggleButton.setAttribute("aria-controls", terminalPanelElement.id);
    terminalToggleButton.setAttribute("aria-expanded", "false");
    terminalToggleButton.addEventListener("click", () => void toggle());
    end.addEventListener("click", () => { if (activeId) void closeSession(activeId); });
    listToggle.addEventListener("click", () => {
      const show = listPanel.classList.contains("hidden");
      if (!compact) expanded = show;
      setListExpanded(show);
      if (show) terminalListElement.querySelector(".active")?.scrollIntoView({ block: "nearest" });
    });
    terminalHostElement.addEventListener("pointerdown", () => {
      if (compact && !listPanel.classList.contains("hidden")) setListExpanded(false);
    });
    new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width) return;
      const narrow = entry.contentRect.width <= 500;
      if (compact !== narrow) {
        compact = narrow;
        setListExpanded(!compact && expanded);
      }
      fit();
    }).observe(terminalPanelElement);
    terminalResizeHandle.addEventListener("dblclick", () => { terminalPanelElement.style.height = ""; });
    terminalAddButton.addEventListener("click", () => void addManual());
    terminalAddButton.title = "新建 PowerShell 会话";
    terminalCloseButton.addEventListener("click", () => void setVisible(false));
    terminalRestartButton.addEventListener("click", () => void restart());
    const picker = terminalShellSelect.parentElement!;
    picker.title = "选择启动项，在当前目录新建会话";
    terminalShellSelect.setAttribute("aria-label", picker.title);
    const manage = document.createElement("button");
    manage.id = "terminalProfilesButton";
    manage.className = "terminal-btn";
    manage.type = "button";
    manage.title = "管理终端启动项";
    manage.setAttribute("aria-label", manage.title);
    manage.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/></svg><span>启动项</span>';
    picker.after(manage);
    manage.onclick = () => profileDialog(rows, activeSession()?.profile.id || '', deps.saveProfiles, detect);
    terminalShellSelect.addEventListener("change", () => {
      const session = activeSession();
      const profile = profiles.find(p => p.id === terminalShellSelect.value);
      if (profile) void addManual(profile, session ?? undefined);
    });
    bindResizeDrag();
  }

  async function toggle(force?: boolean): Promise<void> {
    if (force === false || (typeof force !== "boolean" && visible)) {
      setVisible(false);
      return;
    }
    if (activeId) activate(activeId);
    else await openFor(null);
  }

  function handleOutput(payload: TerminalOutputEvent): void {
    const session = sessions.find((item) => item.processId === payload.sessionId);
    session?.terminal.write(base64ToBytes(payload.data));
  }

  function handleExit(payload: TerminalExitEvent): void {
    const session = sessions.find((item) => item.processId === payload.sessionId);
    if (!session) return;
    session.processId = null;
    session.running = false;
    session.spawning = false;
    session.status = "已退出";
    session.terminal.write("\r\n\x1b[90m[进程已退出，点击「重启」重新启动 Shell]\x1b[0m\r\n");
    renderList();
  }

  return { bindEvents, fit, openFor, toggle, runCommand, setProfiles, handleOutput, handleExit };
}
