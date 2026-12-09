// The workspace remembers whether it fills the page or sits in a smaller panel.

export type WindowMode = 'max' | 'compact';

const STORAGE_KEY = 'tap-translate.workspace.window';

export function loadWindowMode(storage: Pick<Storage, 'getItem'> = localStorage): WindowMode {
  try {
    return storage.getItem(STORAGE_KEY) === 'compact' ? 'compact' : 'max';
  } catch {
    return 'max';
  }
}

export function saveWindowMode(mode: WindowMode, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(STORAGE_KEY, mode);
  } catch {
    // Storage can be unavailable; the choice then lasts only until the page closes.
  }
}
