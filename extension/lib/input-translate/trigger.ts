export interface SpacePress {
  key: string;
  /** DOMHighResTimeStamp of the keydown. */
  time: number;
  target: EventTarget;
  repeat?: boolean;
  composing?: boolean;
  modified?: boolean;
}

const REQUIRED_PRESSES = 3;
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph']);

/** Counts consecutive Space presses on one field; any other input starts over. */
export function createSpaceTrigger() {
  let count = 0;
  let lastTime = 0;
  let lastTarget: EventTarget | null = null;

  function reset(): void {
    count = 0;
    lastTarget = null;
  }

  /** Returns true on the press that completes the sequence. */
  function press(event: SpacePress, intervalMs: number): boolean {
    if (MODIFIER_KEYS.has(event.key)) return false;
    // Holding the key or composing with an IME is never a deliberate triple press.
    if (event.key !== ' ' || event.repeat || event.composing || event.modified) {
      reset();
      return false;
    }
    const continues = count > 0 && event.target === lastTarget && event.time - lastTime <= intervalMs;
    count = continues ? count + 1 : 1;
    lastTime = event.time;
    lastTarget = event.target;
    if (count < REQUIRED_PRESSES) return false;
    reset();
    return true;
  }

  return { press, reset };
}
