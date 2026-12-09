import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack } from '@astryxdesign/core/HStack';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { MAX_GRAPHIC_TITLE } from '../../../lib/workspace/graphics';
import { useWorkspaceText } from '../use-text';

interface Props {
  title: string;
  /** Saves the new name; it answers false when it failed and has told the user. */
  onSave: (title: string) => Promise<boolean>;
  onClose: () => void;
}

export function RenameDialog({ title, onSave, onClose }: Props) {
  const t = useWorkspaceText();
  const [value, setValue] = useState(title);
  const [busy, setBusy] = useState(false);
  const clean = value.trim();

  const submit = async () => {
    if (!clean || busy) return;
    setBusy(true);
    try {
      if (await onSave(clean)) onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onOpenChange={(open) => !open && !busy && onClose()} purpose="form" width={440}>
      <DialogHeader title={t('rename')} onOpenChange={(open) => !open && !busy && onClose()} />
      <VStack gap={4} padding={4}>
        <TextInput label={t('renameField')} isLabelHidden value={value} onChange={setValue} onKeyDown={(event) => event.key === 'Enter' && void submit()} />
        <HStack justify="end" gap={2}>
          <Button label={t('cancel')} variant="ghost" isDisabled={busy} onClick={onClose} />
          <Button label={t('save')} variant="primary" isLoading={busy} isDisabled={!clean || clean.length > MAX_GRAPHIC_TITLE} onClick={() => void submit()} />
        </HStack>
      </VStack>
    </Dialog>
  );
}
