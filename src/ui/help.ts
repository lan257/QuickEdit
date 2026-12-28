import { invoke } from "@tauri-apps/api/core";
import helpMarkdown from "../QuickEdit_Config_Help.md?raw";
import { failureMessage } from "../core/format";
import { collectTextMatches } from "../editor/find-matches";
import { PreviewFind } from "../editor/find-preview";
import { markdownRenderer } from "../features/markdown/preview";
import { $, helpCloseButton, helpContentElement as article, helpOverlayElement as overlay, logoButton } from "./elements";
import "./help.css";
import { copyMcpAddress } from '../mcp/bridge';

const search = $<HTMLInputElement>("#helpSearch");
const prev = $<HTMLButtonElement>("#helpPrev");
const next = $<HTMLButtonElement>("#helpNext");
const count = $("#helpCount");
const exportButton = $<HTMLButtonElement>("#helpExport");
const notice = $("#helpNotice");
let previousFocus: HTMLElement | null = null;
let finder: PreviewFind;
let total = 0;
let currentMatch = 0;
let noticeTimer = 0;

function stepMatch(delta: number): void {
  if (!total) return;
  currentMatch = (currentMatch + delta + total) % total;
  count.textContent = `${currentMatch + 1} / ${total}`;
  finder.select(currentMatch);
}

function findHelp(): void {
  const query = search.value.trim();
  const matches = collectTextMatches(finder.text, query, false, finder.text.length);
  total = matches.length;
  currentMatch = 0;
  prev.disabled = next.disabled = !total;
  if (total) {
    finder.mark(matches);
    stepMatch(0);
  } else {
    finder.clear();
    count.textContent = query ? "无结果" : "";
  }
}

async function exportHelp(): Promise<void> {
  exportButton.disabled = true;
  window.clearTimeout(noticeTimer);
  notice.classList.add("hidden");
  try {
    const path = await invoke<string | null>("export_help");
    if (!path) return;
    notice.textContent = `帮助已导出至 ${path}`;
    noticeTimer = window.setTimeout(() => notice.classList.add("hidden"), 4000);
  } catch (error) {
    notice.textContent = `导出失败，${failureMessage(error)}`;
  } finally {
    exportButton.disabled = false;
  }
  notice.classList.remove("hidden");
}

function prepareHelp(): void {
  article.innerHTML = markdownRenderer.render(helpMarkdown);
  // The dialog header already names the document.
  article.querySelector("h1")?.remove();
  article.tabIndex = 0;
  article.setAttribute("aria-label", "帮助正文");
  finder = new PreviewFind(article, article, "quickedit-help");
  search.addEventListener("input", findHelp);
  prev.onclick = () => stepMatch(-1);
  next.onclick = () => stepMatch(1);
  exportButton.onclick = exportHelp;
  const nav = document.createElement("nav");
  nav.className = "help-toc";
  nav.setAttribute("aria-label", "帮助目录");
  article.before(nav);

  const sections = Array.from(article.querySelectorAll("h2"));
  const mcp = sections.find(h => h.textContent === '连接 MCP');
  if (mcp) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'btn primary';
    copy.textContent = '复制本机 MCP 地址';
    copy.onclick = async () => {
      try { await copyMcpAddress(); copy.textContent = '已复制，请粘贴到可信客户端'; }
      catch (error) { copy.textContent = failureMessage(error); }
      window.setTimeout(() => { copy.textContent = '复制本机 MCP 地址'; }, 3000);
    };
    mcp.after(copy);
  }
  const buttons = sections.map((heading, index) => {
    heading.id = `help-section-${index}`;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = heading.textContent;
    button.setAttribute("aria-controls", heading.id);
    button.addEventListener("click", () => {
      const top = heading.getBoundingClientRect().top - article.getBoundingClientRect().top;
      article.scrollTop += top - 18;
      setCurrent(index);
      article.focus({ preventScroll: true });
    });
    nav.append(button);
    return button;
  });

  let current = -1;
  function setCurrent(index: number): void {
    if (current === index) return;
    buttons[current]?.removeAttribute("aria-current");
    current = index;
    buttons[index]?.setAttribute("aria-current", "location");
  }
  setCurrent(0);
  article.addEventListener("scroll", () => {
    const top = article.getBoundingClientRect().top;
    if (article.scrollTop + article.clientHeight >= article.scrollHeight - 1) {
      // Several short final sections can share the same maximum scroll offset.
      if (sections[current].getBoundingClientRect().top < top) setCurrent(sections.length - 1);
      return;
    }
    const next = sections.findIndex(heading => heading.getBoundingClientRect().top > top + 24);
    setCurrent(next < 0 ? sections.length - 1 : Math.max(0, next - 1));
  });

  helpCloseButton.addEventListener("click", closeHelp);
  overlay.addEventListener("click", event => { if (event.target === overlay) closeHelp(); });
  overlay.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      search.focus();
      search.select();
      return;
    }
    if (event.key === "F3" || (event.key === "Enter" && event.target === search)) {
      event.preventDefault();
      stepMatch(event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key !== "Tab") return;
    if (event.shiftKey && event.target === search) {
      event.preventDefault();
      article.focus({ preventScroll: true });
    } else if (!event.shiftKey && event.target === article) {
      event.preventDefault();
      search.focus();
    }
  });
}

export function openHelp(): void {
  if (!overlay.classList.contains("hidden")) return;
  if (!finder) prepareHelp();
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  overlay.classList.remove("hidden");
  article.scrollTop = 0;
  search.focus({ preventScroll: true });
}

export function closeHelp(): void {
  if (overlay.classList.contains("hidden")) return;
  overlay.classList.add("hidden");
  search.value = "";
  findHelp();
  notice.classList.add("hidden");
  const target = previousFocus?.getClientRects().length && previousFocus !== document.body ? previousFocus : logoButton;
  target.focus({ preventScroll: true });
  previousFocus = null;
}
