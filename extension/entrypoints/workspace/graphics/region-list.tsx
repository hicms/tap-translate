import { useEffect, useRef } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Spinner } from '@astryxdesign/core/Spinner';
import { StackItem } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { VStack } from '@astryxdesign/core/VStack';
import type { Region } from '../../../lib/workspace/graphics';
import { CopyButton } from '../components/copy-button';
import { Glyph } from '../components/glyph';
import { useWorkspaceText } from '../use-text';

export interface RegionListProps {
  regions: readonly Region[];
  selected?: number | null;
  onSelect?: (index: number | null) => void;
  onChange: (index: number, patch: Partial<Region>) => void;
  onDelete: (index: number) => void;
  onRetranslate?: (index: number) => void;
  /** Indices being translated right now. */
  busy?: ReadonlySet<number>;
  isSrcEditable?: boolean;
  emptyText: string;
}

// The panel is about 360px wide, which is about 38 half-width characters (full-width count 2) a line.
const UNITS_PER_LINE = 38;
const MAX_ROWS = 4;

/** TextArea does not grow with its text, so the rows are estimated from the content. */
function rowsFor(text: string): number {
  let lines = 0;
  for (const part of text.split('\n')) {
    let units = 0;
    for (const char of part) units += char.charCodeAt(0) > 0x2e80 ? 2 : 1;
    lines += Math.max(1, Math.ceil(units / UNITS_PER_LINE));
  }
  return Math.min(MAX_ROWS, lines);
}

/** The text blocks of a page with their translations, editable; it scrolls with its nearest scrollable parent. */
export function RegionList({ regions, selected, onSelect, onChange, onDelete, onRetranslate, busy, isSrcEditable, emptyText }: RegionListProps) {
  const t = useWorkspaceText();
  const items = useRef(new Map<number, HTMLElement>());

  useEffect(() => {
    if (selected != null) items.current.get(selected)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);

  if (!regions.length) return <EmptyState isCompact title={emptyText} />;

  return (
    <VStack gap={1.5}>
      {regions.map((region, index) => (
        <VStack
          // The blocks have no identity of their own; they are listed in the order they are stored.
          key={index}
          ref={(element: HTMLElement | null) => {
            if (element) items.current.set(index, element);
            else items.current.delete(index);
          }}
        >
          <Card padding={2} variant={selected === index ? 'blue' : 'default'}>
            <VStack gap={1}>
              <HStack justify="between" align="center" gap={1}>
                <Text type="supporting" weight="semibold">{`#${index + 1}`}</Text>
                {!isSrcEditable && (
                  <StackItem size="fill">
                    <Text type="supporting" maxLines={2}>{region.src}</Text>
                  </StackItem>
                )}
                <HStack gap={0} align="center">
                  {busy?.has(index) && <Spinner size="sm" />}
                  {onRetranslate && (
                    <Button label={t('regionRetranslate')} size="sm" variant="ghost" isDisabled={busy?.has(index) || !region.src.trim()} onClick={() => onRetranslate(index)} />
                  )}
                  <CopyButton text={region.dst} label={t('regionCopy')} />
                  <IconButton label={t('regionDelete')} tooltip={t('regionDelete')} size="sm" variant="ghost" icon={<Glyph name="close" />} onClick={() => onDelete(index)} />
                </HStack>
              </HStack>
              {isSrcEditable && (
                <TextArea
                  label={t('regionSource')}
                  isLabelHidden
                  size="sm"
                  rows={rowsFor(region.src)}
                  value={region.src}
                  placeholder={t('regionSource')}
                  onFocus={() => onSelect?.(index)}
                  onChange={(src) => onChange(index, { src })}
                />
              )}
              <TextArea
                label={t('regionTarget')}
                isLabelHidden
                size="sm"
                rows={rowsFor(region.dst)}
                value={region.dst}
                placeholder={t('regionTarget')}
                onFocus={() => onSelect?.(index)}
                onChange={(dst) => onChange(index, { dst })}
              />
            </VStack>
          </Card>
        </VStack>
      ))}
    </VStack>
  );
}
