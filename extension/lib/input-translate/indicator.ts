/** Logo green, taken from the tile gradient in public/icons/logo.svg. */
const LOGO_COLOR = '#00d32b';
const DOTS = 3;
const DURATION_S = 1.2;
const MAX_WIDTH = 40;
const MIN_WIDTH = 18;

const STYLE = `
:host { all: initial; }
.box {
  position: fixed; z-index: 2147483647; display: flex; gap: 12%; align-items: center;
  pointer-events: none; color: ${LOGO_COLOR};
  transform: translate(-50%, -50%);
}
.dot {
  flex: 1 1 0; aspect-ratio: 1; border-radius: 22%; background: currentColor;
  animation: pulse ${DURATION_S}s ease-in-out infinite;
}
@keyframes pulse {
  0%, 100% { transform: scale(1); opacity: 1; }
  50% { transform: scale(.55); opacity: .3; }
}
@media (prefers-reduced-motion: reduce) {
  .dot { animation: none; opacity: .8; }
}
`;

interface Rect { left: number; top: number; right: number; bottom: number }

function visibleCenter(rect: Rect, viewport: { width: number; height: number }): { x: number; y: number; height: number } | null {
  const left = Math.max(rect.left, 0);
  const right = Math.min(rect.right, viewport.width);
  const top = Math.max(rect.top, 0);
  const bottom = Math.min(rect.bottom, viewport.height);
  if (right <= left || bottom <= top) return null;
  return { x: (left + right) / 2, y: (top + bottom) / 2, height: bottom - top };
}

/** Pulsating dots centred inside the field being translated; isolated from page styles and page translation. */
export function createIndicator() {
  let host: HTMLElement | null = null;
  let box: HTMLElement | null = null;
  let target: HTMLElement | null = null;
  let observer: ResizeObserver | undefined;

  function place(): void {
    if (!host || !box || !target) return;
    if (!target.isConnected) {
      hide();
      return;
    }
    const visible = visibleCenter(target.getBoundingClientRect(), {
      width: document.documentElement.clientWidth,
      height: document.documentElement.clientHeight,
    });
    box.style.visibility = visible ? 'visible' : 'hidden';
    if (!visible) return;
    // Short single-line inputs get smaller dots so the box never outgrows the field.
    box.style.width = `${Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, visible.height * 1.2)))}px`;
    box.style.left = `${visible.x}px`;
    box.style.top = `${visible.y}px`;
  }

  function show(el: HTMLElement): void {
    hide();
    target = el;
    host = document.createElement('div');
    host.setAttribute('translate', 'no');
    // A closed root keeps the page translator from walking into this node.
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    box = document.createElement('div');
    box.className = 'box';
    box.setAttribute('role', 'status');
    for (let index = 0; index < DOTS; index += 1) {
      const dot = document.createElement('div');
      dot.className = 'dot';
      dot.style.animationDelay = `${((index * DURATION_S) / DOTS / 2).toFixed(2)}s`;
      box.append(dot);
    }
    root.append(style, box);
    document.documentElement.append(host);
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(place);
      observer.observe(el);
    }
  }

  function setLabel(label: string): void {
    box?.setAttribute('aria-label', label);
  }

  function hide(): void {
    window.removeEventListener('scroll', place, true);
    window.removeEventListener('resize', place);
    observer?.disconnect();
    observer = undefined;
    host?.remove();
    host = null;
    box = null;
    target = null;
  }

  return { show, setLabel, hide };
}
