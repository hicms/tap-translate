/**
 * In-page failure marker: a small "!" the user clicks to read the message.
 *
 * Placement depends on the host's box:
 * - Own box (block, flex, grid, table-cell, inline-block…): centered on the top-right
 *   corner of that box, so it does not cover the first line's last characters.
 *   The caller makes the host a containing block (ERR_HOST).
 * - Inline host: no single rectangle (it may wrap across lines), so the mark
 *   trails the last line like a superscript instead of floating at a corner
 *   computed from the first and last line boxes.
 *
 * Styles are inline and !important so they survive page CSS and also apply
 * inside shadow roots, where tap-translate.css does not reach.
 */

import { CLS_ERR } from '../dom-const';

const TIP_HOST_ID = 'tap-translate-error-tip-host';
const SVG_NS = 'http://www.w3.org/2000/svg';
const EDGE = 8;
const GAP = 6;
const RED = '#b91c1c';

const important = (...decls: string[]): string => decls.map((d) => `${d} !important`).join(';');

const BADGE_CORNER = important(
  'all: initial', 'position: absolute', 'top: -8px', 'right: -8px', 'z-index: 2',
  'display: block', 'width: 16px', 'height: 16px', 'cursor: pointer', 'user-select: none',
);
// `all: initial` would reset the font, which sizes the inline box the mark hangs from.
const BADGE_LINE = important(
  'all: initial', 'font: inherit', 'position: relative', 'cursor: pointer', 'user-select: none',
);
const MARK_CORNER = important('display: block', 'width: 16px', 'height: 16px', 'pointer-events: none');
const MARK_LINE = important(
  'position: absolute', 'display: block', 'top: -4px', 'inset-inline-start: 1px',
  'width: 14px', 'height: 14px', 'pointer-events: none',
);
const TIP_HOST = important(
  'all: initial', 'position: fixed', 'inset: 0 auto auto 0', 'width: 0', 'height: 0', 'z-index: 2147483647',
);
const TIP_CSS = `
.tip { position: absolute; left: 0; top: 0; box-sizing: border-box; width: max-content; max-width: min(280px, calc(100vw - ${EDGE * 2}px));
  padding: 8px 10px; border-radius: 6px; border: 1px solid rgba(255,255,255,.14); background: #1f2937; color: #f9fafb;
  font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", sans-serif;
  overflow-wrap: anywhere; box-shadow: 0 4px 14px rgba(0,0,0,.28); }
.detail { margin-top: 2px; font-size: 12px; opacity: .7; }
`;

export interface ErrorBadgeText {
  message: string;
  /** Sanitized technical detail, shown under the message. */
  detail?: string;
  lang: string;
}

export interface ErrorAnchor {
  /** The host has its own box, so the mark sits at its top-right corner. */
  corner: boolean;
  /** The page already made the host a containing block. */
  positioned: boolean;
}

export function errorAnchor(host: HTMLElement): ErrorAnchor {
  let display = 'block';
  let position = 'static';
  try {
    const cs = getComputedStyle(host);
    display = cs.display || display;
    position = cs.position || position;
  } catch {
    /* detached */
  }
  return {
    corner: display !== 'inline' && display !== 'contents',
    positioned: position !== 'static',
  };
}

function shape(tag: 'circle' | 'rect', attrs: Record<string, string>, fill: string): SVGElement {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.setAttribute('style', important(`fill: ${fill}`));
  return el;
}

/** Drawn, not typed: no text node can leak into copied page text or source collection. */
function exclamationMark(corner: boolean): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('style', corner ? MARK_CORNER : MARK_LINE);
  svg.append(
    shape('circle', { cx: '8', cy: '8', r: '8' }, RED),
    shape('rect', { x: '7.1', y: '3.4', width: '1.8', height: '6.2', rx: '.9' }, '#fff'),
    shape('circle', { cx: '8', cy: '12.2', r: '1.1' }, '#fff'),
  );
  return svg;
}

/** Turn an already-mounted companion node into the badge. */
export function paintErrorBadge(node: HTMLElement, corner: boolean, text: ErrorBadgeText): void {
  node.className = CLS_ERR;
  for (const attr of ['dir', 'title', 'data-tap-translate-shell']) node.removeAttribute(attr);
  node.setAttribute('lang', text.lang);
  node.setAttribute('translate', 'no');
  node.setAttribute('role', 'button');
  node.setAttribute('tabindex', '0');
  node.setAttribute('aria-label', text.message);
  node.setAttribute('aria-expanded', 'false');
  node.setAttribute('style', corner ? BADGE_CORNER : BADGE_LINE);
  node.replaceChildren(exclamationMark(corner));

  const toggle = (event: Event): void => {
    // The host may be a link, button, label or summary with its own click behavior.
    event.preventDefault();
    event.stopPropagation();
    if (open?.anchor === node) closeErrorTip();
    else openTip(node, text);
  };
  node.onclick = toggle;
  node.onkeydown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') toggle(event);
  };
  queueClamp(node);
}

