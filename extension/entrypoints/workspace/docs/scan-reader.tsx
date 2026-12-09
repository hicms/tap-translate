import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/HStack';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { MAX_PDF_PAGES, type ParsedDocument } from '../../../lib/workspace/doc-model';
import { documentFromScan } from '../../../lib/workspace/doc-parse';
import { isAbortError } from '../../../lib/errors';
import { Glyph } from '../components/glyph';
import { useOcrModels } from '../graphics/use-ocr-models';
import { useWorkspaceText } from '../use-text';

interface Props {
  fileName: string;
  bytes: Uint8Array;
  /** The language of the pages; "auto" reads Chinese, Japanese and Latin scripts together. */
  from: string;
  onDone: (parsed: ParsedDocument) => void;
  onCancel: () => void;
  /** Turns what went wrong into a sentence, and the page shows it where it shows file problems. */
  onFailed: (error: unknown) => void;
}

/** A PDF without a text layer: offers to read its pages with text recognition on this device, and does it. */
export function ScanReader({ fileName, bytes, from, onDone, onCancel, onFailed }: Props) {
  const t = useWorkspaceText();
  const models = useOcrModels();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [running, setRunning] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const start = async () => {
    setRunning(true);
    const current = new AbortController();
    controller.current = current;
    try {
      if (!(await models.ensure())) return;
      const { readScannedPdf } = await import('../../../lib/workspace/doc-pdf-scan');
      const paragraphs = await readScannedPdf(bytes, {
        from, signal: current.signal, onProgress: (done, total) => setProgress({ done, total }),
      });
      onDone(documentFromScan(fileName, paragraphs));
    } catch (error) {
      if (!current.signal.aborted && !isAbortError(error)) onFailed(error);
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  return (
    <VStack gap={4} align="center" padding={6}>
      <VStack gap={1} align="center">
        <Text weight="semibold" maxLines={1}>{fileName}</Text>
        <Text color="secondary">{t('docScanBody', [MAX_PDF_PAGES])}</Text>
      </VStack>
      {running && (
        <VStack width={320}>
          <ProgressBar
            label={progress ? t('docScanProgress', [Math.min(progress.done + 1, progress.total), progress.total]) : t('docParsing')}
            value={progress?.done ?? 0}
            max={Math.max(1, progress?.total ?? 1)}
            isIndeterminate={!progress}
            hasValueLabel={false}
          />
        </VStack>
      )}
      <HStack gap={2}>
        <Button label={running ? t('cancel') : t('docChooseAnother')} variant="ghost" icon={running ? undefined : <Glyph name="arrow-left" />} onClick={running ? () => controller.current?.abort() : onCancel} />
        {!running && <Button label={t('docScanStart')} variant="primary" onClick={() => void start()} />}
      </HStack>
      {models.dialog}
    </VStack>
  );
}
