import { useCallback, useEffect, useState } from 'react';
import { COMMON_GLOSSARIES, type CommonGlossary, type Glossary } from '../../../lib/workspace/glossaries';
import type { StyleItem } from '../../../lib/workspace/styles';
import { workspaceStore } from '../../../lib/workspace/store';

export interface TextResources {
  loaded: boolean;
  styles: StyleItem[];
  glossaries: Glossary[];
  common: readonly CommonGlossary[];
  reload: () => Promise<void>;
}

/** The styles and glossaries the text page can pick from. */
export function useTextResources(): TextResources {
  const [state, setState] = useState<{ loaded: boolean; styles: StyleItem[]; glossaries: Glossary[] }>({
    loaded: false, styles: [], glossaries: [],
  });
  const reload = useCallback(async () => {
    try {
      const [styles, glossaries] = await Promise.all([workspaceStore.styles.list(), workspaceStore.glossaries.list()]);
      setState({ loaded: true, styles, glossaries });
    } catch {
      // Without stored data the page still translates; the pickers just offer nothing.
      setState((current) => ({ ...current, loaded: true }));
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { ...state, common: COMMON_GLOSSARIES, reload };
}
