export interface Choice { title: string; hint: string; detail?: string; indent?: number; run: () => void }

export function pick(title: string, choices: Choice[]) {
  const dialog = document.createElement('dialog');
  dialog.className = 'qe-picker';
  dialog.setAttribute('aria-label', title);
  const header = document.createElement('header');
  header.textContent = title;
  const close = document.createElement('button');
  close.textContent = '关闭';
  close.onclick = () => dialog.close();
  header.append(close);
  const input = document.createElement('input');
  input.type = 'search';
  input.placeholder = '输入关键词筛选，按 Enter 打开';
  const list = document.createElement('section');
  const fill = () => {
    list.replaceChildren();
    const query = input.value.trim().toLowerCase();
    for (const item of choices.filter(c => `${c.title} ${c.detail ?? ''}`.toLowerCase().includes(query)).slice(0, 500)) {
      const button = document.createElement('button');
      button.title = item.detail ?? item.title;
      const hint = document.createElement('small');
      hint.textContent = item.hint;
      const label = document.createElement('span');
      label.textContent = item.title;
      label.style.paddingLeft = `${(item.indent ?? 0) * 16}px`;
      button.append(hint, label);
      button.onclick = () => { dialog.close(); item.run(); };
      list.append(button);
    }
    if (!list.children.length) list.textContent = '没有匹配项';
  };
  dialog.onkeydown = e => {
    if (e.isComposing) return;
    if (e.target === input && e.key === 'Enter') {
      e.preventDefault();
      list.querySelector('button')?.click();
    }
    if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const buttons = [input, ...Array.from(list.querySelectorAll('button'))];
      buttons[(buttons.indexOf(e.target as HTMLInputElement) + (e.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length].focus();
    }
  };
  input.oninput = fill;
  fill(); dialog.append(header, input, list);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal(); input.focus();
}
