/** A text field whose whole content can be read and replaced. */
export interface Editable {
  el: HTMLElement;
  read(): string;
  /** Returns false when the field did not take the new text. */
  write(text: string): boolean;
}

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'email', 'tel']);

function insertText(text: string): boolean {
  try {
    return typeof document.execCommand === 'function' && document.execCommand('insertText', false, text);
  } catch {
    return false;
  }
}

function nativeValueSetter(el: HTMLInputElement | HTMLTextAreaElement): (value: string) => void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  return (value) => (setter ? setter.call(el, value) : void (el.value = value));
}

function valueField(el: HTMLInputElement | HTMLTextAreaElement): Editable {
  const singleLine = el instanceof HTMLInputElement;
  return {
    el,
    read: () => el.value,
    write(text) {
      const before = el.value;
      // A single-line input would silently drop line breaks and fail the check below.
      const next = singleLine ? text.replace(/\s*[\r\n]+\s*/g, ' ') : text;
      el.focus();
      el.select();
      // Going through the editing pipeline keeps undo and framework input handlers working.
      if (insertText(next) && el.value !== before) return true;
      // Frameworks that track value through a prototype setter must see the write via it.
      nativeValueSetter(el)(next);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: next }));
      return el.value !== before || next === before;
    },
  };
}

function editingHost(el: HTMLElement): HTMLElement {
  let host = el;
  while (host.parentElement?.isContentEditable) host = host.parentElement;
  return host;
}

function richField(el: HTMLElement): Editable {
  return {
    el,
    read: () => el.innerText ?? el.textContent ?? '',
    write(text) {
      const before = el.innerText ?? el.textContent ?? '';
      el.focus();
      const selection = el.ownerDocument.getSelection();
      if (!selection) return false;
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
      // Rich editors own their DOM; only their own input pipeline can change it safely.
      return insertText(text) && (el.innerText ?? el.textContent ?? '') !== before;
    },
  };
}

/** The editable under an event target, or null for anything we must not touch. */
export function resolveEditable(target: EventTarget | null): Editable | null {
  if (target instanceof HTMLTextAreaElement) {
    return target.readOnly || target.disabled ? null : valueField(target);
  }
  if (target instanceof HTMLInputElement) {
    return TEXT_INPUT_TYPES.has(target.type) && !target.readOnly && !target.disabled ? valueField(target) : null;
  }
  if (target instanceof HTMLElement && target.isContentEditable) return richField(editingHost(target));
  return null;
}
