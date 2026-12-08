import { useRef, useState } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Heading } from '@astryxdesign/core/Heading';
import { IconButton } from '@astryxdesign/core/IconButton';
import { List, ListItem } from '@astryxdesign/core/List';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { workspaceStore } from '../../../lib/workspace/store';
import { styleDisplayName, type StyleItem } from '../../../lib/workspace/styles';
import { useLocale } from '../../../ui/locale';
import { Glyph } from '../components/glyph';
import { useLoad } from '../components/use-load';
import { WorkspaceCard } from '../components/workspace-card';
import { StyleFormDialog } from '../styles/style-form-dialog';
import { TryBox } from '../styles/try-box';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

export default function StylesPage() {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const zh = useLocale().locale === 'zh-CN';
  const styles = useLoad(() => workspaceStore.styles.list(), 'styles');
  const [form, setForm] = useState<StyleItem | 'new' | null>(null);
  const [deleting, setDeleting] = useState<StyleItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [tryStyleId, setTryStyleId] = useState('');
  const tryBox = useRef<HTMLElement>(null);

  const all = styles.data ?? [];
  const custom = all.filter((style) => !style.builtin);
  const builtin = all.filter((style) => style.builtin);

  const pick = (id: string) => {
    setTryStyleId(id);
    tryBox.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await workspaceStore.styles.remove(deleting.id);
      if (tryStyleId === deleting.id) setTryStyleId('');
      notify.info(t('styleDeleted'));
      styles.reload();
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  const renderRow = (style: StyleItem) => (
    <ListItem
      key={style.id}
      startContent={<Text size="2xl">{style.emoji}</Text>}
      label={styleDisplayName(style, zh)}
      description={style.prompt || undefined}
      isSelected={style.id === tryStyleId}
      onClick={() => pick(style.id)}
      endContent={style.builtin ? undefined : (
        <DropdownMenu
          hasChevron={false}
          alignment="end"
          renderTrigger={(props) => <IconButton {...props} label={t('moreActions')} variant="ghost" size="sm" icon={<Glyph name="more" />} />}
          items={[
            { label: t('edit'), onClick: () => setForm(style) },
            { label: t('delete'), variant: 'destructive', onClick: () => setDeleting(style) },
          ]}
        />
      )}
    />
  );

  return (
    <WorkspaceCard title={t('stylesTitle')} tools={<Button label={t('styleNew')} variant="primary" size="sm" onClick={() => setForm('new')} />}>
      <VStack gap={5} padding={4}>
        <VStack ref={tryBox}>
          <TryBox styles={all} styleId={tryStyleId} onStyleChange={setTryStyleId} />
        </VStack>

        <VStack gap={2}>
          <Heading level={3} weight="semibold">{t('styleMine')}</Heading>
          {styles.loading && !styles.data ? (
            <Spinner label={t('loading')} />
          ) : styles.error && !styles.data ? (
            <EmptyState isCompact title={errorText(styles.error)} actions={<Button label={t('retry')} onClick={styles.reload} />} />
          ) : custom.length === 0 ? (
            <EmptyState isCompact title={t('styleMineEmpty')} />
          ) : (
            <List hasDividers>{custom.map(renderRow)}</List>
          )}
        </VStack>

        {builtin.length > 0 && (
          <VStack gap={2}>
            <Heading level={3} weight="semibold">{t('styleBuiltin')}</Heading>
            <List hasDividers>{builtin.map(renderRow)}</List>
          </VStack>
        )}
      </VStack>

      {form && (
        <StyleFormDialog
          initial={form === 'new' ? null : form}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            styles.reload();
          }}
        />
      )}
      <AlertDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => !open && !busy && setDeleting(null)}
        title={t('styleDeleteTitle')}
        description={t('styleDeleteBody', [deleting?.name ?? ''])}
        actionLabel={t('delete')}
        cancelLabel={t('cancel')}
        isActionLoading={busy}
        onAction={remove}
      />
    </WorkspaceCard>
  );
}
