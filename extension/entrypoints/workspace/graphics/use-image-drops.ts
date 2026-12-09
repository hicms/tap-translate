import { useEffect } from 'react';
import { imageFilesFrom } from '../../../lib/workspace/image/file';

/** Calls `onFiles` with the images dropped on the window or pasted anywhere on it. */
export function useImageDrops(onFiles: (files: File[]) => void, isDisabled?: boolean): void {
  useEffect(() => {
    if (isDisabled) return;
    const onDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    };
    const take = (event: Event, list: FileList | null | undefined) => {
      const files = imageFilesFrom(list);
      if (files.length === 0) return;
      event.preventDefault();
      onFiles(files);
    };
    const onDrop = (event: DragEvent) => take(event, event.dataTransfer?.files);
    const onPaste = (event: ClipboardEvent) => take(event, event.clipboardData?.files);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, [onFiles, isDisabled]);
}
