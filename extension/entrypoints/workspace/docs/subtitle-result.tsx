import { useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/HStack';
import { Pagination } from '@astryxdesign/core/Pagination';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { isActiveStatus, type DocParagraph } from '../../../lib/workspace/docs';
import { Glyph } from '../components/glyph';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';
import { useDocActions } from './doc-actions';
import { DownloadMenu } from './download-menu';
import { EditableTranslation } from './editable-translation';
import { MultilineText } from './multiline-text';
import { STATUS_KEY, STATUS_VARIANT } from './status';
import { useDoc } from './use-doc';
import { useDocFailureText } from './use-doc-failure';

export const CUE_PAGE = 50;

type Row = DocParagraph & Record<string, unknown>;

/** One subtitle file as a table of cues, filling in while it is translated. */
export function SubtitleResult({ id, onBack }: { id: string; onBack: () => void }) {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const failureText = useDocFailureText();
  const notify = useNotify();
  const actions = useDocActions();
  const { doc, paragraphs, loading, error, reload, editParagraph } = useDoc(id);
  const [page, setPage] = useState(1);

  const save = (idx: number, value: string) => {
    editParagraph(idx, value).catch((failure: unknown) => notify.error(errorText(failure)));
  };

  const back = <Button label={t('subtitleBack')} variant="ghost" size="sm" icon={<Glyph name="arrow-left" />} onClick={onBack} />;

  if (loading) {
    return (
      <VStack align="center" padding={8}>
        <Spinner label={t('loading')} />
      </VStack>
    );
  }
  if (!doc) {
    return (
      <VStack gap={4} padding={4} align="start">
        {back}
        <EmptyState isCompact title={error ? errorText(error) : t('readerNotFound')} actions={error ? <Button label={t('retry')} onClick={() => void reload()} /> : undefined} />
      </VStack>
    );
  }

  const columns: TableColumn<Row>[] = [
    { key: 'idx', header: t('subtitleColIndex'), width: pixel(56), renderCell: (row) => <Text color="secondary">{row.idx + 1}</Text> },
    { key: 'time', header: t('subtitleColTime'), width: pixel(210), renderCell: (row) => <Text color="secondary">{row.time ?? ''}</Text> },
    { key: 'src', header: t('subtitleColSource'), width: proportional(1, { minWidth: 160 }), renderCell: (row) => <MultilineText size="sm">{row.src}</MultilineText> },
    {
      key: 'dst',
      header: t('subtitleColTarget'),
      width: proportional(1, { minWidth: 160 }),
      renderCell: (row) => (
        <EditableTranslation text={row.dst} size="sm" rows={2} isPending={isActiveStatus(doc.status) && !row.ok} onSave={(value) => save(row.idx, value)} />
      ),
    },
  ];

  const shown = paragraphs.slice((page - 1) * CUE_PAGE, page * CUE_PAGE) as Row[];
  return (
    <VStack gap={4} padding={4}>
      <HStack justify="between" align="center" wrap="wrap" gap={2}>
        <HStack gap={2} align="center">
          {back}
          <Text weight="semibold" maxLines={1}>{doc.title}</Text>
          <Badge variant={STATUS_VARIANT[doc.status]} label={t(STATUS_KEY[doc.status])} />
        </HStack>
        <DownloadMenu doc={doc} />
      </HStack>
      {isActiveStatus(doc.status) && (
        <ProgressBar label={t('subtitleProgress', [doc.done, doc.total])} value={doc.done} max={Math.max(doc.total, 1)} hasValueLabel formatValueLabel={(value, max) => `${value}/${max}`} />
      )}
      {doc.status === 'failed' && (
        <Banner
          status="error"
          title={failureText(doc)}
          endContent={<Button label={t('retry')} size="sm" variant="secondary" onClick={() => void actions.retry(doc).then((queued) => queued && reload())} />}
        />
      )}
      <Table idKey="idx" density="compact" data={shown} columns={columns} />
      {paragraphs.length > CUE_PAGE && (
        <HStack justify="center">
          <Pagination page={page} onChange={setPage} totalItems={paragraphs.length} pageSize={CUE_PAGE} />
        </HStack>
      )}
    </VStack>
  );
}
