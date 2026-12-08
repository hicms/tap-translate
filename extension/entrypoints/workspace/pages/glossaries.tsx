import { useEffect, useState } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Heading } from '@astryxdesign/core/Heading';
import { Layout, LayoutContent, LayoutPanel } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Spinner } from '@astryxdesign/core/Spinner';
import { VStack } from '@astryxdesign/core/VStack';
import type { Glossary } from '../../../lib/workspace/glossaries';
import { workspaceStore } from '../../../lib/workspace/store';
import { useLoad } from '../components/use-load';
import { WorkspaceCard } from '../components/workspace-card';
import { CommonGlossaries } from '../glossaries/common-glossaries';
import { EntriesPanel } from '../glossaries/entries-panel';
import { GlossaryFormDialog } from '../glossaries/glossary-form-dialog';
import { useLanguageLabels } from '../records/record-cells';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

const NONE: Glossary[] = [];

export default function GlossariesPage() {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const label = useLanguageLabels();
  const list = useLoad(() => workspaceStore.glossaries.list(), 'glossaries');
  const items = list.data ?? NONE;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<Glossary | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Glossary | null>(null);
  const [busy, setBusy] = useState(false);

  const selected = items.find((glossary) => glossary.id === selectedId) ?? null;
  useEffect(() => {
    if (list.data && !list.data.some((glossary) => glossary.id === selectedId)) setSelectedId(list.data[0]?.id ?? null);
  }, [list.data, selectedId]);

  // Shown at once instead of after a reload, so the new glossary can be selected in the same step.
  const upsert = (glossary: Glossary) => {
    list.setData(items.some((item) => item.id === glossary.id)
      ? items.map((item) => (item.id === glossary.id ? glossary : item))
      : [glossary, ...items]);
    setSelectedId(glossary.id);
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await workspaceStore.glossaries.remove(deleting.id);
      list.setData(items.filter((item) => item.id !== deleting.id));
      setSelectedId(null);
      notify.info(t('glossaryDeleted'));
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  return (
    <WorkspaceCard title={t('glossariesTitle')} tools={<Button label={t('glossaryNew')} variant="primary" size="sm" onClick={() => setForm('new')} />}>
      <Layout
        height="auto"
        padding={0}
        start={
          <LayoutPanel width={280} padding={4} hasDivider isScrollable={false} label={t('glossaryList')}>
            <VStack gap={4}>
              <VStack gap={2}>
                <Heading level={4} weight="semibold">{t('glossaryMine')}</Heading>
                {list.loading && !list.data ? (
                  <Spinner label={t('loading')} />
                ) : list.error && !list.data ? (
                  <EmptyState isCompact title={errorText(list.error)} actions={<Button label={t('retry')} onClick={list.reload} />} />
                ) : items.length === 0 ? (
                  <EmptyState isCompact title={t('glossaryEmpty')} />
                ) : (
                  <List>
                    {items.map((glossary) => (
                      <ListItem
                        key={glossary.id}
                        label={glossary.name}
                        description={`${label.full(glossary.from)} → ${label.full(glossary.to)}`}
                        endContent={<Badge label={String(glossary.entryCount)} />}
                        isSelected={glossary.id === selectedId}
                        onClick={() => setSelectedId(glossary.id)}
                      />
                    ))}
                  </List>
                )}
              </VStack>
              <Divider />
              <CommonGlossaries
                existing={items.map((glossary) => glossary.name)}
                onAdded={(glossary) => {
                  upsert(glossary);
                  notify.info(t('glossaryAdded', [glossary.name]));
                }}
              />
            </VStack>
          </LayoutPanel>
        }
        content={
          <LayoutContent padding={4} isScrollable={false}>
            {selected ? (
              <EntriesPanel
                key={selected.id}
                glossary={selected}
                onChanged={list.reload}
                onEdit={() => setForm(selected)}
                onDelete={() => setDeleting(selected)}
              />
            ) : !list.loading ? (
              <EmptyState title={t('glossaryPick')} />
            ) : null}
          </LayoutContent>
        }
      />

      {form && (
        <GlossaryFormDialog
          initial={form === 'new' ? null : form}
          onClose={() => setForm(null)}
          onSaved={(glossary) => {
            upsert(glossary);
            setForm(null);
          }}
        />
      )}
      <AlertDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => !open && !busy && setDeleting(null)}
        title={t('glossaryDeleteTitle')}
        description={t('glossaryDeleteBody', [deleting?.name ?? '', deleting?.entryCount ?? 0])}
        actionLabel={t('delete')}
        cancelLabel={t('cancel')}
        isActionLoading={busy}
        onAction={remove}
      />
    </WorkspaceCard>
  );
}
