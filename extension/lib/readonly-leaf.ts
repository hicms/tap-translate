import { DONE } from './dom-const';

/** Notion's DOMLock owns the whole editor, including read-only leaf wrappers. */
export const READONLY_LEAF = '[data-content-editable-leaf="true"][contenteditable="false"]';
export const READONLY_HOST = 'data-tap-translate-readonly';

/** One editor leaf or its dedicated wrapper; never hide unrelated controls. */
export function readonlyLeaf(host: Element): HTMLElement | null {
  if (host instanceof HTMLElement && host.matches(READONLY_LEAF)) return host;
  const leaves = host.querySelectorAll<HTMLElement>(`:scope > ${READONLY_LEAF}`);
  return leaves.length === 1 ? leaves[0] : null;
}

/** Shadow writes are isolated from the editor's light-DOM MutationObserver. */
export function readonlySurface(host: HTMLElement, create = false): HTMLElement | null {
  const existing = host.shadowRoot?.querySelector<HTMLElement>(`[${READONLY_HOST}]`);
  if (existing) return existing;
  if (!create || host.shadowRoot || host.tagName !== 'DIV') return null;
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `[${READONLY_HOST}="bilingual"] > slot::slotted(*) { max-width:100%; box-sizing:border-box; }`;
  const surface = document.createElement('div');
  surface.setAttribute(READONLY_HOST, 'pending');
  surface.style.cssText = 'display:contents;width:100%;min-width:0;box-sizing:border-box';
  surface.appendChild(document.createElement('slot'));
  root.append(style, surface);
  return surface;
}

export function underReadonlyDone(el: Element | null): boolean {
  for (let node = el; node; node = node.parentElement) {
    if (node.shadowRoot?.querySelector(`[${READONLY_HOST}][${DONE}]`)) return true;
  }
  return false;
}

export function restoreReadonly(host: HTMLElement): boolean {
  const surface = readonlySurface(host);
  if (!surface) return false;
  surface.replaceChildren(document.createElement('slot'));
  surface.style.display = 'contents';
  surface.setAttribute(READONLY_HOST, 'pending');
  surface.removeAttribute(DONE);
  return true;
}

export function restoreReadonlyDom(): void {
  for (const leaf of document.querySelectorAll(READONLY_LEAF)) {
    if (leaf instanceof HTMLElement) restoreReadonly(leaf);
    if (leaf.parentElement) restoreReadonly(leaf.parentElement);
  }
}
