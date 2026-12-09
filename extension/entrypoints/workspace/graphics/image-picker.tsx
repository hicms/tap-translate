import { useEffect } from 'react';
import { FileInput } from '@astryxdesign/core/FileInput';
import { VStack } from '@astryxdesign/core/VStack';
import { MAX_IMAGE_BYTES } from '../../../lib/workspace/graphics';
import { IMAGE_ACCEPT, imageFilesFrom } from '../../../lib/workspace/image/file';
import { useWorkspaceText } from '../use-text';

interface Props {
  /** Called with the image files that were chosen, dropped or pasted. */
  onFiles: (files: File[]) => void;
  isMultiple?: boolean;
  isDisabled?: boolean;
  problem?: string | null;
  label?: string;
  /** The line shown in the drop zone; the single-image hint by default. */
  hint?: string;
}

/** A drop zone for images that also takes images pasted anywhere on the page. */
export function ImagePicker({ onFiles, isMultiple, isDisabled, problem, label, hint }: Props) {
  const t = useWorkspaceText();

  useEffect(() => {
    if (isDisabled) return;
    const onPaste = (event: ClipboardEvent) => {
      const files = imageFilesFrom(event.clipboardData?.files);
      if (files.length === 0) return;
      event.preventDefault();
      onFiles(isMultiple ? files : files.slice(0, 1));
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [onFiles, isMultiple, isDisabled]);

  return (
    <VStack padding={4}>
      <FileInput
        mode="dropzone"
        label={label ?? t('imageChooseLabel')}
        isLabelHidden
        accept={IMAGE_ACCEPT}
        isMultiple={isMultiple}
        placeholder={hint ?? t('imageDropHint')}
        description={t('imageFormats', [MAX_IMAGE_BYTES / (1024 * 1024)])}
        value={null}
        onChange={(value) => {
          const files = imageFilesFrom(Array.isArray(value) ? value : value ? [value] : []);
          if (files.length > 0) onFiles(files);
          else if (value) onFiles([]);
        }}
        isDisabled={isDisabled}
        status={problem ? { type: 'error', message: problem } : undefined}
      />
    </VStack>
  );
}
