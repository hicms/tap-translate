import { useState } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Pagination } from '@astryxdesign/core/Pagination';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import type { GraphicSummary } from '../../../lib/workspace/graphics';
import { workspaceStore } from '../../../lib/workspace/store';
import { Glyph } from '../components/glyph';
import { useDebounced } from '../components/use-load';
import { usePagedList } from '../components/use-paged-list';
import { LanguagePair, TimeCell } from '../records/record-cells';
import { SearchBox } from '../records/search-box';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';
import { RenameDialog } from './rename-dialog';

type Row = GraphicSummary & Record<string, unknown>;

interface Props {
  /** Only single images (true), only multi-image projects (false), or both. */
  single?: boolean;
  /** Changing it reads the list again, for a project that was just saved. */
  reloadSignal: number;
  emptyText: string;
  onOpen: (project: GraphicSummary) => void;
  /** Hides the page-count column, which means nothing for single images. */
  hidePages?: boolean;
}

/** The saved image projects, newest first, with open, rename and delete. */
export function GraphicList({ single, reloadSignal, emptyText, onOpen, hidePages }: Props) {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query.trim());
  const list = usePagedList(
    (page, pageSize) => workspaceStore.graphics.list({ single, q: debounced, page, pageSize }),
    `${String(single)}\u0000${debounced}\u0000${reloadSignal}`,
  );
  const [renaming, setRenaming] = useState<GraphicSummary | null>(null);
  const [deleting, setDeleting] = useState<GraphicSummary | null>(null);
  const [busy, setBusy] = useState(false);

  const rename = async (project: GraphicSummary, title: string): Promise<boolean> => {
    try {
      await workspaceStore.graphics.rename(project.id, title);
      notify.info(t('renamed'));
      list.reload();
      return true;
    } catch (error) {
      notify.error(errorText(error));
      return false;
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await workspaceStore.graphics.remove(deleting.id);
      notify.info(t('recordDeleted'));
      list.afterRemove();
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  const columns: TableColumn<Row>[] = [
    {
      key: 'title',
      header: t('graphicColName'),
      width: proportional(3, { minWidth: 200 }),
      renderCell: (project) => <Text weight="medium" maxLines={1}>{project.title}</Text>,
    },
    { key: 'languages', header: t('colLanguages'), width: pixel(100), renderCell: (project) => <LanguagePair from={project.from} to={project.to} /> },
    ...(hidePages ? [] : [{ key: 'pages', header: t('graphicColPages'), width: pixel(80), renderCell: (project: Row) => <Text>{project.pageCount}</Text> }]),
    { key: 'updatedAt', header: t('colTime'), width: pixel(130), renderCell: (project) => <TimeCell timestamp={project.updatedAt} /> },
    {
      key: 'actions',
      header: t('colActions'),
      width: pixel(100),
      align: 'end',
      renderCell: (project) => (
        <HStack gap={1} justify="end">
          <IconButton label={t('graphicOpen')} tooltip={t('graphicOpen')} variant="ghost" size="sm" icon={<Glyph name="external" />} onClick={() => onOpen(project)} />
          <DropdownMenu
            hasChevron={false}
            alignment="end"
            renderTrigger={(props) => <IconButton {...props} label={t('moreActions')} variant="ghost" size="sm" icon={<Glyph name="more" />} />}
            items={[
              { label: t('rename'), onClick: () => setRenaming(project) },
              { label: t('delete'), variant: 'destructive' as const, onClick: () => setDeleting(project) },
            ]}
          />
        </HStack>
      ),
    },
  ];

  let body;
  if (list.loading && !list.hasData) {
    body = <VStack align="center" padding={8}><Spinner label={t('loading')} /></VStack>;
  } else if (list.error && !list.hasData) {
    body = <EmptyState isCompact title={errorText(list.error)} actions={<Button label={t('retry')} onClick={list.reload} />} />;
  } else {
    body = (
      <VStack gap={4}>
        <Table
          idKey="id"
          data={list.items as Row[]}
          columns={columns}
          emptyState={<EmptyState isCompact title={debounced ? t('graphicEmptyFiltered') : emptyText} />}
        />
        {list.total > list.pageSize && (
          <HStack justify="center">
            <Pagination page={list.page} onChange={list.setPage} totalItems={list.total} pageSize={list.pageSize} isDisabled={list.loading} />
          </HStack>
        )}
      </VStack>
    );
  }

  return (
    <VStack gap={4} padding={4}>
      <HStack>
        <SearchBox label={t('graphicSearch')} value={query} onChange={setQuery} />
      </HStack>
      {body}
      {renaming && <RenameDialog title={renaming.title} onSave={(title) => rename(renaming, title)} onClose={() => setRenaming(null)} />}
      <AlertDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => !open && !busy && setDeleting(null)}
        title={t('graphicDeleteTitle')}
        description={t('graphicDeleteBody')}
        actionLabel={t('delete')}
        cancelLabel={t('cancel')}
        isActionLoading={busy}
        onAction={confirmDelete}
      />
    </VStack>
  );
}
