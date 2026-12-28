import "./editor/find.css";
import { PreviewFind } from "./editor/find-preview";
import { pdfFindSources, type PdfFind } from "./editor/find-pdf";
import { nextMatchIndex } from "./editor/find-matches";
import { docxContentElement, docxPaneElement, markdownPreviewPaneElement, officeBodyElement, officePaneElement, pdfPaneElement, textPaneElement } from "./ui/elements";
import { layout } from './features/split/layout';
import { Pane, type PaneMode } from './features/split/pane';
import { openHistory } from './features/history/history';
import { pick, type Choice } from './features/split/picker';
import { openTable } from './features/markdown/table';
import { openCritic, createCritic } from './features/markdown/critic';
import { setInlinePreview, type CriticItem } from './features/markdown/critic-model';
import { undo, redo } from '@codemirror/commands';
import { imageReference } from './features/markdown/targets';
import { openLink } from './features/markdown/link-dialog';
import { createOutline } from './features/markdown/outline';
import { pasteMarkdown, previewMenu, replaceSelection } from './features/markdown/clipboard';
import "@xterm/xterm/css/xterm.css";
import { invoke } from "@tauri-apps/api/core";
import { setupMcp, mcpRunning, setMcp, restoreMcp } from './mcp/bridge';
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { open } from "@tauri-apps/plugin-dialog";
import { markdownRenderer, renderMarkdown, disposeMarkdown, revealMarkdownLine } from "./features/markdown/preview";
import { visiblePages } from './features/markdown/table-pages';
import { DocumentTabs } from "./ui/document-tabs";
import { resetSettingsView, focusSettingsField } from "./ui/settings";
import { SidebarCollections, type Shortcut } from "./ui/pins";
import { bindTreeSort, sortTreeNodes } from "./ui/tree-sort";
import { openHelp, closeHelp } from "./ui/help";
import { TextEditor } from "./editor/text-editor";
import { setFindHighlights } from "./editor/find-highlight";
import { collectTextMatches, MAX_FIND_MATCHES } from "./editor/find-matches";
import {
  annotationDamaged,
  annotationDocument,
  annotationPath,
  annotationStale,
  createAnnotation,
  addAnnotationReply,
  removeAnnotationReply,
  loadAnnotations as loadAnnotationDocument,
  onAnnotationsChanged,
  persistAnnotations,
  recoverAnnotations as recoverAnnotationDocument,
  removeAnnotation,
  resolvedAnnotations,
  resolveAllAnnotations,
  restoreAnnotationSnapshot,
  resolutionSummary,
  resetAnnotations,
  setActiveSourcePath,
  setAnnotationStatus,
  syncAfterSave,
  updateAnnotationText,
  type CreateAnnotationInput,
} from "./annotations/annotation-service";
import { focusCellText, selectedCellText } from "./annotations/renderers/cell-range";
import { buildAnchor } from "./annotations/text-anchor";
import { annotationExtensions, currentMarkerRanges, dispatchActiveMarker, dispatchMarkers } from "./annotations/renderers/text-renderer";
import { clearPreviewProjection, highlightPreviewAnnotations, mapPreviewSelection, previewTarget } from "./annotations/renderers/preview-highlight";
import { AnnotationComposer, type ComposerContext } from "./annotations/ui/annotation-composer";
import { renderAnnotationPanel } from "./annotations/ui/annotation-panel";
import type { AnnotationEntry, ResolvedAnnotation, TextRange } from "./annotations/types";
import {
  fallbackConfig,
  type HandlerKind,
  type FileMetadata,
  type MarkdownViewMode,
  type MenuItem,
  type AppConfig,
  type TerminalContext,
  type TerminalExitEvent,
  type TerminalOutputEvent,
  type TextChunk,
  type TextDocument,
  type TextSession,
  type ThemeMode,
  type TreeNode,
  type WorkspaceState,
} from "./core/types";
import {
  basename,
  commandFailure,
  countFiles,
  directoryOf,
  failureMessage,
  formatBytes,
  formatCreatedTime,
  formatMeta,
  formatModifiedTime,
  hasTauriRuntime,
  nextId,
  samePath,
} from "./core/format";
import {
  addGeneralNoteButton, annotationBubbleElement, docMetaElement, docNameElement, docRunButton,
  editorEncodingElement, loadMoreTextButton,
  fileCountElement, findBarElement, findCaseInput, findCloseButton, findInputElement, findNextButton, findPrevButton,
  findStatusElement, logoButton, markdownBarLabelElement, markdownEditButton, markdownPreviewButton,
  markdownPreviewElement, htmlPreviewFrameElement, maxTextSizeInput, modePillElement, nameCancelButton, nameCloseButton,
  nameHintElement, nameInputElement, nameLabelElement, nameOkButton, nameOverlayElement, nameTitleElement,
  noteCountElement, noteFileLabelElement, noteFilterAllButton, noteFilterOpenButton, notePanelCountElement,
  noteTagFilterClearButton, notesButton, notesListElement, notesPanelElement,
  recoverNotesButton, repairFileIconsButton, replaceAllButton, replaceButton, replaceInputElement, restoreSessionInput, runnersInput,
  runtimeHintElement, settingsCancelButton, settingsCloseButton, settingsOverlayElement, settingsResetDefaultsButton,
  settingsSaveButton, shellContextMenuInput, shellOpenWithInput, sidebarResizerElement, statusCursorElement, statusInfoElement,
  statusModeElement, statusPathElement, textEditorHostElement, textExtensionsInput,
  themeDarkButton, themeLightButton, themeSelect, themeSystemButton, toastCloseButton,
  treeElement, treeSearchInput, statusFileElement,
  winCloseButton, winControlsElement, winMaximizeButton, winMinimizeButton, workareaElement, contentElement,
  helpOverlayElement, confirmCloseInput, annotationEnabledInput, closeNotesButton,
} from "./ui/elements";
import { hideToast, showToast } from "./ui/toast";
import { hideMenu, showMenu } from "./ui/context-menu";
import { renderInfoView, type InfoViewAction, type InfoViewKind, type InfoViewMetadataItem } from "./ui/info-view";
import { setMarkdownBarEnabled, showView } from "./ui/views";
import { activeDocumentHandler, findHandlerManifest, discardHandlerDraft, disposeActiveHandler, hasHandler, openWithHandler, saveActiveHandler, type HandlerBridge } from "./core/handler-registry";
import { registerFormatHandlers } from "./handlers/index";
import { buildRunPlan, isRunnable } from "./features/runners/runner-service";
import { entries, presets, profileDialog, startupEntries } from './features/terminal/profiles';
import { decideOpenMode, TEXT_CHUNK_BYTES } from "./core/open-decision";
import { renderHtmlPreviewDocument } from "./features/html-preview/html-preview";
import { createTerminalFeature } from "./features/terminal/terminal-feature";
import { createReviewPanel } from "./features/review/review-panel";
import { createHub, type Action } from "./features/workspace/hub";
import { locate, type Hit, type Mode } from "./features/workspace/results";
import { showCompare } from "./features/compare/compare";
import { version } from "../package.json";

const systemDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");
const themeColorMeta = document.querySelector('meta[name="theme-color"]');
const themeOptions: [ThemeMode, HTMLButtonElement][] = [
  ["light", themeLightButton],
  ["paper", document.querySelector<HTMLButtonElement>("#themePaperButton")!],
  ["dark", themeDarkButton],
  ["night", document.querySelector<HTMLButtonElement>("#themeNightButton")!],
  ["system", themeSystemButton],
];
let pendingTheme: ThemeMode = "light";

function applyTheme(mode: ThemeMode): void {
  pendingTheme = themeOptions.some(([key]) => key === mode) ? mode : "light";
  const root = document.documentElement;
  const dark = pendingTheme === "system" ? systemDarkQuery.matches : pendingTheme === "dark" || pendingTheme === "night";
  root.dataset.theme = dark ? "dark" : "light";
  if (pendingTheme === "paper" || pendingTheme === "night") root.dataset.palette = pendingTheme;
  else delete root.dataset.palette;
  themeSelect.value = pendingTheme;
  for (const [key, button] of themeOptions) {
    button.classList.toggle("active", key === pendingTheme);
    button.setAttribute("aria-pressed", String(key === pendingTheme));
  }
  themeColorMeta?.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg").trim());
}

// 设置弹窗里的即时预览：真正落盘要等用户点“保存”。
function requestTheme(mode: ThemeMode): void {
  applyTheme(mode);
}

systemDarkQuery.addEventListener("change", () => {
  if (pendingTheme === "system") applyTheme("system");
});


let config = fallbackConfig;
let roots: TreeNode[] = [];
let activeNode: TreeNode | null = null;
let activeSession: TextSession | null = null;
let markdownViewMode: MarkdownViewMode = "edit";
let markdownContentRevision = 0;
let markdownPreviewRevision = -1;
let previewPath = '';
let htmlPreviewRevision = -1;
let findMatches: Array<{ start: number; end: number }> = [];
let findMatchIndex = -1;
let findMatchesCapped = false;
let activeAnnotationId: string | null = null;
let annotationLoading = false;
let notesFilter: "all" | "open" = "all";
let notesTagFilter: string | null = null;
let textEditor: TextEditor | null = null;
let composer: AnnotationComposer | null = null;
let treeFilter = "";
let nameCallback: ((name: string) => void) | null = null;

const docsSection = createContainer("docs", "文档", "");
roots = [docsSection];
const tabs = new DocumentTabs(node => void openNode(node), closeTab, showTabMenu);
let openRevision = 0;
let saving = false;
let notesReady: Promise<void> | undefined;
const compareButton = document.getElementById('compareText')!;
const byId = (id: string) => document.getElementById(id)!;
const splitButton = byId('splitText');
const markdownNotes = byId('markdownNotes') as HTMLSelectElement;
let previewTimer: number | undefined;
let pair: Pane[] | undefined;
const currentPane = () => pair?.find(p => p.node === activeNode);
function versions() {
  if (activeNode && activeSession && textEditor && !largeText) return openHistory({path:activeNode.path, text:textEditor.getText()});
}

function comparisonActions(): Action[] {
  if (!activeNode || !activeSession || !textEditor || largeText) return [];
  const current = activeNode;
  const compare = async (node: TreeNode, disk = false) => {
    const revision = openRevision;
    const snapshot = disk ? undefined : tabs.find(node.path)?.editor;
    const text = snapshot ? snapshot.state.doc.toString() : (await invoke<TextDocument>('read_text_file', { path: node.path })).content;
    if (revision !== openRevision || activeNode !== current || !textEditor || document.querySelector('dialog[open],.overlay:not(.hidden)')) return;
    const right = { name: `${current.path} · 当前内容`, text: textEditor.getText() };
    showCompare({ name: `${node.path}${disk ? ' · 磁盘版本' : node.dirty ? ' · 未保存' : ''}`, text }, right);
  };
  return [
    { title: '与磁盘版本对比', detail: current.path, badge: current.dirty ? '有未保存修改' : '当前文件', run: () => compare(current, true) },
    { title: '历史版本与快照', detail: '保存当前稿，或选取两个版本查看差异', badge: '本机', run: versions },
    ...tabs.items.filter(({node}) => node !== current && getHandlerKind(node) === 'text' && (node.forceText || !hasHandler(node.extension)))
      .map(({node}) => ({ title: node.name, detail: node.path, badge: node.dirty ? '未保存' : '其他标签', run: () => compare(node) })),
  ];
}

function commands(compare: boolean): Action[] {
  if (compare) return comparisonActions();
  const actions: Action[] = [
    { title: '打开文档', badge: 'Ctrl+O', run: chooseDocuments },
    { title: '新增工作区', run: chooseWorkspace },
    { title: sidebarCollapsed() ? '展开侧栏' : '收起侧栏', run: toggleSidebar },
    { title: '快速打开文件', badge: 'Ctrl+P', run: () => hub.show('file') },
    { title: '搜索工作区正文', badge: 'Ctrl+Shift+F', run: () => hub.show('text') },
    { title: '批注中心', badge: 'Ctrl+Shift+M', run: () => hub.show('note') },
  ];
  if (activeSession && !largeText) actions.push({ title: '对比文本', badge: 'Ctrl+Shift+D', run: () => hub.show('compare') });
  if (activeSession && !largeText) {
    actions.push({ title: '历史版本与快照', detail: '保存当前稿、对比历史版本', run: versions });
    actions.push({ title: pair ? '结束双文档分屏' : '双文档分屏', run: choosePair });
    if (!pair && isPreviewableNode(activeNode)) actions.push({ title: '切换实时分屏预览', badge: 'Ctrl+\\', run: toggleSplit });
    if (isMarkdownNode(activeNode)) actions.push(
      { title: 'Markdown 大纲', badge: 'Ctrl+Shift+O', run: outline },
      { title: '插入本地图片', run: insertImage },
      ...(pinnedOutline.canPin ? [{ title: '固定或收起 Markdown 大纲', run: pinnedOutline.toggle }] : []),
      { title: '插入链接或网络图片', badge: 'Ctrl+Alt+K', run: insertLink },
      { title: '插入或编辑 Markdown 表格', badge: 'Ctrl+Alt+T', run: () => markdownAction(openTable) });
    if (inlineReviewEnabled()) actions.push({ title: '行内批注管理 · 行内审阅 CriticMarkup', badge: 'Ctrl+Alt+R', run: () => reviewSelection() });
  }
  if (activeNode?.kind === 'file') {
    actions.push({ title: '复制文件路径', run: copyActivePath }, { title: '查找文档内容', badge: 'Ctrl+F', run: () => openFindBar(false) });
    if (activeNode.dirty) actions.push({ title: '保存当前文档', badge: 'Ctrl+S', run: saveCurrent });
    if (config.annotations.enabled) actions.push({ title: '显示或隐藏批注', run: toggleNotes });
  }
  return actions.concat([
    { title: '显示或隐藏终端', badge: 'Ctrl+`', run: () => terminalFeature.toggle() },
    { title: '设置与主题', run: openSettings }, { title: '使用帮助', badge: 'F1', run: openHelp },
    { title: '返回起始页', run: () => { if (!saving) clearDocument(); } },
  ]);
}

async function jump(hit: Hit, query: string, sensitive: boolean) {
  if (saving) return showToast('正在保存，请稍后切换');
  await openShortcut(hit.path);
  if (!activeNode || !samePath(hit.path, activeNode.path)) return;
  if (hit.noteId) {
    const revision = openRevision;
    await notesReady;
    if (revision !== openRevision) return;
    if (!annotationsForPanel().some(a => a.entry.id === hit.noteId)) return showToast('未能加载该批注，请刷新搜索结果', true);
    notesFilter = 'all'; notesTagFilter = null;
    workareaElement.classList.add('notes-open');
    notesPanelElement.classList.remove('hidden');
    activateAnnotation(hit.noteId);
    notesListElement.querySelector('.note-card-active')?.scrollIntoView({ block: 'nearest' });
  } else if (hit.line) {
    if (!activeSession || !textEditor || largeText) return showToast('当前文件无法以常规文本定位', true);
    const doc = textEditor.view.state.doc;
    const line = hit.line <= doc.lines ? doc.line(hit.line) : null;
    const range = line && locate(line.text, query, sensitive);
    if (!line || !range) return showToast('正文已变化，请重新搜索', true);
    closeFindBar();
    if (markdownViewMode === 'preview') setMarkdownViewMode('edit');
    textEditor.selectRange({ start: line.from + range.start, end: line.from + range.end });
  }
}

const hub = createHub({ commands, jump, error: msg => showToast(msg, true), scope: () => ({
  roots: roots.filter(n => n.kind === 'workspace').map(n => n.path),
  files: [...new Set([...tabs.items.map(t => t.node.path), ...docsSection.children.map(n => n.path)])],
  drafts: tabs.items.flatMap(({node, editor}) => node.dirty && node.content !== undefined &&
    (node === activeNode ? activeSession : editor) ? [{ path: node.path, content: node.content }] : []),
  extensions: [...new Set([...SCRIPT_EDIT_EXTENSIONS, ...(config.handlers.text.enabled ?
    [...config.handlers.text.extensions, '.markdown'].filter(ext => !hasHandler(ext.toLowerCase())) : [])])],
  maxBytes: Math.min(config.editor.maxTextFileSizeMb, 8) * 1048576,
  notes: config.annotations.enabled,
}) });

function renderHome() {
  const list = document.getElementById('resumeList')!;
  const seen = new Set<string>();
  const nodes = [...tabs.items.map(t => t.node), ...roots.filter(n => n.kind === 'workspace'), ...docsSection.children];
  list.replaceChildren();
  for (const node of nodes) {
    const key = node.path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const row = document.createElement('button');
    const badge = document.createElement('small');
    badge.textContent = node.kind === 'workspace' ? '目录' : node.extension.slice(1, 6).toUpperCase() || '文件';
    const name = document.createElement('b');
    name.textContent = node.name + (node.dirty ? ' •' : '');
    const path = document.createElement('span');
    path.textContent = node.path;
    row.title = node.path;
    row.append(badge, name, path);
    row.onclick = () => node.kind === 'file' ? void openNode(node) : selectContainer(node);
    list.append(row);
    if (seen.size === 5) break;
  }
  if (!seen.size) list.textContent = '打开文档或添加文件夹后，可在这里继续工作。';
}

function leaveDocument(): void {
  window.clearTimeout(previewTimer);
  endPair();
  layout('single');
  openRevision++;
  notesReady = undefined;
  closeFindBar();
  closeComposer();
  hideAnnotationBubble();
  releasePreview();
  const tab = activeNode?.kind === "file" ? tabs.find(activeNode.path) : undefined;
  if (tab && activeSession && textEditor && !largeText) {
    tab.editor = textEditor.snapshot();
    tab.session = activeSession;
    tab.mode = markdownViewMode;
  }
  if (!tab || largeText) textEditor?.loadText('');
  void disposeActiveHandler(tab?.node);
  activeSession = null;
  resetLargeText();
}

function clearDocument(): void {
  leaveDocument();
  activeNode = null;
  resetAnnotations();
  activeAnnotationId = null;
  notesTagFilter = null;
  closeNotesPanel();
  showView("empty");
  updateHeader();
  renderTree();
}

function closeTab(node: TreeNode): void {
  closeTabs([node]);
}

function closeTabs(nodes: TreeNode[]): void {
  if (saving) return;
  const closing = new Set(nodes);
  const dirty = nodes.filter(node => node.dirty);
  if (dirty.length && config.editor.confirmBeforeCloseUnsaved) {
    const names = dirty.slice(0, 4).map(node => `“${node.name}”`).join("、");
    if (!window.confirm(`${names}${dirty.length > 4 ? `等 ${dirty.length} 个文件` : ""}有未保存修改，放弃修改并关闭所选标签？`)) return;
  }
  if (pair?.some(p => closing.has(p.node))) endPair();
  const current = tabs.items.findIndex(tab => tab.node === activeNode);
  const next = tabs.items.slice(current + 1).find(tab => !closing.has(tab.node))
    ?? tabs.items.slice(0, current).reverse().find(tab => !closing.has(tab.node));
  for (const node of closing) {
    tabs.remove(node);
    node.dirty = false;
    node.content = undefined;
    discardHandlerDraft(node);
  }
  if (!activeNode || !closing.has(activeNode)) renderTree();
  else if (next) void openNode(next.node);
  else clearDocument();
}

