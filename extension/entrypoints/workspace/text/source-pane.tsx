import { useRef, type ReactNode, type RefObject } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { CopyButton } from '../components/copy-button';
import { Glyph } from '../components/glyph';
import { Pane } from '../components/pane';
import { useFillRows } from '../components/use-fill-rows';
import { useWorkspaceText } from '../use-text';

interface Props {
  /** Language pickers shown on the left of the pane header. */
  languageBar: ReactNode;
  text: string;
  onText: (value: string) => void;
  maxLength: number;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  isSpeaking: boolean;
  isSpeechSupported: boolean;
  onSpeak: () => void;
  onPaste: () => void;
  onClear: () => void;
}

export function SourcePane({
  languageBar, text, onText, maxLength, inputRef, isSpeaking, isSpeechSupported, onSpeak, onPaste, onClear,
}: Props) {
  const t = useWorkspaceText();
  const contentRef = useRef<HTMLElement>(null);
  const rows = useFillRows(contentRef, inputRef, 3);
  return (
    <Pane
      contentRef={contentRef}
      isContentScrollable={false}
      header={
        <>
          <HStack gap={1} align="center">{languageBar}</HStack>
          {text && <IconButton label={t('clear')} tooltip={t('clear')} variant="ghost" size="sm" icon={<Glyph name="close" />} onClick={onClear} />}
        </>
      }
      footer={
        <>
          <HStack gap={1} align="center">
            {!text && <Button label={t('paste')} variant="secondary" icon={<Glyph name="paste" size={24} />} onClick={onPaste} />}
            {text && (
              <>
                <Button
                  label={isSpeaking ? t('stopSpeaking') : t('speak')}
                  tooltip={isSpeechSupported ? undefined : t('speechUnsupported')}
                  variant="ghost"
                  size="sm"
                  isDisabled={!isSpeechSupported}
                  icon={<Glyph name={isSpeaking ? 'mute' : 'volume'} />}
                  onClick={onSpeak}
                />
                <CopyButton text={text} caption={t('copy')} />
              </>
            )}
          </HStack>
          <Text type="supporting">{text.length.toLocaleString()}/{maxLength.toLocaleString()}</Text>
        </>
      }
    >
      <TextArea
        ref={inputRef}
        label={t('sourceText')}
        isLabelHidden
        placeholder={t('sourcePlaceholder')}
        size="lg"
        rows={rows}
        value={text}
        onChange={onText}
        htmlMaxLength={maxLength}
        hasAutoFocus
        hasSpellCheck={false}
      />
    </Pane>
  );
}
