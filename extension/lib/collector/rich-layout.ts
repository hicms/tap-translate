import type { RichTagLayout } from '../types';
import { HAS_RICH_TAG } from '../rich-tags';

const collapse = (text: string): string => text.replace(/\s+/gu, ' ');

type Span = [first: number, last: number];

/**
 * Describe the slot text nodes of `root` as one tagged paragraph. An element
 * gets a tag pair only when it groups different slots than its parent; two
 * slots with no element boundary between them get a `<tN/>` separator so the
 * translation can still be split back into the same slots.
 */
export function buildTagLayout(root: Element, nodes: Text[]): RichTagLayout | undefined {
  if (nodes.length < 2 || nodes.some(node => HAS_RICH_TAG.test(node.nodeValue ?? ''))) return undefined;

  const chains = nodes.map(node => elementsBetween(node, root));
  const spans = new Map<Element, Span>();
  chains.forEach((chain, i) => {
    for (const el of chain) {
      const span = spans.get(el);
      if (span) span[1] = i;
      else spans.set(el, [i, i]);
    }
  });
  const whole: Span = [0, nodes.length - 1];

  const ids = new Map<Element, number>();
  const open: Element[] = [];
  const markers: string[] = [];
  const gaps: boolean[] = [];
  let text = '';
  let pending = false;
  let nextId = 0;
  const emit = (tag: string): void => {
    markers.push(tag);
    gaps.push(pending);
    pending = false;
    text += tag;
  };

  nodes.forEach((node, i) => {
    let prev = whole;
    const wanted = chains[i]!.filter(el => {
      const span = spans.get(el)!;
      const changed = span[0] !== prev[0] || span[1] !== prev[1];
      prev = span;
      return changed;
    });
    let shared = 0;
    while (shared < open.length && shared < wanted.length && open[shared] === wanted[shared]) shared++;
    let marked = false;
    while (open.length > shared) {
      emit(`</t${ids.get(open.pop()!)}>`);
      marked = true;
    }
    for (const el of wanted.slice(shared)) {
      ids.set(el, ++nextId);
      open.push(el);
      emit(`<t${nextId}>`);
      marked = true;
    }
    if (i > 0 && !marked) emit(`<t${++nextId}/>`);
    text += collapse(node.nodeValue ?? '');
    pending = true;
  });
  while (open.length) emit(`</t${ids.get(open.pop()!)}>`);
  gaps.push(pending);

  return { text: collapse(text).trim(), markers, gaps };
}

function elementsBetween(node: Text, root: Element): Element[] {
  const chain: Element[] = [];
  for (let el = node.parentElement; el && el !== root; el = el.parentElement) chain.unshift(el);
  return chain;
}
