import { useState, type KeyboardEvent } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { VStack } from '@astryxdesign/core/VStack';
import { MAX_RECORD_TEXT } from '../../../lib/workspace/history';
import { useWorkspaceText } from '../use-text';

interface Props {
  initial: string;
  rows?: number;
  onSave: (value: string) => void;
  onClose: () => void;
}

export function ParagraphEditor({ initial, rows = 3, onSave, onClose }: Props) {
  const t = useWorkspaceText();
  const [value, setValue] = useState(initial);

  const save = () => {
    if (value !== initial) onSave(value);
    onClose();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      save();
    }
  };

  return (
    <VStack gap={2} onKeyDown={onKeyDown}>
      <TextArea label={t('readerEditTranslation')} isLabelHidden value={value} onChange={(next) => setValue(next.slice(0, MAX_RECORD_TEXT))} rows={rows} hasAutoFocus />
      <HStack gap={2} align="center">
        <Button label={t('save')} size="sm" variant="primary" onClick={save} />
        <Button label={t('cancel')} size="sm" variant="ghost" onClick={onClose} />
        <Text type="supporting" size="xsm">{t('readerEditKeys')}</Text>
      </HStack>
    </VStack>
  );
}
