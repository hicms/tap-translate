import { useState } from 'react';
import type { TextSize } from './editable-translation';
import type { ViewMode } from './paragraph-row';

const KEY = 'tap-translate.workspace.reader';
const MODES: readonly ViewMode[] = ['split', 'bilingual', 'translated', 'source'];
const SIZES: readonly TextSize[] = ['sm', 'base', 'lg'];

export interface ReaderPrefs {
  mode: ViewMode;
  size: TextSize;
}

function load(): ReaderPrefs {
  const prefs: ReaderPrefs = { mode: 'split', size: 'base' };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<ReaderPrefs> | null;
    if (saved && MODES.includes(saved.mode as ViewMode)) prefs.mode = saved.mode as ViewMode;
    if (saved && SIZES.includes(saved.size as TextSize)) prefs.size = saved.size as TextSize;
  } catch {
    // An unreadable value is the same as none.
  }
  return prefs;
}

/** How the reader looks, remembered between visits. */
export function useReaderPrefs() {
  const [prefs, setPrefs] = useState(load);
  const update = (change: Partial<ReaderPrefs>) => {
    const next = { ...prefs, ...change };
    setPrefs(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Storage may be unavailable; the choice then lasts for this page only.
    }
  };
  return [prefs, update] as const;
}
