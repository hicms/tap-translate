import { DONE, EDITABLE, OURS_SEL, P } from './dom-const';

/** Only page-owned, untranslated subtrees can expose new source text. */
export function isVisibilityTarget(target: EventTarget | null): target is Element {
  return target instanceof Element && target.isConnected
    && !target.closest(`${OURS_SEL}, ${EDITABLE}, [${DONE}]`);
}

export function isVisibilityMutation(mutation: MutationRecord): boolean {
  if (mutation.type !== 'attributes' || !isVisibilityTarget(mutation.target)) return false;
  const name = mutation.attributeName ?? '';
  // Custom data attributes commonly drive CSS reveal animations. Extension
  // bookkeeping must never schedule another collection pass.
  return ['class', 'style', 'hidden', 'open', 'aria-hidden'].includes(name)
    || (name.startsWith('data-') && !name.startsWith(`data-${P}-`));
}
