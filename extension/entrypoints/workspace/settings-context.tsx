import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getSettings } from '../../lib/settings/storage';
import type { Settings } from '../../lib/types';

const SettingsContext = createContext<Settings | null>(null);

/**
 * The settings this tab started with, refreshed when the tab regains focus, so providers
 * added or removed on the options page show up without reloading the workspace.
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
  return <SettingsContext value={settings}>{children}</SettingsContext>;
}

export function useWorkspaceSettings(): Settings {
  const settings = useContext(SettingsContext);
  if (!settings) throw new Error('useWorkspaceSettings needs a WorkspaceSettingsProvider');
  return settings;
}