function showTabMenu(node: TreeNode, x: number, y: number): void {
  const files = tabs.items.map(tab => tab.node);
  const index = files.indexOf(node);
  const close = (label: string, targets: TreeNode[]): MenuItem => ({
    label, disabled: saving || !targets.length, action: () => closeTabs(targets),
  });
  showMenu([
    ...(node !== activeNode && activeSession && !largeText && tabs.find(node.path)?.editor ? [{ label: '在另一侧打开', action: () => startPair(node) }] : []),
    ...(node === activeNode && activeSession && !largeText ? [{ label: '对比文本…', action: () => hub.show('compare') }] : []),
    close("关闭当前标签", [node]),
    close("关闭其他标签", files.filter(file => file !== node)),
    close("关闭左侧标签", files.slice(0, index)),
    close("关闭右侧标签", files.slice(index + 1)),
    close("关闭已保存标签", files.filter(file => !file.dirty)),
    close("关闭全部标签", files),
    { label: "", separator: true },
    ...collections.menu(node),
    { label: "复制文件路径", action: () => void copyPath(node.path) },
    { label: "在资源管理器中打开", action: () => void revealNode(node) },
  ], x, y);
}

const collections = new SidebarCollections({
  render: renderTree,
  lookup: ref => ref.kind === "file" ? tabs.find(ref.path)?.node : undefined,
  icon: (ref: Shortcut) => {
    const name = basename(ref.path);
    const extension = name.includes(".") ? name.slice(name.lastIndexOf(".")) : "";
    return iconFor({ kind: ref.kind, extension });
  },
  openFile: path => void openShortcut(path),
  documentActions: shortcutActions,
  readFolder: async path => (await invoke<FileMetadata[]>("list_directory", { path })).map(createFileOrFolderNode),
  copy: copyPath,
  reveal: path => void revealNode({ path }),
});

function shortcutActions(ref: Shortcut): MenuItem[] {
  const file = ref.kind === 'file';
  const item = (label:string, operation:ShortcutOperation, disabled = false):MenuItem => ({
    label, disabled: saving || disabled, action: () => void runShortcut(ref, operation),
  });
  return [
    ...(file ? [
      item('在另一侧打开', 'pair', !activeSession || !!largeText || !activeNode || samePath(activeNode.path, ref.path)),
      item('对比文本…', 'compare'),
      item('重新加载', 'reload'),
    ] : []),
    item('重命名', 'rename'),
  ];
}

type ShortcutOperation = 'pair' | 'compare' | 'reload' | 'rename';
async function runShortcut(ref:Shortcut, operation:ShortcutOperation):Promise<void> {
  if (saving) return;
  const {path} = ref;
  const first = activeNode;
  try {
    const metadata = await invoke<FileMetadata>('get_file_metadata', {path});
    if (metadata.isDirectory !== (ref.kind !== 'file')) throw new Error('目标类型已改变，请刷新目录');
    if (saving) return;
    const node = tabs.find(path)?.node ?? findLoadedNode(path) ?? createFileOrFolderNode(metadata);
    if (operation === 'rename') return renameNode(node);
    if (operation === 'reload') return await reloadNode(node);
    if (first !== activeNode) return;
    if (operation === 'compare') {
      await openNode(node);
      if (activeNode !== node) return;
      if (activeSession && !largeText) hub.show('compare');
      else showToast('此文件不支持文本对比', true);
      return;
    }
    if (!first || !activeSession || largeText || samePath(first.path,path)) return;
    if (!tabs.find(path)?.editor) {
      await openNode(node);
      if (activeNode !== node) return;
      await openNode(first);
    }
    if (activeNode !== first) return;
    const other = tabs.find(path);
    if (!other?.editor || !other.session) return showToast('此文件不支持分栏编辑', true);
    startPair(other.node);
  } catch (error) { showToast(failureMessage(error), true); }
}

async function openShortcut(path: string): Promise<void> {
  if (saving) return;
  try {
    let node = tabs.find(path)?.node ?? findLoadedNode(path);
    if (!node) {
      const metadata = await invoke<FileMetadata>("get_file_metadata", { path });
      if (metadata.isDirectory) throw new Error("该路径已变为文件夹");
      node = createFileNode(metadata);
    }
    if (node.kind !== "file") throw new Error("该路径已变为文件夹");
    await openNode(node);
  } catch (error) { showToast(failureMessage(error), true); }
}

async function stepImage(direction: 1 | -1): Promise<void> {
  const current = activeNode;
  if (!current || activeDocumentHandler()?.id !== "image") return;
  try {
    const entries = await invoke<FileMetadata[]>("list_directory", { path: directoryOf(current.path) });
    if (activeNode !== current) return;
    const images = entries.filter(item => !item.isDirectory && findHandlerManifest(item.extension)?.id === "image")
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
    const index = images.findIndex(item => samePath(item.path, current.path));
    if (index < 0 || images.length < 2) { showToast("当前文件夹没有其他可预览的图片"); return; }
    const target = images[(index + direction + images.length) % images.length];
    const next = tabs.find(target.path)?.node ?? findLoadedNode(target.path) ?? createFileNode(target);
    // 浏览相邻图片复用当前标签，避免把整个目录加入文档列表。
    if (!tabs.find(next.path)) {
      const tab = tabs.find(current.path);
      if (tab) tab.node = next;
    }
    await openNode(next);
    if (activeNode === next) await scrollTreeToNode(next);
  } catch (error) { showToast(failureMessage(error), true); }
}

// 懒加载 Handler 不能反向 import 控制器，需要回主界面的动作统一走这座桥。
const handlerBridge: HandlerBridge = {
  markDirty: () => {
    if (!activeNode) return;
    activeNode.dirty = true;
    renderTree();
    statusInfoElement.textContent = "已修改 · 未保存";
  },
  status: (mode, info) => {
    statusModeElement.textContent = mode;
    statusInfoElement.textContent = info;
  },
  refreshCursor: () => updateCursorStatus(),
  revealAnnotation: (id) => activateAnnotation(id, { fromMarker: true }),
};


function createContainer(kind: "docs" | "workspace" | "folder", name: string, path: string): TreeNode {
  return {
    id: kind === "docs" ? "docs-section" : nextId(),
    kind,
    name,
    path,
    extension: "",
    size: 0,
    modifiedTime: 0,
    createdTime: 0,
    expanded: kind === "docs",
    childrenLoaded: kind === "docs",
    loading: false,
    children: [],
    dirty: false,
  };
}

function createFileNode(metadata: FileMetadata): TreeNode {
  return {
    id: nextId(),
    kind: "file",
    name: metadata.name,
    path: metadata.path,
    extension: metadata.extension,
    size: metadata.size,
    modifiedTime: metadata.modifiedTime,
    createdTime: metadata.createdTime,
    expanded: false,
    childrenLoaded: true,
    loading: false,
    children: [],
    dirty: false,
  };
}

// 脚本始终按纯文本编辑打开，不依赖用户配置里的后缀清单（旧配置可能缺少这些后缀，
// 会退化成信息概览页）。.exe 不在其中，仍走可执行文件概览。
const SCRIPT_EDIT_EXTENSIONS = new Set([".bat", ".cmd", ".ps1"]);

function getHandlerKind(node: TreeNode): HandlerKind {
  if (node.forceText) return "text";
  const extension = node.extension.toLowerCase();
  if (SCRIPT_EDIT_EXTENSIONS.has(extension) || (config.handlers.text.enabled && extension === ".markdown")) return "text";
  if (config.handlers.text.enabled && config.handlers.text.extensions.some((item) => item.toLowerCase() === extension)) {
    return "text";
  }
  if (config.handlers.spreadsheet.enabled && config.handlers.spreadsheet.extensions.some((item) => item.toLowerCase() === extension)) {
    return "xlsx";
  }
  if (config.handlers.pdf.enabled && config.handlers.pdf.extensions.some((item) => item.toLowerCase() === extension)) {
    return "pdf";
  }
  if (config.handlers.docx.enabled && config.handlers.docx.extensions.some((item) => item.toLowerCase() === extension)) {
    return "docx";
  }
  return "future";
}





async function copyPath(path: string): Promise<void> {
  if (!path) return;
  try {
    if (hasTauriRuntime()) {
      await writeText(path);
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(path);
    } else {
      const helper = document.createElement("textarea");
      helper.value = path;
      helper.style.position = "fixed";
      helper.style.opacity = "0";
      document.body.append(helper);
      helper.select();
      if (!document.execCommand("copy")) throw new Error("clipboard fallback failed");
      helper.remove();
    }
    showToast("已复制文件路径");
  } catch {
    showToast("复制路径失败，请手动选择路径。", true);
  }
}

async function copyActivePath(): Promise<void> {
  if (activeNode?.path) await copyPath(activeNode.path);
}







const FILE_BADGE_VARIANTS: Record<string, string> = {
  ".txt": "type-text",
  ".md": "type-markdown",
  ".json": "type-json",
  ".xml": "type-xml",
  ".yaml": "type-yaml",
  ".yml": "type-yaml",
  ".ini": "type-config",
  ".log": "type-log",
  ".csv": "type-csv",
  ".sql": "type-sql",
  ".py": "type-python",
  ".js": "type-javascript",
  ".ts": "type-typescript",
  ".cs": "type-compiled",
  ".java": "type-compiled",
  ".cpp": "type-compiled",
  ".html": "type-html",
  ".css": "type-css",
  ".vue": "type-vue",
  ".gitignore": "type-config",
  ".bat": "type-shell",
  ".cmd": "type-shell",
  ".ps1": "type-shell",
  ".sh": "type-shell",
  ".doc": "type-word",
  ".docx": "type-word",
  ".xlsx": "type-spreadsheet",
  ".ppt": "type-slides",
  ".pptx": "type-slides",
  ".pdf": "type-pdf",
  ".png": "type-image",
  ".jpg": "type-image",
  ".jpeg": "type-image",
  ".webp": "type-image",
  ".gif": "type-image",
  ".bmp": "type-image",
};

function iconFor(node: Pick<TreeNode, "kind" | "extension">): { className: string; label: string } {
  if (node.kind !== "file") return { className: node.kind, label: "" };

  const extension = node.extension.toLowerCase();
  let label = extension ? extension.slice(1, 5).toUpperCase() : "FILE";
  if (!extension && config.handlers.text.enabled && config.handlers.text.extensions.includes("")) label = "TXT";
  if (extension === ".doc" || extension === ".docx") label = "DOC";
  if (extension === ".xls" || extension === ".xlsx") label = "XLS";
  if (extension === ".ppt" || extension === ".pptx") label = "PPT";

  return { className: FILE_BADGE_VARIANTS[extension] ?? "type-neutral", label };
}

// 筛选只遍历已加载的节点，临时展开匹配路径，保留原有目录展开偏好。
const filterMatches = new Set<TreeNode>();
const filterCollapsed = new Set<TreeNode>();

function updateTreeFilter(): void {
  filterMatches.clear();
  let matches = 0;
  const visit = (node: TreeNode): boolean => {
    let visible = node.kind !== "docs" && `${node.name} ${node.extension} ${node.path}`.toLowerCase().includes(treeFilter);
    for (const child of node.children) if (visit(child)) visible = true;
    if (visible) {
      filterMatches.add(node);
      if (node.kind === "file") matches++;
    }
    return visible;
  };
  if (treeFilter) roots.forEach(visit);
  const total = countFiles({ children: roots });
  const count = treeFilter ? `${matches} / ${total}` : String(total);
  if (fileCountElement.textContent !== count) fileCountElement.textContent = count;
  fileCountElement.title = `${treeFilter ? `匹配 ${matches} 个文件，` : ""}文件树已加载 ${total} 个文件`;
}

function nodeVisibleInTree(node: TreeNode): boolean {
  if (node.kind === "docs" && !node.children.length && activeNode !== node) return false;
  return !treeFilter || filterMatches.has(node);
}

function treeExpanded(node: TreeNode): boolean {
  return treeFilter && node.childrenLoaded ? !filterCollapsed.has(node) : node.expanded;
}

function visibleChildren(node: TreeNode): TreeNode[] {
  return sortTreeNodes(node.children.filter(nodeVisibleInTree));
}

function renderTree(): void {
  for (const pane of pair ?? []) {
    pane.title.textContent = `${pane.node.dirty ? '●  ' : ''}${pane.node.name}`;
    pane.title.title = pane.node.path;
    pane.element.classList.toggle('selected-pane', pane.node === activeNode);
  }
  if (!activeNode) renderHome();
  tabs.render(activeNode);
  collections.render(activeNode, treeFilter);
  updateTreeFilter();
  treeElement.innerHTML = "";
  for (const node of roots) renderNode(node, 0);
  if (treeFilter && !treeElement.childElementCount) {
    const empty = document.createElement("div");
    empty.className = "tree-filter-empty";
    empty.textContent = "文件树中没有匹配项";
    treeElement.append(empty);
  }
}

function renderNode(node: TreeNode, depth: number): void {
  if (!nodeVisibleInTree(node)) return;
  const expanded = treeExpanded(node);
  const row = document.createElement("div");
  row.className = "tree-row";
  row.title = node.path || node.name;
  if (activeNode?.id === node.id) row.classList.add("active");
  if (node.loading) row.classList.add("loading");
  row.style.paddingLeft = `${6 + Math.min(depth, 6) * 12 + (node.kind === "file" ? 10 : 0)}px`;
  row.setAttribute("role", "treeitem");
  row.setAttribute("aria-level", String(depth + 1));
  if (node.kind !== "file") row.setAttribute("aria-expanded", String(expanded));

  const caret = document.createElement("span");
  caret.className = `caret${node.kind === "file" ? " leaf" : ""}`;
  caret.textContent = node.kind === "file" ? "" : node.loading ? "…" : expanded ? "▾" : "▸";

  const iconInfo = iconFor(node);
  const icon = document.createElement("span");
  icon.className = `tree-icon ${iconInfo.className}`;
  icon.textContent = iconInfo.label;

  const name = document.createElement("span");
  name.className = "tree-name";
  name.textContent = `${node.dirty ? "● " : ""}${node.name}`;
  name.title = node.path || node.name;

  row.append(caret, icon, name);
  if (node.kind === "workspace" && node.path && roots.some(other => other !== node && other.kind === "workspace" && other.name.toLowerCase() === node.name.toLowerCase())) {
    const path = document.createElement("span");
    path.className = "tree-path";
    path.textContent = basename(directoryOf(node.path)) || directoryOf(node.path);
    path.title = node.path;
    row.append(path);
  }

  const spacer = document.createElement("span");
  spacer.className = "tree-spacer";
  row.append(spacer);

  const actions = document.createElement("span");
  actions.className = "tree-actions";
  const marker = node.kind !== "docs" && collections.marker(node.path);
  if (marker) row.append(marker);
  if (node.kind !== "file") {
    const add = document.createElement("button");
    add.type = "button";
    add.className = "tree-action";
    add.textContent = "+";
    add.title = node.kind === "docs" ? "新建文档" : "新建文件夹 / 新建文档";
    add.addEventListener("click", (event) => {
      event.stopPropagation();
      showAddMenu(node, event.clientX, event.clientY);
    });
    actions.append(add);
  }
  if (node.kind !== "docs") {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "tree-action remove";
    remove.textContent = "×";
    remove.title = "从列表移除，不删除磁盘文件";
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      removeNode(node);
    });
    actions.append(remove);
  }
  row.append(actions);

  row.addEventListener("click", () => {
    if (node.kind === "file") {
      void openNode(node);
    } else {
      void toggleNode(node);
    }
  });
  row.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    showNodeMenu(node, event.clientX, event.clientY);
  });
  treeElement.append(row);

  if (node.kind !== "file" && expanded) {
    for (const child of visibleChildren(node)) renderNode(child, depth + 1);
  }
}

function selectContainer(node: TreeNode): void {
  if (saving) return;
  leaveDocument();
  activeNode = node;
  resetAnnotations();
  activeAnnotationId = null;
  notesTagFilter = null;
  closeNotesPanel();
  showView("folder");
  renderFolderInfo(node);
  updateHeader();
  renderTree();
  void refreshContainerMetadata(node);
}

async function refreshContainerMetadata(node: TreeNode): Promise<void> {
  if (!hasTauriRuntime()) return;
  try {
    const path = node.kind === "docs" ? await invoke<string>("get_documents_directory") : node.path;
    if (!path) return;
    const metadata = await invoke<FileMetadata>("get_file_metadata", { path });
    if (activeNode?.id !== node.id) return;
    node.path = metadata.path;
    node.size = metadata.size;
    node.modifiedTime = metadata.modifiedTime;
    node.createdTime = metadata.createdTime;
    renderFolderInfo(node);
    updateHeader();
    renderTree();
  } catch (error) {
    if (activeNode?.id === node.id) showToast(failureMessage(error), true);
  }
}

async function toggleNode(node: TreeNode): Promise<void> {
  selectContainer(node);
  if (treeFilter && node.childrenLoaded) {
    if (filterCollapsed.has(node)) filterCollapsed.delete(node);
    else filterCollapsed.add(node);
    renderTree();
    return;
  }
  node.expanded = !node.expanded;
  if (node.expanded && node.kind !== "docs" && !node.childrenLoaded) {
    await loadChildren(node);
  }
  renderTree();
  void saveWorkspaceState();
}

async function loadChildren(node: TreeNode): Promise<void> {
  if (node.kind === "file" || node.kind === "docs" || node.childrenLoaded) return;
  node.loading = true;
  renderTree();
  try {
    const entries = await invoke<FileMetadata[]>("list_directory", { path: node.path });
    node.children = entries.map(entry => tabs.find(entry.path)?.node ?? createFileOrFolderNode(entry));
    node.childrenLoaded = true;
  } catch (error) {
    node.expanded = false;
    showToast(failureMessage(error), true);
  } finally {
    node.loading = false;
    renderTree();
  }
}

function createFileOrFolderNode(metadata: FileMetadata): TreeNode {
  if (metadata.isDirectory) {
    const folder = createContainer("folder", metadata.name, metadata.path);
    folder.size = metadata.size;
    folder.modifiedTime = metadata.modifiedTime;
    folder.createdTime = metadata.createdTime;
    return folder;
  }
  return createFileNode(metadata);
}

async function revealNode(node: Pick<TreeNode, "path">): Promise<void> {
  try {
    await invoke("reveal_in_explorer", { path: node.path });
  } catch (error) {
    showToast(failureMessage(error), true);
  }
}

