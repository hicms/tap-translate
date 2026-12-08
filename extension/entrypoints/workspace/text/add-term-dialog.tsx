import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack } from '@astryxdesign/core/HStack';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import type { Glossary } from '../../../lib/workspace/glossaries';
import { workspaceStore } from '../../../lib/workspace/store';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  glossaries: Glossary[];
  defaultGlossaryId: string;
  initialSource: string;
  onAdded: () => void;
}

/** Adds one source/target term pair to one of the user's own glossaries. */
export function AddTermDialog({ isOpen, onClose, glossaries, defaultGlossaryId, initialSource, onAdded }: Props) {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const [picked, setPicked] = useState('');
  const [source, setSource] = useState('');
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSource(initialSource);
    setTarget('');
    setPicked('');
    // Reseed on open only; a refreshed glossary list must not reset what the user typed.
  }, [isOpen]);

  const glossaryId = [picked, defaultGlossaryId].find((id) => glossaries.some((item) => item.id === id)) ?? glossaries[0]?.id ?? '';

  const submit = async () => {
    if (!source.trim() || !target.trim()) {
      notify.error(t('addTermEmpty'));
      return;
    }
    setBusy(true);
    try {
      await workspaceStore.glossaries.addEntry(glossaryId, { src: source.trim(), dst: target.trim() });
      notify.info(t('addTermAdded'));
      onAdded();
      onClose();
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen={isOpen} onOpenChange={(open) => !open && onClose()} purpose="form" width={440}>
      <DialogHeader title={t('addTermTitle')} onOpenChange={(open) => !open && onClose()} />
      <VStack gap={3} padding={4}>
        {glossaries.length === 0 ? (
          <Text color="secondary">{t('addTermNoGlossary')}</Text>
        ) : (
          <>
            <Selector
              label={t('addTermGlossary')}
              options={glossaries.map((item) => ({ value: item.id, label: item.name }))}
              value={glossaryId}
              onChange={setPicked}
            />
            <TextInput label={t('addTermSource')} value={source} onChange={setSource} hasAutoFocus />
            <TextInput label={t('addTermTarget')} value={target} onChange={setTarget} />
          </>
        )}
        <HStack justify="end" gap={2}>
          <Button label={t('addTermCancel')} variant="ghost" onClick={onClose} />
          {glossaries.length > 0 && <Button label={t('addTermAdd')} variant="primary" isLoading={busy} onClick={submit} />}
        </HStack>
      </VStack>
    </Dialog>
  );
}
