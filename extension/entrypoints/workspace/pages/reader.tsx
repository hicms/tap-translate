import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { Spinner } from '@astryxdesign/core/Spinner';
import { VStack } from '@astryxdesign/core/VStack';
import { copyText } from '../../../lib/workspace/clipboard';
import { isSubtitleExt } from '../../../lib/workspace/doc-model';
import { isActiveStatus } from '../../../lib/workspace/docs';
import { detectLang } from '../../../lib/workspace/languages';
import { Glyph } from '../components/glyph';
import { WorkspaceCard } from '../components/workspace-card';
import { DownloadMenu } from '../docs/download-menu';
import { ParagraphRow, type ViewMode } from '../docs/paragraph-row';
import { RetranslateDialog } from '../docs/retranslate-dialog';
import { STATUS_KEY, STATUS_VARIANT } from '../docs/status';
import { useDoc } from '../docs/use-doc';
import { useDocActions } from '../docs/doc-actions';
import { useDocFailureText } from '../docs/use-doc-failure';
import { useReaderPrefs } from '../docs/use-reader-prefs';
import { useLanguageLabels } from '../records/record-cells';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';
import { useSpeech } from '../text/use-speech';
import type { WorkspaceKey } from '../../../lib/workspace/messages';

/** Paragraphs shown at a time; the next chunk loads when the end of the list scrolls into view. */
export const CHUNK = 100;
const READER_WIDTH = 1100;
const COPIED_MS = 1500;

const MODE_KEY: Record<ViewMode, WorkspaceKey> = {
  split: 'readerModeSplit',
  bilingual: 'readerModeBilingual',
  translated: 'readerModeTranslated',
  source: 'readerModeSource',
};

