import type { TreeNode } from '../../core/types';
import type { TextEditor } from '../../editor/text-editor';
import { disposeMarkdown, renderMarkdown } from '../markdown/preview';
import { clearPreviewProjection } from '../../annotations/renderers/preview-highlight';
import { visiblePages } from '../markdown/table-pages';
import { renderHtmlPreviewDocument } from '../html-preview/html-preview';

export type PaneMode = 'edit' | 'preview';
export class Pane {
  readonly caption: HTMLElement;
  readonly host: HTMLElement;
  readonly viewport = document.createElement('div');
  readonly root = document.createElement('article');
  readonly title = document.createElement('span');
  readonly node: TreeNode;
  readonly element: HTMLElement;
  readonly editor: TextEditor;
  private readonly buttons = new Map<PaneMode, HTMLButtonElement>();
  private readonly open: (path: string) => Promise<void>;
  private scroll = 0;
  private pages = new Map<number, number>();
  mode: PaneMode = 'edit';

  constructor(node: TreeNode, editor: TextEditor, element: HTMLElement, open: (path:string) => Promise<void>,
              select: (pane:Pane, mode:PaneMode) => void) {
    this.node = node;
    this.editor = editor;
    this.element = element;
    this.open = open;
    this.caption = element.querySelector('.pane-caption')!;
    this.host = element.querySelector('.text-editor-host')!;
    this.caption.replaceChildren(this.title);
    this.viewport.tabIndex = 0;
    this.viewport.className = 'pair-preview hidden';
    this.viewport.setAttribute('aria-label', `${node.name} 预览`);
    this.root.id = element.id + 'Preview';
    this.element.append(this.viewport);
    for (const mode of ['edit','preview'] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = mode === 'edit' ? '编辑' : '预览';
      button.dataset.mode = mode;
      button.setAttribute('aria-label', `${button.textContent} ${node.name}`);
      button.onclick = () => select(this, mode);
      this.buttons.set(mode, button);
      this.caption.append(button);
    }
  }

  get scrollTop() { return this.mode === 'preview' ? this.viewport.scrollTop : this.scroll; }
  focus() { if (this.mode === 'edit') this.editor.focus(); else this.viewport.focus({preventScroll:true}); }

  display(mode: PaneMode, kind: 'markdown' | 'html' | 'text', scroll = this.scrollTop) {
    this.scroll = scroll;
    this.mode = mode;
    for (const [key, button] of this.buttons) button.setAttribute('aria-pressed', String(key === mode));
    this.host.classList.toggle('hidden', mode === 'preview');
    this.viewport.className = mode === 'edit' ? 'pair-preview hidden' : kind === 'html' ? 'pair-preview html-preview-pane' : 'pair-preview markdown-preview-pane';
    disposeMarkdown(this.root);
    if (this.root.childElementCount) this.pages = visiblePages(this.root);
    clearPreviewProjection(this.root);
    this.viewport.replaceChildren();
    this.root.replaceChildren();
    if (mode === 'edit') { this.editor.view.requestMeasure(); return; }
    const source = this.editor.getText();
    if (kind === 'html') {
      const frame = document.createElement('iframe');
      frame.title = this.node.name;
      frame.className = 'html-preview-frame';
      frame.setAttribute('sandbox', '');
      this.viewport.append(frame);
      void renderHtmlPreviewDocument(source).then(doc => {
        if (frame.isConnected) frame.srcdoc = doc;
      }).catch(() => { if (frame.isConnected) this.viewport.textContent = '无法显示 HTML 预览'; });
      return;
    }
    this.viewport.append(this.root);
    this.root.className = kind === 'markdown' ? 'markdown-preview' : 'pair-plain';
    if (kind === 'markdown') {
      renderMarkdown(this.root, source, this.node.path, this.open, this.pages);
    } else this.root.textContent = source;
    this.viewport.scrollTop = this.scroll;
  }

  dispose() {
    disposeMarkdown(this.root);
    this.viewport.remove();
    this.caption.replaceChildren();
    this.host.classList.remove('hidden');
    this.element.classList.remove('selected-pane');
  }
}
