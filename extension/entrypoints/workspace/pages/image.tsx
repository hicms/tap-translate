import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { MoreMenu } from '@astryxdesign/core/MoreMenu';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Spinner } from '@astryxdesign/core/Spinner';
import { StackItem } from '@astryxdesign/core/Stack';
import { VStack } from '@astryxdesign/core/VStack';
import { copyText } from '../../../lib/workspace/clipboard';
import { listEngines } from '../../../lib/workspace/engine';
import { downloadBlob, safeFileName } from '../../../lib/workspace/download';
import type { Region } from '../../../lib/workspace/graphics';
import { baseName, ImageFileError, prepareImageFile } from '../../../lib/workspace/image/file';
import { exportTranslatedBlob } from '../../../lib/workspace/image/render';
import { workspaceStore } from '../../../lib/workspace/store';
import { Glyph } from '../components/glyph';
import { NoEngineBanner } from '../components/no-engine-banner';
import { WorkspaceCard } from '../components/workspace-card';
import { DocOptions } from '../docs/doc-options';
import { useDocOptions, type ChosenOptions } from '../docs/use-doc-options';
import { GraphicList } from '../graphics/graphic-list';
import { ImagePicker } from '../graphics/image-picker';
import { ImageWorkbench, type WorkbenchImage } from '../graphics/image-workbench';
import { useAutosave } from '../graphics/use-autosave';
import { useGraphicRunner, useProgressLabel } from '../graphics/use-graphic-runner';
import { useWorkspaceSettings } from '../settings-context';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

interface Job extends WorkbenchImage {
  name: string;
}

interface Saved {
  projectId: string;
  pageId: string;
}

const MAX_TITLE = 100;