export default function ReaderPage() {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const failureText = useDocFailureText();
  const notify = useNotify();
  const navigate = useNavigate();
  const location = useLocation();
  const label = useLanguageLabels();
  const actions = useDocActions();
  const speech = useSpeech<number>();
  const { id = '' } = useParams();
  const { doc, paragraphs, loading, error, reload, editParagraph } = useDoc(id);
  const [prefs, setPrefs] = useReaderPrefs();
  const [shown, setShown] = useState(CHUNK);
  const [copied, setCopied] = useState<number | null>(null);
  const [isRetranslating, setIsRetranslating] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const copiedTimer = useRef<number | undefined>(undefined);

  const hasMore = shown < paragraphs.length;
  const more = useCallback(() => setShown((count) => count + CHUNK), []);
  useEffect(() => {
    const node = end.current;
    if (!node || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && more());
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, more, shown]);
  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);

  const copy = useCallback(async (idx: number, content: string) => {
    if (!(await copyText(content))) return notify.error(t('copyFailed'));
    setCopied(idx);
    window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(null), COPIED_MS);
  }, [notify, t]);

  const save = useCallback((idx: number, value: string) => {
    editParagraph(idx, value).catch((failure: unknown) => notify.error(errorText(failure)));
  }, [editParagraph, notify, errorText]);

  const docFrom = doc?.from;
  const docTo = doc?.to;
  const { speaking, start: startSpeech, stop: stopSpeech } = speech;
  const speak = useCallback((idx: number, content: string, side: 'src' | 'dst') => {
    if (speaking === idx) return stopSpeech();
    startSpeech(idx, content, side === 'dst' ? docTo ?? '' : docFrom && docFrom !== 'auto' ? docFrom : detectLang(content));
  }, [speaking, startSpeech, stopSpeech, docFrom, docTo]);

  const back = <Button label={t('readerBack')} variant="ghost" size="sm" icon={<Glyph name="arrow-left" />} onClick={() => (location.key === 'default' ? navigate(doc && isSubtitleExt(doc.ext) ? '/subtitle' : '/doc') : navigate(-1))} />;

  if (loading) {
    return (
      <WorkspaceCard title={t('loading')}>
        <VStack align="center" padding={8}>
          <Spinner label={t('loading')} />
        </VStack>
      </WorkspaceCard>
    );
  }
  if (!doc) {
    return (
      <WorkspaceCard title={t('readerBack')} tools={back}>
        <EmptyState title={error ? errorText(error) : t('readerNotFound')} actions={error ? <Button label={t('retry')} onClick={() => void reload()} /> : undefined} />
      </WorkspaceCard>
    );
  }

  const isActive = isActiveStatus(doc.status);
  const remove = async () => {
    setBusy(true);
    try {
      if (await actions.remove(doc)) {
        notify.info(t('recordDeleted'));
        navigate(isSubtitleExt(doc.ext) ? '/subtitle' : '/doc', { replace: true });
      }
    } finally {
      setBusy(false);
      setIsDeleting(false);
    }
  };

  const visible = paragraphs.slice(0, shown);
  const tools = (
    <>
      {back}
      <Badge variant={STATUS_VARIANT[doc.status]} label={isActive && doc.total > 0 ? `${t(STATUS_KEY[doc.status])} ${doc.done}/${doc.total}` : t(STATUS_KEY[doc.status])} />
      <SegmentedControl label={t('readerMode')} size="sm" value={prefs.mode} onChange={(mode) => setPrefs({ mode: mode as ViewMode })}>
        {(Object.keys(MODE_KEY) as ViewMode[]).map((mode) => <SegmentedControlItem key={mode} value={mode} label={t(MODE_KEY[mode])} />)}
      </SegmentedControl>
      <Selector
        label={t('readerSize')}
        isLabelHidden
        variant="ghost"
        size="sm"
        startIcon={<Glyph name="text-size" />}
        options={[
          { value: 'sm', label: t('readerSizeSm') },
          { value: 'base', label: t('readerSizeBase') },
          { value: 'lg', label: t('readerSizeLg') },
        ]}
        value={prefs.size}
        onChange={(size) => setPrefs({ size: size as typeof prefs.size })}
      />
      <DownloadMenu doc={doc} />
      <Button label={t('docRetranslate')} variant="ghost" size="sm" onClick={() => setIsRetranslating(true)} />
      <Button label={t('delete')} variant="ghost" size="sm" icon={<Glyph name="trash" />} onClick={() => setIsDeleting(true)} />
    </>
  );

  return (
    <WorkspaceCard title={doc.title} tools={tools}>
      <VStack gap={0} padding={6} maxWidth={READER_WIDTH} style={{ marginInline: 'auto' }}>
        {doc.status === 'failed' && (
          <HStack gap={2} align="center" paddingBlockEnd={2}>
            <Heading level={4} weight="medium">{failureText(doc)}</Heading>
            <Button label={t('retry')} size="sm" variant="secondary" onClick={() => void actions.retry(doc).then((queued) => queued && reload())} />
          </HStack>
        )}
        {prefs.mode === 'split' && (
          <Grid columns={2} gap={6}>
            <Heading level={4} weight="semibold">{t('readerSourceHeading', [label.full(doc.from)])}</Heading>
            <Heading level={4} weight="semibold">{t('readerTargetHeading', [label.full(doc.to)])}</Heading>
          </Grid>
        )}
        {visible.map((paragraph) => (
          <ParagraphRow
            key={paragraph.idx}
            paragraph={paragraph}
            mode={prefs.mode}
            size={prefs.size}
            isPending={isActive && !paragraph.ok}
            isCopied={copied === paragraph.idx}
            isSpeaking={speech.speaking === paragraph.idx}
            canSpeak={speech.supported}
            onSave={save}
            onCopy={copy}
            onSpeak={speak}
          />
        ))}
        {hasMore && (
          <div ref={end}>
            <HStack justify="center" paddingBlockStart={4}>
              <Button label={t('readerLoadMore')} variant="ghost" onClick={more} />
            </HStack>
          </div>
        )}
      </VStack>
      {isRetranslating && <RetranslateDialog doc={doc} onClose={() => setIsRetranslating(false)} onRestarted={() => void reload()} />}
      <AlertDialog
        isOpen={isDeleting}
        onOpenChange={(open) => !open && !busy && setIsDeleting(false)}
        title={t('docDeleteTitle')}
        description={t('docDeleteBody')}
        actionLabel={t('delete')}
        cancelLabel={t('cancel')}
        isActionLoading={busy}
        onAction={remove}
      />
    </WorkspaceCard>
  );
}
