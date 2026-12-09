import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/HStack';
import { MoreMenu } from '@astryxdesign/core/MoreMenu';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { StackItem } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { downloadBlob } from '../../../lib/workspace/download';
import { listEngines } from '../../../lib/workspace/engine';
import type { GraphicPage, Region } from '../../../lib/workspace/graphics';
import { addImagePages, archiveFileName, exportPagesZip, pageFileName } from '../../../lib/workspace/image/pages';
import { exportTranslatedBlob } from '../../../lib/workspace/image/render';
import { workspaceStore } from '../../../lib/workspace/store';
import { Glyph } from '../components/glyph';
import { NoEngineBanner } from '../components/no-engine-banner';
import { WorkspaceCard } from '../components/workspace-card';
import { DocOptions } from '../docs/doc-options';
import { useDocOptions } from '../docs/use-doc-options';
import { ImagePicker } from '../graphics/image-picker';
import { ImageWorkbench } from '../graphics/image-workbench';
import { PageStrip } from '../graphics/page-strip';
import { RenameDialog } from '../graphics/rename-dialog';
import { useGraphicProject } from '../graphics/use-graphic-project';
import { useGraphicRunner, useProgressLabel, type PageJob } from '../graphics/use-graphic-runner';
import { useImageDrops } from '../graphics/use-image-drops';
import { useWorkspaceSettings } from '../settings-context';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';
import { PageSkeleton } from '../components/page-skeleton';

const STRIP_WIDTH = 190;
const NO_PAGES: ReadonlySet<string> = new Set();

type Scope = 'pending' | 'failed' | 'all';

const isTyping = (target: EventTarget | null) => {
  const element = target as HTMLElement | null;
  return !!element && (/^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName) || element.isContentEditable);
};

export default function GraphicEditorPage() {
  const { id = '' } = useParams();
  return <Editor key={id} id={id} />;
}

