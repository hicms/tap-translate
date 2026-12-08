import { useEffect, useState } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu, type DropdownMenuOption } from '@astryxdesign/core/DropdownMenu';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Pagination } from '@astryxdesign/core/Pagination';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { isActiveStatus, type DocGroup, type DocRecord } from '../../../lib/workspace/docs';
import { workspaceStore } from '../../../lib/workspace/store';
import { Glyph } from '../components/glyph';
import { useDebounced } from '../components/use-load';
import { usePagedList } from '../components/use-paged-list';
import { LanguagePair, TimeCell } from '../records/record-cells';
import { SearchBox } from '../records/search-box';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';
import { useDocActions } from './doc-actions';
import { DownloadMenu } from './download-menu';
import { RetranslateDialog } from './retranslate-dialog';
import { STATUS_KEY, STATUS_VARIANT } from './status';
import { useDocFailureText } from './use-doc-failure';

type Row = DocRecord & Record<string, unknown>;

const POLL_MS = 1500;

interface Props {
  group: DocGroup;
  /** Changing it reads the list again, for a file that was just started. */
  reloadSignal: number;
  onOpen: (doc: DocRecord) => void;
}

/** The files already started, newest first, with the state each one is in. */
export function DocList({ group, reloadSignal, onOpen }: Props) {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const failureText = useDocFailureText();
  const notify = useNotify();
  const actions = useDocActions();
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query.trim());
  const list = usePagedList((page, pageSize) => workspaceStore.docs.list({ group, q: debounced, page, pageSize }), `${group}\u0000${debounced}\u0000${reloadSignal}`);
  const [deleting, setDeleting] = useState<DocRecord | null>(null);
  const [again, setAgain] = useState<DocRecord | null>(null);
  const [busy, setBusy] = useState(false);

  const hasActive = list.items.some((doc) => isActiveStatus(doc.status));
  const { reload } = list;
  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(reload, POLL_MS);
    return () => window.clearInterval(timer);
  }, [hasActive, reload]);

  const retry = async (doc: DocRecord) => {
    if (await actions.retry(doc)) {
      notify.info(t('docRetried'));
      list.reload();
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      if (await actions.remove(deleting)) {
        notify.info(t('recordDeleted'));
        list.afterRemove();
      }
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  const columns: TableColumn<Row>[] = [
    {
      key: 'title',
      header: t('docColName'),
      width: proportional(3, { minWidth: 200 }),
      renderCell: (doc) => (
        <VStack gap={0.5}>
          <Text weight="medium" maxLines={1}>{doc.title}</Text>
          {doc.status === 'failed' && <Text color="secondary" maxLines={2}>{failureText(doc)}</Text>}
        </VStack>
      ),
    },
    { key: 'languages', header: t('colLanguages'), width: pixel(100), renderCell: (doc) => <LanguagePair from={doc.from} to={doc.to} /> },
    {
      key: 'status',
      header: t('docColStatus'),
      width: pixel(150),
      renderCell: (doc) => (
        <HStack gap={2} align="center">
          <Badge variant={STATUS_VARIANT[doc.status]} label={t(STATUS_KEY[doc.status])} />
          {doc.status !== 'done' && doc.total > 0 && <Text color="secondary">{`${doc.done}/${doc.total}`}</Text>}
        </HStack>
      ),
    },
    { key: 'createdAt', header: t('colTime'), width: pixel(130), renderCell: (doc) => <TimeCell timestamp={doc.createdAt} /> },
    {
      key: 'actions',
      header: t('colActions'),
      width: pixel(140),
      align: 'end',
      renderCell: (doc) => {
        const items: DropdownMenuOption[] = [
          ...(doc.status === 'failed' ? [{ label: t('retry'), onClick: () => void retry(doc) }] : []),
          { label: t('docRetranslate'), onClick: () => setAgain(doc) },
          { label: t('delete'), variant: 'destructive' as const, onClick: () => setDeleting(doc) },
        ];
        return (
          <HStack gap={1} justify="end">
            <IconButton label={t('docOpen')} tooltip={t('docOpen')} variant="ghost" size="sm" icon={<Glyph name="external" />} onClick={() => onOpen(doc)} />
            <DownloadMenu doc={doc} isIconOnly />
            <DropdownMenu
              hasChevron={false}
              alignment="end"
              renderTrigger={(props) => <IconButton {...props} label={t('moreActions')} variant="ghost" size="sm" icon={<Glyph name="more" />} />}
              items={items}
            />
          </HStack>
        );
      },
    },
  ];

  const isFiltering = debounced !== '';
  let body;
  if (list.loading && !list.hasData) {
    body = (
      <VStack align="center" padding={8}>
        <Spinner label={t('loading')} />
      </VStack>
    );
  } else if (list.error && !list.hasData) {
    body = <EmptyState isCompact title={errorText(list.error)} actions={<Button label={t('retry')} onClick={list.reload} />} />;
  } else {
    body = (
      <VStack gap={4}>
        <Table
          idKey="id"
          data={list.items as Row[]}
          columns={columns}
          emptyState={<EmptyState isCompact title={isFiltering ? t('docEmptyFiltered') : t(group === 'subtitle' ? 'subtitleEmpty' : 'docEmpty')} />}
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
        <SearchBox label={t('docSearch')} value={query} onChange={setQuery} />
      </HStack>
      {body}
      {again && <RetranslateDialog doc={again} onClose={() => setAgain(null)} onRestarted={() => { notify.info(t('docRestarted')); list.reload(); }} />}
      <AlertDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => !open && !busy && setDeleting(null)}
        title={t('docDeleteTitle')}
        description={t('docDeleteBody')}
        actionLabel={t('delete')}
        cancelLabel={t('cancel')}
        isActionLoading={busy}
        onAction={confirmDelete}
      />
    </VStack>
  );
}
