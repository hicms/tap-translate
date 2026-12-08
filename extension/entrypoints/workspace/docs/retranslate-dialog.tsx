import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import type { DocRecord } from '../../../lib/workspace/docs';
import { useWorkspaceText } from '../use-text';
import { DocOptions } from './doc-options';
import { useDocActions } from './doc-actions';
import { useDocOptions } from './use-doc-options';
import { engineKey } from '../../../lib/workspace/engine';

interface Props {
  doc: DocRecord;
  onClose: () => void;
  onRestarted: () => void;
}

/** Translates a document again with other settings; the source language stays what it was. */
export function RetranslateDialog({ doc, onClose, onRestarted }: Props) {
  const t = useWorkspaceText();
  const actions = useDocActions();
  const options = useDocOptions({
    from: doc.from,
    to: doc.to,
    engine: engineKey({ providerId: doc.providerId, modelId: doc.modelId }),
    glossaryId: doc.glossaryId,
    styleId: doc.styleId,
  });
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const chosen = options.chosen();
    if (!chosen) return;
    setBusy(true);
    try {
      if (await actions.restart(doc, chosen)) {
        onRestarted();
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onOpenChange={(open) => !open && !busy && onClose()} purpose="form" width={560}>
      <DialogHeader title={t('docRetranslateTitle')} onOpenChange={(open) => !open && !busy && onClose()} />
      <VStack gap={4} padding={4}>
        <Text color="secondary">{t('docRetranslateBody', [doc.title])}</Text>
        <DocOptions state={options} hideFrom />
        <HStack justify="end" gap={2}>
          <Button label={t('cancel')} variant="ghost" isDisabled={busy} onClick={onClose} />
          <Button label={t('docRetranslateAction')} variant="primary" isLoading={busy} isDisabled={options.engines.length === 0} onClick={submit} />
        </HStack>
      </VStack>
    </Dialog>
  );
}
