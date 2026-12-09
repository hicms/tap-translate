import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getSettings } from '../../lib/settings/storage';
import type { Settings } from '../../lib/types';

interface SettingsState {
  settings: Settings;
  /** Hands over settings that were just saved, so the whole workspace shows them without waiting for a refocus. */
  publish: (settings: Settings) => void;
}

const SettingsContext = createContext<SettingsState | null>(null);

/**
 * The settings this tab started with, replaced when the settings page saves and refreshed when the tab regains
 * focus, so changes made elsewhere, for example by sync, show up without reloading the workspace.
 */
export function WorkspaceSettingsProvider({ initial, children }: { initial: Settings; children: ReactNode }) {
  const [settings, setSettings] = useState(initial);
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.storage) return;
    const refresh = () => {
      getSettings().then(setSettings, () => undefined);
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  return <SettingsContext value={{ settings, publish: setSettings }}>{children}</SettingsContext>;
}

function useSettingsState(): SettingsState {
  const state = useContext(SettingsContext);
  if (!state) throw new Error('the workspace settings hooks need a WorkspaceSettingsProvider');
  return state;
}

export function useWorkspaceSettings(): Settings {
  return useSettingsState().settings;
}

export function usePublishWorkspaceSettings(): SettingsState['publish'] {
  return useSettingsState().publish;
}
