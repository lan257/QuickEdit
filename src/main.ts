import "./editor/find.css";
import { PreviewFind } from "./editor/find-preview";
import { pdfFindSources, type PdfFind } from "./editor/find-pdf";
import { nextMatchIndex } from "./editor/find-matches";
import { docxContentElement, docxPaneElement, markdownPreviewPaneElement, officeBodyElement, officePaneElement, pdfPaneElement, textPaneElement } from "./ui/elements";
import "@xterm/xterm/css/xterm.css";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { open } from "@tauri-apps/plugin-dialog";
import { markdownRenderer, hydrateMarkdown, disposeMarkdown } from "./features/markdown/preview";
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
import { highlightPreviewAnnotations, mapPreviewSelection } from "./annotations/renderers/preview-highlight";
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
import { decideOpenMode, TEXT_CHUNK_BYTES } from "./core/open-decision";
import { renderHtmlPreviewDocument } from "./features/html-preview/html-preview";
import { createTerminalFeature } from "./features/terminal/terminal-feature";
import { createReviewPanel } from "./features/review/review-panel";

const systemDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");
const themeColorMeta = document.querySelector('meta[name="theme-color"]');
let pendingTheme: ThemeMode = "light";

function updateThemeCards(mode: ThemeMode): void {
  themeLightButton.classList.toggle("active", mode === "light");
  themeDarkButton.classList.toggle("active", mode === "dark");
  themeSystemButton.classList.toggle("active", mode === "system");
}

function applyTheme(mode: ThemeMode): void {
  pendingTheme = mode;
  const resolved = mode === "system" ? (systemDarkQuery.matches ? "dark" : "light") : mode;
  document.documentElement.dataset.theme = resolved;
  themeSelect.value = mode;
  updateThemeCards(mode);
  themeColorMeta?.setAttribute("content", resolved === "dark" ? "#151922" : "#eef1f6");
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
let markdownPreviewHtml = "";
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

function leaveDocument(): void {
  openRevision++;
  closeFindBar();
  closeComposer();
  hideAnnotationBubble();
  disposeMarkdown();
  const tab = activeNode?.kind === "file" ? tabs.find(activeNode.path) : undefined;
  if (tab && activeSession && textEditor && !largeText) {
    tab.editor = textEditor.snapshot();
    tab.session = activeSession;
    tab.mode = markdownViewMode;
    tab.previewScroll = markdownPreviewElement.parentElement?.scrollTop;
  }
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
  readFolder: async path => (await invoke<FileMetadata[]>("list_directory", { path })).map(createFileOrFolderNode),
  copy: copyPath,
  reveal: path => void revealNode({ path }),
});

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
  if (node.kind === "workspace") return { className: "workspace", label: "WS" };
  if (node.kind === "docs") return { className: "docs", label: "DOC" };
  if (node.kind === "folder") return { className: "folder", label: "DIR" };

  const extension = node.extension.toLowerCase();
  let label = extension ? extension.slice(1, 5).toUpperCase() : "FILE";
  if (!extension && config.handlers.text.enabled && config.handlers.text.extensions.includes("")) label = "TXT";
  if (extension === ".doc" || extension === ".docx") label = "DOC";
  if (extension === ".xls" || extension === ".xlsx") label = "XLS";
  if (extension === ".ppt" || extension === ".pptx") label = "PPT";

  return { className: FILE_BADGE_VARIANTS[extension] ?? "type-neutral", label };
}

function nodeMatchesTreeFilter(node: TreeNode): boolean {
  if (!treeFilter) return true;
  const value = `${node.name} ${node.extension} ${node.path}`.toLowerCase();
  return value.includes(treeFilter);
}

function nodeVisibleInTree(node: TreeNode): boolean {
  if (!treeFilter || node.kind === "docs") return true;
  if (nodeMatchesTreeFilter(node)) return true;
  return node.kind !== "file" && node.childrenLoaded && node.children.some(nodeVisibleInTree);
}

function visibleChildren(node: TreeNode): TreeNode[] {
  return sortTreeNodes(node.children.filter(nodeVisibleInTree));
}

function renderTree(): void {
  tabs.render(activeNode);
  collections.render(activeNode, treeFilter);
  treeElement.innerHTML = "";
  for (const node of roots) renderNode(node, 0);
  fileCountElement.textContent = `${countFiles({ children: roots } as TreeNode)} 个文件`;
}

