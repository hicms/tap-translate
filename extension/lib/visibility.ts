import { P, VISIBILITY_ATTRIBUTES } from './dom-const';
import { isPageVisibilityTarget } from './dom-guards';

/** Only page-owned, untranslated subtrees can expose new source text. */
export function isVisibilityTarget(target: EventTarget | null): target is Element {
  return target instanceof Element && isPageVisibilityTarget(target);
}

export function isVisibilityMutation(mutation: MutationRecord): boolean {
  if (mutation.type !== 'attributes' || !isVisibilityTarget(mutation.target)) return false;
  const name = mutation.attributeName ?? '';
  // Custom data attributes commonly drive CSS reveal animations. Extension
  // bookkeeping must never schedule another collection pass.
  return VISIBILITY_ATTRIBUTES.includes(name)
    || (name.startsWith('data-') && !name.startsWith(`data-${P}-`));
}