export default function ImagePage() {
  const t = useWorkspaceText();
  const notify = useNotify();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const { id } = useParams();
  const settings = useWorkspaceSettings();
  const options = useDocOptions();
  const runner = useGraphicRunner();
  const { cancel: cancelRun } = runner;
  const progressLabel = useProgressLabel(runner.progress);
  const [job, setJob] = useState<Job | null>(null);
  const [regions, setRegions] = useState<Region[]>([]);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(id));
  const [exporting, setExporting] = useState(false);
  const [listSignal, setListSignal] = useState(0);
  const [askDeleteModel, setAskDeleteModel] = useState(false);
  const dirty = useRef(false);
  const noEngine = listEngines(settings).length === 0;
  const { patch } = options;

  const persist = useCallback(async (job: Job, value: readonly Region[], at: Saved | null, chosen: ChosenOptions): Promise<Saved> => {
    if (at) {
      await workspaceStore.graphics.savePage(at.projectId, at.pageId, { regions: value, status: 'done' });
      return at;
    }
    const project = await workspaceStore.graphics.create({
      title: baseName(job.name).slice(0, MAX_TITLE) || job.name.slice(0, MAX_TITLE), from: chosen.from, to: chosen.to, single: true,
    });
    const page = await workspaceStore.graphics.addPage(project.id, { blob: job.blob, width: job.width, height: job.height });
    await workspaceStore.graphics.savePage(project.id, page.id, { regions: value, status: 'done' });
    return { projectId: project.id, pageId: page.id };
  }, []);

  // A saved image opened from the records or the history.
  useEffect(() => {
    if (!id) return;
    let alive = true;
    (async () => {
      const { project, pages } = await workspaceStore.graphics.get(id);
      const page = pages[0];
      const blob = page ? await workspaceStore.graphics.image(page.id) : null;
      if (!alive) return;
      if (!page || !blob) throw new Error('missing page');
      patch({ from: project.from, to: project.to });
      setJob({ blob, name: project.title, width: page.width, height: page.height });
      setRegions(page.regions);
      setSaved({ projectId: project.id, pageId: page.id });
    })().catch((error: unknown) => {
      if (!alive) return;
      notify.error(errorText(error));
      navigate('/image', { replace: true });
    }).finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [id, patch, notify, errorText, navigate]);

  useAutosave(regions, dirty, async (value) => {
    if (!saved) return;
    try {
      await workspaceStore.graphics.savePage(saved.projectId, saved.pageId, { regions: value, status: 'done' });
    } catch (error) {
      notify.error(errorText(error));
    }
  });

  const choose = useCallback(async (files: File[]) => {
    const file = files[0];
    setProblem(null);
    if (!file) return setProblem(t('imageNotImage'));
    cancelRun();
    try {
      const prepared = await prepareImageFile(file);
      dirty.current = false;
      setJob({ blob: prepared.blob, name: prepared.name, width: prepared.width, height: prepared.height });
      setRegions([]);
      setSaved(null);
    } catch (error) {
      const message = errorText(error);
      if (error instanceof ImageFileError) setProblem(message);
      else notify.error(message);
    }
  }, [t, errorText, notify, cancelRun]);

  const reset = () => {
    cancelRun();
    dirty.current = false;
    setJob(null);
    setRegions([]);
    setSaved(null);
    if (id) navigate('/image', { replace: true });
  };

  const save = async (value: Region[], chosen: ChosenOptions) => {
    if (!job) return;
    try {
      setSaved(await persist(job, value, saved, chosen));
      setListSignal((n) => n + 1);
    } catch (error) {
      notify.error(`${t('imageSaveFailed')} ${errorText(error)}`);
    }
  };

  const start = async () => {
    const chosen = options.chosen();
    if (!job || !chosen) return;
    const found = await runner.readAndTranslate(job.blob, chosen);
    if (!found) return;
    dirty.current = false;
    setRegions(found);
    await save(found, chosen);
  };

  const translateAgain = async (indices?: number[]) => {
    const chosen = options.chosen();
    if (!chosen || regions.length === 0) return;
    const next = await runner.translate(regions, chosen, indices);
    if (!next) return;
    setRegions(next);
    await save(next, chosen);
  };

  const addArea = async (box: { x: number; y: number; w: number; h: number }) => {
    const chosen = options.chosen();
    if (!job || !chosen) return;
    const region = await runner.readArea(job.blob, chosen, box);
    if (!region) return;
    const next = [...regions, region];
    setRegions(next);
    await save(next, chosen);
  };

  const download = async () => {
    if (!job) return;
    setExporting(true);
    try {
      const blob = await exportTranslatedBlob(job.blob, regions);
      downloadBlob(`${safeFileName(baseName(job.name), 'image')}_${options.value.to}.png`, blob);
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setExporting(false);
    }
  };

  const edit = (index: number, change: Partial<Region>) => {
    dirty.current = true;
    setRegions((current) => current.map((region, at) => (at === index ? { ...region, ...change } : region)));
  };
  const remove = (index: number) => {
    dirty.current = true;
    setRegions((current) => current.filter((_, at) => at !== index));
  };

  const hasTranslation = regions.some((region) => region.dst.trim());
  const allText = regions.map((region) => region.dst).filter(Boolean).join('\n\n');

  if (loading) {
    return (
      <WorkspaceCard title={t('imageTitle')}>
        <VStack align="center" padding={8}><Spinner label={t('loading')} /></VStack>
      </WorkspaceCard>
    );
  }

  if (!job) {
    return (
      <>
        {noEngine && <NoEngineBanner />}
        <WorkspaceCard title={t('imageTitle')} tools={<ModelMenu runner={runner} onDelete={() => setAskDeleteModel(true)} />}>
          <VStack gap={0}>
            <ImagePicker onFiles={(files) => void choose(files)} isDisabled={noEngine} problem={problem} />
            <VStack align="center" paddingBlockEnd={4}><DocOptions state={options} /></VStack>
            <Divider />
            <VStack gap={0} paddingInline={4} paddingBlockStart={4}>
              <Heading level={2} weight="semibold">{t('imageRecords')}</Heading>
            </VStack>
            <GraphicList single reloadSignal={listSignal} hidePages emptyText={t('imageRecordsEmpty')} onOpen={(project) => navigate(`/image/${project.id}`)} />
          </VStack>
        </WorkspaceCard>
        <DeleteModelDialog runner={runner} isOpen={askDeleteModel} onClose={() => setAskDeleteModel(false)} />
        {runner.dialog}
      </>
    );
  }

  return (
    <>
      {noEngine && <NoEngineBanner />}
      <WorkspaceCard title={t('imageTitle')} isFixedHeight tools={<ModelMenu runner={runner} onDelete={() => setAskDeleteModel(true)} />}>
        <VStack gap={3} padding={4} height="100%">
          <HStack justify="between" align="center" wrap="wrap" gap={2}>
            <Button label={t('imageChooseAnother')} variant="ghost" size="sm" icon={<Glyph name="arrow-left" />} isDisabled={runner.busy} onClick={reset} />
            <HStack gap={2} align="center">
              <MoreMenu
                label={t('moreActions')}
                size="sm"
                alignment="end"
                items={[
                  { label: t('imageCopyAll'), isDisabled: !allText, onClick: () => void copyText(allText) },
                  { label: t('imageTranslateAgain'), isDisabled: regions.length === 0 || runner.busy || noEngine, onClick: () => void translateAgain() },
                ]}
              />
              {saved && hasTranslation ? (
                <Button label={t('imageDownload')} variant="primary" size="sm" icon={<Glyph name="download" />} isLoading={exporting} isDisabled={runner.busy} onClick={() => void download()} />
              ) : (
                <Button label={t('imageStart')} variant="primary" size="sm" isLoading={runner.busy} isDisabled={noEngine || options.engines.length === 0} onClick={() => void start()} />
              )}
            </HStack>
          </HStack>
          {runner.busy && (
            <HStack gap={3} align="center">
              <StackItem size="fill">
                <ProgressBar
                  label={progressLabel || t('imageStageOcr')}
                  value={runner.progress && runner.progress.total > 0 ? Math.round((runner.progress.done / runner.progress.total) * 100) : 0}
                  isIndeterminate={!runner.progress || runner.progress.total === 0}
                  hasValueLabel={false}
                />
              </StackItem>
              <Button label={t('cancel')} variant="ghost" size="sm" onClick={runner.cancel} />
            </HStack>
          )}
          <HStack justify="center"><DocOptions state={options} /></HStack>
          <StackItem size="fill">
            <ImageWorkbench
              image={job}
              regions={regions}
              busy={runner.busy}
              busyIndices={runner.busyIndices}
              onChange={edit}
              onDelete={remove}
              onRetranslate={(index) => void translateAgain([index])}
              onDraw={(box) => void addArea(box)}
            />
          </StackItem>
        </VStack>
      </WorkspaceCard>
      <DeleteModelDialog runner={runner} isOpen={askDeleteModel} onClose={() => setAskDeleteModel(false)} />
      {runner.dialog}
    </>
  );
}

function ModelMenu({ runner, onDelete }: { runner: ReturnType<typeof useGraphicRunner>; onDelete: () => void }) {
  const t = useWorkspaceText();
  if (!runner.models.installed) return null;
  return <Button label={t('ocrModelDelete')} variant="ghost" size="sm" isDisabled={runner.busy} onClick={onDelete} />;
}

function DeleteModelDialog({ runner, isOpen, onClose }: { runner: ReturnType<typeof useGraphicRunner>; isOpen: boolean; onClose: () => void }) {
  const t = useWorkspaceText();
  const notify = useNotify();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog
      isOpen={isOpen}
      onOpenChange={(open) => !open && !busy && onClose()}
      title={t('ocrModelDeleteTitle')}
      description={t('ocrModelDeleteBody')}
      actionLabel={t('delete')}
      cancelLabel={t('cancel')}
      isActionLoading={busy}
      onAction={async () => {
        setBusy(true);
        try {
          await runner.models.remove();
          notify.info(t('ocrModelDeleted'));
        } catch (error) {
          notify.error(errorText(error));
        } finally {
          setBusy(false);
          onClose();
        }
      }}
    />
  );
}
