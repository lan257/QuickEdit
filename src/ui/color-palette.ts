import type { MenuItem } from "../core/types";
import "./color-palette.css";

export const colors = {
  red: { label: "红色", hex: "#e34b4b" },
  orange: { label: "橙色", hex: "#ed8928" },
  green: { label: "绿色", hex: "#24a36b" },
  blue: { label: "蓝色", hex: "#3982e9" },
  purple: { label: "紫色", hex: "#8956d9" },
  pink: { label: "粉色", hex: "#e2549b" },
} as const;

export type ColorKey = keyof typeof colors;

export function colorMenuItem(initial: ColorKey[], onChange: (selected: ReadonlySet<ColorKey>, added?: ColorKey) => void): MenuItem {
  const label = "颜色分组";
  return {
    label,
    render() {
      const selected = new Set(initial);
      const group = document.createElement("div");
      group.className = "color-palette";
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", label);
      const heading = document.createElement("div");
      heading.className = "color-palette-heading";
      const hint = document.createElement("span");
      const current = () => selected.size ? `已选 ${selected.size} 色` : "可多选";
      hint.textContent = current();
      heading.append(label, hint);
      group.append(heading);

      const keys = Object.keys(colors) as ColorKey[];
      for (const key of [...keys, undefined]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "color-swatch";
        button.dataset.color = key ?? "clear";
        button.title = key ? colors[key].label : "清除全部颜色";
        button.setAttribute("aria-label", button.title);
        if (key) button.setAttribute("aria-pressed", String(selected.has(key)));
        button.tabIndex = key === (initial[0] ?? keys[0]) ? 0 : -1;
        if (key) button.style.setProperty("--swatch", colors[key].hex);
        button.onmouseenter = button.onfocus = () => { hint.textContent = button.title; };
        button.onmouseleave = button.onblur = () => { hint.textContent = current(); };
        button.onclick = () => {
          if (!key) selected.clear();
          else if (selected.has(key)) selected.delete(key);
          else selected.add(key);
          for (const swatch of group.querySelectorAll<HTMLElement>("[aria-pressed]")) {
            swatch.setAttribute("aria-pressed", String(selected.has(swatch.dataset.color as ColorKey)));
          }
          hint.textContent = current();
          onChange(selected, key && selected.has(key) ? key : undefined);
        };
        group.append(button);
      }
      return group;
    },
  };
}