function showNodeMenu(node: TreeNode, x: number, y: number): void {
  const items: MenuItem[] = [];
  if (node.kind === "file") {
    items.push({ label: "打开", action: () => void openNode(node) });
    items.push(...collections.menu(node));
    items.push({ label: "重新加载", action: () => void reloadNode(node) });
    items.push({ label: "重命名", action: () => renameNode(node) });
    items.push({ label: "在资源管理器中打开", action: () => void revealNode(node) });
    items.push({ label: "复制文件路径", action: () => void copyPath(node.path) });
  } else {
    items.push({ label: treeExpanded(node) ? "折叠" : "展开", action: () => void toggleNode(node) });
    if (node.kind === "workspace" || node.kind === "folder") {
      items.push(...collections.menu(node));
      items.push({ label: "重新加载", action: () => void reloadNode(node) });
      items.push({ label: "重命名", action: () => renameNode(node) });
      items.push({ label: "在资源管理器中打开", action: () => void revealNode(node) });
      items.push({ label: "复制文件夹路径", action: () => void copyPath(node.path) });
    }
  }
  if (node.kind !== "docs") {
    items.push({ separator: true, label: "" });
    items.push({ label: "移除（不删除磁盘文件）", danger: true, action: () => removeNode(node) });
  }
  showMenu(items, x, y);
}

function showAddMenu(node: TreeNode, x: number, y: number): void {
  const items: MenuItem[] = [];
  if (node.kind !== "docs") items.push({ label: "新建文件夹", action: () => promptFolder(node) });
  items.push({ label: "新建文档", action: () => promptDocument(node) });
  showMenu(items, x, y);
}

// —— 重新加载：文件重读磁盘，文件夹只刷新自己的子节点 ——
async function reloadNode(node: TreeNode): Promise<void> {
  if (node.kind === "file") {
    node = tabs.find(node.path)?.node ?? node;
    if (node.dirty && !window.confirm("当前文档有未保存修改，重新加载会丢弃它们，继续吗？")) return;
    try {
      await openNode(node, { reload: true });
      showToast(`已重新加载 ${node.name}`);
    } catch (error) {
      showToast(failureMessage(error), true);
    }
    return;
  }
  try {
    collections.refreshFolder(node.path);
    node.childrenLoaded = false;
    node.expanded = false;
    await loadChildren(node);
    node.expanded = true;
    renderTree();
    if (activeNode?.id === node.id) {
      renderFolderInfo(node);
      updateHeader();
    }
    showToast(`已重新加载 ${node.name}`);
  } catch (error) {
    showToast(failureMessage(error), true);
  }
}

// 按树中当前可见顺序取文档列表（含过滤与排序结果）。
function visibleFiles(): TreeNode[] {
  const files: TreeNode[] = [];
  const walk = (node: TreeNode): void => {
    for (const child of visibleChildren(node)) {
      if (child.kind === "file") files.push(child);
      else if (treeExpanded(child)) walk(child);
    }
  };
  for (const root of roots) {
    if (root.kind === "file") files.push(root);
    else if (treeExpanded(root)) walk(root);
  }
  return files;
}

function stepDocument(direction: 1 | -1): void {
  const files = visibleFiles();
  if (files.length === 0) {
    showToast("列表里还没有可切换的文档。", true);
    return;
  }
  const current = activeNode ? files.findIndex((file) => file.id === activeNode?.id) : -1;
  const next = current < 0
    ? (direction > 0 ? 0 : files.length - 1)
    : (current + direction + files.length) % files.length;
  void openNode(files[next]);
}

function renderFolderInfo(node: TreeNode): void {
  const metadata: InfoViewMetadataItem[] = [
    { label: "名称", value: node.name },
    { label: "修改日期", value: formatModifiedTime(node.modifiedTime) },
    { label: "创建日期", value: formatCreatedTime(node.createdTime) },
    { label: "位置", value: node.path || "正在获取系统文档目录…" },
    { label: "包含文件", value: node.childrenLoaded ? `${countFiles(node)} 个文件` : "未展开" },
  ];
  const actions: InfoViewAction[] = [
    { id: "terminal", label: "⌨ 打开终端", primary: true, execute: () => void terminalFeature.openFor(node) },
    { id: "copy", label: "复制位置", execute: () => void copyPath(node.path) },
  ];
  renderInfoView({
    kind: "folder",
    badge: node.kind === "workspace" ? "WS" : "DIR",
    title: node.name,
    subtitle: node.kind === "workspace" ? "工作区" : "文件夹",
    metadata,
    actions,
  });
}

async function openWithSystemApp(node: TreeNode): Promise<void> {
  try {
    if (hasTauriRuntime()) {
      const { openPath } = await import("@tauri-apps/plugin-opener");
      await openPath(node.path);
    } else {
      showToast("浏览器预览不支持系统打开，请在桌面端使用。", true);
    }
  } catch (error) {
    showToast(failureMessage(error), true);
  }
}

// Application-level fallback for files without a usable handler (design doc §6).
function showFileInfoView(node: TreeNode, kind: InfoViewKind, subtitle: string, options?: { retry?: boolean; openAsText?: boolean; loadLarge?: boolean }): void {
  const executable = node.extension.toLowerCase() === ".exe";
  const badge = executable ? "EXE" : (node.extension ? node.extension.slice(1, 5).toUpperCase() : "FILE");
  const metadata: InfoViewMetadataItem[] = [
    { label: "名称", value: node.name },
    { label: "类型", value: node.extension ? `${node.extension} 文件` : "无扩展名" },
    { label: "大小", value: formatBytes(node.size) },
    { label: "修改日期", value: formatModifiedTime(node.modifiedTime) },
    { label: "创建日期", value: formatCreatedTime(node.createdTime) },
    { label: "位置", value: node.path },
  ];
  const actions: InfoViewAction[] = [];
  if (options?.retry) actions.push({ id: "retry", label: "重新尝试", primary: true, execute: () => void openNode(node, { reload: true }) });
  if (options?.openAsText) actions.push({ id: "text", label: "以文本方式打开", primary: !options.retry, execute: () => void openNode(node, { forceText: true }) });
  if (options?.loadLarge) actions.push({ id: "large", label: "仍要分批只读加载", primary: true, execute: () => void openLargeText(node, true) });
  if (isRunnable(node.extension, config.runners)) actions.push({ id: "run", label: "在终端运行", execute: () => void runDocument(node) });
  actions.push({ id: "system", label: "使用系统程序打开", primary: !options?.retry && !options?.openAsText && !options?.loadLarge, execute: () => void openWithSystemApp(node) });
  actions.push({ id: "copy", label: "复制位置", execute: () => void copyPath(node.path) });
  renderInfoView({
    kind: executable && kind === "unsupported" ? "executable" : kind,
    badge,
    title: node.name,
    subtitle: executable && kind === "unsupported" ? "Windows 可执行程序" : subtitle,
    metadata,
    actions,
  });
  showView("folder");
}

function closeNotesPanel(): void {
  workareaElement.classList.remove("notes-open");
  notesPanelElement.classList.add("hidden");
}

function updateBreadcrumb(node: TreeNode | null): void {
  const path = node?.path || '';
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/);
  byId('docParent').textContent = parts[parts.length - 2] || '';
  docNameElement.textContent = node?.name ?? '起始页';
  docMetaElement.toggleAttribute('disabled', !path);
  docMetaElement.classList.toggle('path-copyable', !!path);
  docMetaElement.title = path ? `${path}\n点击复制完整路径` : '';
  if (path) docMetaElement.setAttribute('aria-label', `复制完整路径 ${path}`);
  else docMetaElement.removeAttribute('aria-label');
}

function updateHeader(): void {
  updateBreadcrumb(activeNode);
  statusModeElement.title = '';
  statusInfoElement.classList.toggle('attention', !!activeNode?.dirty);
  splitButton.classList.toggle('hidden', !activeSession || !!largeText);
  compareButton.classList.toggle('hidden', !activeSession || !!largeText);
  byId('historyText').classList.toggle('hidden', !activeSession || !!largeText);
  statusFileElement.textContent = activeNode?.kind === "file" ? formatMeta(activeNode) : "";
  statusFileElement.title = statusFileElement.textContent;
  editorEncodingElement.textContent = activeSession && activeNode && samePath(activeSession.path, activeNode.path)
    ? activeSession.encoding.toUpperCase() : "";
  if (!activeNode) {
    statusCursorElement.textContent = "";
    modePillElement.textContent = "—";
    modePillElement.className = "pill hidden";
    notesButton.disabled = true;
    notesButton.classList.add("hidden");
    noteCountElement.textContent = "0";
    notePanelCountElement.textContent = "0";
    updateMarkdownControls();
    updateRunButton(null);
    statusModeElement.textContent = "—";
    statusInfoElement.textContent = "";
    statusPathElement.textContent = "";
    statusPathElement.removeAttribute("title");
    return;
  }

  if (activeNode.kind !== "file") {
    modePillElement.className = "pill hidden";
    notesButton.disabled = true;
    notesButton.classList.add("hidden");
    noteCountElement.textContent = "0";
    notePanelCountElement.textContent = "0";
    statusModeElement.textContent = "文件夹信息";
    statusInfoElement.textContent = activeNode.childrenLoaded ? `${countFiles(activeNode)} 个文件` : "目录未展开";
    statusPathElement.textContent = formatModifiedTime(activeNode.modifiedTime);
    statusPathElement.title = activeNode.path;
    renderFolderInfo(activeNode);
    updateMarkdownControls();
    updateRunButton(null);
    updateCursorStatus();
    return;
  }

  const handler = getHandlerKind(activeNode);
  const editable = !largeText && (activeDocumentHandler()?.capabilities.editable ?? (handler === "text" || handler === "xlsx"));
  const readonlyPreview = !!largeText || handler === "pdf" || handler === "docx" || hasHandler(activeNode.extension);
  modePillElement.textContent = editable ? "" : readonlyPreview ? "只读" : "未接入";
  modePillElement.className = editable ? "pill hidden" : "pill readonly";
  notesButton.disabled = !config.annotations.enabled;
  notesButton.classList.remove("hidden");
  updateMarkdownControls();
  updateRunButton(activeNode);
  statusPathElement.textContent = formatModifiedTime(activeNode.modifiedTime);
  statusPathElement.title = activeNode.path;
  updateCursorStatus();
  const annotationTotal = annotationDocument()?.annotations.length || 0;
  noteCountElement.textContent = String(annotationTotal);
  notePanelCountElement.textContent = String(annotationTotal);
}

function updateRunButton(node: TreeNode | null): void {
  const runnable = Boolean(node && node.kind === "file" && isRunnable(node.extension, config.runners));
  docRunButton.classList.toggle("hidden", !runnable);
}

async function runDocument(node: TreeNode): Promise<void> {
  const workspaceRoot = roots
    .map((root) => workspaceRootFor(node, root))
    .find((root): root is TreeNode => root !== null);
  const plan = buildRunPlan(node, config.runners, workspaceRoot?.path || "");
  if (!plan) {
    showToast("该文件没有可用的运行方式。", true);
    return;
  }
  await terminalFeature.runCommand(node, plan.shell, plan.command, directoryOf(node.path), plan.args);
}

async function runActiveDocument(): Promise<void> {
  const node = activeNode;
  if (!node || node.kind !== "file") return;
  await runDocument(node);
}

function isMarkdownNode(node: TreeNode | null): boolean {
  return node?.kind === "file" && [".md", ".markdown"].includes(node.extension.toLowerCase());
}

function isHtmlNode(node: TreeNode | null): boolean {
  const extension = node?.kind === "file" ? node.extension.toLowerCase() : "";
  return extension === ".html" || extension === ".htm";
}

function isPreviewableNode(node: TreeNode | null): boolean {
  return isMarkdownNode(node) || isHtmlNode(node);
}

const pinnedOutline = createOutline({ jump: jumpHeading });
function refreshOutline() {
  pinnedOutline.update(activeNode && activeSession && !largeText && isMarkdownNode(activeNode) ? activeNode.path : null, activeNode?.content ?? '');
}

function inlineReviewEnabled() {
  return config.annotations.enabled && config.annotations.markdownInline && isMarkdownNode(activeNode) && !largeText;
}

function updateMarkdownControls(): void {
  byId('mdCritic').hidden = !inlineReviewEnabled();
  const splitLabel = pair ? '结束双文档分屏' : '双文档分屏';
  splitButton.title = splitLabel + (pair || !isPreviewableNode(activeNode) ? ' (Ctrl+\\)' : '');
  splitButton.setAttribute('aria-label', splitLabel);
  refreshOutline();
  const enabled = isPreviewableNode(activeNode);
  byId('markdownActions').classList.toggle('hidden', !isMarkdownNode(activeNode));
  byId('markdownModeTabs').classList.toggle('hidden', !enabled || !!pair);
  byId('markdownSplitButton').classList.toggle('active', enabled && markdownViewMode === 'split');
  markdownBarLabelElement.textContent = isHtmlNode(activeNode) ? 'HTML' : isMarkdownNode(activeNode) ? 'Markdown' : '双文档';
  markdownEditButton.classList.toggle("active", enabled && markdownViewMode === "edit");
  markdownPreviewButton.classList.toggle("active", enabled && markdownViewMode === "preview");
}

function releasePreview() {
  if (previewPath) {
    const tab = activeNode && tabs.find(activeNode.path);
    if (tab) {
      tab.previewScroll = markdownPreviewPaneElement.scrollTop;
      tab.tablePages = visiblePages(markdownPreviewElement);
    }
    disposeMarkdown(markdownPreviewElement);
    clearPreviewProjection(markdownPreviewElement);
    markdownPreviewElement.replaceChildren();
    previewPath = '';
  }
  htmlPreviewFrameElement.removeAttribute('srcdoc');
  markdownPreviewRevision = htmlPreviewRevision = -1;
}

function renderMarkdownPreview(): void {
  if (!isMarkdownNode(activeNode)) return;
  const source = activeNode?.content;
  // 正文尚未加载（openNode 早期通知会打到这里）时直接跳过，
  // 否则会把空内容写进 revision 缓存，导致首次打开永远空白。
  if (source === undefined) return;
  const path = activeNode!.path;
  if (previewPath === path && markdownPreviewRevision === markdownContentRevision) return;
  const tab = tabs.find(path);
  const scroll = previewPath ? markdownPreviewPaneElement.scrollTop : tab?.previewScroll ?? 0;
  clearPreviewProjection(markdownPreviewElement);
  renderMarkdown(markdownPreviewElement, source, path, target => openPaths([target]), previewPath ? undefined : tab?.tablePages);
  previewPath = path;
  markdownPreviewRevision = markdownContentRevision;
  highlightPreviewAnnotations(markdownPreviewElement, annotationsForPanel(), source);
  markdownPreviewPaneElement.scrollTop = scroll;
  highlightActiveNote(markdownPreviewElement);
}

function refreshPreviewNotes(): void {
  const root = previewRoot();
  if (!root) return;
  highlightPreviewAnnotations(root, annotationsForPanel(), currentSourceForAnnotations());
  highlightActiveNote(root);
  refreshFindForDocumentChange();
}

function highlightActiveNote(root: HTMLElement): void {
  for (const mark of root.querySelectorAll<HTMLElement>(".md-annotation-hl")) {
    mark.classList.toggle("is-active", mark.dataset.annotationId === activeAnnotationId);
  }
}

// §8: HTML 静态预览委托给 features/html-preview（净化 + CSP + 沙箱 iframe）。
async function renderHtmlPreview(): Promise<void> {
  if (!isHtmlNode(activeNode)) return;
  const source = activeNode?.content;
  if (source === undefined) return;
  if (htmlPreviewRevision === markdownContentRevision) return;
  const revision = openRevision;
  const frameDocument = await renderHtmlPreviewDocument(source);
  if (revision !== openRevision || activeNode?.content !== source || markdownViewMode === 'edit' || pair) return;
  htmlPreviewFrameElement.srcdoc = frameDocument;
  htmlPreviewRevision = markdownContentRevision;
}

function setMarkdownViewMode(mode: MarkdownViewMode): void {
  const pane = currentPane();
  if (pane) return selectPaneMode(pane, mode === 'preview' ? 'preview' : 'edit');
  if (!isPreviewableNode(activeNode)) return;
  window.clearTimeout(previewTimer);
  layout('single');
  markdownViewMode = mode;
  updateMarkdownControls();
  if (mode === 'split') {
    showView('text');
    const html = isHtmlNode(activeNode);
    (html ? byId('htmlPreviewPane') : markdownPreviewPaneElement).classList.remove('hidden');
    if (html) void renderHtmlPreview(); else renderMarkdownPreview();
    layout(html ? 'html' : 'markdown', textEditor?.view);
    statusModeElement.textContent = '实时分屏';
    updateTextStatus();
  } else if (mode === "preview") {
    if (isHtmlNode(activeNode)) {
      showView("htmlPreview");
      statusModeElement.textContent = "HTML 预览";
      void renderHtmlPreview();
    } else {
      showView("markdownPreview");
      renderMarkdownPreview();
      statusModeElement.textContent = "Markdown 预览";
    }
    updateTextStatus();
  } else {
    releasePreview();
    showView("text");
    statusModeElement.textContent = "文本编辑";
    updateTextStatus();
  }
  refreshFindForDocumentChange();
}

function ensureEditor(): TextEditor {
  return textEditor ??= makeEditor(textEditorHostElement);
}

function makeEditor(host: HTMLElement): TextEditor {
    const editor = new TextEditor(
      host,
      annotationExtensions({
        onMarkerClick: (id) => activateAnnotation(id, { fromMarker: true }),
        tooltipFor: (id) => {
          const item = annotationsForPanel().find((annotation) => annotation.entry.id === id);
          if (!item) return null;
          return { title: item.entry.text, meta: annotationPositionLabel(item.entry, item.range) };
        },
      }),
      {
        onChange: () => {
          if (editor !== textEditor) {
            const other = pair?.find(p => p.editor === editor);
            if (other) {
              other.node.dirty = true;
              other.node.content = editor.getText();
              tabs.find(other.node.path)!.editor = editor.snapshot();
              renderTree();
            }
            return;
          }
          hideAnnotationBubble();
          markDirty();
        },
        onSelectionChange: () => {
          if (editor !== textEditor) return;
          scheduleAnnotationBubble();
          updateCursorStatus();
        },
      }
    );
    return editor;
}

function rememberPane() {
  if (!activeNode || !textEditor || !activeSession) return;
  const tab = tabs.find(activeNode.path);
  if (tab) { tab.editor = textEditor.snapshot(); tab.session = activeSession; tab.mode = markdownViewMode; }
}

function paneKind(node: TreeNode) { return isMarkdownNode(node) ? 'markdown' : isHtmlNode(node) ? 'html' : 'text'; }

function syncPaneMode(pane: Pane) {
  markdownViewMode = pane.mode;
  statusModeElement.textContent = pane.mode === 'edit' ? '双文档编辑' : '双文档预览';
  updateMarkdownControls(); updateTextStatus();
}

function selectPaneMode(pane: Pane, mode: PaneMode) {
  if (saving || !pair?.includes(pane)) return;
  focusPane(pane);
  if (pane.mode !== mode) {
    closeFindBar(); closeComposer(); hideAnnotationBubble();
    pane.display(mode, paneKind(pane.node));
    syncPaneMode(pane);
    refreshPreviewNotes();
  }
  pane.focus();
}

