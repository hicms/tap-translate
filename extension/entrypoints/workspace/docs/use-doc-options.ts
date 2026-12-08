import { useCallback, useMemo, useState } from 'react';
import { defaultEngineKey, engineKey, engineLabel, listEngines, type EngineChoice } from '../../../lib/workspace/engine';
import { loadTextPrefs } from '../../../lib/workspace/text-prefs';
import { useWorkspaceSettings } from '../settings-context';
import { useTextResources } from '../text/use-resources';

/** The language a translation falls back to when it would otherwise stay in the source language. */
export const otherLanguage = (code: string) => (code === 'zh' ? 'en' : 'zh');

export interface DocOptionValues {
  from: string;
  to: string;
  /** An engine key. */
  engine: string;
  glossaryId: string;
  styleId: string;
}

/** What a document is started with, once the engine key is resolved. */
export interface ChosenOptions {
  from: string;
  to: string;
  engine: EngineChoice & { label: string };
  glossaryId: string;
  styleId: string;
}

/** The choices on the way to starting (or restarting) a document. */
export function useDocOptions(init: Partial<DocOptionValues> = {}) {
  const settings = useWorkspaceSettings();
  const resources = useTextResources();
  const engines = useMemo(() => listEngines(settings), [settings]);
  const [value, setValue] = useState<DocOptionValues>(() => ({
    from: init.from ?? 'auto',
    to: init.to ?? loadTextPrefs(settings.targetLang).to,
    engine: init.engine ?? '',
    glossaryId: init.glossaryId ?? '',
    styleId: init.styleId ?? '',
  }));
  const patch = useCallback((change: Partial<DocOptionValues>) => setValue((current) => {
    const next = { ...current, ...change };
    // Translating a language into itself does nothing, so the other side gives way, as on the text page.
    if (next.from !== 'auto' && next.from === next.to) {
      if (change.from !== undefined) next.to = otherLanguage(next.from);
      else next.from = 'auto';
    }
    return next;
  }), []);

  // An engine that was removed since it was chosen gives way to the default one.
  const engine = engines.some((item) => engineKey(item) === value.engine) ? value.engine : defaultEngineKey(settings, engines);
  // A style or glossary deleted on its own page stops being selected.
  const styleId = resources.loaded && !resources.styles.some((item) => item.id === value.styleId) ? '' : value.styleId;
  const glossaryId = resources.loaded
    && !resources.glossaries.some((item) => item.id === value.glossaryId)
    && !resources.common.some((item) => item.id === value.glossaryId) ? '' : value.glossaryId;

  const chosen = useCallback((): ChosenOptions | null => {
    const choice = engines.find((item) => engineKey(item) === engine);
    if (!choice) return null;
    const providerCount = new Set(engines.map((item) => item.providerId)).size;
    return { from: value.from, to: value.to, engine: { ...choice, label: engineLabel(choice, providerCount) }, glossaryId, styleId };
  }, [engines, engine, value.from, value.to, glossaryId, styleId]);

  return { value: { ...value, engine, glossaryId, styleId }, patch, engines, resources, chosen };
}

export type DocOptionsState = ReturnType<typeof useDocOptions>;
