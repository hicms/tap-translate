import { useMemo } from 'react';
import type { ParsedDocument } from '../../../lib/workspace/doc-model';
import { cancelDocRun, kickDocQueue } from '../../../lib/workspace/doc-host';
import type { DocRecord } from '../../../lib/workspace/docs';
import { detectLang } from '../../../lib/workspace/languages';
import { workspaceStore } from '../../../lib/workspace/store';
import { useEngineAccess } from '../components/use-engine-access';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import type { ChosenOptions } from './use-doc-options';

/**
 * What a user can do to a document. Each action reports its own failure and answers null (or false) then.
 * Starting work asks for the API host first (see `useEngineAccess`).
 */
export function useDocActions() {
  const errorText = useErrorText();
  const notify = useNotify();

  const withAccess = useEngineAccess();

  return useMemo(() => ({
    start: (parsed: ParsedDocument, sourceName: string, chosen: ChosenOptions) => (
      withAccess(chosen.engine.providerId, chosen.engine.modelId, async () => {
        const doc = await workspaceStore.docs.create({
          title: parsed.title, sourceName, ext: parsed.ext,
          from: chosen.from === 'auto' ? detectLang(parsed.sample) : chosen.from,
          to: chosen.to, providerId: chosen.engine.providerId, modelId: chosen.engine.modelId, model: chosen.engine.label,
          glossaryId: chosen.glossaryId, styleId: chosen.styleId, paragraphs: parsed.paragraphs,
        });
        kickDocQueue();
        return doc;
      })
    ),

    /** Queues a failed document again; what was already translated stays. */
    retry: (doc: DocRecord) => withAccess(doc.providerId, doc.modelId, async () => {
      const queued = await workspaceStore.docs.retry(doc.id);
      kickDocQueue();
      return queued;
    }),

    restart: (doc: DocRecord, chosen: ChosenOptions) => withAccess(chosen.engine.providerId, chosen.engine.modelId, async () => {
      const queued = await workspaceStore.docs.restart(doc.id, {
        to: chosen.to, providerId: chosen.engine.providerId, modelId: chosen.engine.modelId, model: chosen.engine.label,
        glossaryId: chosen.glossaryId, styleId: chosen.styleId,
      });
      cancelDocRun(doc.id);
      kickDocQueue();
      return queued;
    }),

    remove: async (doc: DocRecord): Promise<boolean> => {
      try {
        await workspaceStore.docs.remove(doc.id);
        cancelDocRun(doc.id);
        return true;
      } catch (error) {
        notify.error(errorText(error));
        return false;
      }
    },
  }), [withAccess, notify, errorText]);
}