function focusPane(pane: Pane) {
  if (!pair || activeNode === pane.node) return;
  if (saving) { textEditor?.focus(); return; }
  closeFindBar(); closeComposer(); hideAnnotationBubble(); rememberPane();
  openRevision++;
  textEditor = pane.editor;
  activeNode = pane.node;
  activeSession = { ...tabs.find(pane.node.path)!.session!, path: pane.node.path };
  markdownPreviewRevision = htmlPreviewRevision = -1;
  activeAnnotationId = notesTagFilter = null;
  resetAnnotations();
  updateHeader(); syncPaneMode(pane); renderTree();
  notesReady = loadAnnotationsForNode(pane.node);
}

function endPair() {
  if (!pair) return;
  const [left, right] = pair;
  const other = left.editor === textEditor ? right : left;
  const tab = tabs.find(other.node.path);
  if (tab) { tab.editor = other.editor.snapshot(); tab.mode = other.mode; }
  closeFindBar(); hideAnnotationBubble();
  for (const p of pair) {
    const state = tabs.find(p.node.path);
    if (state) { state.pairMode = p.mode; state.pairScroll = p.scrollTop; }
    p.dispose();
  }
  pair = undefined;
  markdownViewMode = 'edit';
  markdownPreviewRevision = htmlPreviewRevision = -1;
  layout('single');
  if (textEditor === right.editor) {
    left.editor.restore(right.editor.snapshot());
    textEditor = left.editor;
  }
  right.editor.destroy();
  left.editor.view.requestMeasure();
  setMarkdownBarEnabled(isPreviewableNode(activeNode));
  statusModeElement.textContent = '文本编辑';
  updateMarkdownControls();
  updateTextStatus();
}

function startPair(node: TreeNode) {
  if (!activeSession || !activeNode || !textEditor || largeText || node === activeNode || saving) return;
  endPair();
  const tab = tabs.find(node.path);
  if (!tab?.editor || !tab.session) return;
  const first = tabs.find(activeNode.path)!;
  if (isPreviewableNode(activeNode)) setMarkdownViewMode('edit');
  closeFindBar(); closeComposer(); rememberPane();
  setMarkdownBarEnabled(true);
  layout('pair');
  const second = makeEditor(byId('secondHost'));
  second.restore(tab.editor);
  const open = (path:string) => openPaths([path]);
  pair = [new Pane(activeNode, textEditor, textPaneElement, open, selectPaneMode),
          new Pane(node, second, byId('secondPane'), open, selectPaneMode)];
  pair[0].display(first.pairMode ?? 'edit', paneKind(activeNode), first.pairScroll);
  pair[1].display(tab.pairMode ?? 'edit', paneKind(node), tab.pairScroll);
  syncPaneMode(pair[0]); renderTree(); refreshPreviewNotes(); pair[0].focus();
}

function choosePair() {
  if (saving || !activeSession || largeText) return;
  if (pair) { endPair(); textEditor?.focus(); return; }
  const choices = tabs.items.filter(t => t.node !== activeNode && t.editor && t.session).map(({node}) => ({
    title: node.name, detail: node.path, hint: node.dirty ? '未保存' : '文本', run: () => startPair(node),
  }));
  if (!choices.length) { showToast('请先打开另一个可编辑的文本标签。'); return; }
  if (choices.length === 1) choices[0].run(); else pick('选择并排查看的标签', choices);
}

function toggleSplit() {
  if (!activeSession || largeText || saving) return;
  if (pair || !isPreviewableNode(activeNode)) return choosePair();
  setMarkdownViewMode(markdownViewMode === 'split' ? 'edit' : 'split');
  textEditor?.focus();
}

function markdownAction(action: (editor: TextEditor) => void) {
  if (!isMarkdownNode(activeNode) || !activeSession || !textEditor || largeText || saving) return;
  if (markdownViewMode === 'preview') setMarkdownViewMode('split');
  action(textEditor);
}

async function insertImage() {
  if (!activeNode || !textEditor) return;
  const revision = openRevision;
  const doc = textEditor.view.state.doc;
  try {
    const files = await open({ title: '引用本机图片', multiple: true, filters: [{ name: '图片', extensions: ['png','jpg','jpeg','gif','webp','bmp','avif'] }] });
    if (!files?.length || revision !== openRevision || doc !== textEditor.view.state.doc) return;
    const insert = (Array.isArray(files) ? files : [files]).map(file => imageReference(activeNode!.path, file)).join('\n\n');
    markdownAction(editor => replaceSelection(editor, insert));
  } catch (error) { showToast(failureMessage(error), true); }
}

function insertLink() {
  const revision = openRevision;
  markdownAction(editor => openLink(editor, activeNode!.path, () => revision === openRevision && !saving && editor === textEditor));
}

function jumpHeading(line: number) {
  if (!textEditor || line < 1 || line > textEditor.view.state.doc.lines) return;
  if (markdownViewMode !== 'preview') {
    const start = textEditor.view.state.doc.line(line).from;
    textEditor.selectRange({ start, end: start });
  }
  if (markdownViewMode !== 'edit') previewRoot()?.querySelector(`[data-source-line="${line - 1}"]`)?.scrollIntoView({block:'start'});
}

function outline() {
  if (!textEditor || !activeSession || !isMarkdownNode(activeNode) || largeText) return;
  const tokens = markdownRenderer.parse(textEditor.getText(), {});
  const choices: Choice[] = [];
  tokens.forEach((block, i) => {
    if (block.type !== 'heading_open' || !block.map) return;
    const line = block.map[0];
    choices.push({ title: tokens[i + 1].content, hint: `L${line + 1}`, indent: Number(block.tag[1]) - 1, run: () => jumpHeading(line + 1) });
  });
  if (choices.length) pick('文档大纲', choices); else showToast('文档中还没有 Markdown 标题。');
}

function ensureComposer(): AnnotationComposer {
  if (!composer) composer = new AnnotationComposer(contentElement, { onSubmit: () => undefined });
  return composer;
}

function closeComposer(): void {
  if (composer?.open) composer.close();
}

function annotationPositionLabel(entry: AnnotationEntry, range?: TextRange): string {
  if (entry.scope === "text-range") {
    const target = range || (entry.locator && "start" in entry.locator ? entry.locator : null);
    if (activeDocumentHandler()?.id === "docx") return "DOCX 文段";
    if (activeSession && textEditor && target) {
      const startLine = textEditor.lineOf(target.start);
      const endLine = textEditor.lineOf(target.end);
      return startLine === endLine ? `L${startLine}` : `L${startLine}–L${endLine}`;
    }
    return "文本选区";
  }
  if (entry.scope === "page" && entry.locator && "page" in entry.locator) return `第 ${entry.locator.page} 页`;
  if (entry.scope === "cell" && entry.locator && "sheet" in entry.locator) return `${entry.locator.sheet}!${entry.locator.cell}`;
  if (entry.scope === "general") return "全文";
  return "批注";
}

function annotationsForPanel(): ResolvedAnnotation[] {
  const runtime = activeSession && textEditor ? currentMarkerRanges(textEditor.view) : null;
  return resolvedAnnotations().map((item) => {
    if (item.entry.scope === "text-range" && item.resolution === "resolved" && runtime) {
      const range = runtime.get(item.entry.id);
      if (range) return { ...item, range };
    }
    return item;
  });
}

function syncAnnotationMarkers(): void {
  if (!activeSession || !textEditor || !annotationDocument()) return;
  const items = annotationsForPanel()
    .filter((item) => item.entry.scope === "text-range" && item.resolution === "resolved" && item.range && item.range.end > item.range.start)
    .map((item) => ({ id: item.entry.id, range: item.range as TextRange }));
  dispatchMarkers(textEditor.view, items);
  dispatchActiveMarker(textEditor.view, activeAnnotationId);
}

function renderAnnotationUi(): void {
  const hasDocument = Boolean(annotationDocument());
  const annotations = annotationsForPanel();
  noteCountElement.textContent = String(annotations.length);
  notePanelCountElement.textContent = String(annotations.length);
  if (activeNode?.kind === "file") {
    noteFileLabelElement.textContent = `${activeNode.name}${config.annotations.extension}`;
    noteFileLabelElement.title = annotationPath();
  } else {
    noteFileLabelElement.textContent = "未选择文档";
    noteFileLabelElement.removeAttribute("title");
  }
  addGeneralNoteButton.disabled = !hasDocument || !config.annotations.enabled;
  noteFilterAllButton.classList.toggle("active", notesFilter === "all");
  noteFilterOpenButton.classList.toggle("active", notesFilter === "open");
  noteTagFilterClearButton.classList.toggle("hidden", !notesTagFilter);
  if (notesTagFilter) noteTagFilterClearButton.textContent = `标签：${notesTagFilter} ✕`;
  const filterActive = notesFilter === "open" || Boolean(notesTagFilter);
  const visible = annotations.filter((item) => {
    if (notesFilter === "open" && item.entry.status === "resolved") return false;
    if (notesTagFilter && !(item.entry.tags || []).includes(notesTagFilter)) return false;
    return true;
  });
  renderAnnotationPanel({
    listElement: notesListElement,
    annotations: visible,
    hasDocument,
    loading: annotationLoading,
    staleSummary: annotationStale() && hasDocument && annotations.length > 0 ? resolutionSummary() : null,
    activeId: activeAnnotationId,
    activeTagFilter: notesTagFilter,
    filterActive,
    positionLabel: annotationPositionLabel,
    callbacks: {
      onActivate: (id) => activateAnnotation(id),
      onEdit: (id) => openEditComposer(id),
      onReply: (id, text) => commitAnnotationChange(() => addAnnotationReply(id, text)),
      onDeleteReply: (id, replyId) => commitAnnotationChange(() => removeAnnotationReply(id, replyId)),
      onDelete: (id) => void deleteAnnotation(id),
      onToggleStatus: (id) => void toggleAnnotationStatus(id),
      onToggleTagFilter: (tag) => { notesTagFilter = notesTagFilter === tag ? null : tag; renderAnnotationUi(); },
    },
  });
  syncAnnotationMarkers();
  updateAnnotationBubble();
}

function selectionTextRange(): TextRange | null {
  if (!activeSession || !textEditor || markdownViewMode === "preview") return null;
  const range = textEditor.selectionRange();
  return range.start === range.end ? null : range;
}

function previewRoot(): HTMLElement | null {
  const pane = currentPane();
  if (pane) return pane.mode === 'preview' && !isHtmlNode(pane.node) ? pane.root : null;
  if (activeDocumentHandler()?.id === "docx") return docxContentElement;
  return activeSession && isMarkdownNode(activeNode) && markdownViewMode !== "edit" && markdownPreviewRevision === markdownContentRevision ? markdownPreviewElement : null;
}

function previewQuote(): string {
  const root = previewRoot();
  const selection = window.getSelection();
  if (!root || !selection || selection.isCollapsed || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return "";
  return selection.toString().trim().slice(0, 240);
}

function anchorRectForBubble(): DOMRect | null {
  if (previewQuote() || activeDocumentHandler()?.capabilities.spreadsheet) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    return rect.width || rect.height ? rect : null;
  }
  if (!textEditor) return null;
  const coords = textEditor.coordsAt(textEditor.selectionRange().end);
  if (!coords) return null;
  return new DOMRect(coords.left, coords.top, 0, coords.bottom - coords.top);
}

const selectionTools = byId('selectionTools');
let bubbleFrame = 0;
function scheduleAnnotationBubble(): void {
  if (bubbleFrame) return;
  bubbleFrame = window.requestAnimationFrame(() => {
    bubbleFrame = 0;
    updateAnnotationBubble();
  });
}

function updateAnnotationBubble(): void {
  const hasSelection = Boolean(selectionTextRange() || previewQuote() || (activeDocumentHandler()?.capabilities.spreadsheet && selectedCellText()));
  const rect = hasSelection ? anchorRectForBubble() : null;
  if (!rect || !annotationDocument() || !config.annotations.enabled || composer?.open || findBarElement.contains(document.activeElement)) {
    hideAnnotationBubble();
    return;
  }
  const hostRect = contentElement.getBoundingClientRect();
  if (rect.bottom < hostRect.top || rect.top > hostRect.bottom || rect.left > hostRect.right || rect.right < hostRect.left) {
    hideAnnotationBubble();
    return;
  }
  const inline = !!activeSession && inlineReviewEnabled() && !textEditor?.isReadonly;
  byId('inlineActions').hidden = !inline;
  byId('selectionReview').hidden = !inline;
  selectionTools.setAttribute('aria-label', inline ? '选区批注与审阅' : '选区批注');
  annotationBubbleElement.textContent = inline ? '+ 行内批注' : '+ 批注';
  annotationBubbleElement.title = inline ? '高亮并写入 Markdown 正文' : '保存到独立批注文件';
  selectionTools.classList.remove('hidden');
  const { offsetWidth: width, offsetHeight: height } = selectionTools;
  const top = rect.bottom + height + 16 > hostRect.bottom ? rect.top - height - 8 : rect.bottom + 8;
  selectionTools.style.left = `${Math.max(8, Math.min(rect.left - hostRect.left, hostRect.width - width - 8))}px`;
  selectionTools.style.top = `${Math.max(8, Math.min(top - hostRect.top, hostRect.height - height - 8))}px`;
}

function hideAnnotationBubble(): void {
  selectionTools.classList.add('hidden');
}

async function commitAnnotationChange(mutate: () => void | Promise<unknown>): Promise<boolean> {
  if (saving) { showToast("正在保存，请稍后重试"); return false; }
  const document = annotationDocument();
  if (!document) return false;
  saving = true;
  try {
    await mutate();
    if (annotationDocument() !== document) return false;
    return await persistAnnotations();
  } catch (error) {
    if (annotationDocument() === document) restoreAnnotationSnapshot(currentSourceForAnnotations());
    showToast(`批注未保存，${failureMessage(error)}`, true);
    return false;
  } finally {
    saving = false;
  }
}

function annotationSubmit(scope: CreateAnnotationInput["scope"], locator: CreateAnnotationInput["locator"], anchor: CreateAnnotationInput["anchor"]): (text: string, tags: string[]) => Promise<void> {
  return async (text: string, tags: string[]) => {
    const persisted = await commitAnnotationChange(() => createAnnotation({ scope, locator, anchor, text, tags }));
    if (persisted) {
      closeComposer();
      showToast(`已写入 ${activeNode?.name || ""}${config.annotations.extension}`);
    }
  };
}

function openComposerForContext(context: ComposerContext, submit: (text: string, tags: string[]) => void | Promise<void>, at?: { x: number; y: number }): void {
  const instance = ensureComposer();
  instance.setOptions({ onSubmit: submit });
  instance.openAt(context, at);
}

function openTextSelectionComposer(): void {
  const range = selectionTextRange();
  if (!range || !textEditor) return;
  const source = textEditor.getText();
  const quote = source.slice(range.start, range.end).slice(0, 240);
  const anchor = buildAnchor(source, range);
  const entryStub: AnnotationEntry = { id: "", scope: "text-range", locator: range, text: "", createdAt: "", updatedAt: "" };
  const rect = anchorRectForBubble();
  openComposerForContext(
    { quote, scopeHint: `文本选区 · ${annotationPositionLabel(entryStub, range)}` },
    annotationSubmit("text-range", { start: range.start, end: range.end }, anchor),
    rect ? { x: rect.left, y: rect.bottom } : undefined
  );
  hideAnnotationBubble();
}

function openPreviewSelectionComposer(): void {
  const quote = previewQuote();
  if (!quote) return;
  const root = previewRoot();
  if (!root) return;
  const source = currentSourceForAnnotations();
  const range = mapPreviewSelection(root, source);
  if (!range) {
    showToast("选区没有可定位的正文，请重新选择文段。", true);
    return;
  }
  const rect = anchorRectForBubble();
  openComposerForContext({ quote, scopeHint: root === docxContentElement ? "DOCX 文段" : "预览文段" },
    annotationSubmit("text-range", range, buildAnchor(source, range)), rect ? { x: rect.left, y: rect.bottom } : undefined);
  hideAnnotationBubble();
}

function redrawMarkdown(allPanes = false) {
  if (pair) {
    for (const pane of pair) {
      if ((allPanes || pane === currentPane()) && pane.mode === 'preview' && isMarkdownNode(pane.node)) pane.display('preview', 'markdown');
    }
    refreshPreviewNotes();
  } else if (markdownViewMode !== 'edit' && isMarkdownNode(activeNode) && !largeText) {
    markdownPreviewRevision = -1;
    renderMarkdownPreview();
  }
}

function jumpPreviewItem(item: CriticItem) {
  const root = previewRoot();
  if (!root) return;
  const source = currentSourceForAnnotations();
  revealMarkdownLine(root, source, item.line - 1);
  const node = previewTarget(root, source, { start: item.from, end: item.to });
  const target = node?.closest<HTMLElement>(`.critic-${item.kind}`) ?? node;
  if (!target) { showToast('这处标记在预览中没有可定位的文字。'); return; }
  target.scrollIntoView({ block: 'center', inline: 'nearest' });
  target.animate([{ outline: '2px solid currentColor' }, { outline: '2px solid transparent' }], 1800);
}

function reviewSelection(kind?: Parameters<typeof createCritic>[1]) {
  if (!activeSession || !textEditor || !inlineReviewEnabled() || saving) return;
  const editor = textEditor;
  let range = selectionTextRange();
  const root = previewRoot();
  const selection = window.getSelection();
  if (root && selection?.rangeCount && !selection.isCollapsed && root.contains(selection.anchorNode)) {
    const source = editor.getText();
    range = mapPreviewSelection(root, source);
    if (!range || source.slice(range.start, range.end) !== selection.getRangeAt(0).toString()) {
      if (kind) {
        showToast('选区包含格式或跨越段落，请在源码中选择连续的纯文本。', true);
        return;
      }
      // A formatted selection should not block browsing existing reviews.
      range = null;
    }
  }
  if (!range) {
    const pos = editor.view.state.selection.main.head;
    range = { start: pos, end: pos };
  }
  hideAnnotationBubble();
  if (kind) createCritic(editor, kind, range);
  else openCritic(editor, range, markdownViewMode === 'preview' ? jumpPreviewItem : undefined);
}

function openContextComposer(at?: { x: number; y: number }): void {
  if (!activeNode || activeNode.kind !== "file" || !annotationDocument() || !config.annotations.enabled) return;
  if (inlineReviewEnabled() && textEditor && !textEditor.isReadonly && (previewQuote() || selectionTextRange())) {
    return reviewSelection('comment');
  }
  if (previewQuote()) return openPreviewSelectionComposer();
  if (selectionTextRange()) return openTextSelectionComposer();
  const cell = activeDocumentHandler()?.capabilities.spreadsheet && selectedCellText();
  if (cell) {
    openComposerForContext({ quote: cell.anchor.quote.slice(0, 240), scopeHint: `${cell.locator.sheet}!${cell.locator.cell} 文段` },
      annotationSubmit("cell", cell.locator, cell.anchor), at);
    hideAnnotationBubble();
    return;
  }
  const target = activeDocumentHandler()?.annotationTarget?.();
  if (target) {
    const submit = target.scope === "cell"
      ? annotationSubmit("cell", target.locator, null)
      : annotationSubmit("page", target.locator, null);
    openComposerForContext({ scopeHint: target.scopeHint }, submit, at);
    return;
  }
  openComposerForContext({ scopeHint: "文件级批注（关联全文）" }, annotationSubmit("general", null, null), at);
}