function renderNode(node: TreeNode, depth: number): void {
  if (node.kind !== "docs" && !nodeVisibleInTree(node)) return;
  const row = document.createElement("div");
  row.className = "tree-row";
  if (activeNode?.id === node.id) row.classList.add("active");
  if (node.loading) row.classList.add("loading");
  row.style.paddingLeft = `${6 + depth * 14}px`;
  row.setAttribute("role", "treeitem");
  row.setAttribute("aria-level", String(depth + 1));
  row.setAttribute("aria-expanded", node.kind === "file" ? "false" : String(node.expanded));

  const caret = document.createElement("span");
  caret.className = `caret${node.kind === "file" ? " leaf" : ""}`;
  caret.textContent = node.kind === "file" ? "·" : node.loading ? "…" : node.expanded ? "▾" : "▸";

  const iconInfo = iconFor(node);
  const icon = document.createElement("span");
  icon.className = `tree-icon ${iconInfo.className}`;
  icon.textContent = iconInfo.label;

  const name = document.createElement("span");
  name.className = "tree-name";
  name.textContent = `${node.dirty ? "● " : ""}${node.name}`;
  name.title = node.path || node.name;

  row.append(caret, icon, name);
  if (node.kind === "workspace" && node.path) {
    const path = document.createElement("span");
    path.className = "tree-path";
    path.textContent = node.path;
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
    add.title = "新建文件夹 / 新建文档";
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

  if (node.kind !== "file" && node.expanded) {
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
    items.push({ label: node.expanded ? "折叠" : "展开", action: () => void toggleNode(node) });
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
      else if (child.expanded) walk(child);
    }
  };
  for (const root of roots) {
    if (root.kind === "file") files.push(root);
    else if (root.expanded) walk(root);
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

function updateHeader(): void {
  statusFileElement.textContent = activeNode?.kind === "file" ? formatMeta(activeNode) : "";
  statusFileElement.title = statusFileElement.textContent;
  editorEncodingElement.textContent = activeSession && activeNode && samePath(activeSession.path, activeNode.path)
    ? activeSession.encoding.toUpperCase() : "";
  if (!activeNode) {
    statusCursorElement.textContent = "";
    docNameElement.textContent = "未选择文档";
    docMetaElement.textContent = "从左侧选择一个文档以开始";
    docMetaElement.classList.remove("path-copyable");
    docMetaElement.removeAttribute("title");
    modePillElement.textContent = "—";
    modePillElement.className = "pill";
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
    docNameElement.textContent = activeNode.name;
    docMetaElement.textContent = activeNode.path || "系统文档目录中的 quickedit 文件夹";
    docMetaElement.classList.toggle("path-copyable", Boolean(activeNode.path));
    docMetaElement.title = activeNode.path ? "点击复制完整路径" : "等待系统文档目录路径";
    modePillElement.textContent = activeNode.kind === "workspace" ? "工作区" : "文件夹";
    modePillElement.className = "pill readonly";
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
  docNameElement.textContent = activeNode.name;
  docMetaElement.textContent = activeNode.path;
  docMetaElement.classList.add("path-copyable");
  docMetaElement.title = "点击复制完整路径";
  modePillElement.textContent = editable ? "可编辑" : readonlyPreview ? "只读预览" : "未接入";
  modePillElement.className = `pill ${editable ? "editable" : "readonly"}`;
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
  await terminalFeature.runCommand(node, plan.shell, plan.command, directoryOf(node.path));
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

function updateMarkdownControls(): void {
  const enabled = isPreviewableNode(activeNode);
  markdownBarLabelElement.textContent = isHtmlNode(activeNode) ? "HTML" : "Markdown";
  markdownEditButton.classList.toggle("active", enabled && markdownViewMode === "edit");
  markdownPreviewButton.classList.toggle("active", enabled && markdownViewMode === "preview");
}

function renderMarkdownPreview(): void {
  if (!isMarkdownNode(activeNode)) return;
  const source = activeNode?.content;
  // 正文尚未加载（openNode 早期通知会打到这里）时直接跳过，
  // 否则会把空内容写进 revision 缓存，导致首次打开永远空白。
  if (source === undefined) return;
  if (markdownPreviewRevision !== markdownContentRevision) {
    markdownPreviewHtml = markdownRenderer.render(source);
    markdownPreviewRevision = markdownContentRevision;
  }
  markdownPreviewElement.innerHTML = markdownPreviewHtml;
  highlightPreviewAnnotations(markdownPreviewElement, annotationsForPanel(), source);
  hydrateMarkdown(markdownPreviewElement, activeNode!.path, path => openPaths([path]));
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
  const frameDocument = await renderHtmlPreviewDocument(source);
  if (activeNode?.content !== source) return;
  htmlPreviewFrameElement.srcdoc = frameDocument;
  htmlPreviewRevision = markdownContentRevision;
}

function setMarkdownViewMode(mode: MarkdownViewMode): void {
  if (!isPreviewableNode(activeNode)) return;
  markdownViewMode = mode;
  updateMarkdownControls();
  if (mode === "preview") {
    if (isHtmlNode(activeNode)) {
      showView("htmlPreview");
      statusModeElement.textContent = "HTML 预览";
      statusInfoElement.textContent = activeNode?.dirty ? "未保存内容" : "只读预览（已净化）";
      updateCursorStatus();
      void renderHtmlPreview();
    } else {
      renderMarkdownPreview();
      showView("markdownPreview");
      statusModeElement.textContent = "Markdown 预览";
      statusInfoElement.textContent = activeNode?.dirty ? "未保存内容" : "只读预览";
      updateCursorStatus();
    }
  } else {
    disposeMarkdown();
    showView("text");
    statusModeElement.textContent = "文本编辑";
    updateTextStatus();
  }
  refreshFindForDocumentChange();
}

function ensureEditor(): TextEditor {
  if (!textEditor) {
    textEditor = new TextEditor(
      textEditorHostElement,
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
          hideAnnotationBubble();
          markDirty();
        },
        onSelectionChange: () => {
          scheduleAnnotationBubble();
          updateCursorStatus();
        },
      }
    );
  }
  return textEditor;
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
  if (activeDocumentHandler()?.id === "docx") return docxContentElement;
  return activeSession && isMarkdownNode(activeNode) && markdownViewMode === "preview" ? markdownPreviewElement : null;
}

function previewQuote(): string {
  const root = previewRoot();
  const selection = window.getSelection();
  if (!root || !selection || selection.isCollapsed || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return "";
  return selection.toString().trim().slice(0, 240);
}

function anchorRectForBubble(): DOMRect | null {
  if (previewRoot() || activeDocumentHandler()?.capabilities.spreadsheet) {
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
  annotationBubbleElement.style.left = `${Math.max(8, Math.min(rect.left - hostRect.left, hostRect.width - 96))}px`;
  annotationBubbleElement.style.top = `${Math.max(8, Math.min(rect.bottom - hostRect.top + 8, hostRect.height - 40))}px`;
  annotationBubbleElement.classList.remove("hidden");
}

function hideAnnotationBubble(): void {
  annotationBubbleElement.classList.add("hidden");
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

function openContextComposer(at?: { x: number; y: number }): void {
  if (!activeNode || activeNode.kind !== "file" || !annotationDocument() || !config.annotations.enabled) return;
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
  if (!window.confirm("删除这条批注？")) return;
  if (activeAnnotationId === id) activeAnnotationId = null;
  const persisted = await commitAnnotationChange(() => removeAnnotation(id));
  if (persisted) showToast("已删除批注");
}

function focusAnnotationTarget(item: ResolvedAnnotation): void {
  const { entry, resolution, range } = item;
  if (entry.scope === "text-range") {
    if (activeSession && isMarkdownNode(activeNode) && !largeText && markdownViewMode !== "preview") setMarkdownViewMode("preview");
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
  markdownViewMode = options?.preferEdit ? "edit" : tab.mode ?? (isMarkdownNode(node) ? "preview" : "edit");
  setMarkdownBarEnabled(isPreviewableNode(node));
  markdownContentRevision = 0;
  markdownPreviewRevision = -1;
  markdownPreviewHtml = "";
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
        void loadAnnotationsForNode(node);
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
    void loadAnnotationsForNode(node);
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
      if (markdownPreviewElement.parentElement) markdownPreviewElement.parentElement.scrollTop = tab.previewScroll ?? 0;
    } else {
      statusModeElement.textContent = "文本编辑";
      updateTextStatus();
      showView("text");
    }
    updateHeader();
    renderTree();
    void loadAnnotationsForNode(node);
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
    const line = textEditor ? textEditor.lineOf(textEditor.selectionAnchor()) : 1;
    statusCursorElement.textContent = markdownViewMode === "preview" ? "预览模式" : `第 ${line} 行`;
    return;
  }
  // 表格/分页视图自己知道当前定位在哪。
  statusCursorElement.textContent = activeDocumentHandler()?.cursorLabel?.() ?? "—";
}

function updateTextStatus(): void {
  const lineCount = textEditor ? textEditor.lineCount() : 0;
  statusInfoElement.textContent = `${lineCount} 行 · ${activeNode?.dirty ? "未保存" : "已保存"}`;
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
    void loadAnnotationsForNode(node);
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
  return !!(activeSession && textEditor && !textPaneElement.classList.contains("hidden"));
}

function findPreviewRoot(): HTMLElement | null {
  if (!markdownPreviewPaneElement.classList.contains("hidden")) return markdownPreviewElement;
  if (!docxPaneElement.classList.contains("hidden")) return docxContentElement;
  if (!officePaneElement.classList.contains("hidden")) return officeBodyElement;
  return null;
}

function createPreviewFind(): PreviewFind | null {
  const root = findPreviewRoot();
  if (!root || !findInputElement.value) return null;
  return new PreviewFind(root, root === markdownPreviewElement ? markdownPreviewPaneElement : root);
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
  if (isPreviewableNode(activeNode)) {
    markdownContentRevision += 1;
    markdownPreviewRevision = -1;
    htmlPreviewRevision = -1;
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

function openSettings(): void {
  textExtensionsInput.value = config.handlers.text.extensions.join(", ");
  maxTextSizeInput.value = String(Math.max(1, config.editor.maxTextFileSizeMb));
  confirmCloseInput.checked = config.editor.confirmBeforeCloseUnsaved;
  annotationEnabledInput.checked = config.annotations.enabled;
  restoreSessionInput.checked = config.workspace.restoreLastSession;
  shellContextMenuInput.checked = config.shell.contextMenu;
  shellOpenWithInput.checked = config.shell.openWith;
  runnersInput.value = config.runners.length > 0 ? JSON.stringify(config.runners, null, 2) : "";
  applyTheme(config.appearance.theme);
  settingsOverlayElement.classList.remove("hidden");
  resetSettingsView();
}

function restoreSettingsDefaults(): void {
  textExtensionsInput.value = fallbackConfig.handlers.text.extensions.join(", ");
  maxTextSizeInput.value = String(fallbackConfig.editor.maxTextFileSizeMb);
  confirmCloseInput.checked = fallbackConfig.editor.confirmBeforeCloseUnsaved;
  annotationEnabledInput.checked = fallbackConfig.annotations.enabled;
  restoreSessionInput.checked = fallbackConfig.workspace.restoreLastSession;
  shellContextMenuInput.checked = fallbackConfig.shell.contextMenu;
  shellOpenWithInput.checked = fallbackConfig.shell.openWith;
  runnersInput.value = "";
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
      const parsed = JSON.parse(runnersText);
      if (!Array.isArray(parsed)) throw new Error("运行器配置必须是 JSON 数组。");
      runners = parsed.map((item, index) => {
        if (typeof item?.name !== "string" || !Array.isArray(item.extensions) || typeof item.command !== "string") {
          throw new Error(`第 ${index + 1} 个运行器缺少 name/extensions/command 字段。`);
        }
        const shell = item.shell === "cmd" ? "cmd" : "powershell";
        return {
          name: item.name,
          extensions: item.extensions.map((extension: unknown) => String(extension).toLowerCase()),
          shell,
          command: item.command,
          args: Array.isArray(item.args) ? item.args.map((arg: unknown) => String(arg)) : [],
        } as AppConfig["runners"][number];
      });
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
    },
    workspace: { ...config.workspace, restoreLastSession: restoreSessionInput.checked },
    shell: {
      ...config.shell,
      contextMenu: shellContextMenuInput.checked,
      openWith: shellOpenWithInput.checked,
    },
    appearance: { theme: pendingTheme },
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
    config = nextConfig;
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
  const lowerPath = path.toLowerCase();
  const lowerOld = oldNormalized.toLowerCase();
  if (lowerPath === lowerOld) return newPath;
  if (lowerPath.startsWith(`${lowerOld}\\`) || lowerPath.startsWith(`${lowerOld}/`)) {
    return `${newPath}${path.slice(oldNormalized.length)}`;
  }
  return path;
}

function rewriteNodePaths(node: TreeNode, oldPath: string, newPath: string): void {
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
  const oldPath = node.path;
  const renamedTabs = tabs.items.filter(tab => samePath(tab.node.path, oldPath));
  try {
    const metadata = await invoke<FileMetadata>("rename_document", { path: oldPath, newName });
    for (const root of roots) rewriteNodePaths(root, oldPath, metadata.path);
    for (const tab of tabs.items) tab.node.path = replacePathPrefix(tab.node.path, oldPath, metadata.path);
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
    if (activeNode?.kind === "file" && (containsNode(node, activeNode) || renamedTabs.some(tab => tab.node === activeNode))) {
      if (activeDocumentHandler()?.save) {
        // 重新挂载时让表格使用改名后的保存路径。
        const target = activeNode;
        leaveDocument();
        activeNode = null;
        await openNode(target);
      } else {
        if (previewRoot() === markdownPreviewElement) renderMarkdownPreview();
        void loadAnnotationsForNode(activeNode);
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

const terminalFeature = createTerminalFeature({ contextFor: terminalContextFor });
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
  const stored = Number.parseInt(window.localStorage.getItem(SIDEBAR_WIDTH_KEY) || "", 10);
  if (Number.isFinite(stored)) applySidebarWidth(clampSidebarWidth(stored));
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
  treeSearchInput.addEventListener("input", () => {
    treeFilter = treeSearchInput.value.trim().toLowerCase();
    renderTree();
  });
  bindTreeSort(renderTree);
  document.addEventListener("contextmenu", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target?.closest(".tree-row")) event.preventDefault();
  }, true);
  if (hasTauriRuntime()) {
    const appWindow = getCurrentWindow();
    void appWindow.onCloseRequested(event => {
      const dirty = tabs.items.filter(tab => tab.node.dirty).length;
      if (saving || (dirty && config.editor.confirmBeforeCloseUnsaved && !window.confirm(`有 ${dirty} 个文件未保存，放弃修改并退出？`))) event.preventDefault();
    });
    winMinimizeButton.addEventListener("click", () => void appWindow.minimize());
    winMaximizeButton.addEventListener("click", () => void appWindow.toggleMaximize());
    winCloseButton.addEventListener("click", () => void appWindow.close());
    void appWindow.onResized(async () => {
      try {
        document.body.classList.toggle("maximized", await appWindow.isMaximized());
      } catch {
        /* 状态查询失败时保留当前外观 */
      }
    });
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
  annotationBubbleElement.addEventListener("mousedown", (event) => event.preventDefault());
  annotationBubbleElement.addEventListener("click", () => openContextComposer());
  contentElement.addEventListener("contextmenu", (event) => {
    if (composer?.open || !annotationDocument() || !config.annotations.enabled) return;
    showMenu([{ label: "＋ 添加批注", action: () => openContextComposer({ x: event.clientX, y: event.clientY }) }], event.clientX, event.clientY);
  });
  settingsCloseButton.addEventListener("click", closeSettings);
  settingsCancelButton.addEventListener("click", closeSettings);
  settingsSaveButton.addEventListener("click", () => void saveSettings());
  settingsResetDefaultsButton.addEventListener("click", restoreSettingsDefaults);
  repairFileIconsButton.addEventListener("click", () => void repairFileIcons());
  themeLightButton.addEventListener("click", () => requestTheme("light"));
  themeDarkButton.addEventListener("click", () => requestTheme("dark"));
  themeSystemButton.addEventListener("click", () => requestTheme("system"));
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
    if (event.isComposing || event.defaultPrevented) return;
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
    renderTree();
    return;
  }
  try {
    config = await invoke<AppConfig>("load_config");
    applyTheme(config.appearance.theme);
    runtimeHintElement.textContent = "本地文件服务已连接 · V2.4.2";
  } catch {
    config = fallbackConfig;
    applyTheme(config.appearance.theme);
    runtimeHintElement.textContent = "本地配置不可用：使用默认配置";
  }
  renderTree();
  await restoreWorkspaceState();
  renderTree();
  try {
    const launchPaths = await invoke<string[]>("take_launch_paths");
    if (launchPaths.length > 0) await openPaths(launchPaths);
  } catch {
    /* 启动参数读取失败不阻塞主流程 */
  }
  void listen<string[]>("open-paths", (event) => {
    if (event.payload.length > 0) void openPaths(event.payload);
    void bringWindowToFront();
  });
  void listen<TerminalOutputEvent>("terminal-output", (event) => terminalFeature.handleOutput(event.payload));
  void listen<TerminalExitEvent>("terminal-exit", (event) => terminalFeature.handleExit(event.payload));
}

void initialize();
