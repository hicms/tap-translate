// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FormDisabled, Input } from '../ui/fields';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
function mount(props: Partial<Parameters<typeof Input>[0]> = {}, locked = false) {
  const container = document.createElement('div');
  document.body.append(container);
  const onChange = vi.fn();
  root = createRoot(container);
  act(() =>
    root.render(
      <FormDisabled value={locked}>
        <Input
          id="apiKey"
          label="API key"
          type="password"
          revealable
          revealLabel="Show API key"
          concealLabel="Hide API key"
          autoComplete="off"
          value="sk-secret"
          onChange={onChange}
          {...props}
        />
      </FormDisabled>,
    ),
  );
  return { container, onChange };
}
function inputOf(container: HTMLElement): HTMLInputElement {
  return container.querySelector('input')!;
}
function revealButton(container: HTMLElement): HTMLButtonElement {
  return container.querySelector('.field-reveal')!;
}
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

describe('secret field reveal', () => {
  it('masks the value and offers an eye button inside the input shell', () => {
    const { container } = mount();
    const button = revealButton(container);
    expect(inputOf(container).type).toBe('password');
    expect(inputOf(container).value).toBe('sk-secret');
    expect(button.getAttribute('aria-label')).toBe('Show API key');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.parentElement?.classList.contains('astryx-text-input')).toBe(true);
    expect(button.querySelectorAll('path')).toHaveLength(2);
  });

  it('reveals the value without changing it or moving focus, then masks it again', () => {
    const { container, onChange } = mount();
    const input = inputOf(container);
    act(() => input.focus());
    act(() => revealButton(container).click());
    expect(inputOf(container).type).toBe('text');
    expect(inputOf(container).value).toBe('sk-secret');
    expect(document.activeElement).toBe(inputOf(container));
    expect(revealButton(container).getAttribute('aria-label')).toBe('Hide API key');
    expect(revealButton(container).getAttribute('aria-pressed')).toBe('true');
    expect(revealButton(container).querySelectorAll('path')).toHaveLength(1);
    expect(onChange).not.toHaveBeenCalled();
    act(() => revealButton(container).click());
    expect(inputOf(container).type).toBe('password');
    expect(revealButton(container).getAttribute('aria-label')).toBe('Show API key');
  });

  it('does nothing while the field is disabled by its form or itself', () => {
    for (const locked of [true, false]) {
      const { container } = mount(locked ? {} : { disabled: true }, locked);
      const button = revealButton(container);
      expect(button.disabled).toBe(true);
      act(() => button.click());
      expect(inputOf(container).type).toBe('password');
      act(() => root.unmount());
      document.body.replaceChildren();
    }
  });

  it('leaves an ordinary input without a reveal button', () => {
    const { container } = mount({ type: 'text', revealable: false, value: 'plain' });
    expect(container.querySelector('.field-reveal')).toBeNull();
    expect(inputOf(container).type).toBe('text');
    expect(container.querySelector('.field')?.classList.contains('field-revealable')).toBe(false);
  });
});