function openEditComposer(id: string): void {
  const item = annotationsForPanel().find((annotation) => annotation.entry.id === id);
  if (!item) return;
  const instance = ensureComposer();
  instance.setOptions({
    onSubmit: async (text, tags) => {
      const persisted = await commitAnnotationChange(() => updateAnnotationText(id, text, tags));
      if (persisted) {
        instance.close();
        showToast("已更新批注");
      }
    },
  });
  instance.openAt({ quote: item.entry.anchor?.quote, scopeHint: `编辑批注 · ${annotationPositionLabel(item.entry, item.range)}`, tags: item.entry.tags, text: item.entry.text });
}

async function toggleAnnotationStatus(id: string): Promise<void> {
  const item = annotationsForPanel().find((annotation) => annotation.entry.id === id);
  if (!item) return;
  const next = item.entry.status === "resolved" ? "open" : "resolved";
  const persisted = await commitAnnotationChange(() => setAnnotationStatus(id, next));
  if (persisted) showToast(next === "resolved" ? "已标记为解决" : "已重新打开");
}

async function deleteAnnotation(id: string): Promise<void> {
  if (activeAnnotationId === id) activeAnnotationId = null;
  const persisted = await commitAnnotationChange(() => removeAnnotation(id));
  if (persisted) showToast("已删除批注");
}

function focusAnnotationTarget(item: ResolvedAnnotation): void {
  const { entry, resolution, range } = item;
  if (entry.scope === "text-range") {
    if (activeSession && isMarkdownNode(activeNode) && !largeText && markdownViewMode === "edit" && !pair) setMarkdownViewMode("preview");
    if (resolution !== "resolved" || !range || range.end <= range.start) {
      showToast(resolution === "ambiguous" ? "有多处相似内容，定位不确定，请人工确认原文。" : "原位置已无法定位，批注内容仍会保留。", true);
      return;
    }
    const root = previewRoot();
    if (root) {
      highlightActiveNote(root);
      const mark = root.querySelector<HTMLElement>(".md-annotation-hl.is-active");
      if (mark) mark.scrollIntoView({ block: "center", inline: "nearest" });
      else showToast("这段源码在浏览模式中没有可见正文。");
    } else if (activeSession && textEditor && range.end <= textEditor.getText().length) {
      if (pair && markdownViewMode === 'preview') setMarkdownViewMode('edit');
      textEditor.selectRange(range);
    }
    return;
  }
  const locator = entry.locator;
  if (!locator) return;
  if (entry.scope === "page" || entry.scope === "cell") {
    const { sheet, cell, page } = locator as { sheet?: string; cell?: string; page?: number };
    const located = activeDocumentHandler()?.locate?.({ sheet, cell, page });
    if (!located) showToast("原位置已无法定位，批注仍会保留。", true);
    else if (entry.scope === "cell" && "sheet" in locator && !focusCellText(locator, entry.anchor)) {
      showToast("已定位单元格，原文段可能已更改。", true);
    }
  }
}

function activateAnnotation(id: string, options?: { fromMarker?: boolean }): void {
  activeAnnotationId = id;
  if (options?.fromMarker) {
    notesFilter = "all";
    notesTagFilter = null;
    workareaElement.classList.add("notes-open");
    notesPanelElement.classList.remove("hidden");
  }
  const item = annotationsForPanel().find((annotation) => annotation.entry.id === id);
  if (item && !(options?.fromMarker && activeSession && markdownViewMode === "edit")) focusAnnotationTarget(item);
  renderAnnotationUi();
  if (options?.fromMarker) notesListElement.querySelector(".note-card-active")?.scrollIntoView({ block: "nearest" });
}

function currentSourceForAnnotations(): string {
  if (activeDocumentHandler()?.id === "docx") return docxContentElement.textContent || "";
  if (!activeNode || !activeSession) return "";
  return textEditor ? textEditor.getText() : activeNode.content || "";
}

async function loadAnnotationsForNode(node: TreeNode): Promise<void> {
  activeAnnotationId = null;
  annotationLoading = true;
  recoverNotesButton.classList.add("hidden");
  renderAnnotationUi();
  if (!config.annotations.enabled || !hasTauriRuntime()) {
    annotationLoading = false;
    renderAnnotationUi();
    return;
  }
  setActiveSourcePath(node.path);
  try {
    await loadAnnotationDocument(node.path, currentSourceForAnnotations());
  } catch (error) {
    annotationLoading = false;
    if (activeNode?.id !== node.id) return;
    if (annotationDamaged()) recoverNotesButton.classList.remove("hidden");
    renderAnnotationUi();
    showToast(failureMessage(error), true);
    return;
  }
  if (activeNode?.id !== node.id) return;
  annotationLoading = false;
  renderAnnotationUi();
  updateHeader();
  if (annotationStale()) {
    const summary = resolutionSummary();
    const parts = [`原文件已变化：✓ ${summary.relocated} 条已重新定位`];
    if (summary.ambiguous > 0) parts.push(`⚠ ${summary.ambiguous} 条定位不确定`);
    if (summary.orphaned > 0) parts.push(`⚠ ${summary.orphaned} 条无法定位`);
    showToast(parts.join(" · "));
  }
}

async function recoverNotes(): Promise<void> {
  if (!activeNode || activeNode.kind !== "file" || !hasTauriRuntime()) return;
  try {
    setActiveSourcePath(activeNode.path);
    await recoverAnnotationDocument(activeNode.path);
    recoverNotesButton.classList.add("hidden");
    renderAnnotationUi();
    updateHeader();
    showToast("损坏 qnote 已备份，并已创建新的批注文件。");
  } catch (error) {
    showToast(failureMessage(error), true);
  }
}

function toggleNotes(): void {
  if (notesButton.disabled) return;
  const open = !workareaElement.classList.contains("notes-open");
  if (open) renderAnnotationUi();
  workareaElement.classList.toggle("notes-open", open);
  notesPanelElement.classList.toggle("hidden", !open);
}

async function openNode(node: TreeNode, options?: { preferEdit?: boolean; forceText?: boolean; reload?: boolean }): Promise<void> {
  if (saving) { showToast("正在保存，请稍后切换"); return; }
  const tab = tabs.add(node);
  node = tab.node;
  const pane = pair?.find(p => p.node === node);
  if (pane && !options?.reload && !options?.forceText) { if (options?.preferEdit) selectPaneMode(pane,'edit'); else { focusPane(pane); pane.focus(); } return; }
  if (activeNode === node && !options?.reload && !options?.forceText) { renderTree(); return; }
  leaveDocument();
  const revision = openRevision;
  if (options?.reload) {
    tab.editor = undefined;
    tab.session = undefined;
    node.content = undefined;
    node.dirty = false;
    discardHandlerDraft(node);
  }
  if (options?.forceText) node.forceText = true;
  activeNode = node;
  markdownViewMode = options?.preferEdit || !isPreviewableNode(node) ? "edit" : tab.mode ?? (isMarkdownNode(node) ? "preview" : "edit");
  setMarkdownBarEnabled(isPreviewableNode(node));
  markdownContentRevision = 0;
  markdownPreviewRevision = -1;
  htmlPreviewRevision = -1;
  resetAnnotations();
  activeAnnotationId = null;
  notesTagFilter = null;
  updateHeader();
  renderAnnotationUi();
  showView("loading");
  renderTree();
  if (!node.forceText && node.kind === "file" && hasHandler(node.extension)) {
    try {
      const opened = await openWithHandler(node, config, handlerBridge);
      if (revision !== openRevision) return;
      if (opened) {
        notesReady = loadAnnotationsForNode(node);
        updateHeader();
        renderTree();
        return;
      }
    } catch (error) {
      if (revision !== openRevision) return;
      statusModeElement.textContent = "加载失败";
      statusInfoElement.textContent = commandFailure(error).code || "HANDLER_ERROR";
      showFileInfoView(node, "load-error", "⚠ 无法解析该文件", { retry: true });
      updateHeader();
      showToast(failureMessage(error), true);
      return;
    }
  }
  const handler = getHandlerKind(node);
  if (handler !== "text") {
    statusModeElement.textContent = "只读预览";
    notesReady = loadAnnotationsForNode(node);
    statusInfoElement.textContent = "处理器待接入";
    showFileInfoView(node, "unsupported", "当前版本暂不支持预览", { openAsText: node.extension.toLowerCase() !== ".exe" });
    return;
  }

  try {
    const editor = ensureEditor();
    let session: TextSession;
    if (tab.editor && tab.session) {
      session = { ...tab.session, path: node.path };
      editor.restore(tab.editor);
    } else {
      const model = await invoke<TextDocument>("read_text_file", { path: node.path });
      if (revision !== openRevision) return;
      session = model;
      editor.setReadonly(false);
      editor.loadText(model.content);
      node.dirty = false;
    }
    node.content = editor.getText();
    node.encoding = session.encoding;
    node.size = session.size;
    node.modifiedTime = session.modifiedTime;
    activeSession = { path: session.path, encoding: session.encoding, size: session.size, modifiedTime: session.modifiedTime };
    if (isPreviewableNode(node)) {
      setMarkdownViewMode(markdownViewMode);
    } else {
      statusModeElement.textContent = "文本编辑";
      updateTextStatus();
      showView("text");
    }
    updateHeader();
    renderTree();
    notesReady = loadAnnotationsForNode(node);
  } catch (error) {
    if (revision !== openRevision) return;
    const failure = commandFailure(error);
    statusModeElement.textContent = "加载失败";
    statusInfoElement.textContent = failure.code || "FILE_ERROR";
    if (failure.code === "TEXT_TOO_LARGE") {
      updateHeader();
      await openLargeText(node, false);
      return;
    }
    showFileInfoView(node, "load-error", "⚠ 无法解析该文件", { retry: true });
    updateHeader();
    showToast(failure.message || "文档加载失败。", true);
  }
}

function updateCursorStatus(): void {
  if (!activeNode || activeNode.kind !== "file") {
    statusCursorElement.textContent = "—";
    return;
  }
  if (activeSession) {
    const state = textEditor?.view.state;
    if (!state || markdownViewMode === 'preview') { statusCursorElement.textContent = ''; return; }
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head);
    statusCursorElement.textContent = `第 ${line.number} 行，第 ${head - line.from + 1} 列`;
    return;
  }
  // 表格/分页视图自己知道当前定位在哪。
  statusCursorElement.textContent = activeDocumentHandler()?.cursorLabel?.() ?? "—";
}

function updateTextStatus(): void {
  const lineCount = textEditor ? textEditor.lineCount() : 0;
  const preview = markdownViewMode === 'preview';
  statusModeElement.title = preview && isHtmlNode(activeNode) ? '只读预览（已净化）' : '';
  statusInfoElement.classList.toggle('attention', !!activeNode?.dirty);
  statusInfoElement.textContent = preview ? (activeNode?.dirty ? '未保存' : '')
    : `${lineCount} 行 · ${activeNode?.dirty ? "未保存" : "已保存"}`;
  updateCursorStatus();
}

function findSupported(): boolean {
  return activeNode?.kind === "file" && (findInEditor() || !!findPreviewRoot() || !!findPdfSource());
}

// —— 大文本：分批只读加载（§14.2）。首块立即出内容，接近底部再取下一块。 ——
interface LargeTextSession {
  path: string;
  encoding: string;
  nextOffset: number;
  size: number;
  loading: boolean;
  task: number;
}

let largeText: LargeTextSession | null = null;
let largeTextTask = 0;

function editableLimitBytes(): number {
  return Math.max(1, config.editor.maxTextFileSizeMb) * 1024 * 1024;
}

function updateLargeTextStatus(): void {
  const session = largeText;
  if (!session) return;
  const loaded = Math.min(session.nextOffset, session.size);
  const percent = session.size > 0 ? Math.floor((loaded / session.size) * 100) : 100;
  statusInfoElement.textContent = `只读分批 · 已加载 ${formatBytes(loaded)} / ${formatBytes(session.size)}（${percent}%）`;
  loadMoreTextButton.classList.toggle("hidden", loaded >= session.size);
  loadMoreTextButton.title = `已加载 ${percent}%，点击继续加载`;
}

async function loadNextTextChunk(): Promise<void> {
  const session = largeText;
  const node = activeNode;
  if (!session || !node || session.loading || session.nextOffset >= session.size) return;
  session.loading = true;
  statusInfoElement.textContent = "正在加载后续内容…";
  try {
    const chunk = await invoke<TextChunk>("read_text_chunk", {
      path: session.path,
      offset: session.nextOffset,
      length: TEXT_CHUNK_BYTES,
      encoding: session.encoding,
    });
    // 切走之后旧任务的结果必须作废，不能追加到新文档上。
    if (largeText !== session || session.task !== largeTextTask || activeNode?.id !== node.id) return;
    textEditor?.appendChunk(chunk.content);
    session.nextOffset = chunk.nextOffset;
    resolveAllAnnotations(currentSourceForAnnotations());
    renderAnnotationUi();
    refreshFindForDocumentChange();
    updateLargeTextStatus();
  } catch (error) {
    if (largeText === session) statusInfoElement.textContent = "后续内容加载失败，可重试或滚动到本段底部。";
    showToast(failureMessage(error), true);
  } finally {
    if (largeText === session) session.loading = false;
  }
}

function bindLargeTextScroll(): void {
  const scroller = textEditor?.view.scrollDOM;
  if (!scroller) return;
  scroller.onscroll = () => {
    if (!largeText || largeText.nextOffset >= largeText.size) return;
    const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (distance < 1200) void loadNextTextChunk();
  };
}

async function openLargeText(node: TreeNode, forced: boolean): Promise<void> {
  const revision = openRevision;
  const decision = decideOpenMode(node.size, editableLimitBytes());
  if (decision.mode === "external" && !forced) {
    showFileInfoView(node, "too-large", decision.reason, { loadLarge: true });
    return;
  }
  showView("loading");
  try {
    const chunk = await invoke<TextChunk>("read_text_chunk", {
      path: node.path,
      offset: 0,
      length: TEXT_CHUNK_BYTES,
      encoding: null,
    });
    if (revision !== openRevision || activeNode?.id !== node.id) return;
    largeTextTask += 1;
    largeText = {
      path: chunk.path,
      encoding: chunk.encoding,
      nextOffset: chunk.nextOffset,
      size: chunk.size,
      loading: false,
      task: largeTextTask,
    };
    activeSession = {
      path: chunk.path,
      encoding: chunk.encoding,
      size: chunk.size,
      modifiedTime: chunk.modifiedTime,
    };
    const editor = ensureEditor();
    editor.setReadonly(true);
    editor.loadText(chunk.content);
    node.size = chunk.size;
    node.modifiedTime = chunk.modifiedTime;
    node.encoding = chunk.encoding;
    node.dirty = false;
    markdownViewMode = "edit";
    setMarkdownBarEnabled(false);
    bindLargeTextScroll();
    notesReady = loadAnnotationsForNode(node);
    statusModeElement.textContent = "大文本只读";
    updateLargeTextStatus();
    showView("text");
    updateHeader();
    renderTree();
  } catch (error) {
    if (revision !== openRevision || activeNode?.id !== node.id) return;
    const failure = commandFailure(error);
    statusModeElement.textContent = "加载失败";
    statusInfoElement.textContent = failure.code || "CHUNK_ERROR";
    showFileInfoView(node, "load-error", "⚠ 无法分批读取该文件", { retry: true });
    updateHeader();
    showToast(failureMessage(error), true);
  }
}

function resetLargeText(): void {
  largeText = null;
  loadMoreTextButton.classList.add("hidden");
  largeTextTask += 1;
  const scroller = textEditor?.view.scrollDOM;
  if (scroller) scroller.onscroll = null;
}

let previewFind: PreviewFind | null = null;
let pdfFind: PdfFind | null = null;
let readingPdf = false;
let pendingFindDirection: 1 | -1 | null = null;
let searchedDoc: TextEditor["view"]["state"]["doc"] | null = null;

function findInEditor(): boolean {
  return !!(activeSession && textEditor && markdownViewMode !== 'preview' && !textPaneElement.classList.contains("hidden"));
}

function findPreviewRoot(): HTMLElement | null {
  if (pair) return previewRoot();
  if (!markdownPreviewPaneElement.classList.contains("hidden")) return markdownPreviewElement;
  if (!docxPaneElement.classList.contains("hidden")) return docxContentElement;
  if (!officePaneElement.classList.contains("hidden")) return officeBodyElement;
  return null;
}

function createPreviewFind(): PreviewFind | null {
  const root = findPreviewRoot();
  if (!root || !findInputElement.value) return null;
  return new PreviewFind(root, currentPane()?.viewport ?? (root === markdownPreviewElement ? markdownPreviewPaneElement : root));
}

function findPdfSource(): PdfFind | null {
  const handler = activeDocumentHandler();
  return handler && !pdfPaneElement.classList.contains("hidden") ? pdfFindSources.get(handler) ?? null : null;
}

function canReplace(): boolean {
  return findInEditor() && !largeText && !textEditor?.isReadonly;
}

function setReplaceMode(enabled: boolean): void {
  for (const control of [replaceInputElement, replaceButton, replaceAllButton]) {
    control.classList.toggle("hidden", !enabled);
    control.disabled = !enabled;
  }
}

function updateFindHighlights(): void {
  textEditor?.view.dispatch({
    effects: setFindHighlights.of(findMatches.map((match, index) => ({ ...match, active: index === findMatchIndex }))),
  });
}

function updateFindStatus(page?: number): void {
  const count = `${findMatches.length}${findMatchesCapped ? "+" : ""}`;
  const parts = [];
  if (findInputElement.value) {
    if (findMatchIndex >= 0) parts.push(`${findMatchIndex + 1} / ${count}`);
    else parts.push(findMatches.length ? `${count} 个匹配` : "无匹配");
  }
  if (largeText) parts.push(largeText.nextOffset < largeText.size ? "仅查找已加载内容" : "已全部加载");
  if (page) parts.push(`第 ${page} 页`);
  if (pdfFind?.failedPages) parts.push(`${pdfFind.failedPages} 页提取失败`);
  findStatusElement.textContent = parts.join(" · ");
}

function matchFindSource(source: string): void {
  findMatches = collectTextMatches(source, findInputElement.value, findCaseInput.checked, MAX_FIND_MATCHES + 1);
  findMatchesCapped = findMatches.length > MAX_FIND_MATCHES;
  if (findMatchesCapped) findMatches.pop();
  if (previewFind) previewFind.mark(findMatches);
  if (searchedDoc) updateFindHighlights();
  updateFindStatus();
}

