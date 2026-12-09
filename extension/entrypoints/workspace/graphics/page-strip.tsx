import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { FileInput } from '@astryxdesign/core/FileInput';
import { Spinner } from '@astryxdesign/core/Spinner';
import { StackItem } from '@astryxdesign/core/Stack';
import { VStack } from '@astryxdesign/core/VStack';
import type { GraphicPage, PageStatus } from '../../../lib/workspace/graphics';
import { IMAGE_ACCEPT, imageFilesFrom } from '../../../lib/workspace/image/file';
import type { WorkspaceKey } from '../../../lib/workspace/messages';
import { useWorkspaceText } from '../use-text';

const STATUS_KEY: Record<PageStatus, WorkspaceKey> = {
  pending: 'graphicPagePending',
  done: 'graphicPageDone',
  failed: 'graphicPageFailed',
};
const STATUS_VARIANT = { pending: 'neutral', done: 'success', failed: 'error' } as const;

interface Props {
  pages: readonly GraphicPage[];
  current: number;
  /** Pages being read or translated right now. */
  processing: ReadonlySet<string>;
  onSelect: (index: number) => void;
  onAdd: (files: File[]) => void;
  isAddDisabled?: boolean;
}

/** The pages of a project in order, with each one's state, and a way to add more images. */
export function PageStrip({ pages, current, processing, onSelect, onAdd, isAddDisabled }: Props) {
  const t = useWorkspaceText();
  return (
    <VStack gap={2} height="100%">
      <StackItem size="fill" isScrollable>
        <VStack gap={1} as="nav" aria-label={t('graphicPages')}>
          {pages.map((page, index) => (
            <Button
              key={page.id}
              label={t('graphicPageN', [index + 1])}
              variant={index === current ? 'secondary' : 'ghost'}
              size="sm"
              aria-current={index === current ? 'page' : undefined}
              endContent={processing.has(page.id) ? <Spinner size="sm" /> : <Badge label={t(STATUS_KEY[page.status])} variant={STATUS_VARIANT[page.status]} />}
              onClick={() => onSelect(index)}
            />
          ))}
        </VStack>
      </StackItem>
      <FileInput
        label={t('graphicAddImages')}
        isLabelHidden
        accept={IMAGE_ACCEPT}
        isMultiple
        value={null}
        placeholder={t('graphicAddImages')}
        isDisabled={isAddDisabled}
        onChange={(value) => {
          const files = imageFilesFrom(Array.isArray(value) ? value : value ? [value] : []);
          if (files.length > 0) onAdd(files);
        }}
      />
    </VStack>
  );
}
