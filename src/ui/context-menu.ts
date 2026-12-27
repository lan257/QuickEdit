import type { MenuItem } from "../core/types";
import { menuElement } from "./elements";

let trigger: HTMLElement | undefined;

export function hideMenu(): void {
  trigger?.setAttribute("aria-expanded", "false");
  trigger = undefined;
  menuElement.classList.add("hidden");
}

export function showMenu(items: MenuItem[], x: number, y: number, anchor?: HTMLElement): void {
  hideMenu();
  trigger = anchor;
  trigger?.setAttribute("aria-expanded", "true");
  menuElement.innerHTML = "";
  for (const item of items) {
    if (item.separator) {
      const separator = document.createElement("div");
      separator.className = "menu-separator";
      menuElement.append(separator);
      continue;
    }
    if (item.render) {
      const row = item.render(hideMenu);
      row.addEventListener("mousedown", event => event.preventDefault());
      if (item.disabled) row.querySelectorAll("button").forEach(button => { button.disabled = true; });
      menuElement.append(row);
      continue;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = item.label;
    button.disabled = item.disabled ?? false;
    // 点击菜单动作时保留文档中的选区。
    button.addEventListener("mousedown", event => event.preventDefault());
    if (item.danger) button.classList.add("danger");
    button.addEventListener("click", () => {
      hideMenu();
      item.action?.();
    });
    menuElement.append(button);
  }
  menuElement.classList.remove("hidden");
  const width = menuElement.offsetWidth;
  const height = menuElement.offsetHeight;
  menuElement.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
  menuElement.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`;
}

// 只挂载一次，避免每次用菜单执行操作后都留下一个点击监听器。
document.addEventListener("pointerdown", event => {
  const target = event.target as Node;
  if (!menuElement.contains(target) && !trigger?.contains(target)) hideMenu();
}, true);
document.addEventListener("keydown", event => {
  if (menuElement.classList.contains("hidden")) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    trigger?.focus({ preventScroll: true });
    hideMenu();
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "ArrowLeft" || event.key === "ArrowRight") {
    const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
    const group = document.activeElement?.closest('[role="group"]');
    if (horizontal && (!group || !menuElement.contains(group))) return hideMenu();
    event.preventDefault();
    event.stopPropagation();
    // 组合行纵向只占一项，横向切换后记住新的焦点入口。
    const choices = Array.from(horizontal && group
      ? group.querySelectorAll<HTMLButtonElement>("button:enabled")
      : menuElement.querySelectorAll<HTMLButtonElement>('button:enabled:not([tabindex="-1"])'));
    if (!choices.length) return;
    const index = choices.findIndex(item => item === document.activeElement);
    const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
    const next = forward ? index + 1 : index < 0 ? choices.length - 1 : index - 1;
    const target = choices[(next + choices.length) % choices.length];
    if (horizontal) {
      if (index >= 0) choices[index].tabIndex = -1;
      target.tabIndex = 0;
    }
    target.focus();
  } else if (event.key !== "Enter" && event.key !== " ") hideMenu();
}, true);
window.addEventListener("blur", hideMenu);
