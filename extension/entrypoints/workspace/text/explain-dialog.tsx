import { useEffect, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack } from '@astryxdesign/core/HStack';
import { Markdown } from '@astryxdesign/core/Markdown';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { isAbortError } from '../../../lib/errors';
import { explainInWorkspace } from '../../../lib/workspace/client';
import { MAX_EXPLAIN_CHARS } from '../../../lib/workspace/limits';
import { CopyButton } from '../components/copy-button';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  text: string;
  to: string;
  providerId?: string;
  modelId?: string;
}

function excerpt(value: string, max: number): string {
  const flat = value.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

export function ExplainDialog({ isOpen, onClose, text, to, providerId, modelId }: Props) {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const [markdown, setMarkdown] = useState('');
  const [loading, setLoading] = useState(false);
  const trimmed = text.length > MAX_EXPLAIN_CHARS;

  useEffect(() => {
    if (!isOpen || !text) return;
    const controller = new AbortController();
    setMarkdown('');
    setLoading(true);
    explainInWorkspace(
      { text: text.slice(0, MAX_EXPLAIN_CHARS), to, providerId, modelId },
      { signal: controller.signal },
    ).then(
      (result) => {
        setMarkdown(result);
        setLoading(false);
      },
      (error: unknown) => {
        if (isAbortError(error)) return;
        notify.error(errorText(error));
        setLoading(false);
      },
    );
    return () => controller.abort();
  }, [isOpen, text, to, providerId, modelId, notify, errorText]);

  return (
    <Dialog isOpen={isOpen} onOpenChange={(open) => !open && onClose()} width={640}>
      <DialogHeader title={t('explainTitle')} subtitle={excerpt(text, 60)} onOpenChange={(open) => !open && onClose()} />
      <VStack gap={3} padding={4}>
        {trimmed && <Text color="secondary">{t('explainTrimmed', [MAX_EXPLAIN_CHARS])}</Text>}
        {loading && (
          <HStack gap={2} align="center" justify="center" padding={6}>
            <Spinner size="sm" />
            <Text color="secondary">{t('explainLoading')}</Text>
          </HStack>
        )}
        {markdown && <Markdown headingLevelStart={3} density="compact" contentWidth="100%">{markdown}</Markdown>}
        {markdown && (
          <HStack justify="end">
            <CopyButton text={markdown} label={t('explainCopy')} />
          </HStack>
        )}
      </VStack>
    </Dialog>
  );
}
