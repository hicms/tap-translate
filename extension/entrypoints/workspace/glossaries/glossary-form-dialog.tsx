import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack } from '@astryxdesign/core/HStack';
import { Selector } from '@astryxdesign/core/Selector';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { GLOSSARY_NAME_MAX, type Glossary } from '../../../lib/workspace/glossaries';
import { workspaceStore } from '../../../lib/workspace/store';
import { useLanguageOptions } from '../text/language-select';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

interface Props {
  /** The glossary being edited; null creates a new one. */
  initial: Glossary | null;
  onClose: () => void;
  onSaved: (glossary: Glossary) => void;
}

export function GlossaryFormDialog({ initial, onClose, onSaved }: Props) {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const languages = useLanguageOptions();
  const [name, setName] = useState(initial?.name ?? '');
  const [from, setFrom] = useState(initial?.from ?? 'zh');
  const [to, setTo] = useState(initial?.to ?? 'en');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const fields = { name: name.trim(), from, to, description: description.trim() };
    if (!fields.name) return notify.error(t('glossaryNeedName'));
    if (from === to) return notify.error(t('glossarySameLanguage'));
    setBusy(true);
    try {
      onSaved(initial ? await workspaceStore.glossaries.update(initial.id, fields) : await workspaceStore.glossaries.create(fields));
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onOpenChange={(open) => !open && onClose()} purpose="form" width={480}>
      <DialogHeader title={initial ? t('glossaryEdit') : t('glossaryNew')} onOpenChange={(open) => !open && onClose()} />
      <VStack gap={3} padding={4}>
        <TextInput
          label={t('glossaryName')}
          value={name}
          onChange={(value) => setName(value.slice(0, GLOSSARY_NAME_MAX))}
          hasAutoFocus
          placeholder={t('glossaryNamePlaceholder')}
          isRequired
        />
        <HStack gap={3}>
          <Selector label={t('sourceLanguage')} options={languages} value={from} onChange={setFrom} hasSearch width="50%" />
          <Selector label={t('targetLanguage')} options={languages} value={to} onChange={setTo} hasSearch width="50%" />
        </HStack>
        <TextArea label={t('glossaryDescriptionField')} isOptional value={description} onChange={setDescription} rows={3} maxLength={200} />
        <HStack justify="end" gap={2}>
          <Button label={t('cancel')} variant="ghost" onClick={onClose} />
          <Button label={initial ? t('save') : t('create')} variant="primary" isLoading={busy} onClick={submit} />
        </HStack>
      </VStack>
    </Dialog>
  );
}
