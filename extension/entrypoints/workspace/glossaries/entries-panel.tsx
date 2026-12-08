import { useEffect, useState } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Pagination } from '@astryxdesign/core/Pagination';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Table, pixel, proportional } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { downloadText, safeFileName } from '../../../lib/workspace/download';
import type { Glossary, GlossaryEntry } from '../../../lib/workspace/glossaries';
import { workspaceStore } from '../../../lib/workspace/store';
import { useDebounced, useLoad } from '../components/use-load';
import { useLanguageLabels } from '../records/record-cells';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';
import { ImportDialog } from './import-dialog';

const PAGE_SIZE = 20;

interface Draft {
  id: string;
  src: string;
  dst: string;
}

interface Props {
  glossary: Glossary;
  /** The terms changed, so the glossary list should refresh its counts. */
  onChanged: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

export function EntriesPanel({ glossary, onChanged, onEdit, onDelete }: Props) {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const label = useLanguageLabels();
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query.trim());
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [debounced]);
  const entries = useLoad(
    () => workspaceStore.glossaries.listEntries(glossary.id, { q: debounced, page, pageSize: PAGE_SIZE }),
    `${glossary.id}\u0000${debounced}\u0000${page}`,
  );
  const total = entries.data?.total ?? 0;

  const [newSrc, setNewSrc] = useState('');
  const [newDst, setNewDst] = useState('');
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<GlossaryEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const changed = () => {
    entries.reload();
    onChanged();
  };
  const fail = (error: unknown) => notify.error(errorText(error));

  const add = async () => {
    if (!newSrc.trim() || !newDst.trim()) return notify.error(t('addTermEmpty'));
    setAdding(true);
    try {
      await workspaceStore.glossaries.addEntry(glossary.id, { src: newSrc.trim(), dst: newDst.trim() });
      setNewSrc('');
      setNewDst('');
      setPage(1);
      changed();
    } catch (error) {
      fail(error);
    } finally {
      setAdding(false);
    }
  };

  const saveEdit = async () => {
    if (!draft) return;
    if (!draft.src.trim() || !draft.dst.trim()) return notify.error(t('addTermEmpty'));
    try {
      await workspaceStore.glossaries.updateEntry(glossary.id, draft.id, { src: draft.src.trim(), dst: draft.dst.trim() });
      setDraft(null);
      entries.reload();
    } catch (error) {
      fail(error);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await workspaceStore.glossaries.removeEntry(glossary.id, deleting.id);
      if (entries.data?.items.length === 1 && page > 1) setPage(page - 1);
      changed();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  const exportCsv = async () => {
    try {
      const { name, csv } = await workspaceStore.glossaries.exportCsv(glossary.id);
      downloadText(`${safeFileName(name, 'glossary')}.csv`, csv, 'text/csv;charset=utf-8');
    } catch (error) {
      fail(error);
    }
  };

  const isEditing = (entry: GlossaryEntry) => draft?.id === entry.id;
  const summary = [label.full(glossary.from), label.full(glossary.to)];

  return (
    <VStack gap={4}>
      <HStack justify="between" align="start" gap={3}>
        <VStack gap={1}>
          <Heading level={3} weight="semibold">{glossary.name}</Heading>
          <Text color="secondary">
            {glossary.description
              ? t('glossarySummaryNote', [...summary, glossary.entryCount, glossary.description])
              : t('glossarySummary', [...summary, glossary.entryCount])}
          </Text>
        </VStack>
        <DropdownMenu
          button={{ label: t('moreActions'), variant: 'ghost' }}
          alignment="end"
          items={[
            { label: t('importCsv'), onClick: () => setIsImporting(true) },
            { label: t('exportCsv'), onClick: () => void exportCsv() },
            { type: 'divider' },
            { label: t('glossaryEdit'), onClick: onEdit },
            { label: t('glossaryDelete'), variant: 'destructive', onClick: onDelete },
          ]}
        />
      </HStack>

      <HStack justify="between" align="center" wrap="wrap" gap={3}>
        <HStack gap={2} align="center" wrap="wrap">
          <TextInput label={t('entrySource')} isLabelHidden placeholder={t('entrySource')} value={newSrc} onChange={setNewSrc} width={160} onEnter={add} />
          <TextInput label={t('entryTarget')} isLabelHidden placeholder={t('entryTargetPlaceholder')} value={newDst} onChange={setNewDst} width={160} onEnter={add} />
          <Button label={t('entryAdd')} isLoading={adding} onClick={add} />
        </HStack>
        <TextInput label={t('entrySearch')} isLabelHidden placeholder={t('entrySearch')} startIcon="search" hasClear value={query} onChange={setQuery} width={200} />
      </HStack>

      <Table
        idKey="id"
        data={(entries.data?.items ?? []) as Array<GlossaryEntry & Record<string, unknown>>}
        emptyState={entries.loading && !entries.data
          ? <Spinner label={t('loading')} />
          : <EmptyState isCompact title={debounced ? t('entryEmptyFiltered') : t('entryEmpty')} />}
        columns={[
          {
            key: 'src',
            header: t('entrySource'),
            width: proportional(2),
            renderCell: (entry) => isEditing(entry)
              ? <TextInput label={t('entrySource')} isLabelHidden size="sm" value={draft!.src} onChange={(value) => setDraft({ ...draft!, src: value })} onEnter={saveEdit} />
              : <Text>{entry.src}</Text>,
          },
          {
            key: 'dst',
            header: t('entryTarget'),
            width: proportional(2),
            renderCell: (entry) => isEditing(entry)
              ? <TextInput label={t('entryTarget')} isLabelHidden size="sm" value={draft!.dst} onChange={(value) => setDraft({ ...draft!, dst: value })} onEnter={saveEdit} />
              : <Text>{entry.dst}</Text>,
          },
          {
            key: 'actions',
            header: t('colActions'),
            width: pixel(140),
            align: 'end',
            renderCell: (entry) => isEditing(entry) ? (
              <HStack gap={1} justify="end">
                <Button label={t('save')} size="sm" onClick={saveEdit} />
                <Button label={t('cancel')} size="sm" variant="ghost" onClick={() => setDraft(null)} />
              </HStack>
            ) : (
              <HStack gap={1} justify="end">
                <Button label={t('edit')} size="sm" variant="ghost" onClick={() => setDraft({ id: entry.id, src: entry.src, dst: entry.dst })} />
                <Button label={t('delete')} size="sm" variant="ghost" onClick={() => setDeleting(entry)} />
              </HStack>
            ),
          },
        ]}
      />
      {total > PAGE_SIZE && (
        <HStack justify="center">
          <Pagination page={page} onChange={setPage} totalItems={total} pageSize={PAGE_SIZE} />
        </HStack>
      )}

      <AlertDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => !open && !busy && setDeleting(null)}
        title={t('entryDeleteTitle')}
        description={t('entryDeleteBody', [deleting?.src ?? '', deleting?.dst ?? ''])}
        actionLabel={t('delete')}
        cancelLabel={t('cancel')}
        isActionLoading={busy}
        onAction={remove}
      />
      {isImporting && (
        <ImportDialog
          glossary={glossary}
          onClose={() => setIsImporting(false)}
          onImported={() => {
            setPage(1);
            changed();
          }}
        />
      )}
    </VStack>
  );
}
