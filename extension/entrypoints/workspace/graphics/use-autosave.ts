import { useEffect, useRef, type MutableRefObject } from 'react';

const SAVE_DELAY_MS = 900;

/**
 * Saves `value` a moment after it last changed while `dirty.current` is set, and once more when the page is left,
 * so typing in a translation is not written on every key and a quick exit loses nothing.
 */
export function useAutosave<T>(value: T, dirty: MutableRefObject<boolean>, save: (value: T) => Promise<void>): void {
  const latest = useRef({ value, save });
  latest.current = { value, save };

  useEffect(() => {
    if (!dirty.current) return;
    const timer = setTimeout(() => {
      dirty.current = false;
      void latest.current.save(latest.current.value);
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [value, dirty]);

  useEffect(() => () => {
    if (!dirty.current) return;
    dirty.current = false;
    void latest.current.save(latest.current.value);
  }, [dirty]);
}
