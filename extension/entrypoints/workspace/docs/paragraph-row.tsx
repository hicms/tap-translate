import { memo } from 'react';
import { Divider } from '@astryxdesign/core/Divider';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import type { DocParagraph } from '../../../lib/workspace/docs';
import { Glyph } from '../components/glyph';
import { useWorkspaceText } from '../use-text';
import { EditableTranslation, type TextSize } from './editable-translation';
import { MultilineText } from './multiline-text';

export type ViewMode = 'bilingual' | 'translated' | 'source' | 'split';

interface Props {
  paragraph: DocParagraph;
  mode: ViewMode;
  size: TextSize;
  isPending: boolean;
  isCopied: boolean;
  isSpeaking: boolean;
  canSpeak: boolean;
  onSave: (idx: number, value: string) => void;
  onCopy: (idx: number, text: string) => void;
  onSpeak: (idx: number, text: string, side: 'src' | 'dst') => void;
}

export const ParagraphRow = memo(function ParagraphRow({
  paragraph: p, mode, size, isPending, isCopied, isSpeaking, canSpeak, onSave, onCopy, onSpeak,
}: Props) {
  const t = useWorkspaceText();
  const side: 'src' | 'dst' = mode === 'source' ? 'src' : 'dst';
  // A paragraph that is never translated (a code block) reads the same on both sides.
  const actionText = side === 'src' || p.skip ? p.src : p.dst;

  const src = <MultilineText size={size} color={mode === 'bilingual' ? 'secondary' : 'primary'}>{p.src}</MultilineText>;
  const dst = p.skip ? src : <EditableTranslation text={p.dst} size={size} isPending={isPending} onSave={(value) => onSave(p.idx, value)} />;

  let content;
  if (mode === 'bilingual') {
    content = p.skip ? src : (
      <VStack gap={1.5}>
        {src}
        {dst}
      </VStack>
    );
  } else if (mode === 'translated') {
    content = dst;
  } else if (mode === 'source') {
    content = src;
  } else {
    content = (
      <Grid columns={2} gap={6}>
        {src}
        {dst}
      </Grid>
    );
  }

  return (
    <VStack gap={2} paddingBlockStart={4}>
      {p.time && <Text type="supporting" size="xsm">{p.time}</Text>}
      {content}
      {actionText.trim() && (
        <HStack gap={0.5} justify={mode === 'split' ? 'end' : 'start'}>
          <IconButton
            label={t('copy')}
            tooltip={isCopied ? t('copied') : t('copy')}
            variant="ghost"
            size="sm"
            icon={<Glyph name={isCopied ? 'check' : 'copy'} />}
            onClick={() => onCopy(p.idx, actionText)}
          />
          {canSpeak && (
            <IconButton
              label={t('speak')}
              tooltip={isSpeaking ? t('stopSpeaking') : t('speak')}
              variant="ghost"
              size="sm"
              icon={<Glyph name={isSpeaking ? 'mute' : 'volume'} />}
              onClick={() => onSpeak(p.idx, actionText, side)}
            />
          )}
        </HStack>
      )}
      <Divider />
    </VStack>
  );
});
