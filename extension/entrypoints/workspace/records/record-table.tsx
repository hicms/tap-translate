import type { ReactNode } from 'react';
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
import { copyText } from '../../../lib/workspace/clipboard';
import { excerpt } from '../../../lib/workspace/format';
import { Glyph } from '../components/glyph';
import type { PagedList } from '../components/use-paged-list';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';
import { LanguagePair, TimeCell } from './record-cells';

type Row<T> = T & Record<string, unknown>;

export interface RecordFields {
  id: string;
  src: string;
  dst: string;
  from: string;
  to: string;
  createdAt: number;
}

/** Table rows must be string-keyed records; the stored record interfaces fit structurally. */
const asRows = <T extends object>(items: T[]) => items as Row<T>[];

interface TableProps<T extends RecordFields> {
  list: PagedList<T>;
  columns: TableColumn<Row<T>>[];
  empty: ReactNode;
}

export function RecordTable<T extends RecordFields>({ list, columns, empty }: TableProps<T>) {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  if (list.loading && !list.hasData) {
    return (
      <VStack align="center" padding={8}>
        <Spinner label={t('loading')} />
      </VStack>
    );
  }
  if (list.error && !list.hasData) {
    return <EmptyState isCompact title={errorText(list.error)} actions={<Button label={t('retry')} onClick={list.reload} />} />;
  }
  return (
    <VStack gap={4}>
      <Table idKey="id" data={asRows(list.items)} columns={columns} emptyState={empty} />
      {list.total > list.pageSize && (
        <HStack justify="center">
          <Pagination page={list.page} onChange={list.setPage} totalItems={list.total} pageSize={list.pageSize} isDisabled={list.loading} />
        </HStack>
      )}
    </VStack>
  );
}

interface RowActionsProps {
  dst: string;
  /** Leaves out the open button for records that have no page to open in. */
  onOpen?: () => void;
  items: DropdownMenuOption[];
}

export function RowActions({ dst, onOpen, items }: RowActionsProps) {
  const t = useWorkspaceText();
  const notify = useNotify();
  const copy = async () => {
    if (await copyText(dst)) notify.info(t('copied'));
    else notify.error(t('copyFailed'));
  };
  return (
    <HStack gap={1} justify="end">
      {onOpen && <IconButton label={t('reopen')} tooltip={t('reopen')} variant="ghost" size="sm" icon={<Glyph name="external" />} onClick={onOpen} />}
      <DropdownMenu
        hasChevron={false}
        alignment="end"
        renderTrigger={(props) => <IconButton {...props} label={t('moreActions')} variant="ghost" size="sm" icon={<Glyph name="more" />} />}
        items={[{ label: t('copyTranslation'), onClick: copy }, ...items]}
      />
    </HStack>
  );
}

/** The columns history and favorites share: content, languages, time and the row actions. */
export function useRecordColumns<T extends RecordFields>(actions: (item: Row<T>) => ReactNode): TableColumn<Row<T>>[] {
  const t = useWorkspaceText();
  return [
    {
      key: 'summary',
      header: t('colContent'),
      width: proportional(3, { minWidth: 200 }),
      renderCell: (record) => (
        <VStack gap={0.5}>
          <Text weight="medium" maxLines={1}>{excerpt(record.src)}</Text>
          {record.dst && <Text color="secondary" maxLines={1}>{excerpt(record.dst)}</Text>}
        </VStack>
      ),
    },
    { key: 'languages', header: t('colLanguages'), width: pixel(100), renderCell: (record) => <LanguagePair from={record.from} to={record.to} /> },
    { key: 'createdAt', header: t('colTime'), width: pixel(130), renderCell: (record) => <TimeCell timestamp={record.createdAt} /> },
    { key: 'actions', header: t('colActions'), width: pixel(96), align: 'end', renderCell: actions },
  ];
}