function Editor({ id }: { id: string }) {
  const t = useWorkspaceText();
  const notify = useNotify();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const settings = useWorkspaceSettings();
  const options = useDocOptions();
  const runner = useGraphicRunner();
  const progressLabel = useProgressLabel(runner.progress);
  const store = useGraphicProject(id);
  const { state, pagesRef, editRegions, saveResult, appendPage, removePage, updateProject } = store;
  const [cur, setCur] = useState(0);
  const [image, setImage] = useState<Blob | 'missing' | null>(null);
  const [synced, setSynced] = useState(false);
  const [adding, setAdding] = useState<{ done: number; total: number } | null>(null);
  const [exporting, setExporting] = useState<{ done: number; total: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState<'page' | 'again' | null>(null);
  const noEngine = listEngines(settings).length === 0;
  const { patch } = options;
  const ready = state.phase === 'ready' ? state : null;
  const pages = ready?.pages ?? [];
  const index = Math.max(0, Math.min(cur, pages.length - 1));
  const page: GraphicPage | undefined = pages[index];
  const pageId = page?.id;
  const busy = runner.busy || adding !== null || exporting !== null;
  const projectFrom = ready?.project.from;
  const projectTo = ready?.project.to;

  // The languages chosen for the project are the ones the page starts with, and changing them saves them.
  useEffect(() => {
    if (projectFrom === undefined || projectTo === undefined || synced) return;
    patch({ from: projectFrom, to: projectTo });
    setSynced(true);
  }, [projectFrom, projectTo, synced, patch]);
  const { from: chosenFrom, to: chosenTo } = options.value;
  useEffect(() => {
    if (!synced || projectFrom === undefined || (chosenFrom === projectFrom && chosenTo === projectTo)) return;
    workspaceStore.graphics.setLanguages(id, { from: chosenFrom, to: chosenTo }).then(
      (project) => updateProject({ from: project.from, to: project.to }),
      (error: unknown) => notify.error(errorText(error)),
    );
  }, [synced, chosenFrom, chosenTo, projectFrom, projectTo, id, updateProject, notify, errorText]);

  useEffect(() => {
    setImage(null);
    if (!pageId) return;
    let alive = true;
    workspaceStore.graphics.image(pageId).then(
      (blob) => alive && setImage(blob ?? 'missing'),
      () => alive && setImage('missing'),
    );
    return () => {
      alive = false;
    };
  }, [pageId]);

  useEffect(() => {
    if (state.phase !== 'failed') return;
    notify.error(errorText(state.error));
    navigate('/graphic', { replace: true });
  }, [state, notify, errorText, navigate]);

  const addFiles = useCallback(async (files: File[]) => {
    if (adding) return;
    setAdding({ done: 0, total: files.length });
    try {
      const { problems } = await addImagePages(workspaceStore, id, files, {
        onProgress: (done, total) => setAdding({ done, total }),
        onPage: appendPage,
      });
      if (problems.length > 0) {
        const first = problems[0]!;
        notify.error(t('graphicAddProblems', [`${first.name}: ${errorText(first.error)}${problems.length > 1 ? ` (+${problems.length - 1})` : ''}`]));
      }
    } finally {
      setAdding(null);
    }
  }, [adding, id, appendPage, notify, errorText, t]);
  useImageDrops((files) => void addFiles(files), busy);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTyping(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'ArrowLeft') setCur((value) => Math.max(0, value - 1));
      else if (event.key === 'ArrowRight') setCur((value) => Math.min(pagesRef.current.length - 1, value + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pagesRef]);

  const jobFor = (target: GraphicPage, read: boolean): PageJob => ({
    id: target.id,
    regions: pagesRef.current.find((item) => item.id === target.id)?.regions ?? target.regions,
    read,
    load: () => workspaceStore.graphics.image(target.id),
  });

  // Runs first thing in a click: the engine's permission prompt needs the click's user gesture.
  const run = async (jobs: PageJob[]) => {
    const chosen = options.chosen();
    if (!chosen || jobs.length === 0) return;
    const summary = await runner.pages(jobs, chosen, async (outcome) => {
      const known = pagesRef.current.find((item) => item.id === outcome.id);
      if ('error' in outcome) await saveResult(outcome.id, known?.regions ?? [], 'failed').catch(() => undefined);
      else await saveResult(outcome.id, outcome.regions, 'done');
    });
    if (!summary) return;
    if (summary.empty > 0) notify.info(t('graphicSomeEmpty', [summary.empty]));
    if (summary.failed > 0) notify.info(t('graphicSomeFailed', [summary.failed]));
    else if (!summary.cancelled && jobs.length > 1) notify.info(t('graphicFinished'));
  };

  const translateAll = (scope: Scope) => {
    const targets = pagesRef.current.filter((item) => scope === 'all' || (scope === 'failed' ? item.status === 'failed' : item.status !== 'done'));
    if (targets.length === 0) return notify.info(t(scope === 'failed' ? 'graphicNoFailed' : 'graphicNothingToDo'));
    return run(targets.map((item) => jobFor(item, true)));
  };

  const translateAgain = async (indices?: number[]) => {
    const chosen = options.chosen();
    if (!chosen || !page || page.regions.length === 0) return;
    const next = await runner.translate(page.regions, chosen, indices);
    if (next) editRegions(page.id, () => next);
  };

  const addArea = async (box: { x: number; y: number; w: number; h: number }) => {
    const chosen = options.chosen();
    if (!chosen || !page || !(image instanceof Blob)) return;
    const region = await runner.readArea(image, chosen, box);
    if (region) editRegions(page.id, (regions) => [...regions, region]);
  };

  const title = ready?.project.title ?? '';

  const downloadPage = async () => {
    if (!page || !(image instanceof Blob)) return;
    setExporting({ done: 0, total: 1 });
    try {
      downloadBlob(pageFileName(title, index, pages.length), await exportTranslatedBlob(image, page.regions));
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setExporting(null);
    }
  };

  const downloadAll = async () => {
    setExporting({ done: 0, total: pages.length });
    try {
      const archive = await exportPagesZip(
        title,
        pagesRef.current.map((item) => ({ regions: item.regions, load: () => workspaceStore.graphics.image(item.id) })),
        exportTranslatedBlob,
        (done, total) => setExporting({ done, total }),
      );
      downloadBlob(archiveFileName(title, options.value.to), archive);
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setExporting(null);
    }
  };

  const deletePage = async () => {
    if (!page) return;
    setConfirm(null);
    try {
      await removePage(page.id);
    } catch (error) {
      notify.error(errorText(error));
    }
  };

  const rename = async (next: string): Promise<boolean> => {
    try {
      updateProject({ title: (await workspaceStore.graphics.rename(id, next)).title });
      notify.info(t('renamed'));
      return true;
    } catch (error) {
      notify.error(errorText(error));
      return false;
    }
  };

  const processing = useMemo(() => (runner.batch ? new Set([runner.batch.id]) : NO_PAGES), [runner.batch]);
  const failedCount = pages.filter((item) => item.status === 'failed').length;
  const doneCount = pages.filter((item) => item.status === 'done').length;

  if (!ready) {
    return <WorkspaceCard title={t('graphicTitle')}><VStack align="center" padding={8}><PageSkeleton /></VStack></WorkspaceCard>;
  }

  const batchPage = runner.batch ? pages.findIndex((item) => item.id === runner.batch!.id) + 1 : 0;
  const progress = exporting && exporting.total > 1
    ? { label: t('graphicExporting', [Math.min(exporting.done + 1, exporting.total), exporting.total]), done: exporting.done, total: exporting.total }
    : adding
      ? { label: t('graphicAdding', [Math.min(adding.done + 1, adding.total), adding.total]), done: adding.done, total: adding.total }
      : runner.batch
        ? { label: t('graphicBatchPage', [batchPage, runner.batch.done + 1, runner.batch.total]), done: runner.batch.done, total: runner.batch.total }
        : null;

  let workbench;
  if (!page) {
    workbench = (
      <VStack gap={2} align="center">
        <Text color="secondary">{t('graphicNoPages')}</Text>
        <ImagePicker isMultiple isDisabled={busy} hint={t('graphicDropHint')} label={t('graphicAddImages')} onFiles={(files) => void addFiles(files)} />
      </VStack>
    );
  } else if (image === null) {
    workbench = <VStack align="center" padding={8}><PageSkeleton /></VStack>;
  } else if (image === 'missing') {
    workbench = <EmptyState isCompact title={t('graphicPageImageMissing')} />;
  } else {
    workbench = (
      <ImageWorkbench
        key={page.id}
        image={{ blob: image, width: page.width, height: page.height }}
        regions={page.regions}
        busy={runner.busy}
        busyIndices={runner.busyIndices}
        isSrcEditable
        onChange={(at, change) => editRegions(page.id, (regions) => regions.map((region, k): Region => (k === at ? { ...region, ...change } : region)))}
        onDelete={(at) => editRegions(page.id, (regions) => regions.filter((_, k) => k !== at))}
        onRetranslate={(at) => void translateAgain([at])}
        onDraw={(box) => void addArea(box)}
      />
    );
  }

  return (
    <>
      {noEngine && <NoEngineBanner />}
      <WorkspaceCard
        title={title}
        isFixedHeight
        tools={<Button label={t('graphicBack')} variant="ghost" size="sm" icon={<Glyph name="arrow-left" />} isDisabled={busy} onClick={() => navigate('/graphic')} />}
      >
        <VStack gap={3} padding={4} height="100%">
          <HStack justify="between" align="center" wrap="wrap" gap={2}>
            <HStack gap={2} align="center" wrap="wrap">
              <Badge label={t('graphicProgress', [doneCount, pages.length])} />
              <DocOptions state={options} justify="start" />
            </HStack>
            <HStack gap={2} align="center">
              <Button label={t('graphicTranslateAll')} variant="primary" size="sm" isDisabled={busy || noEngine || pages.length === 0} onClick={() => void translateAll('pending')} />
              <DropdownMenu
                button={{ label: t('graphicDownload'), variant: 'secondary', size: 'sm', isDisabled: busy || !page, isLoading: exporting !== null }}
                alignment="end"
                items={[
                  { label: t('graphicDownloadPage'), isDisabled: !(image instanceof Blob), onClick: () => void downloadPage() },
                  { label: t('graphicDownloadAll'), onClick: () => void downloadAll() },
                ]}
              />
              <MoreMenu
                label={t('moreActions')}
                size="sm"
                alignment="end"
                items={[
                  { label: t('graphicReadPage'), isDisabled: busy || noEngine || !page, onClick: () => page && void run([jobFor(page, true)]) },
                  { label: t('graphicRetranslatePage'), isDisabled: busy || noEngine || !page || page.regions.length === 0, onClick: () => page && void run([jobFor(page, false)]) },
                  ...(failedCount > 0 ? [{ label: t('graphicRetryFailed', [failedCount]), isDisabled: busy || noEngine, onClick: () => void translateAll('failed') }] : []),
                  { label: t('graphicRetranslateAll'), isDisabled: busy || noEngine || pages.length === 0, onClick: () => setConfirm('again') },
                  { type: 'divider' as const },
                  { label: t('rename'), onClick: () => setRenaming(true) },
                  { label: t('graphicDeletePage'), variant: 'destructive' as const, isDisabled: busy || !page, onClick: () => setConfirm('page') },
                ]}
              />
            </HStack>
          </HStack>
          {(progress || (runner.busy && progressLabel)) && (
            <HStack gap={3} align="center">
              <StackItem size="fill">
                <ProgressBar
                  label={progress ? progress.label : progressLabel}
                  value={progress ? progress.done : 0}
                  max={progress ? Math.max(1, progress.total) : 1}
                  isIndeterminate={!progress}
                  hasValueLabel={false}
                />
              </StackItem>
              {runner.busy && <Button label={t('graphicStop')} variant="ghost" size="sm" onClick={runner.cancel} />}
            </HStack>
          )}
          <StackItem size="fill">
            <HStack gap={4} align="stretch" height="100%">
              {page && (
                <VStack width={STRIP_WIDTH}>
                  <PageStrip pages={pages} current={index} processing={processing} onSelect={setCur} onAdd={(files) => void addFiles(files)} isAddDisabled={busy} />
                </VStack>
              )}
              <StackItem size="fill">{workbench}</StackItem>
            </HStack>
          </StackItem>
        </VStack>
      </WorkspaceCard>
      {renaming && <RenameDialog title={title} onSave={rename} onClose={() => setRenaming(false)} />}
      <AlertDialog
        isOpen={confirm === 'page'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t('graphicDeletePageTitle')}
        description={t('graphicDeletePageBody')}
        actionLabel={t('delete')}
        cancelLabel={t('cancel')}
        onAction={() => void deletePage()}
      />
      <AlertDialog
        isOpen={confirm === 'again'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t('graphicRetranslateAllTitle')}
        description={t('graphicRetranslateAllBody')}
        actionLabel={t('graphicRetranslateAll')}
        cancelLabel={t('cancel')}
        onAction={() => {
          setConfirm(null);
          void translateAll('all');
        }}
      />
    </>
  );
}
