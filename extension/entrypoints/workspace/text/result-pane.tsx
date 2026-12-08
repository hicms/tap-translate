import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/HStack';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { MAX_COMPARE_ENGINES } from '../../../lib/workspace/text-prefs';
import { CopyButton } from '../components/copy-button';
import { Glyph } from '../components/glyph';
import { Pane } from '../components/pane';
import { PlainText } from '../components/plain-text';
import { useFillRows } from '../components/use-fill-rows';
import { useErrorText } from '../use-error-text';
import { useWorkspaceText } from '../use-text';
import { CompareResults } from './compare-results';
import type { useFavorite } from './use-favorite';
import type { TextOutput } from './use-translation';

interface Props {
  header: ReactNode;
  output: TextOutput;
  isCompare: boolean;
  isSpeaking: boolean;
  isSpeechSupported: boolean;
  onSpeak: () => void;
  onStopSpeak: () => void;
  favorite: ReturnType<typeof useFavorite>;
  onEdit: (value: string) => void;
  /** The adjust mode is owned by the page so the toolbar can toggle it. */
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  canExplain: boolean;
  onExplain: () => void;
}

export function ResultPane({
  header, output, isCompare, isSpeaking, isSpeechSupported, onSpeak, onStopSpeak, favorite, onEdit, editing, onEditingChange,
  canExplain, onExplain,
}: Props) {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const [editValue, setEditValue] = useState('');
  const editRef = useRef<HTMLTextAreaElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  const editRows = useFillRows(contentRef, editRef, 6, editing);
  const result = output.results[0];
  const busy = output.phase === 'running';
  const hasText = !isCompare && Boolean(result?.text);
  const canEdit = hasText && !busy;

  useEffect(() => {
    if (!canEdit) onEditingChange(false);
  }, [canEdit, onEditingChange]);

  useEffect(() => {
    if (!editing) return;
    onStopSpeak();
    setEditValue(result?.text ?? '');
    // Only entering edit mode seeds the field; text streamed later must not overwrite typing.
  }, [editing]);

  let footer: ReactNode;
  if (editing) {
    footer = (
      <>
        <Text color="secondary">{t('textAdjust')}</Text>
        <HStack gap={2}>
          <Button label={t('adjustCancel')} variant="ghost" size="sm" onClick={() => onEditingChange(false)} />
          <Button label={t('adjustSave')} variant="secondary" size="sm" onClick={() => { onEdit(editValue); onEditingChange(false); }} />
        </HStack>
      </>
    );
  } else if (!isCompare && (hasText || canExplain)) {
    footer = (
      <>
        <HStack gap={1} align="center">
          <Button
            label={isSpeaking ? t('stopSpeaking') : t('speak')}
            tooltip={isSpeechSupported ? undefined : t('speechUnsupported')}
            variant="ghost"
            size="sm"
            isDisabled={!isSpeechSupported || !hasText || busy}
            icon={<Glyph name={isSpeaking ? 'mute' : 'volume'} />}
            onClick={onSpeak}
          />
          <CopyButton text={result?.text ?? ''} caption={t('copy')} />
          <Button
            label={favorite.isFavorite ? t('favorited') : t('favorite')}
            variant="ghost"
            size="sm"
            isLoading={favorite.busy}
            isDisabled={!favorite.canFavorite}
            icon={<Glyph name={favorite.isFavorite ? 'star-fill' : 'star'} />}
            onClick={favorite.toggle}
          />
          {output.edited && <Badge label={t('edited')} variant="info" />}
        </HStack>
        <Button label={t('explain')} variant="ghost" size="sm" icon={<Glyph name="sparkle" />} isDisabled={!canExplain} onClick={onExplain} />
      </>
    );
  }

  let body: ReactNode;
  if (isCompare) {
    body = output.results.length > 0
      ? <CompareResults results={output.results} />
      : <Text type="large" weight="normal" color="placeholder">{t('comparePlaceholder', [MAX_COMPARE_ENGINES])}</Text>;
  } else if (editing) {
    body = <TextArea label={t('adjustLabel')} isLabelHidden ref={editRef} size="lg" rows={editRows} value={editValue} onChange={setEditValue} hasAutoFocus />;
  } else if (result?.status === 'error') {
    body = <Text color="secondary">{errorText(result.error)}</Text>;
  } else if (hasText) {
    body = <PlainText text={result!.text} type="large" />;
  } else if (!busy) {
    body = <Text type="large" weight="normal" color="placeholder">{t('resultPlaceholder')}</Text>;
  }

  return (
    <Pane header={header} footer={footer} contentRef={contentRef}>
      {body}
      {busy && !isCompare && <Spinner size="sm" />}
    </Pane>
  );
}
