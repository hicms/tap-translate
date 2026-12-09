import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Divider } from '@astryxdesign/core/Divider';
import { Heading } from '@astryxdesign/core/Heading';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { VStack } from '@astryxdesign/core/VStack';
import { listEngines } from '../../../lib/workspace/engine';
import { MAX_GRAPHIC_TITLE } from '../../../lib/workspace/graphics';
import { baseName } from '../../../lib/workspace/image/file';
import { addImagePages, sortByName } from '../../../lib/workspace/image/pages';
import { workspaceStore } from '../../../lib/workspace/store';
import { NoEngineBanner } from '../components/no-engine-banner';
import { WorkspaceCard } from '../components/workspace-card';
import { DocOptions } from '../docs/doc-options';
import { useDocOptions } from '../docs/use-doc-options';
import { GraphicList } from '../graphics/graphic-list';
import { ImagePicker } from '../graphics/image-picker';
import { useWorkspaceSettings } from '../settings-context';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

const MAX_PROBLEMS_SHOWN = 3;

/** Starting an image set from several images, and the sets already saved. */
export default function GraphicPage() {
  const t = useWorkspaceText();
  const notify = useNotify();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const settings = useWorkspaceSettings();
  const options = useDocOptions();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const noEngine = listEngines(settings).length === 0;

  const create = useCallback(async (files: File[]) => {
    if (progress || files.length === 0) return;
    const first = sortByName(files)[0]!;
    setProgress({ done: 0, total: files.length });
    try {
      const project = await workspaceStore.graphics.create({
        title: (baseName(first.name) || first.name).slice(0, MAX_GRAPHIC_TITLE),
        from: options.value.from, to: options.value.to, single: false,
      });
      const { pages, problems } = await addImagePages(workspaceStore, project.id, files, { onProgress: (done, total) => setProgress({ done, total }) });
      if (problems.length > 0) {
        const shown = problems.slice(0, MAX_PROBLEMS_SHOWN).map((problem) => `${problem.name}: ${errorText(problem.error)}`);
        const more = problems.length > MAX_PROBLEMS_SHOWN ? ` (+${problems.length - MAX_PROBLEMS_SHOWN})` : '';
        notify.error(t('graphicAddProblems', [shown.join('; ') + more]));
      }
      if (pages.length === 0) {
        // Nothing to edit: the empty project is not kept.
        await workspaceStore.graphics.remove(project.id);
        return;
      }
      navigate(`/graphic/${project.id}`);
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setProgress(null);
    }
  }, [progress, options.value.from, options.value.to, notify, errorText, navigate, t]);

  return (
    <>
      {noEngine && <NoEngineBanner />}
      <WorkspaceCard title={t('graphicTitle')}>
        <VStack gap={0}>
          <ImagePicker isMultiple isDisabled={progress !== null} label={t('graphicTitle')} hint={t('graphicDropHint')} onFiles={(files) => void create(files)} />
          {progress && (
            <VStack paddingInline={4} paddingBlockEnd={4}>
              <ProgressBar label={t('graphicAdding', [Math.min(progress.done + 1, progress.total), progress.total])} value={progress.done} max={progress.total} hasValueLabel={false} />
            </VStack>
          )}
          <VStack align="center" paddingBlockEnd={4}><DocOptions state={options} /></VStack>
          <Divider />
          <VStack gap={0} paddingInline={4} paddingBlockStart={4}>
            <Heading level={2} weight="semibold">{t('graphicRecords')}</Heading>
          </VStack>
          <GraphicList single={false} reloadSignal={0} emptyText={t('graphicRecordsEmpty')} onOpen={(project) => navigate(`/graphic/${project.id}`)} />
        </VStack>
      </WorkspaceCard>
    </>
  );
}