const CLIP_INSET = 2;
const CLIPPING = /auto|scroll|hidden|clip|overlay/;
const pendingClamp = new Set<HTMLElement>();
let clampQueued = false;

function queueClamp(badge: HTMLElement): void {
  pendingClamp.add(badge);
  if (clampQueued) return;
  clampQueued = true;
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flushClamp);
  else setTimeout(flushClamp, 16);
}

function parentOf(el: Element): Element | null {
  const root = el.getRootNode();
  return el.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
}

/**
 * A mark that hangs outside its host is cut off by any overflow-clipping ancestor
 * (table wrappers, cards, scroll panes). Slide it back inside the clip, so it stays
 * visible and as close to the corner as the page allows. Reads and writes are
 * separated and batched so many failures cost one layout.
 */
function flushClamp(): void {
  clampQueued = false;
  const badges = [...pendingClamp];
  pendingClamp.clear();
  const clips = new Map<Element, DOMRect | null>();
  const clipOf = (el: Element): DOMRect | null => {
    if (!clips.has(el)) {
      const cs = getComputedStyle(el);
      clips.set(el, CLIPPING.test(`${cs.overflowX} ${cs.overflowY}`) ? el.getBoundingClientRect() : null);
    }
    return clips.get(el)!;
  };
  const shifts: Array<[SVGElement, number, number]> = [];
  for (const badge of badges) {
    const mark = badge.firstElementChild;
    if (!badge.isConnected || !(mark instanceof SVGElement)) continue;
    const m = mark.getBoundingClientRect();
    if (!m.width) continue;
    let left = -Infinity;
    let top = -Infinity;
    let right = Infinity;
    let bottom = Infinity;
    for (let el = parentOf(badge); el && el !== document.documentElement; el = parentOf(el)) {
      const clip = clipOf(el);
      if (!clip) continue;
      left = Math.max(left, clip.left + CLIP_INSET);
      top = Math.max(top, clip.top + CLIP_INSET);
      right = Math.min(right, clip.right - CLIP_INSET);
      bottom = Math.min(bottom, clip.bottom - CLIP_INSET);
    }
    const dx = m.right > right ? right - m.right : m.left < left ? left - m.left : 0;
    const dy = m.bottom > bottom ? bottom - m.bottom : m.top < top ? top - m.top : 0;
    if (dx || dy) shifts.push([mark, dx, dy]);
  }
  for (const [mark, dx, dy] of shifts) {
    mark.style.setProperty('transform', `translate(${dx}px, ${dy}px)`, 'important');
  }
}

interface OpenTip {
  anchor: HTMLElement;
  host: HTMLElement;
  stop: AbortController;
}
let open: OpenTip | null = null;

export function closeErrorTip(): void {
  const current = open;
  open = null;
  if (!current) return;
  current.stop.abort();
  current.host.remove();
  current.anchor.setAttribute('aria-expanded', 'false');
}

/** Close the tip when its badge lives under `host` (retry or restore removes it). */
export function closeErrorTipWithin(host: Element): void {
  const anchor = open?.anchor;
  if (anchor && (host.contains(anchor) || host.shadowRoot?.contains(anchor))) closeErrorTip();
}

function openTip(anchor: HTMLElement, text: ErrorBadgeText): void {
  closeErrorTip();
  // On <html>, like the selection overlay: outside every ancestor's overflow and CSS, and
  // outside the watched <body>, so collection never sees its text.
  const host = document.createElement('div');
  host.id = TIP_HOST_ID;
  host.setAttribute('style', TIP_HOST);
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = TIP_CSS;
  const box = document.createElement('div');
  box.className = 'tip';
  box.setAttribute('role', 'status');
  box.setAttribute('lang', text.lang);
  box.setAttribute('translate', 'no');
  box.textContent = text.message;
  if (text.detail) {
    const detail = document.createElement('div');
    detail.className = 'detail';
    detail.textContent = text.detail;
    box.append(detail);
  }
  shadow.append(style, box);
  document.documentElement.append(host);

  const mark = anchor.firstElementChild ?? anchor;
  const a = mark.getBoundingClientRect();
  const t = box.getBoundingClientRect();
  const left = Math.max(EDGE, Math.min(a.right - t.width, window.innerWidth - t.width - EDGE));
  const below = a.bottom + GAP;
  const top = below + t.height <= window.innerHeight - EDGE
    ? below
    : Math.max(EDGE, a.top - t.height - GAP);
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;

  const stop = new AbortController();
  const opts = { capture: true, signal: stop.signal };
  document.addEventListener('click', (event) => {
    const path = event.composedPath();
    if (!path.includes(anchor) && !path.includes(host)) closeErrorTip();
  }, opts);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeErrorTip();
  }, opts);
  document.addEventListener('scroll', closeErrorTip, opts);
  window.addEventListener('resize', closeErrorTip, { signal: stop.signal });
  anchor.setAttribute('aria-expanded', 'true');
  open = { anchor, host, stop };
}
