import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Button } from '@astryxdesign/core/Button';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/HStack';
import { VStack } from '@astryxdesign/core/VStack';
import type { Favorite } from '../../../lib/workspace/history';
import { textRoute, TEXT_ROUTE } from '../../../lib/workspace/reopen';
import { workspaceStore } from '../../../lib/workspace/store';
import { useDebounced } from '../components/use-load';
import { usePagedList } from '../components/use-paged-list';
import { WorkspaceCard } from '../components/workspace-card';
import { RecordTable, RowActions, useRecordColumns } from '../records/record-table';
import { SearchBox } from '../records/search-box';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

export default function FavoritesPage() {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query.trim());
  const list = usePagedList((page, pageSize) => workspaceStore.favorites.list({ q: debounced, page, pageSize }), debounced);
  const [removing, setRemoving] = useState<Favorite | null>(null);
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await workspaceStore.favorites.remove(removing.id);
      notify.info(t('favoriteRemoved'));
      list.afterRemove();
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  };

  const columns = useRecordColumns<Favorite>((item) => (
    <RowActions
      dst={item.dst}
      onOpen={() => navigate(textRoute(item))}
      items={[{ label: t('unfavorite'), variant: 'destructive', onClick: () => setRemoving(item) }]}
    />
  ));

  return (
    <WorkspaceCard title={t('favoritesTitle')}>
      <VStack gap={4} padding={4}>
        <HStack>
          <SearchBox label={t('favoritesSearch')} value={query} onChange={setQuery} />
        </HStack>
        <RecordTable
          list={list}
          columns={columns}
          empty={
            <EmptyState
              isCompact
              title={debounced ? t('favoritesEmptyFiltered') : t('favoritesEmpty')}
              actions={debounced ? undefined : <Button label={t('goTranslate')} variant="primary" onClick={() => navigate(TEXT_ROUTE)} />}
            />
          }
        />
      </VStack>
      <AlertDialog
        isOpen={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t('unfavoriteTitle')}
        description={t('unfavoriteBody')}
        actionLabel={t('delete')}
        cancelLabel={t('keep')}
        isActionLoading={busy}
        onAction={remove}
      />
    </WorkspaceCard>
  );
}
