import helpMarkdown from "../QuickEdit_Config_Help.md?raw";
import { markdownRenderer } from "../features/markdown/preview";
import { helpCloseButton, helpContentElement as article, helpOverlayElement as overlay, logoButton } from "./elements";
import "./help.css";

let previousFocus: HTMLElement | null = null;
let initialized = false;

function prepareHelp(): void {
  article.innerHTML = markdownRenderer.render(helpMarkdown);
  // The dialog header already names the document.
  article.querySelector("h1")?.remove();
  article.tabIndex = 0;
  article.setAttribute("aria-label", "帮助正文");
  const nav = document.createElement("nav");
  nav.className = "help-toc";
  nav.setAttribute("aria-label", "帮助目录");
  article.before(nav);

  const sections = Array.from(article.querySelectorAll("h2"));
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
    if (event.key !== "Tab") return;
    if (event.shiftKey && event.target === helpCloseButton) {
      event.preventDefault();
      article.focus({ preventScroll: true });
    } else if (!event.shiftKey && event.target === article) {
      event.preventDefault();
      helpCloseButton.focus();
    }
  });
  initialized = true;
}

export function openHelp(): void {
  if (!overlay.classList.contains("hidden")) return;
  if (!initialized) prepareHelp();
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  overlay.classList.remove("hidden");
  article.scrollTop = 0;
  article.focus({ preventScroll: true });
}

export function closeHelp(): void {
  if (overlay.classList.contains("hidden")) return;
  overlay.classList.add("hidden");
  const target = previousFocus?.getClientRects().length && previousFocus !== document.body ? previousFocus : logoButton;
  target.focus({ preventScroll: true });
  previousFocus = null;
}
