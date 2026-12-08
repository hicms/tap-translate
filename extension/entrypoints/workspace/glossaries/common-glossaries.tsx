import { useState } from 'react';
import { Heading } from '@astryxdesign/core/Heading';
import { IconButton } from '@astryxdesign/core/IconButton';
import { List, ListItem } from '@astryxdesign/core/List';
import { VStack } from '@astryxdesign/core/VStack';
import { COMMON_GLOSSARIES, type Glossary } from '../../../lib/workspace/glossaries';
import { workspaceStore } from '../../../lib/workspace/store';
import { Glyph } from '../components/glyph';
import { useLanguageLabels } from '../records/record-cells';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';
import { useLocale } from '../../../ui/locale';

interface Props {
  /** Names of the glossaries the user already has, so a bundled one is not added twice. */
  existing: string[];
  onAdded: (glossary: Glossary) => void;
}

/** The bundled glossaries; adding one copies it into the user's own list, where it can be edited freely. */
export function CommonGlossaries({ existing, onAdded }: Props) {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const label = useLanguageLabels();
  const zh = useLocale().locale === 'zh-CN';
  const [busyId, setBusyId] = useState<string | null>(null);
  const [added, setAdded] = useState<string[]>([]);

  const add = async (id: string) => {
    setBusyId(id);
    try {
      const glossary = await workspaceStore.glossaries.addCommon(id, '');
      setAdded((current) => [...current, id]);
      onAdded(glossary);
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <VStack gap={2}>
      <Heading level={4} weight="semibold">{t('glossaryCommon')}</Heading>
      <List>
        {COMMON_GLOSSARIES.map((item) => {
          const isAdded = added.includes(item.id) || existing.includes(item.nameZh) || existing.includes(item.name);
          const name = isAdded ? t('glossaryCommonDone') : t('glossaryCommonAdd');
          return (
            <ListItem
              key={item.id}
              label={zh ? item.nameZh : item.name}
              description={t('glossarySummary', [label.full(item.from), label.full(item.to), item.entryCount])}
              endContent={
                <IconButton
                  label={name}
                  tooltip={name}
                  variant="ghost"
                  size="sm"
                  icon={<Glyph name="plus" />}
                  isDisabled={isAdded}
                  isLoading={busyId === item.id}
                  onClick={() => void add(item.id)}
                />
              }
            />
          );
        })}
      </List>
    </VStack>
  );
}
