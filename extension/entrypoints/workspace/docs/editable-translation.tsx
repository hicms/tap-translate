import { useState, type KeyboardEvent } from 'react';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Text } from '@astryxdesign/core/Text';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { VStack } from '@astryxdesign/core/VStack';
import { useWorkspaceText } from '../use-text';
import { MultilineText } from './multiline-text';
import { ParagraphEditor } from './paragraph-editor';

export type TextSize = 'sm' | 'base' | 'lg';

interface Props {
  text: string;
  size?: TextSize;
  /** Not translated yet while the document is still being worked on. */
  isPending?: boolean;
  rows?: number;
  onSave: (value: string) => void;
}

/** A translation shown as text that turns into an editor when clicked. */
export function EditableTranslation({ text, size = 'base', isPending, rows = 3, onSave }: Props) {
  const t = useWorkspaceText();
  const [editing, setEditing] = useState(false);
  const hasText = text.trim().length > 0;

  if (editing) return <ParagraphEditor initial={text} rows={rows} onSave={onSave} onClose={() => setEditing(false)} />;

  if (!hasText && isPending) {
    return (
      <VStack gap={1}>
        <Skeleton height={16} />
        <Text type="supporting" size="xsm">{t('readerTranslating')}</Text>
      </VStack>
    );
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setEditing(true);
    }
  };

  return (
    <Tooltip content={t('readerEditHint')} placement="below">
      <VStack align="start" role="button" tabIndex={0} aria-label={t('readerEditTranslation')} onClick={() => setEditing(true)} onKeyDown={onKeyDown}>
        {hasText ? <MultilineText size={size}>{text}</MultilineText> : <Text size={size} color="placeholder">{t('readerAddTranslation')}</Text>}
      </VStack>
    </Tooltip>
  );
}