function refreshFindMatches(): void {
  if (findBarElement.classList.contains("hidden")) return;
  findMatches = [];
  findMatchIndex = -1;
  findMatchesCapped = false;
  pdfFind?.clear();
  readingPdf = false;
  pendingFindDirection = null;
  pdfFind = findPdfSource();
  if (pdfFind && findInputElement.value) {
    readingPdf = true;
    findStatusElement.textContent = "正在提取 PDF 文字…";
    void pdfFind.readText().then((text) => {
      if (text === null || !pdfFind || pdfFind !== findPdfSource()) return;
      readingPdf = false;
      matchFindSource(text);
      if (!text.trim() && !pdfFind.failedPages) findStatusElement.textContent = "PDF 无可搜索文字";
      if (pendingFindDirection) findNextMatch(pendingFindDirection);
    });
    return;
  }
  if (findInEditor() && textEditor) {
    searchedDoc = textEditor.view.state.doc;
    matchFindSource(findInputElement.value ? textEditor.getText() : "");
    return;
  }
  previewFind ??= createPreviewFind();
  if (previewFind && findInputElement.value) {
    matchFindSource(previewFind.text);
  } else {
    previewFind?.clear();
    updateFindStatus();
  }
}

function refreshFindForDocumentChange(): void {
  if (findBarElement.classList.contains("hidden")) return;
  if (!findSupported()) return closeFindBar();
  if (findInEditor() && searchedDoc === textEditor?.view.state.doc) return;
  if (!canReplace()) setReplaceMode(false);
  if (searchedDoc && !findInEditor()) {
    findMatches = [];
    updateFindHighlights();
    searchedDoc = null;
  }
  const active = previewFind ? findMatchIndex : -1;
  previewFind?.clear();
  previewFind = createPreviewFind();
  refreshFindMatches();
  // 批注重绘会替换文字节点，重建高亮时保留匹配序号和当前阅读位置。
  if (previewFind && findMatches[active]) {
    findMatchIndex = active;
    previewFind.select(active, false);
    updateFindStatus();
  }
}

function selectFindMatch(index: number): void {
  if (!findMatches.length) return;
  findMatchIndex = (index + findMatches.length) % findMatches.length;
  const match = findMatches[findMatchIndex];
  const handler = activeDocumentHandler();
  if (pdfFind && handler) return updateFindStatus(pdfFind.select(match, handler));
  if (previewFind) previewFind.select(findMatchIndex);
  else if (findInEditor() && textEditor) {
    textEditor.selectRange(match, { focus: false });
    updateFindHighlights();
  }
  updateFindStatus();
}

function findNextMatch(direction: 1 | -1): void {
  if (readingPdf) {
    pendingFindDirection = direction;
    return;
  }
  if (findInEditor() && textEditor) {
    refreshFindForDocumentChange();
    selectFindMatch(nextMatchIndex(findMatches, direction, textEditor.selectionRange()));
  } else {
    selectFindMatch(findMatchIndex === -1 ? (direction === 1 ? 0 : -1) : findMatchIndex + direction);
  }
}

function openFindBar(replaceMode: boolean): void {
  hideAnnotationBubble();
  if (activeDocumentHandler()?.focusSearch?.()) return;
  if (!findSupported()) {
    showToast(isHtmlNode(activeNode) ? "请切换到源码模式查找 HTML。" : "当前视图不支持查找。", true);
    return;
  }
  if (replaceMode && !canReplace()) showToast("当前视图只支持查找，无法替换。", true);
  findBarElement.classList.remove("hidden");
  setReplaceMode(replaceMode && canReplace());
  refreshFindMatches();
  findInputElement.focus();
  findInputElement.select();
}

function closeFindBar(): void {
  if (findBarElement.classList.contains("hidden")) return;
  const restoreFocus = findBarElement.contains(document.activeElement) && findInEditor();
  findBarElement.classList.add("hidden");
  findMatches = [];
  findMatchIndex = -1;
  findMatchesCapped = false;
  if (searchedDoc) updateFindHighlights();
  searchedDoc = null;
  previewFind?.clear();
  previewFind = null;
  pdfFind?.clear();
  pdfFind = null;
  readingPdf = false;
  pendingFindDirection = null;
  if (restoreFocus) textEditor?.focus();
}

function replaceCurrentMatch(): void {
  if (!canReplace() || !textEditor || replaceInputElement.disabled) return;
  refreshFindForDocumentChange();
  const start = textEditor.selectionAnchor();
  const match = findMatches[nextMatchIndex(findMatches, 1, { start, end: start })];
  if (!match) return;
  const insert = replaceInputElement.value;
  textEditor.replaceRange({ from: match.start, to: match.end, insert });
  const cursor = match.start + insert.length;
  refreshFindMatches();
  if (findMatches.length) selectFindMatch(nextMatchIndex(findMatches, 1, { start: cursor, end: cursor }));
  else textEditor.selectRange({ start: cursor, end: cursor }, { focus: false });
}

function replaceAllMatches(): void {
  if (!canReplace() || !textEditor || replaceInputElement.disabled) return;
  refreshFindForDocumentChange();
  if (!findMatches.length) return;
  if (findMatchesCapped) {
    showToast(`匹配超过 ${MAX_FIND_MATCHES} 处，请缩小查询范围后再全部替换。`, true);
    return;
  }
  if (!window.confirm(`确认替换全部 ${findMatches.length} 个匹配？`)) return;
  const replacement = replaceInputElement.value;
  textEditor.replaceRanges(findMatches.map((match) => ({ from: match.start, to: match.end, insert: replacement })));
  refreshFindMatches();
  showToast("已完成全部替换");
}

function markDirty(): void {
  if (!activeNode || !activeSession || !textEditor) return;
  activeNode.dirty = true;
  activeNode.content = textEditor.getText();
  refreshOutline();
  if (isPreviewableNode(activeNode)) {
    markdownContentRevision += 1;
    markdownPreviewRevision = -1;
    htmlPreviewRevision = -1;
    if (markdownViewMode === 'preview' && isMarkdownNode(activeNode)) {
      queueMicrotask(() => redrawMarkdown());
    } else if (markdownViewMode === 'split') {
      window.clearTimeout(previewTimer);
      previewTimer = window.setTimeout(() => {
        if (isHtmlNode(activeNode)) void renderHtmlPreview(); else renderMarkdownPreview();
      }, 165);
    }
  }
  updateTextStatus();
  renderTree();
  queueMicrotask(refreshFindForDocumentChange);
}

async function saveCurrent(): Promise<void> {
  if (saving) return;
  saving = true;
  try { await saveDocument(); } finally { saving = false; }
}

async function saveDocument(): Promise<void> {
  if (!activeNode) return;
  if (activeSession && textEditor?.isReadonly) {
    showToast("大文本只读模式不支持保存。", true);
    return;
  }
  // 表格类 Handler（csv/xlsx）自己序列化，保存后统一由这里回写节点状态。
  if (activeDocumentHandler()?.save) {
    if (!activeNode.dirty) return;
    statusInfoElement.textContent = "保存中…";
    try {
      const metadata = await saveActiveHandler();
      if (metadata) {
        activeNode.size = metadata.size;
        activeNode.modifiedTime = metadata.modifiedTime;
        activeNode.dirty = activeDocumentHandler()?.isDirty?.() ?? false;
        updateHeader();
        renderTree();
        showToast(`已保存 ${activeNode.name}`);
      }
    } catch (error) {
      const failure = commandFailure(error);
      statusInfoElement.textContent = '保存失败 · 未保存';
      showToast(failure.code === "EXTERNAL_MODIFICATION" ? "文件已被其他程序修改，请重新加载后再保存。" : failure.message || "保存失败。", true);
    }
    return;
  }
  const handler = getHandlerKind(activeNode);
  if (handler !== "text" || !activeSession || !textEditor) return;
  const node = activeNode;
  const session = activeSession;
  const editor = textEditor;
  const content = editor.toFileText();
  statusInfoElement.textContent = "保存中…";
  try {
    const metadata = await invoke<FileMetadata>("save_text_file", {
      path: session.path,
      content,
      encoding: session.encoding,
      expectedSize: session.size,
      expectedModifiedTime: session.modifiedTime,
    });
    if (activeNode?.id !== node.id) return;
    node.size = metadata.size;
    node.modifiedTime = metadata.modifiedTime;
    node.content = editor.getText();
    node.dirty = editor.toFileText() !== content;
    activeSession = { ...session, size: metadata.size, modifiedTime: metadata.modifiedTime };
    editor.setLastSavedText(content);
    updateTextStatus();
    updateHeader();
    renderTree();
    showToast(`已保存 ${node.name}`);
    try {
      if (!node.dirty) await syncAfterSave(editor.getText(), currentMarkerRanges(editor.view));
    } catch {
      showToast("文件已保存，但批注位置更新失败。批注文件仍保留旧位置，可稍后重新定位。", true);
    }
  } catch (error) {
    const failure = commandFailure(error);
    if (activeNode?.id === node.id) statusInfoElement.textContent = '保存失败 · 未保存';
    if (failure.code === "EXTERNAL_MODIFICATION") {
      showToast("文件已被其他程序修改，请重新加载后再保存。", true);
    } else {
      showToast(failure.message || "保存失败。", true);
    }
  }
}

function promptName(title: string, label: string, hint: string, callback: (name: string) => void, initial = ""): void {
  nameTitleElement.textContent = title;
  nameLabelElement.textContent = label;
  nameHintElement.textContent = hint;
  nameInputElement.value = initial;
  nameCallback = callback;
  nameOverlayElement.classList.remove("hidden");
  window.setTimeout(() => {
    nameInputElement.focus();
    // 改名时默认选中主名（不含最后一段扩展名），直接输入即可替换。
    const dot = nameInputElement.value.lastIndexOf(".");
    const end = dot > 0 ? dot : nameInputElement.value.length;
    nameInputElement.setSelectionRange(0, end);
  }, 0);
}

function closeNamePrompt(): void {
  nameCallback = null;
  nameOverlayElement.classList.add("hidden");
}

const mcpEnabled = byId('mcpEnabled') as HTMLInputElement;
const mcpBackground = byId('mcpBackground') as HTMLInputElement;
type BackgroundStatus = { available: boolean; enabled: boolean };
let background: BackgroundStatus = { available: false, enabled: false };
let changingMcp = false;

function syncBackgroundControls(): void {
  byId('backgroundOptions').classList.toggle('hidden', !background.available);
  byId('backgroundWarning').classList.toggle('hidden', !background.enabled || mcpRunning());
  byId('backgroundExitRow').classList.toggle('hidden', !background.enabled || !mcpRunning());
  mcpBackground.disabled = !mcpEnabled.checked;
  if (!mcpEnabled.checked) mcpBackground.checked = false;
  winCloseButton.title = background.enabled && mcpRunning() ? '关闭窗口，MCP 继续在后台运行' : '关闭';
}
mcpEnabled.addEventListener('change', syncBackgroundControls);

async function saveMcpOptions(): Promise<void> {
  const enabled = mcpEnabled.checked;
  const resident = enabled && background.available && mcpBackground.checked;
  changingMcp = true;
  try {
    // Revoke the address before waiting for Windows task cleanup.
    await setMcp(enabled);
    if (resident !== background.enabled) {
      await invoke('background_set', { enabled: resident });
      background.enabled = resident;
    }
  } catch (error) {
    if (background.available) background = await invoke<BackgroundStatus>('background_status').catch(() => background);
    mcpEnabled.checked = mcpRunning();
    mcpBackground.checked = background.enabled;
    throw new Error(`MCP ${mcpRunning() ? '已启用' : '未运行'}，${failureMessage(error)}`);
  } finally {
    changingMcp = false;
    syncBackgroundControls();
  }
}

function openSettings(): void {
  mcpEnabled.checked = mcpRunning();
  mcpBackground.checked = background.enabled;
  syncBackgroundControls();
  textExtensionsInput.value = config.handlers.text.extensions.join(", ");
  maxTextSizeInput.value = String(Math.max(1, config.editor.maxTextFileSizeMb));
  confirmCloseInput.checked = config.editor.confirmBeforeCloseUnsaved;
  annotationEnabledInput.checked = config.annotations.enabled;
  markdownNotes.value = config.annotations.markdownInline ? 'inline' : 'sidecar';
  restoreSessionInput.checked = config.workspace.restoreLastSession;
  shellContextMenuInput.checked = config.shell.contextMenu;
  shellOpenWithInput.checked = config.shell.openWith;
  runnersInput.value = config.runners.length > 0 ? JSON.stringify(config.runners, null, 2) : "";
  applyTheme(config.appearance.theme);
  settingsOverlayElement.classList.remove("hidden");
  resetSettingsView();
}

function restoreSettingsDefaults(): void {
  mcpEnabled.checked = false;
  syncBackgroundControls();
  textExtensionsInput.value = fallbackConfig.handlers.text.extensions.join(", ");
  maxTextSizeInput.value = String(fallbackConfig.editor.maxTextFileSizeMb);
  confirmCloseInput.checked = fallbackConfig.editor.confirmBeforeCloseUnsaved;
  annotationEnabledInput.checked = fallbackConfig.annotations.enabled;
  markdownNotes.value = 'sidecar';
  restoreSessionInput.checked = fallbackConfig.workspace.restoreLastSession;
  shellContextMenuInput.checked = fallbackConfig.shell.contextMenu;
  shellOpenWithInput.checked = fallbackConfig.shell.openWith;
  runnersInput.value = JSON.stringify(presets, null, 2);
  requestTheme(fallbackConfig.appearance.theme);
  resetSettingsView();
}

interface FileIconRepairReport {
  iconDirectory: string;
  iconsWritten: string[];
  typesRegistered: string[];
  appLevelOverridesRemoved: string[];
}

// Windows 会把「用 QuickEdit 打开」记成应用级关联，导致被接管的格式共用同一个图标；
// 这里让每种格式回到自带的类型身份与图标。
async function repairFileIcons(): Promise<void> {
  if (!hasTauriRuntime()) {
    showToast("浏览器预览不能修改文件关联，请使用 QuickEdit 桌面运行。", true);
    return;
  }
  repairFileIconsButton.disabled = true;
  try {
    const report = await invoke<FileIconRepairReport>("repair_file_icons");
    const removed = report.appLevelOverridesRemoved.length;
    showToast(removed > 0
      ? `已修复 ${report.typesRegistered.length} 种文件图标，清除 ${removed} 处同图标覆盖`
      : `已确认 ${report.typesRegistered.length} 种文件图标`);
  } catch (error) {
    showToast(failureMessage(error), true);
  } finally {
    repairFileIconsButton.disabled = false;
  }
}

// 取消时回到已保存的外观；保存路径上 config 已先更新，这里只是同一值重复应用。
function closeSettings(): void {
  applyTheme(config.appearance.theme);
  settingsOverlayElement.classList.add("hidden");
}

function normalizeExtensions(value: string): string[] {
  return value
    .split(/[\s,，、;；]+/)
    .map((extension) => extension.trim().toLowerCase())
    .filter(Boolean)
    .map((extension) => extension.startsWith(".") ? extension : `.${extension}`)
    .filter((extension, index, values) => values.indexOf(extension) === index);
}

async function saveSettings(): Promise<void> {
  const textExtensions = normalizeExtensions(textExtensionsInput.value);
  const maxSize = maxTextSizeInput.valueAsNumber;
  if (textExtensions.length === 0) {
    focusSettingsField(textExtensionsInput);
    showToast("文本后缀不能为空。", true);
    return;
  }
  if (!Number.isInteger(maxSize) || maxSize < 1) {
    focusSettingsField(maxTextSizeInput);
    showToast("文本大小上限必须是大于等于 1 的整数 MB。", true);
    return;
  }
  const runnersText = runnersInput.value.trim();
  let runners: AppConfig["runners"];
  if (!runnersText) {
    runners = [];
  } else {
    try {
      runners = entries(JSON.parse(runnersText));
    } catch (error) {
      focusSettingsField(runnersInput, failureMessage(error));
      showToast(`运行器配置无效：${failureMessage(error)}`, true);
      return;
    }
  }
  if (!hasTauriRuntime()) {
    showToast("浏览器预览不能写入配置，请使用 QuickEdit 桌面运行。", true);
    return;
  }

  const nextConfig: AppConfig = {
    ...config,
    editor: {
      ...config.editor,
      maxTextFileSizeMb: maxSize,
      confirmBeforeCloseUnsaved: confirmCloseInput.checked,
    },
    handlers: {
      ...config.handlers,
      text: { ...config.handlers.text, extensions: textExtensions },
    },
    annotations: {
      ...config.annotations,
      enabled: annotationEnabledInput.checked,
      markdownInline: markdownNotes.value === 'inline',
    },
    workspace: { ...config.workspace, restoreLastSession: restoreSessionInput.checked },
    shell: {
      ...config.shell,
      contextMenu: shellContextMenuInput.checked,
      openWith: shellOpenWithInput.checked,
    },
    appearance: { theme: pendingTheme },
    profilesInitialized: true,
    systemPresetsOnly: true,
    runners,
  };
  settingsSaveButton.disabled = true;
  try {
    await invoke("save_config", { config: nextConfig });
    if (!hasTauriRuntime()) return;
    if (nextConfig.shell.contextMenu !== config.shell.contextMenu) {
      await invoke("set_shell_integration", { kind: "contextMenu", enabled: nextConfig.shell.contextMenu });
    }
    if (nextConfig.shell.openWith !== config.shell.openWith) {
      await invoke("set_shell_integration", { kind: "openWith", enabled: nextConfig.shell.openWith });
    }
    const modeChanged = config.annotations.markdownInline !== nextConfig.annotations.markdownInline;
    const enabledChanged = config.annotations.enabled !== nextConfig.annotations.enabled;
    config = nextConfig;
    if (modeChanged || enabledChanged) {
      setInlinePreview(config.annotations.enabled && config.annotations.markdownInline);
      markdownPreviewRevision = -1;
      hideAnnotationBubble();
      updateMarkdownControls();
      if (enabledChanged && activeNode?.kind === 'file') {
        resetAnnotations();
        notesReady = loadAnnotationsForNode(activeNode);
      }
      redrawMarkdown(true);
      updateAnnotationBubble();
      refreshFindForDocumentChange();
    }
    await saveMcpOptions();
    terminalFeature.setProfiles(entries(config.runners));
    closeSettings();
    updateHeader();
    renderTree();
    showToast("配置已保存");
  } catch (error) {
    showToast(failureMessage(error), true);
  } finally {
    settingsSaveButton.disabled = false;
  }
}

function confirmName(): void {
  const value = nameInputElement.value.trim();
  const invalid = ["<", ">", ":", '"', "/", "\\", "|", "?", "*"];
  if (!value) {
    showToast("名称不能为空。", true);
    return;
  }
  if (invalid.some((character) => value.includes(character))) {
    showToast("名称不能包含 Windows 非法字符。", true);
    return;
  }
  const callback = nameCallback;
  closeNamePrompt();
  callback?.(value);
}

