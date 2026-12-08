import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { workspaceStore } from '../../../lib/workspace/store';
import { STYLE_NAME_MAX, STYLE_PROMPT_MAX, type StyleItem } from '../../../lib/workspace/styles';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

const EMOJIS = [
  '😀', '😎', '🤓', '😊', '🥰', '🤔', '😂', '🎭', '📚', '📰', '💼', '🎓', '⚖️', '🔬', '💻', '🏛️', '🎮', '🎬', '🎵', '🍜',
  '🌸', '🐉', '⚔️', '🧙', '🚀', '💡', '❤️', '🔥', '🌈', '✨',
];
const DEFAULT_EMOJI = '😀';
const EXAMPLES = ['styleExample1', 'styleExample2', 'styleExample3', 'styleExample4'] as const;

interface Props {
  /** The style being edited; null creates a new one. */
  initial: StyleItem | null;
  onClose: () => void;
  onSaved: (style: StyleItem) => void;
}

export function StyleFormDialog({ initial, onClose, onSaved }: Props) {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const [name, setName] = useState(initial?.name ?? '');
  const [emoji, setEmoji] = useState(initial?.emoji ?? DEFAULT_EMOJI);
  const [prompt, setPrompt] = useState(initial?.prompt ?? '');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const fields = { name: name.trim(), emoji: emoji.trim() || DEFAULT_EMOJI, prompt: prompt.trim() };
    if (!fields.name) return notify.error(t('styleNeedName'));
    if (!fields.prompt) return notify.error(t('styleNeedPrompt'));
    setBusy(true);
    try {
      onSaved(initial ? await workspaceStore.styles.update(initial.id, fields) : await workspaceStore.styles.create(fields));
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onOpenChange={(open) => !open && onClose()} purpose="form" width={560}>
      <DialogHeader title={initial ? t('styleEdit') : t('styleNew')} onOpenChange={(open) => !open && onClose()} />
      <VStack gap={3} padding={4}>
        <TextInput
          label={t('styleName')}
          value={name}
          onChange={(value) => setName(value.slice(0, STYLE_NAME_MAX))}
          placeholder={t('styleNamePlaceholder', [STYLE_NAME_MAX])}
          isRequired
          hasAutoFocus
        />
        <VStack gap={2}>
          <Text weight="medium">{t('styleIcon')}</Text>
          <HStack gap={1} wrap="wrap" role="group" aria-label={t('styleIconChoose')}>
            {EMOJIS.map((item) => (
              <Button key={item} label={item} variant={item === emoji ? 'primary' : 'ghost'} size="sm" onClick={() => setEmoji(item)} />
            ))}
          </HStack>
          <TextInput
            label={t('styleIconCustom')}
            isLabelHidden
            placeholder={t('styleIconCustomPlaceholder')}
            value={emoji}
            onChange={(value) => setEmoji([...value].slice(0, 2).join(''))}
            width={160}
          />
        </VStack>
        <TextArea
          label={t('stylePrompt')}
          value={prompt}
          onChange={setPrompt}
          rows={5}
          maxLength={STYLE_PROMPT_MAX}
          isRequired
          placeholder={t('stylePromptPlaceholder')}
        />
        <HStack gap={1} wrap="wrap">
          {EXAMPLES.map((key) => (
            <Button key={key} label={t(key)} size="sm" variant="ghost" onClick={() => setPrompt(t(key))} />
          ))}
        </HStack>
        <HStack justify="end" gap={2}>
          <Button label={t('cancel')} variant="ghost" onClick={onClose} />
          <Button label={t('save')} variant="primary" isLoading={busy} onClick={submit} />
        </HStack>
      </VStack>
    </Dialog>
  );
}
