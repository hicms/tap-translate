import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { shortTime } from '../../../lib/workspace/format';
import { languageName, shortLanguageName } from '../../../lib/workspace/languages';
import { useLocale } from '../../../ui/locale';
import { Glyph } from '../components/glyph';
import { useWorkspaceText } from '../use-text';

/** The cells every record list shares, so a language pair or a time looks the same everywhere. */

export function useLanguageLabels() {
  const t = useWorkspaceText();
  const zh = useLocale().locale === 'zh-CN';
  return {
    full: (code: string) => (code === 'auto' ? t('autoDetect') : languageName(code, zh)),
    short: (code: string) => (code === 'auto' ? t('languageAuto') : shortLanguageName(code, zh)),
  };
}

export function LanguagePair({ from, to }: { from: string; to: string }) {
  const label = useLanguageLabels();
  return (
    <Tooltip content={`${label.full(from)} → ${label.full(to)}`}>
      <HStack gap={1} align="center">
        <Text color="secondary">{label.short(from)}</Text>
        <Glyph name="arrow-right" size={14} />
        <Text color="secondary">{label.short(to)}</Text>
      </HStack>
    </Tooltip>
  );
}

export function TimeCell({ timestamp }: { timestamp: number }) {
  const { locale } = useLocale();
  return (
    <Tooltip content={new Date(timestamp).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}>
      <HStack gap={1} align="center">
        <Glyph name="clock" size={14} />
        <Text color="secondary" maxLines={1}>{shortTime(timestamp)}</Text>
      </HStack>
    </Tooltip>
  );
}