function promptFolder(parent: TreeNode): void {
  promptName("新建文件夹", "文件夹名称", `将在“${parent.name}”下创建文件夹，并写入磁盘。`, (name) => {
    void createFolder(parent, name);
  });
}

function promptDocument(parent: TreeNode): void {
  const hint = parent.kind === "docs"
    ? "将在系统文档目录的 quickedit 子目录中创建，例如 note.txt。"
    : `将在“${parent.name}”对应的磁盘目录中创建，例如 note.txt。`;
  promptName("新建文档", "文件名（含扩展名）", hint, (name) => {
    void createDocument(parent, name);
  });
}

async function parentPathFor(node: TreeNode): Promise<string> {
  if (node.kind === "docs") return invoke<string>("get_documents_directory");
  if (!node.path) throw new Error("目标目录路径为空。");
  return node.path;
}

async function createFolder(parent: TreeNode, name: string): Promise<void> {
  try {
    const parentPath = await parentPathFor(parent);
    const metadata = await invoke<FileMetadata>("create_folder", { parentPath, name });
    const folder = createFileOrFolderNode(metadata);
    parent.children.push(folder);
    collections.refreshFolder(parentPath);
    parent.expanded = true;
    parent.childrenLoaded = true;
    renderTree();
    void saveWorkspaceState();
    showToast(`已新建文件夹 ${name}`);
  } catch (error) {
    showToast(failureMessage(error), true);
  }
}

function defaultContentFor(name: string): string {
  const extension = name.slice(name.lastIndexOf(".")).toLowerCase();
  if (extension === ".md") return `# ${name}\n\n`;
  if (extension === ".json") return "{\n  \n}\n";
  return "";
}

async function createDocument(parent: TreeNode, name: string): Promise<void> {
  try {
    const parentPath = await parentPathFor(parent);
    const metadata = await invoke<FileMetadata>("create_document", {
      parentPath,
      name,
      content: defaultContentFor(name),
    });
    const documentNode = createFileNode(metadata);
    parent.children.push(documentNode);
    collections.refreshFolder(parentPath);
    parent.expanded = true;
    parent.childrenLoaded = true;
    renderTree();
    void saveWorkspaceState();
    showToast(`已新建文档 ${name}`);
    await openNode(documentNode, { preferEdit: true });
  } catch (error) {
    showToast(failureMessage(error), true);
  }
}

function replacePathPrefix(path: string, oldPath: string, newPath: string): string {
  const oldNormalized = oldPath.replace(/[\\/]+$/, "");
  const lowerPath = path.replace(/\\/g, '/').toLowerCase();
  const lowerOld = oldNormalized.replace(/\\/g, '/').toLowerCase();
  if (lowerPath === lowerOld) return newPath;
  if (lowerPath.startsWith(`${lowerOld}/`)) {
    return `${newPath}${path.slice(oldNormalized.length)}`;
  }
  return path;
}

function rewriteNodePaths(node: TreeNode, oldPath: string, newPath: string): void {
  if (samePath(node.path, oldPath)) {
    node.name = basename(newPath);
    if (node.kind === 'file') node.extension = node.name.includes('.') ? node.name.slice(node.name.lastIndexOf('.')).toLowerCase() : '';
  }
  node.path = replacePathPrefix(node.path, oldPath, newPath);
  for (const child of node.children) rewriteNodePaths(child, oldPath, newPath);
}

function renameNode(node: TreeNode): void {
  if (node.kind === "docs") return;
  const isFolder = node.kind === "workspace" || node.kind === "folder";
  promptName(
    "重命名",
    isFolder ? "新文件夹名" : "新文件名（含扩展名）",
    isFolder ? "只重命名当前文件夹，不删除内部文件。" : "只重命名当前文件；如存在伴生 qnote 会同步改名。",
    (name) => { void renameDocument(node, name); },
    node.name,
  );
}

async function renameDocument(node: TreeNode, newName: string): Promise<void> {
  if (saving) return;
  endPair();
  const oldPath = node.path;
  const affectsActive = activeNode && (samePath(activeNode.path, oldPath) || replacePathPrefix(activeNode.path, oldPath, '') !== activeNode.path);
  const renamedTabs = tabs.items.filter(tab => samePath(tab.node.path, oldPath));
  try {
    const metadata = await invoke<FileMetadata>("rename_document", { path: oldPath, newName });
    for (const root of roots) rewriteNodePaths(root, oldPath, metadata.path);
    for (const tab of tabs.items) {
      tab.node.path = replacePathPrefix(tab.node.path, oldPath, metadata.path);
      if (tab.session) tab.session = { ...tab.session, path: tab.node.path };
    }
    collections.rewrite(path => replacePathPrefix(path, oldPath, metadata.path));
    collections.refreshFolder(directoryOf(oldPath));
    for (const tab of renamedTabs) {
      tab.node.name = metadata.name;
      tab.node.extension = metadata.extension;
    }
    node.name = metadata.name;
    node.extension = metadata.extension;
    node.size = metadata.size;
    node.modifiedTime = metadata.modifiedTime;
    node.createdTime = metadata.createdTime;
    if (activeSession) {
      activeSession = { ...activeSession, path: replacePathPrefix(activeSession.path, oldPath, metadata.path) };
    }
    renderTree();
    updateHeader();
    if (largeText) largeText.path = replacePathPrefix(largeText.path, oldPath, metadata.path);
    if (activeNode?.kind === "file" && affectsActive) {
      if (activeDocumentHandler()?.save) {
        // 重新挂载时让表格使用改名后的保存路径。
        const target = activeNode;
        leaveDocument();
        activeNode = null;
        await openNode(target);
      } else {
        if (previewRoot() === markdownPreviewElement) renderMarkdownPreview();
        notesReady = loadAnnotationsForNode(activeNode);
      }
    }
    void saveWorkspaceState();
    showToast(`已重命名为 ${metadata.name}`);
  } catch (error) {
    showToast(failureMessage(error), true);
  }
}

function workspaceRootFor(target: TreeNode, workspace: TreeNode): TreeNode | null {
  if (workspace.kind !== "workspace") return null;
  // 从分组直接打开的文件可能还没有在原目录中展开。
  const root = workspace.path.replace(/[\\/]+$/, "").toLowerCase();
  const path = target.path.toLowerCase();
  return containsNode(workspace, target) || path.startsWith(`${root}\\`) || path.startsWith(`${root}/`) ? workspace : null;
}

function isDocumentsNode(target: TreeNode | null): boolean {
  return Boolean(target && (target.id === docsSection.id || containsNode(docsSection, target)));
}

function terminalTarget(): TreeNode {
  return activeNode || roots.find((node) => node.kind === "workspace") || docsSection;
}

function scopePath(path: string | undefined): string {
  return path?.trim().toLowerCase() || "default";
}

async function terminalContextFor(target: TreeNode | null): Promise<TerminalContext> {
  const effectiveTarget = target || terminalTarget();
  if (isDocumentsNode(effectiveTarget)) {
    const cwd = hasTauriRuntime() ? await invoke<string>("get_documents_directory") : undefined;
    return { cwd, scopeKey: `documents:${scopePath(cwd)}`, scopeLabel: "文档 / quickedit" };
  }
  const workspace = roots
    .map((root) => workspaceRootFor(effectiveTarget, root))
    .find((root): root is TreeNode => root !== null);
  if (workspace) {
    return { cwd: workspace.path, scopeKey: `workspace:${scopePath(workspace.path)}`, scopeLabel: workspace.name };
  }
  return { cwd: undefined, scopeKey: "default", scopeLabel: "默认目录" };
}

const terminalFeature = createTerminalFeature({ contextFor: terminalContextFor, async saveProfiles(rows) {
  const next = { ...config, profilesInitialized:true, runners:rows };
  await invoke('save_config', {config:next});
  config = next;
  terminalFeature.setProfiles(rows);
  updateHeader();
  renderTree();
  showToast('终端与运行器配置已保存');
} });
const reviewPanel = createReviewPanel();


function containsNode(parent: TreeNode, target: TreeNode): boolean {
  if (parent.id === target.id) return true;
  return parent.children.some((child) => containsNode(child, target));
}

function removeNode(node: TreeNode): void {
  const removeFrom = (container: TreeNode): boolean => {
    const index = container.children.findIndex((child) => child.id === node.id);
    if (index >= 0) {
      container.children.splice(index, 1);
      return true;
    }
    return container.children.some((child) => removeFrom(child));
  };
  if (saving) return;
  const removed = tabs.items.filter(tab => containsNode(node, tab.node));
  const dirty = removed.filter(tab => tab.node.dirty).length;
  if (!window.confirm(`从列表移除“${node.name}”？磁盘文件会保留。${dirty ? `将放弃 ${dirty} 个文件的未保存修改。` : ""}`)) return;
  if (!removeFrom({ children: roots } as TreeNode)) return;
  if (pair?.some(p => removed.some(t => t.node === p.node))) endPair();
  for (const tab of removed) {
    tabs.remove(tab.node);
    discardHandlerDraft(tab.node);
  }
  // 从列表移除工作区不影响单独置顶的子文件。
  collections.rewrite(path => samePath(path, node.path) ? "" : path);
  if (activeNode && containsNode(node, activeNode)) {
    const next = tabs.items[tabs.items.length - 1];
    if (next) void openNode(next.node);
    else clearDocument();
  }
  renderTree();
  void saveWorkspaceState();
  showToast(`已移除 ${node.name}（磁盘文件未删除）`);
}

function findLoadedNode(path: string): TreeNode | null {
  const search = (node: TreeNode): TreeNode | null => {
    if (node.kind !== "docs" && node.path && samePath(node.path, path)) return node;
    for (const child of node.children) {
      const found = search(child);
      if (found) return found;
    }
    return null;
  };
  for (const root of roots) {
    const found = search(root);
    if (found) return found;
  }
  return null;
}

async function scrollTreeToNode(node: TreeNode): Promise<void> {
  const chain: TreeNode[] = [];
  const walk = (parent: TreeNode): boolean => {
    chain.push(parent);
    if (parent.id === node.id) return true;
    for (const child of parent.children) if (walk(child)) return true;
    chain.pop();
    return false;
  };
  for (const root of roots) if (walk(root)) break;
  for (const ancestor of chain.slice(0, -1)) {
    if (!ancestor.expanded) {
      ancestor.expanded = true;
      await loadChildren(ancestor);
    }
  }
  renderTree();
  treeElement.querySelector<HTMLElement>(".tree-row.active")?.scrollIntoView({ block: "nearest" });
}

async function chooseDocuments(): Promise<void> {
  try {
    const selected = await open({ title: "打开文档", multiple: true, directory: false });
    const paths = selected === null ? [] : Array.isArray(selected) ? selected : [selected];
    await openPaths(paths);
  } catch (error) {
    showToast(failureMessage(error), true);
  }
}

async function chooseWorkspace(): Promise<void> {
  try {
    const selected = await open({ title: "新增工作区", multiple: false, directory: true });
    if (!selected || Array.isArray(selected)) return;
    const metadata = await invoke<FileMetadata>("get_file_metadata", { path: selected });
    if (!metadata.isDirectory) {
      showToast("请选择文件夹作为工作区。", true);
      return;
    }
    if (roots.some((node) => node.kind === "workspace" && samePath(node.path, metadata.path))) {
      showToast("该工作区已经在列表中。", true);
      return;
    }
    const workspace = createContainer("workspace", metadata.name || basename(metadata.path), metadata.path);
    workspace.size = metadata.size;
    workspace.modifiedTime = metadata.modifiedTime;
    workspace.createdTime = metadata.createdTime;
    roots.push(workspace);
    renderTree();
    void saveWorkspaceState();
    showToast(`已新增工作区 ${workspace.name}`);
  } catch (error) {
    showToast(failureMessage(error), true);
  }
}

async function saveWorkspaceState(): Promise<void> {
  if (!hasTauriRuntime()) return;
  const workspaceState: WorkspaceState = {
    version: 2,
    docsFiles: docsSection.children.filter((node) => node.kind === "file").map((node) => node.path),
    workspaces: roots
      .filter((node): node is TreeNode & { kind: "workspace" } => node.kind === "workspace")
      .map((node) => ({ name: node.name, path: node.path, expanded: node.expanded })),
  };
  try {
    await invoke("save_workspace", { state: workspaceState });
  } catch (error) {
    runtimeHintElement.textContent = `索引保存失败：${failureMessage(error)}`;
  }
}

async function restoreWorkspaceState(): Promise<void> {
  if (!hasTauriRuntime() || !config.workspace.restoreLastSession) return;
  try {
    const state = await invoke<WorkspaceState>("load_workspace");
    const documentNodes = await Promise.all(state.docsFiles.map(async (path) => {
      try {
        const metadata = await invoke<FileMetadata>("get_file_metadata", { path });
        return metadata.isDirectory ? null : createFileNode(metadata);
      } catch {
        return null;
      }
    }));
    docsSection.children = documentNodes.filter((node): node is TreeNode => node !== null);
    for (const reference of state.workspaces) {
      if (!reference.path || roots.some((node) => node.kind === "workspace" && samePath(node.path, reference.path))) continue;
      const workspace = createContainer("workspace", reference.name || basename(reference.path), reference.path);
      try {
         const metadata = await invoke<FileMetadata>("get_file_metadata", { path: reference.path });
         if (!metadata.isDirectory) continue;
         workspace.size = metadata.size;
         workspace.modifiedTime = metadata.modifiedTime;
         workspace.createdTime = metadata.createdTime;
       } catch {
         /* 恢复索引中的目录可能已被移动，选中时再次刷新。 */
       }
       workspace.expanded = reference.expanded;
      roots.push(workspace);
      if (workspace.expanded) await loadChildren(workspace);
    }
  } catch (error) {
    runtimeHintElement.textContent = `工作区索引未恢复：${failureMessage(error)}`;
  }
}

const SIDEBAR_WIDTH_KEY = "quickedit.sidebarWidth";
const SIDEBAR_COLLAPSED_KEY = 'quickedit.sidebarCollapsed';
const sidebarCollapsed = () => byId('toggleSidebar').getAttribute('aria-expanded') === 'false';

function setSidebarCollapsed(collapsed: boolean): void {
  const button = byId('toggleSidebar');
  button.closest('.app')!.classList.toggle('sidebar-collapsed', collapsed);
  button.setAttribute('aria-expanded', String(!collapsed));
  button.title = collapsed ? '展开侧栏' : '收起侧栏';
  button.setAttribute('aria-label', button.title);
}

function toggleSidebar(): void {
  hideMenu();
  setSidebarCollapsed(!sidebarCollapsed());
  localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(sidebarCollapsed()));
  terminalFeature.fit();
}
const SIDEBAR_MIN_WIDTH = 200;
const SIDEBAR_MAX_WIDTH = 560;

function clampSidebarWidth(width: number): number {
  const max = Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.floor(window.innerWidth * 0.45)));
  return Math.min(Math.max(Math.round(width), SIDEBAR_MIN_WIDTH), max);
}

function applySidebarWidth(width: number): void {
  document.documentElement.style.setProperty("--sidebar-width", `${width}px`);
}

// 双击分隔条：清掉记忆值，回到样式表默认宽度。
function resetSidebarWidth(): void {
  window.localStorage.removeItem(SIDEBAR_WIDTH_KEY);
  document.documentElement.style.removeProperty("--sidebar-width");
  terminalFeature.fit();
}

function bindSidebarResize(): void {
  setSidebarCollapsed(localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true');
  byId('toggleSidebar').onclick = toggleSidebar;
  const stored = Number.parseInt(window.localStorage.getItem(SIDEBAR_WIDTH_KEY) || "", 10);
  if (Number.isFinite(stored)) applySidebarWidth(Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, stored)));
  let pointerX = 0;
  let startWidth = 0;
  let draggedWidth = 0;
  const onMove = (event: MouseEvent): void => {
    draggedWidth = clampSidebarWidth(startWidth + event.clientX - pointerX);
    applySidebarWidth(draggedWidth);
  };
  const onUp = (): void => {
    sidebarResizerElement.classList.remove("dragging");
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
    if (draggedWidth) window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(draggedWidth));
    terminalFeature.fit();
  };
  sidebarResizerElement.addEventListener("mousedown", (event) => {
    event.preventDefault();
    pointerX = event.clientX;
    startWidth = sidebarResizerElement.parentElement?.getBoundingClientRect().width || 0;
    draggedWidth = 0;
    sidebarResizerElement.classList.add("dragging");
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });
  sidebarResizerElement.addEventListener("dblclick", resetSidebarWidth);
}

