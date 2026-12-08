import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { buildDownload, exportFormats, type ExportFormat } from '../../../lib/workspace/doc-export';
import { downloadBlob } from '../../../lib/workspace/download';
import { isActiveStatus, type DocRecord } from '../../../lib/workspace/docs';
import { workspaceStore } from '../../../lib/workspace/store';
import { Glyph } from '../components/glyph';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

const FORMAT_NAMES: Record<ExportFormat, string> = { txt: 'TXT', md: 'Markdown', html: 'HTML', docx: 'DOCX', srt: 'SRT', vtt: 'VTT' };

interface Props {
  doc: Pick<DocRecord, 'id' | 'title' | 'ext' | 'to' | 'status'>;
  isIconOnly?: boolean;
}

/** Download the translation, or the original and translation side by side, in one of the document's formats. */
export function DownloadMenu({ doc, isIconOnly }: Props) {
  const t = useWorkspaceText();
  const notify = useNotify();
  const errorText = useErrorText();
  const trigger = { label: t('docDownload'), size: 'sm' as const, variant: 'ghost' as const, icon: <Glyph name="download" />, isIconOnly };
  if (doc.status !== 'done') {
    return <Button {...trigger} isDisabled tooltip={isActiveStatus(doc.status) ? t('docDownloadUnavailable') : undefined} />;
  }

  const download = async (format: ExportFormat, bilingual: boolean) => {
    try {
      const paragraphs = await workspaceStore.docs.paragraphs(doc.id);
      const built = buildDownload(doc, paragraphs, { format, bilingual, suffix: t(bilingual ? 'docSuffixBilingual' : 'docSuffixTranslated') });
      downloadBlob(built.filename, new Blob([built.bytes as BlobPart], { type: built.mime }));
    } catch (error) {
      notify.error(errorText(error));
    }
  };
  const section = (title: string, bilingual: boolean) => ({
    type: 'section' as const,
    title,
    items: exportFormats(doc.ext).map((format) => ({ label: FORMAT_NAMES[format], onClick: () => void download(format, bilingual) })),
  });
  return (
    <DropdownMenu
      button={isIconOnly ? { ...trigger, tooltip: t('docDownload') } : trigger}
      hasChevron={!isIconOnly}
      items={[section(t('docDownloadTranslated'), false), section(t('docDownloadBilingual'), true)]}
    />
  );
}
