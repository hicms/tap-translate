import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Button } from '@astryxdesign/core/Button';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/HStack';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { VStack } from '@astryxdesign/core/VStack';
import type { HistoryItem, HistoryType } from '../../../lib/workspace/history';
import { historyRoute, TEXT_ROUTE } from '../../../lib/workspace/reopen';
import { workspaceStore } from '../../../lib/workspace/store';
import { useDebounced } from '../components/use-load';
import { usePagedList } from '../components/use-paged-list';
import { WorkspaceCard } from '../components/workspace-card';
import { RecordTable, RowActions, useRecordColumns } from '../records/record-table';
import { SearchBox } from '../records/search-box';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

export default function HistoryPage() {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [type, setType] = useState<HistoryType | ''>('');
  const debounced = useDebounced(query.trim());
  const list = usePagedList((page, pageSize) => workspaceStore.history.list({ q: debounced, type, page, pageSize }), `${type}\u0000${debounced}`);
  const [deleting, setDeleting] = useState<HistoryItem | null>(null);
  const [isClearing, setIsClearing] = useState(false);
  const [busy, setBusy] = useState(false);

  const act = async (run: () => Promise<void>, done: string, close: () => void) => {
    setBusy(true);
    try {
      await run();
      notify.info(done);
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setBusy(false);
      close();
    }
  };

  const favorite = async (item: HistoryItem) => {
    try {
      await workspaceStore.favorites.add({ src: item.src, dst: item.dst, from: item.from, to: item.to });
      notify.info(t('favoriteAdded'));
    } catch (error) {
      notify.error(errorText(error));
    }
  };

  const columns = useRecordColumns<HistoryItem>((item) => {
    const route = historyRoute(item);
    return (
      <RowActions
        dst={item.dst}
        onOpen={route ? () => navigate(route) : undefined}
        items={[
          ...(item.type === 'text' ? [{ label: t('addFavorite'), onClick: () => void favorite(item) }] : []),
          { label: t('delete'), variant: 'destructive' as const, onClick: () => setDeleting(item) },
        ]}
      />
    );
  });

  const isFiltering = debounced !== '' || type !== '';
  return (
    <WorkspaceCard
      title={t('historyTitle')}
      tools={<Button label={t('historyClearAll')} variant="ghost" size="sm" isDisabled={list.total === 0 && !isFiltering} onClick={() => setIsClearing(true)} />}
    >
      <VStack gap={4} padding={4}>
        <HStack gap={3} align="center" wrap="wrap">
          <SearchBox label={t('historySearch')} value={query} onChange={setQuery} />
          <SegmentedControl label={t('historyFilterLabel')} size="sm" value={type} onChange={(value) => setType(value as HistoryType | '')}>
            <SegmentedControlItem value="" label={t('historyFilterAll')} />
            <SegmentedControlItem value="text" label={t('historyFilterText')} />
            <SegmentedControlItem value="doc" label={t('historyFilterDoc')} />
            <SegmentedControlItem value="image" label={t('historyFilterImage')} />
            <SegmentedControlItem value="graphic" label={t('historyFilterGraphic')} />
          </SegmentedControl>
        </HStack>
        <RecordTable
          list={list}
          columns={columns}
          empty={
            <EmptyState
              isCompact
              title={isFiltering ? t('historyEmptyFiltered') : t('historyEmpty')}
              actions={isFiltering ? undefined : <Button label={t('goTranslate')} variant="primary" onClick={() => navigate(TEXT_ROUTE)} />}
            />
          }
        />
      </VStack>
      <AlertDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('historyDeleteTitle')}
        description={t('historyDeleteBody')}
        actionLabel={t('delete')}
        cancelLabel={t('cancel')}
        isActionLoading={busy}
        onAction={() => deleting && act(async () => {
          await workspaceStore.history.remove(deleting.id);
          list.afterRemove();
        }, t('recordDeleted'), () => setDeleting(null))}
      />
      <AlertDialog
        isOpen={isClearing}
        onOpenChange={setIsClearing}
        title={t('historyClearTitle')}
        description={t('historyClearBody')}
        actionLabel={t('historyClearAction')}
        cancelLabel={t('cancel')}
        isActionLoading={busy}
        onAction={() => act(async () => {
          await workspaceStore.history.clear();
          list.setPage(1);
          list.reload();
        }, t('historyCleared'), () => setIsClearing(false))}
      />
    </WorkspaceCard>
  );
}