function bindEvents(): void {
  byId('settingsTitle').textContent = `QuickEdit ${version} 设置`;
  document.getElementById('goHome')!.onclick = () => { if (!saving) clearDocument(); };
  document.getElementById('homeHelp')!.onclick = openHelp;
  document.getElementById('quickOpen')!.onclick = () => hub.show('file');
  document.getElementById('commands')!.onclick = () => hub.show('command');
  document.querySelectorAll<HTMLElement>('[data-hub]').forEach(b => b.onclick = () => hub.show(b.dataset.hub as Mode));
  compareButton.onclick = () => hub.show('compare');
  byId('historyText').onclick = versions;
  splitButton.onclick = choosePair;
  byId('markdownSplitButton').onclick = () => { setMarkdownViewMode('split'); textEditor?.focus(); };
  byId('mdTable').onclick = () => markdownAction(openTable);
  byId('mdCritic').onmousedown = event => event.preventDefault();
  byId('mdCritic').onclick = () => reviewSelection();
  contentElement.addEventListener('table-page', event => {
    if (event.target === previewRoot()) { hideAnnotationBubble(); refreshPreviewNotes(); }
  });
  byId('mdImage').onclick = insertImage;
  byId('mdLink').onclick = insertLink;
  document.addEventListener('paste', event => {
    if (!textEditor || !activeNode || !isMarkdownNode(activeNode) || !activeSession || largeText || saving || markdownViewMode === 'preview') return;
    const editor = textEditor, revision = openRevision;
    pasteMarkdown(event, editor, activeNode.path, () => !saving && revision === openRevision && textEditor === editor && markdownViewMode !== 'preview');
  }, true);
  byId('mdOutline').onclick = outline;
  for (const element of [textPaneElement, byId('secondPane')]) {
    const activate = (event: Event) => {
      const pane = pair?.find(p => p.element === element);
      if (saving && pane && activeNode !== pane.node) event.preventDefault();
      if (pane) focusPane(pane);
    };
    element.addEventListener('pointerdown', activate, true);
    element.addEventListener('focusin', activate, true);
    element.querySelector<HTMLElement>('.pane-caption')!.onclick = () => currentPane()?.focus();
  }
  window.addEventListener('blur', () => queueMicrotask(() => {
    const frame = document.activeElement;
    const pane = frame instanceof HTMLIFrameElement && pair?.find(p => p.viewport.contains(frame));
    if (pane) focusPane(pane);
  }));
  // Handle these before the editor or WebView consumes browser shortcuts.
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.defaultPrevented || !(event.ctrlKey || event.metaKey)) return;
    if (document.querySelector('dialog[open]:not(.qe-hub),.overlay:not(.hidden)') || composer?.open) return;
    if (event.target instanceof Element && event.target.closest('.terminal-panel')) return;
    if (!document.querySelector('dialog[open]') && activeSession && !largeText) {
      const key = event.key.toLowerCase();
      if (event.altKey && !event.shiftKey && key === 'r' && inlineReviewEnabled()) {
        if (event.repeat || (event.target instanceof Element && event.target.closest('input,textarea,select'))) return;
        event.preventDefault(); event.stopPropagation(); hideMenu(); reviewSelection(); return;
      }
      const action = !event.altKey && key === '\\' ? toggleSplit
        : !isMarkdownNode(activeNode) ? null : event.altKey && key === 't' ? () => markdownAction(openTable)
        : event.altKey && key === 'k' ? insertLink
        : event.altKey && key === 'i' ? insertImage
        : !event.altKey && event.shiftKey && key === 'o' ? outline : null;
      if (action) { event.preventDefault(); event.stopPropagation(); hideMenu(); action(); return; }
    }
    if (event.altKey) return;
    const shortcuts: Record<string, Mode> = event.shiftKey ? { p: 'command', f: 'text', m: 'note', d: 'compare' } : { p: 'file', k: 'command' };
    const mode = shortcuts[event.key.toLowerCase()];
    if (!mode) return;
    event.preventDefault(); event.stopPropagation();
    hideMenu(); hub.show(mode);
  }, true);
  document.getElementById("openFiles")!.onclick = () => void chooseDocuments();
  document.getElementById("openWorkspace")!.onclick = () => void chooseWorkspace();
  document.getElementById("imagePrevious")!.onclick = () => void stepImage(-1);
  document.getElementById("imageNext")!.onclick = () => void stepImage(1);
  docMetaElement.addEventListener("click", () => void copyActivePath());
  logoButton.addEventListener("click", (event) => {
    event.stopPropagation();
    const rect = logoButton.getBoundingClientRect();
    showMenu([
      { label: "打开文档", action: () => void chooseDocuments() },
      { label: "新增工作区", action: () => void chooseWorkspace() },
      { label: "设置", action: openSettings },
      { label: "帮助", action: openHelp },
    ], rect.left, rect.bottom + 4);
  });
  const treeAdd = byId("treeAddButton");
  treeAdd.onclick = () => {
    const rect = treeAdd.getBoundingClientRect();
    showMenu([
      { label: "新建文档", action: () => promptDocument(docsSection) },
      { label: "打开文档", action: () => void chooseDocuments() },
      { label: "新增工作区", action: () => void chooseWorkspace() },
      { label: "", separator: true },
      { label: "查看文档目录信息", action: () => {
        docsSection.expanded = true;
        selectContainer(docsSection);
      } },
      { label: "打开文档目录", action: async () => {
        try { await revealNode({ path: await parentPathFor(docsSection) }); }
        catch (error) { showToast(failureMessage(error), true); }
      } },
    ], rect.left, rect.bottom + 4);
  };
  const filterButton = byId("treeFilterButton");
  const filterBar = byId("treeFilterBar");
  const setFilterOpen = (open: boolean) => {
    filterBar.classList.toggle("hidden", !open);
    filterButton.setAttribute("aria-expanded", String(open));
    filterButton.title = open ? "清空并收起筛选 (Esc)" : "筛选文件名或后缀";
    filterButton.setAttribute("aria-label", filterButton.title);
    if (open) treeSearchInput.focus();
    else {
      treeSearchInput.value = treeFilter = "";
      filterCollapsed.clear();
      filterButton.focus();
      renderTree();
    }
  };
  filterButton.onclick = () => setFilterOpen(filterBar.classList.contains("hidden"));
  treeSearchInput.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    setFilterOpen(false);
  });
  treeSearchInput.addEventListener("input", () => {
    treeFilter = treeSearchInput.value.trim().toLowerCase();
    filterCollapsed.clear();
    renderTree();
  });
  bindTreeSort(renderTree, collections);
  document.addEventListener("contextmenu", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target?.closest(".tree-row")) event.preventDefault();
  }, true);
  if (hasTauriRuntime()) {
    const appWindow = getCurrentWindow();
    let closing = false;
    const closeEditor = async (exit: boolean) => {
      if (closing || saving || changingMcp || settingsSaveButton.disabled) return;
      closing = true;
      try {
        const hide = !exit && background.enabled && mcpRunning();
        const dirty = tabs.items.filter(tab => tab.node.dirty).length;
        if (dirty && config.editor.confirmBeforeCloseUnsaved && !window.confirm(hide
          ? `有 ${dirty} 个文件未保存。保留编辑内容并转到后台？请在关机前返回保存。`
          : `有 ${dirty} 个文件未保存，放弃修改并退出？`)) return;
        await collections.flushPins();
        if (hide) await appWindow.hide();
        else await appWindow.destroy();
      } catch (error) {
        showToast(failureMessage(error), true);
      } finally {
        closing = false;
      }
    };
    void appWindow.onCloseRequested(event => {
      event.preventDefault();
      return closeEditor(false);
    });
    byId('backgroundExit').addEventListener('click', () => void closeEditor(true));
    winMinimizeButton.addEventListener("click", () => void appWindow.minimize());
    winMaximizeButton.addEventListener("click", () => void appWindow.toggleMaximize());
    winCloseButton.addEventListener("click", () => void appWindow.close());
    const syncMaximize = async () => {
      try {
        const maximized = await appWindow.isMaximized();
        document.body.classList.toggle("maximized", maximized);
        winMaximizeButton.title = maximized ? '还原' : '最大化';
        winMaximizeButton.setAttribute('aria-label', winMaximizeButton.title);
      } catch {
        /* 状态查询失败时保留当前外观 */
      }
    };
    void syncMaximize();
    void appWindow.onResized(syncMaximize);
  } else {
    winControlsElement.classList.add("hidden");
  }
  markdownEditButton.addEventListener("click", () => { setMarkdownViewMode("edit"); updateAnnotationBubble(); });
  markdownPreviewButton.addEventListener("click", () => { setMarkdownViewMode("preview"); updateAnnotationBubble(); });
  toastCloseButton.addEventListener("click", hideToast);
  notesButton.addEventListener("click", toggleNotes);
  loadMoreTextButton.addEventListener("click", () => void loadNextTextChunk());
  docRunButton.addEventListener("click", () => void runActiveDocument());
  closeNotesButton.addEventListener("click", () => {
    workareaElement.classList.remove("notes-open");
    notesPanelElement.classList.add("hidden");
  });
  addGeneralNoteButton.addEventListener("click", (event) => {
    event.stopPropagation();
    const rect = addGeneralNoteButton.getBoundingClientRect();
    openComposerForContext({ scopeHint: "文件级批注（关联全文）" }, annotationSubmit("general", null, null), { x: rect.left, y: rect.bottom });
  });
  recoverNotesButton.addEventListener("click", () => void recoverNotes());
  noteFilterAllButton.addEventListener("click", () => { notesFilter = "all"; renderAnnotationUi(); });
  noteFilterOpenButton.addEventListener("click", () => { notesFilter = "open"; renderAnnotationUi(); });
  noteTagFilterClearButton.addEventListener("click", () => { notesTagFilter = null; renderAnnotationUi(); });
  contentElement.addEventListener("scroll", scheduleAnnotationBubble, true);
  contentElement.addEventListener("click", (event) => {
    if (!window.getSelection()?.isCollapsed) return;
    const highlight = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>(".md-annotation-hl") : null;
    if (!highlight?.dataset.annotationId) return;
    activateAnnotation(highlight.dataset.annotationId, { fromMarker: true });
  });
  selectionTools.onmousedown = event => event.preventDefault();
  byId('selectionReview').onclick = () => reviewSelection();
  for (const kind of ['add', 'delete', 'replace', 'highlight'] as const) {
    selectionTools.querySelector<HTMLButtonElement>(`[data-review="${kind}"]`)!.onclick = () => reviewSelection(kind);
  }
  annotationBubbleElement.addEventListener("click", () => openContextComposer());
  contentElement.addEventListener("contextmenu", (event) => {
    if (composer?.open) return;
    const items = event.target instanceof Element && isMarkdownNode(activeNode) && previewRoot()?.contains(event.target)
      ? previewMenu(event.target, activeNode?.content ?? '') : [];
    if (annotationDocument() && config.annotations.enabled) items.push({ label: "＋ 添加批注", action: () => openContextComposer({ x: event.clientX, y: event.clientY }) });
    if (items.length) showMenu(items, event.clientX, event.clientY);
  });
  settingsCloseButton.addEventListener("click", closeSettings);
  settingsCancelButton.addEventListener("click", closeSettings);
  settingsSaveButton.addEventListener("click", () => void saveSettings());
  byId('runnerManage').onclick = () => {
    try {
      const rows = entries(JSON.parse(runnersInput.value.trim() || '[]'));
      profileDialog(rows, '', async next => { runnersInput.value = JSON.stringify(next,null,2); },
        programs => invoke('terminal_programs', {programs}), true);
    } catch (e) { focusSettingsField(runnersInput, failureMessage(e)); }
  };
  settingsResetDefaultsButton.addEventListener("click", restoreSettingsDefaults);
  repairFileIconsButton.addEventListener("click", () => void repairFileIcons());
  for (const [key, button] of themeOptions) {
    button.addEventListener("click", () => requestTheme(key));
  }
  findInputElement.addEventListener("input", refreshFindMatches);
  findCaseInput.addEventListener("change", refreshFindMatches);
  findPrevButton.addEventListener("click", () => findNextMatch(-1));
  findNextButton.addEventListener("click", () => findNextMatch(1));
  replaceButton.addEventListener("click", replaceCurrentMatch);
  replaceAllButton.addEventListener("click", replaceAllMatches);
  findCloseButton.addEventListener("click", closeFindBar);
  findInputElement.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter") { event.preventDefault(); findNextMatch(event.shiftKey ? -1 : 1); }
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeFindBar(); }
  });
  replaceInputElement.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter") { event.preventDefault(); replaceCurrentMatch(); }
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeFindBar(); }
  });
  document.addEventListener("selectionchange", () => {
    scheduleAnnotationBubble();
  });
  nameCloseButton.addEventListener("click", closeNamePrompt);
  nameCancelButton.addEventListener("click", closeNamePrompt);
  nameOkButton.addEventListener("click", confirmName);
  nameInputElement.addEventListener("keydown", (event) => {
    if (event.key === "Enter") confirmName();
  });
  document.addEventListener("keydown", (event) => {
    if (event.isComposing || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    const modal = document.querySelector(".overlay:not(.hidden)") || composer?.open;
    if (event.key === "F1") {
      event.preventDefault();
      if (!modal) { hideMenu(); openHelp(); }
      return;
    }
    if (!helpOverlayElement.classList.contains("hidden")) {
      if (event.key === "Escape") { event.preventDefault(); closeHelp(); }
      return;
    }
    if (modal && event.key !== "Escape") return;
    const ctrl = (event.ctrlKey || event.metaKey) && !event.altKey;
    if (ctrl && markdownViewMode === 'preview' && inlineReviewEnabled() && textEditor && !textEditor.isReadonly && !saving &&
        (event.code === 'KeyZ' || event.code === 'KeyY') && !(event.target instanceof Element &&
          event.target.closest('input,textarea,select,[contenteditable],.terminal-panel,.document-tabs'))) {
      event.preventDefault();
      (event.shiftKey || event.code === 'KeyY' ? redo : undo)(textEditor.view);
      return;
    }
    if (ctrl && event.key === "Tab") {
      event.preventDefault();
      tabs.step(activeNode, event.shiftKey ? -1 : 1);
      return;
    }
    if (ctrl && !event.shiftKey && event.key.toLowerCase() === "w" && activeNode?.kind === "file") {
      event.preventDefault();
      closeTab(activeNode);
      return;
    }
    if (ctrl && !event.shiftKey && event.key.toLowerCase() === "o") {
      event.preventDefault();
      void chooseDocuments();
      return;
    }
    if (event.key === "F3" && !findBarElement.classList.contains("hidden")) {
      event.preventDefault();
      findNextMatch(event.shiftKey ? -1 : 1);
      return;
    }
    if (!event.altKey && !ctrl && !event.shiftKey && activeDocumentHandler()?.id === "image" &&
        (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
        !(event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable],.terminal-panel,.document-tabs"))) {
      event.preventDefault();
      void stepImage(event.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    if (event.key === "Escape") {
      hideMenu();
      closeNamePrompt();
      closeSettings();
      closeFindBar();
      closeComposer();
    }
    if (event.ctrlKey && event.altKey && event.code === "KeyM") {
      event.preventDefault();
      openContextComposer();
      return;
    }
    if (event.ctrlKey && (event.code === "Backquote" || event.key === "`")) {
      event.preventDefault();
      void terminalFeature.toggle();
      return;
    }
    if (ctrl && !event.shiftKey && event.key.toLowerCase() === "f") {
      event.preventDefault();
      openFindBar(false);
      return;
    }
    if (ctrl && !event.shiftKey && event.key.toLowerCase() === "h") {
      event.preventDefault();
      openFindBar(true);
      return;
    }
    if (event.key === "F2" && activeNode?.kind === "file") {
      event.preventDefault();
      renameNode(activeNode);
    }
    if (event.key === "F5") {
      event.preventDefault();
      void reloadNode(activeNode || roots.find((node) => node.kind === "workspace") || docsSection);
      return;
    }
    if (event.altKey && !event.ctrlKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      stepDocument(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (ctrl && !event.shiftKey && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void saveCurrent();
    }
  });
  window.addEventListener("resize", () => {
    hideMenu();
    terminalFeature.fit();
  });
  terminalFeature.bindEvents();
  bindSidebarResize();
  reviewPanel.bind();
}

async function openPaths(paths: string[]): Promise<void> {
  let added = 0;
  let lastAdded: TreeNode | null = null;
  for (const path of paths) {
    try {
      const metadata = await invoke<FileMetadata>("get_file_metadata", { path });
      if (metadata.isDirectory) {
        const existing = roots.find((node) => node.kind === "workspace" && samePath(node.path, metadata.path));
        if (existing) {
          lastAdded = existing;
        } else {
          const workspace = createContainer("workspace", metadata.name || basename(metadata.path), metadata.path);
           workspace.size = metadata.size;
           workspace.modifiedTime = metadata.modifiedTime;
           workspace.createdTime = metadata.createdTime;
          roots.push(workspace);
          lastAdded = workspace;
          added += 1;
        }
      } else if (!metadata.name.toLowerCase().endsWith(config.annotations.extension.toLowerCase())) {
        const existing = findLoadedNode(metadata.path);
        if (existing) {
          lastAdded = existing;
        } else {
          const node = tabs.find(metadata.path)?.node ?? createFileNode(metadata);
          docsSection.children.push(node);
          lastAdded = node;
          added += 1;
        }
        tabs.add(lastAdded);
      }
    } catch {
      showToast(`无法打开 ${path}`, true);
    }
  }
  if (added > 0) {
    renderTree();
    void saveWorkspaceState();
    showToast(`已打开 ${added} 个文件/工作区`);
  }
  if (lastAdded) {
    if (lastAdded.kind === "file") {
      if (activeNode?.id !== lastAdded.id) await openNode(lastAdded);
    } else {
      selectContainer(lastAdded);
    }
    await scrollTreeToNode(lastAdded);
  }
}

async function bringWindowToFront(): Promise<void> {
  try {
    const appWindow = getCurrentWindow();
    await appWindow.unminimize();
    await appWindow.show();
    await appWindow.setAlwaysOnTop(true);
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    await appWindow.setAlwaysOnTop(false);
    await appWindow.setFocus();
  } catch {
    /* 唤起失败不阻塞打开流程 */
  }
}

async function initialize(): Promise<void> {
  if (hasTauriRuntime()) await collections.restorePins();
  bindEvents();
  registerFormatHandlers();
  // Agent 通过本地审阅接口写入修改轮次，这里轮询+聚焦刷新，保证用户看得见。
  void reviewPanel.refresh();
  window.setInterval(() => void reviewPanel.refresh(), 20000);
  window.addEventListener("focus", () => void reviewPanel.refresh());
  onAnnotationsChanged(() => {
    renderAnnotationUi();
    activeDocumentHandler()?.refreshMarkers?.();
    if (annotationDocument()) refreshPreviewNotes();
  });
  renderAnnotationUi();
  if (!hasTauriRuntime()) {
    runtimeHintElement.textContent = "浏览器预览：请使用 QuickEdit 桌面运行文件操作";
    terminalFeature.setProfiles(presets);
    renderTree();
    return;
  }
  try {
    config = await invoke<AppConfig>("load_config");
    applyTheme(config.appearance.theme);
    runtimeHintElement.textContent = '';
  } catch {
    config = fallbackConfig;
    applyTheme(config.appearance.theme);
    runtimeHintElement.textContent = "本地配置不可用：使用默认配置";
  }
  try {
    setInlinePreview(config.annotations.enabled && config.annotations.markdownInline);
    const rows = startupEntries(config.runners, config.profilesInitialized, config.systemPresetsOnly);
    config = {...config, runners:rows, profilesInitialized:true, systemPresetsOnly:true};
    terminalFeature.setProfiles(rows);
  } catch (error) { terminalFeature.setProfiles(presets); showToast(failureMessage(error), true); }
  renderTree();
  await restoreWorkspaceState();
  renderTree();
  setupMcp(() => roots.filter(root => root.kind === 'workspace').map(root => root.path),
    path => saving || tabs.items.some(({node}) => node.dirty && samePath(node.path, path)) ||
      !!pair?.some(({node}) => node.dirty && samePath(node.path, path)));
  window.addEventListener('qe-mcp-restored', event => {
    const path = (event as CustomEvent<string>).detail;
    const node = tabs.items.find(tab => samePath(tab.node.path, path))?.node;
    if (node && !node.dirty) void openNode(node, {reload:true});
    renderTree();
  });
  try {
    const launchPaths = await invoke<string[]>("take_launch_paths");
    if (launchPaths.length > 0) await openPaths(launchPaths);
  } catch {
    /* 启动参数读取失败不阻塞主流程 */
  }
  await restoreMcp().catch(error => showToast(failureMessage(error), true));
  try {
    background = await invoke<BackgroundStatus>('background_status');
    mcpEnabled.checked = mcpRunning();
    mcpBackground.checked = background.enabled;
    syncBackgroundControls();
  } catch (error) {
    showToast(`无法读取后台运行设置：${failureMessage(error)}`, true);
  }
  void listen<string[]>("open-paths", (event) => {
    if (event.payload.length > 0) void openPaths(event.payload);
    void bringWindowToFront();
  });
  void listen<TerminalOutputEvent>("terminal-output", (event) => terminalFeature.handleOutput(event.payload));
  void listen<TerminalExitEvent>("terminal-exit", (event) => terminalFeature.handleExit(event.payload));
}

void initialize();
