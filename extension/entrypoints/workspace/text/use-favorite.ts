import { useState } from 'react';
import { detectLang } from '../../../lib/workspace/languages';
import { workspaceStore } from '../../../lib/workspace/store';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';
import type { TextOutput } from './use-translation';

/** Favorite state of the finished translation shown in the single-model result pane. */
export function useFavorite(output: TextOutput) {
  const text = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const [saved, setSaved] = useState<{ key: string; id: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const result = output.results[0];
  const key = output.phase === 'done' && result?.status === 'done' && result.text
    ? [output.from, output.to, output.src, result.text].join('\u0000')
    : '';
  const isFavorite = Boolean(key) && saved?.key === key;

  const toggle = async () => {
    if (!key || busy || !result) return;
    setBusy(true);
    try {
      if (isFavorite && saved) {
        await workspaceStore.favorites.remove(saved.id);
        setSaved(null);
        notify.info(text('favoriteRemoved'));
      } else {
        const from = output.detected ?? (output.from === 'auto' ? detectLang(output.src) : output.from);
        const favorite = await workspaceStore.favorites.add({ src: output.src, dst: result.text, from, to: output.to });
        setSaved({ key, id: favorite.id });
        notify.info(text('favoriteAdded'));
      }
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return { canFavorite: Boolean(key), isFavorite, busy, toggle };
}
