// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveEditable } from '../lib/input-translate/editable';

function markEditable(el: HTMLElement): void {
  Object.defineProperty(el, 'isContentEditable', { value: true, configurable: true });
}

function stubExecCommand(apply: (text: string) => void, result = true) {
  const exec = vi.fn((_command: string, _ui: boolean, text?: string) => {
    apply(text ?? '');
    return result;
  });
  (document as unknown as { execCommand: typeof exec }).execCommand = exec;
  return exec;
}

afterEach(() => {
  delete (document as unknown as { execCommand?: unknown }).execCommand;
  document.body.replaceChildren();
});

describe('resolveEditable', () => {
  it.each([
    ['password input', '<input type="password">'],
    ['number input', '<input type="number">'],
    ['checkbox', '<input type="checkbox">'],
    ['read-only textarea', '<textarea readonly></textarea>'],
    ['disabled input', '<input disabled>'],
    ['plain element', '<div></div>'],
  ])('rejects a %s', (_name, html) => {
    document.body.innerHTML = html;
    expect(resolveEditable(document.body.firstElementChild)).toBeNull();
  });

  it.each(['text', 'search', 'url', 'email', 'tel'])('accepts a %s input', (type) => {
    document.body.innerHTML = `<input type="${type}">`;
    expect(resolveEditable(document.body.firstElementChild)?.el).toBe(document.body.firstElementChild);
  });

  it('returns null without a target', () => {
    expect(resolveEditable(null)).toBeNull();
  });
});

describe('value fields', () => {
  it('replaces a textarea through the editing pipeline and selects everything first', () => {
    document.body.innerHTML = '<textarea>hello</textarea>';
    const area = document.querySelector('textarea')!;
    let selected = '';
    const exec = stubExecCommand((text) => {
      selected = area.value.slice(area.selectionStart, area.selectionEnd);
      area.value = text;
    });
    const editable = resolveEditable(area)!;
    expect(editable.write('你好')).toBe(true);
    expect(exec).toHaveBeenCalledWith('insertText', false, '你好');
    expect(selected).toBe('hello');
    expect(editable.read()).toBe('你好');
  });

  it('falls back to the native setter and fires input when the pipeline is unavailable', () => {
    document.body.innerHTML = '<textarea>hello</textarea>';
    const area = document.querySelector('textarea')!;
    const onInput = vi.fn();
    area.addEventListener('input', onInput);
    expect(resolveEditable(area)!.write('hola')).toBe(true);
    expect(area.value).toBe('hola');
    expect(onInput).toHaveBeenCalledTimes(1);
  });

  it('falls back when the pipeline reports success without changing the value', () => {
    document.body.innerHTML = '<textarea>hello</textarea>';
    const area = document.querySelector('textarea')!;
    stubExecCommand(() => undefined);
    expect(resolveEditable(area)!.write('hola')).toBe(true);
    expect(area.value).toBe('hola');
  });

  it('keeps single-line inputs on one line', () => {
    document.body.innerHTML = '<input type="text" value="a">';
    const input = document.querySelector('input')!;
    expect(resolveEditable(input)!.write('one\n  two')).toBe(true);
    expect(input.value).toBe('one two');
  });
});

describe('rich fields', () => {
  it('selects the whole editing host and inserts through the editor pipeline', () => {
    document.body.innerHTML = '<div id="host"><p id="inner">hello <b>world</b></p></div>';
    const host = document.getElementById('host')!;
    const inner = document.getElementById('inner')!;
    markEditable(host);
    markEditable(inner);
    let selected = '';
    stubExecCommand((text) => {
      selected = document.getSelection()!.toString();
      host.textContent = text;
    });
    const editable = resolveEditable(inner)!;
    expect(editable.el).toBe(host);
    expect(editable.write('你好')).toBe(true);
    expect(selected).toBe('hello world');
    expect(editable.read()).toBe('你好');
  });

  it('reports failure when the editor does not accept the insertion', () => {
    document.body.innerHTML = '<div id="host">hello</div>';
    const host = document.getElementById('host')!;
    markEditable(host);
    expect(resolveEditable(host)!.write('hola')).toBe(false);
    stubExecCommand(() => undefined, false);
    expect(resolveEditable(host)!.write('hola')).toBe(false);
    expect(host.textContent).toBe('hello');
  });
});
