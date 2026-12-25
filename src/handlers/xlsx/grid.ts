import { cellAnnotations, firstAnnotationId } from "../../annotations/scope-queries";
import type { HandlerBridge } from "../../core/handler-registry";
import "./grid.css";

export interface GridAddress { sheet: string; cell: string }

export function columnName(column: number): string {
  let label = "";
  for (let value = column + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    label = String.fromCharCode(65 + (value - 1) % 26) + label;
  }
  return label;
}

export function gridButton(label: string, title: string, action: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "grid-button";
  button.textContent = label;
  button.title = title;
  button.setAttribute("aria-label", title);
  button.onclick = action;
  return button;
}

interface GridOptions {
  viewport: HTMLElement;
  input: HTMLInputElement;
  status: HTMLElement;
  bridge: HandlerBridge;
  find(needle: string): GridAddress[];
  locate(address: GridAddress): boolean;
  select(address: GridAddress): void;
  edit(address: GridAddress, text: string): void;
}

function marker(td: HTMLElement): void {
  const count = cellAnnotations(td.dataset.sheet!, td.dataset.cell!).length;
  if (count) td.dataset.noteLabel = count > 1 ? `●${count}` : "●";
  else delete td.dataset.noteLabel;
}

// The caller mounts one grid per active tab. Suspended tabs keep only the model and selection.
export function mountGrid({ viewport, input, status, bridge, find, locate, select, edit }: GridOptions) {
  let needle = "";
  let matches: GridAddress[] = [];
  let index = -1;
  const previous = gridButton("↑", "上一个匹配 (Shift+Enter)", () => step(-1));
  const next = gridButton("↓", "下一个匹配 (Enter)", () => step(1));
  status.after(previous, next);
  status.setAttribute("aria-live", "polite");
  input.value = "";

  function highlight(td: HTMLElement): void {
    const current = matches[index];
    td.classList.toggle("csv-cell-match", !!needle && (td.textContent || "").toLowerCase().includes(needle));
    td.classList.toggle("grid-current", !!current && current.sheet === td.dataset.sheet && current.cell === td.dataset.cell);
  }

  function update(): void {
    previous.disabled = next.disabled = matches.length === 0;
    status.textContent = !needle ? "" : !matches.length ? "无匹配" : `${index + 1} / ${matches.length}`;
    viewport.querySelectorAll<HTMLElement>("td[data-cell]").forEach(highlight);
  }

  function search(): void {
    needle = input.value.toLowerCase();
    matches = needle ? find(needle) : [];
    index = matches.length ? 0 : -1;
    if (matches.length) locate(matches[0]);
    else viewport.querySelector(".grid-located")?.classList.remove("grid-located");
    update();
  }

  function step(direction: 1 | -1): void {
    if (!matches.length) return;
    index = (index + direction + matches.length) % matches.length;
    locate(matches[index]);
    update();
  }

  function keydown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === "F3" || (event.target === input && event.key === "Enter")) {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    } else if (event.target === input && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      input.value = "";
      search();
      input.blur();
    }
  }

  function onCell(event: Event): void {
    const td = (event.target as Element).closest<HTMLElement>("td[data-cell]");
    if (!td) return;
    const address = { sheet: td.dataset.sheet!, cell: td.dataset.cell! };
    if (event.type === "input") {
      const text = td.textContent || "";
      edit(address, text);
      if (needle && td.classList.contains("csv-cell-match") !== text.toLowerCase().includes(needle)) {
        const current = matches[index];
        matches = find(needle);
        const retained = matches.findIndex(hit => hit.cell === current?.cell && hit.sheet === current.sheet);
        index = retained >= 0 ? retained : Math.min(Math.max(0, index), matches.length - 1);
        update();
      }
      return;
    }
    viewport.querySelector(".grid-located")?.classList.remove("grid-located");
    select(address);
    bridge.refreshCursor();
    if (event instanceof MouseEvent && event.type === "click" && td.dataset.noteLabel) {
      const rect = td.getBoundingClientRect();
      if (event.clientX >= rect.right - 22 && event.clientY <= rect.top + 18) {
        const id = firstAnnotationId(cellAnnotations(address.sheet, address.cell));
        if (id) bridge.revealAnnotation(id);
      }
    }
  }

  const events = ["focusin", "contextmenu", "click", "input"];
  for (const event of events) viewport.addEventListener(event, onCell);
  viewport.addEventListener("keydown", keydown);
  input.addEventListener("keydown", keydown);
  input.addEventListener("input", search);
  update();

  return {
    cell(sheet: string, address: string, text: string): HTMLTableCellElement {
      const td = document.createElement("td");
      td.contentEditable = "true";
      td.spellcheck = false;
      td.dataset.sheet = sheet;
      td.dataset.cell = address;
      td.dataset.cellContent = "";
      td.textContent = text;
      marker(td);
      if (needle) highlight(td);
      return td;
    },
    reveal(cell: string): boolean {
      const td = viewport.querySelector<HTMLElement>(`td[data-cell="${cell}"]`);
      if (!td) return false;
      viewport.querySelector(".grid-located")?.classList.remove("grid-located");
      td.classList.add("grid-located");
      td.scrollIntoView({ block: "center", inline: "center" });
      bridge.refreshCursor();
      return true;
    },
    refreshMarkers(): void {
      viewport.querySelectorAll<HTMLElement>("td[data-cell]").forEach(marker);
    },
    focusSearch(): boolean {
      input.focus();
      input.select();
      return true;
    },
    unmount(): void {
      for (const event of events) viewport.removeEventListener(event, onCell);
      viewport.removeEventListener("keydown", keydown);
      input.removeEventListener("keydown", keydown);
      input.removeEventListener("input", search);
      previous.remove();
      next.remove();
      input.value = status.textContent = "";
      viewport.replaceChildren();
    },
  };
}
