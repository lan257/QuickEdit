import "./settings.css";
import { version } from "../../package.json";
import { setupUpdates } from "./updates";

const dialog = document.getElementById("settingsOverlay")!;
const body = dialog.querySelector<HTMLElement>(".settings-body")!;
const tabs = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
const themes = dialog.querySelectorAll<HTMLButtonElement>(".theme-option");
setupUpdates(dialog, version);

function activate(tab: HTMLButtonElement): void {
  for (const button of tabs) {
    const selected = tab === button;
    button.tabIndex = selected ? 0 : -1;
    button.setAttribute("aria-selected", String(selected));
    document.getElementById(button.getAttribute("aria-controls")!)!.hidden = !selected;
  }
  body.scrollTop = 0;
  tab.focus();
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener("click", () => activate(tab));
  tab.addEventListener("keydown", event => {
    const targets: Record<string, number> = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0, End: tabs.length - 1,
    };
    if (typeof targets[event.key] !== "number") return;
    event.preventDefault();
    event.stopPropagation();
    activate(tabs[targets[event.key]]);
  });
}

function syncTheme(): void {
  themes.forEach(button => button.setAttribute("aria-pressed", String(button.classList.contains("active"))));
}

// 主题选择器由主窗口同步，等按钮的预览逻辑执行后再读取选中状态。
dialog.querySelector(".theme-options")!.addEventListener("click", syncTheme);
const errorHint = document.createElement("small");
errorHint.id = "settingsErrorHint";
errorHint.setAttribute("role", "alert");
errorHint.style.color = "var(--danger)";
errorHint.style.overflowWrap = "anywhere";
function clearError(): void {
  const field = body.querySelector('[aria-invalid="true"]');
  field?.removeAttribute("aria-invalid");
  field?.removeAttribute("aria-errormessage");
  errorHint.remove();
}
body.addEventListener("input", event => {
  if ((event.target as HTMLElement).hasAttribute("aria-invalid")) clearError();
});

export function resetSettingsView(): void {
  clearError();
  syncTheme();
  body.querySelectorAll("details").forEach(detail => { detail.open = false; });
  body.querySelectorAll("textarea").forEach(field => { field.scrollTop = 0; });
  activate(tabs[0]);
}

export function focusSettingsField(field: HTMLElement, message?: string): void {
  clearError();
  errorHint.textContent = message || (field.id === "textExtensionsInput" ? "请至少填写一个文本后缀。"
    : field.id === "maxTextSizeInput" ? "大小上限必须是大于或等于 1 的整数。" : "请检查运行器的 JSON 数组格式和必填字段。");
  field.before(errorHint);
  field.setAttribute("aria-errormessage", errorHint.id);
  const panel = field.closest('[role="tabpanel"]');
  const tab = tabs.find(button => button.id === panel?.getAttribute("aria-labelledby"));
  if (tab) activate(tab);
  field.setAttribute("aria-invalid", "true");
  field.focus();
  errorHint.scrollIntoView({ block: "center" });
}
