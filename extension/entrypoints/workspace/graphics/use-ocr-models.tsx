import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack } from '@astryxdesign/core/HStack';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { disposeOcrClient } from '../../../lib/workspace/image/recognize';
import { createCacheModelStorage } from '../../../lib/workspace/ocr/cache-storage';
import { downloadModels, modelsInstalled, ModelError, OCR_MODELS_TOTAL_BYTES, removeModels } from '../../../lib/workspace/ocr/models';
import { useErrorText } from '../use-error-text';
import { useWorkspaceText } from '../use-text';

const MEGABYTE = 1024 * 1024;

export interface OcrModels {
  /** True once the models are on this device; null while that is being checked. */
  installed: boolean | null;
  /** Resolves true when the models are there, asking the user to download them first if they are not. */
  ensure: () => Promise<boolean>;
  remove: () => Promise<void>;
  /** The download dialog; render it once on the page. */
  dialog: ReactNode;
}

/** The text recognition models: they are not part of the extension, so the first image asks before downloading them. */
export function useOcrModels(): OcrModels {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const storage = useMemo(() => createCacheModelStorage(), []);
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<'closed' | 'ask' | 'loading'>('closed');
  const [percent, setPercent] = useState(0);
  const [failure, setFailure] = useState('');
  const waiting = useRef<((ok: boolean) => void) | null>(null);
  const download = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    modelsInstalled(storage).then((ok) => alive && setInstalled(ok), () => alive && setInstalled(false));
    return () => {
      alive = false;
    };
  }, [storage]);

  const settle = useCallback((ok: boolean) => {
    waiting.current?.(ok);
    waiting.current = null;
    setPhase('closed');
    if (ok) setInstalled(true);
  }, []);

  const ensure = useCallback(async () => {
    if (await modelsInstalled(storage).catch(() => false)) {
      setInstalled(true);
      return true;
    }
    setInstalled(false);
    setFailure('');
    setPercent(0);
    setPhase('ask');
    return new Promise<boolean>((resolve) => {
      waiting.current?.(false);
      waiting.current = resolve;
    });
  }, [storage]);

  const start = async () => {
    const controller = new AbortController();
    download.current = controller;
    setFailure('');
    setPhase('loading');
    try {
      await downloadModels(storage, {
        signal: controller.signal,
        onProgress: ({ loaded, total }) => setPercent(Math.floor((loaded / total) * 100)),
      });
      settle(true);
    } catch (error) {
      if (controller.signal.aborted) return;
      setFailure(errorText(error instanceof ModelError ? error : new ModelError('network')));
      setPhase('ask');
    }
  };

  const cancel = () => {
    download.current?.abort();
    settle(false);
  };

  const remove = useCallback(async () => {
    disposeOcrClient();
    await removeModels(storage);
    setInstalled(false);
  }, [storage]);

  const dialog = (
    <Dialog isOpen={phase !== 'closed'} onOpenChange={(open) => !open && cancel()} purpose="form" width={520}>
      <DialogHeader title={t('ocrModelTitle')} onOpenChange={(open) => !open && cancel()} />
      <VStack gap={4} padding={4}>
        <Text color="secondary">{t('ocrModelBody', [Math.round(OCR_MODELS_TOTAL_BYTES / MEGABYTE)])}</Text>
        {failure && <Banner status="error" title={failure} />}
        {phase === 'loading' && <ProgressBar label={t('ocrModelProgress', [percent])} value={percent} hasValueLabel={false} />}
        <HStack justify="end" gap={2}>
          <Button label={t('cancel')} variant="ghost" onClick={cancel} />
          <Button
            label={t(failure ? 'ocrModelRetry' : 'ocrModelDownload')}
            variant="primary"
            isLoading={phase === 'loading'}
            onClick={() => void start()}
          />
        </HStack>
      </VStack>
    </Dialog>
  );

  return { installed, ensure, remove, dialog };
}
