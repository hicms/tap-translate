import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { FileInput } from '@astryxdesign/core/FileInput';
import { HStack } from '@astryxdesign/core/HStack';
import { TextArea } from '@astryxdesign/core/TextArea';
import { VStack } from '@astryxdesign/core/VStack';
import type { Glossary } from '../../../lib/workspace/glossaries';
import { workspaceStore } from '../../../lib/workspace/store';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

const MAX_FILE_BYTES = 2 * 1024 * 1024;

async function readCsvFile(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  const utf8 = new TextDecoder('utf-8').decode(bytes);
  if (!utf8.includes('\ufffd')) return utf8;
  // Excel on Chinese Windows saves CSV as GBK.
  try {
    return new TextDecoder('gbk').decode(bytes);
  } catch {
    return utf8;
  }
}

interface Props {
  glossary: Glossary;
  onClose: () => void;
  onImported: () => void;
}

export function ImportDialog({ glossary, onClose, onImported }: Props) {
  const t = useWorkspaceText();
  const errorText = useErrorText();
  const notify = useNotify();
  const [file, setFile] = useState<File | null>(null);
  const [csv, setCsv] = useState('');
  const [busy, setBusy] = useState(false);
  const [isDone, setIsDone] = useState(false);

  const chooseFile = async (value: File | File[] | null) => {
    const chosen = Array.isArray(value) ? value[0] ?? null : value;
    setFile(chosen);
    if (!chosen) return;
    try {
      setCsv(await readCsvFile(chosen));
    } catch {
      notify.error(t('importFileFailed'));
    }
  };

  const submit = async () => {
    if (!csv.trim()) return notify.error(t('importNeedContent'));
    setBusy(true);
    try {
      const { imported } = await workspaceStore.glossaries.importCsv(glossary.id, csv);
      notify.info(t('importDone', [imported]));
      setCsv('');
      setFile(null);
      setIsDone(true);
      onImported();
    } catch (error) {
      notify.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onOpenChange={(open) => !open && onClose()} purpose="form" width={560}>
      <DialogHeader title={t('importCsv')} subtitle={t('importSubtitle', [glossary.name])} onOpenChange={(open) => !open && onClose()} />
      <VStack gap={3} padding={4}>
        <FileInput label={t('importFile')} accept=".csv,.txt,text/csv,text/plain" maxSize={MAX_FILE_BYTES} value={file} onChange={chooseFile} isOptional />
        <TextArea label={t('importPaste')} value={csv} onChange={setCsv} rows={8} placeholder={t('importPlaceholder')} isOptional />
        <HStack justify="end" gap={2}>
          <Button label={isDone ? t('importClose') : t('cancel')} variant="ghost" onClick={onClose} />
          <Button label={t('importAction')} variant="primary" isLoading={busy} onClick={submit} />
        </HStack>
      </VStack>
    </Dialog>
  );
}
