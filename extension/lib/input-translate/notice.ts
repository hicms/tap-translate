const STYLE = `
:host { all: initial; }
.notice {
  position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; max-width: 320px;
  padding: 8px 12px; border-radius: 8px; color: #fff; background: #b91c1c;
  font: 13px/1.4 system-ui, sans-serif; box-shadow: 0 4px 16px rgba(0, 0, 0, .3);
  pointer-events: none;
}
`;
const ERROR_VISIBLE_MS = 5000;

/** One transient error line per frame, isolated from page styles and from page translation. */
export function createNotice() {
  let host: HTMLElement | null = null;
  let line: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function error(text: string): void {
    clearTimeout(timer);
    if (!host?.isConnected || !line) {
      host = document.createElement('div');
      host.setAttribute('translate', 'no');
      // A closed root keeps the page translator from walking into this text.
      const root = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = STYLE;
      line = document.createElement('div');
      line.className = 'notice';
      line.setAttribute('role', 'alert');
      root.append(style, line);
      document.documentElement.append(host);
    }
    line.textContent = text;
    timer = setTimeout(clear, ERROR_VISIBLE_MS);
  }

  function clear(): void {
    clearTimeout(timer);
    host?.remove();
    host = null;
    line = null;
  }

  return { error, clear };
}
