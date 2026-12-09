import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { FileInput } from '@astryxdesign/core/FileInput';
import { HStack } from '@astryxdesign/core/HStack';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import {
  DocParseError, docExtOf, isSubtitleExt, MAX_DOC_BYTES, MAX_PARAGRAPHS, MAX_PDF_PAGES, MAX_SUBTITLE_BYTES,
  type DocParseErrorCode, type ParsedDocument,
} from '../../../lib/workspace/doc-model';
import { parseDocument } from '../../../lib/workspace/doc-parse';
import type { DocRecord } from '../../../lib/workspace/docs';
import { detectLang } from '../../../lib/workspace/languages';
import type { WorkspaceKey } from '../../../lib/workspace/messages';
import { Glyph } from '../components/glyph';
import { useErrorText } from '../use-error-text';
import { useWorkspaceText } from '../use-text';
import { DocOptions } from './doc-options';
import { ScanReader } from './scan-reader';
import { useDocActions } from './doc-actions';
import { otherLanguage, useDocOptions } from './use-doc-options';

export type UploadKind = 'doc' | 'subtitle';

// Both pages accept every supported type, so a file on the wrong page gets a hint about the right one.
const ACCEPT = '.txt,.md,.markdown,.html,.htm,.docx,.pdf,.srt,.vtt';
const LIMIT_BYTES: Record<UploadKind, number> = { doc: MAX_DOC_BYTES, subtitle: MAX_SUBTITLE_BYTES };
const ERROR_KEY: Record<DocParseErrorCode, WorkspaceKey> = {
  unsupported: 'docErrUnsupported',
  tooLarge: 'docErrTooLarge',
  empty: 'docErrEmpty',
  tooLong: 'docErrTooLong',
  broken: 'docErrBroken',
  noText: 'docErrNoText',
  tooManyPages: 'docErrTooManyPages',
};

interface Props {
  kind: UploadKind;
  isDisabled?: boolean;
  onStarted: (doc: DocRecord) => void;
}

interface Picked {
  file: File;
  parsed: ParsedDocument;
}

/** A PDF with no text layer, waiting for the user to choose to read it with text recognition. */
interface Scan {
  file: File;
  bytes: Uint8Array;
}

/** Choose a file, check it, pick the options and start it; the file is read in the page and never leaves the browser until the model sees its text. */
export function UploadPanel({ kind, isDisabled, onStarted }: Props) {
  const t = useWorkspaceText();
  const actions = useDocActions();
  const options = useDocOptions();
  const [picked, setPicked] = useState<Picked | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [scan, setScan] = useState<Scan | null>(null);
  const [reading, setReading] = useState(false);
  const [starting, setStarting] = useState(false);
  const limitMb = LIMIT_BYTES[kind] / (1024 * 1024);

  const errorText = useErrorText();
  const describe = (code: DocParseErrorCode) => t(ERROR_KEY[code], [code === 'tooLong' ? MAX_PARAGRAPHS : code === 'tooManyPages' ? MAX_PDF_PAGES : limitMb]);

  const accept = (file: File, parsed: ParsedDocument) => {
    setPicked({ file, parsed });
    // A document already in the target language would come back unchanged.
    const detected = detectLang(parsed.sample);
    if (options.value.from === 'auto' && detected === options.value.to) options.patch({ to: otherLanguage(detected) });
  };

  const choose = async (value: File | File[] | null) => {
    const file = Array.isArray(value) ? value[0] ?? null : value;
    setProblem(null);
    setPicked(null);
    setScan(null);
    if (!file) return;
    const ext = docExtOf(file.name);
    if (!ext) return setProblem(describe('unsupported'));
    if (kind === 'doc' && isSubtitleExt(ext)) return setProblem(t('docIsSubtitle'));
    if (kind === 'subtitle' && !isSubtitleExt(ext)) return setProblem(t('subtitleNotSubtitle'));
    if (file.size > LIMIT_BYTES[kind]) return setProblem(describe('tooLarge'));
    setReading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      try {
        accept(file, await parseDocument(bytes, file.name));
      } catch (error) {
        if (error instanceof DocParseError && error.code === 'noText' && ext === 'pdf') setScan({ file, bytes });
        else throw error;
      }
    } catch (error) {
      setProblem(describe(error instanceof DocParseError ? error.code : 'broken'));
    } finally {
      setReading(false);
    }
  };

  const start = async () => {
    const chosen = options.chosen();
    if (!picked || !chosen) return;
    setStarting(true);
    try {
      const doc = await actions.start(picked.parsed, picked.file.name, chosen);
      if (doc) {
        setPicked(null);
        onStarted(doc);
      }
    } finally {
      setStarting(false);
    }
  };

  if (reading) {
    return (
      <VStack align="center" padding={8}>
        <Spinner label={t('docParsing')} />
      </VStack>
    );
  }

  if (scan) {
    return (
      <ScanReader
        fileName={scan.file.name}
        bytes={scan.bytes}
        from={options.value.from}
        onDone={(parsed) => {
          accept(scan.file, parsed);
          setScan(null);
        }}
        onCancel={() => setScan(null)}
        onFailed={(error) => {
          setScan(null);
          setProblem(error instanceof DocParseError ? t(error.code === 'noText' ? 'docErrScanNoText' : ERROR_KEY[error.code], [MAX_PDF_PAGES]) : errorText(error));
        }}
      />
    );
  }

  if (picked) {
    const count = picked.parsed.paragraphs.filter((paragraph) => !paragraph.skip).length;
    return (
      <VStack gap={4} padding={4}>
        <HStack justify="between" align="center" wrap="wrap" gap={2}>
          <HStack gap={2} align="center" wrap="wrap">
            <Button label={t('docChooseAnother')} variant="ghost" size="sm" icon={<Glyph name="arrow-left" />} isDisabled={starting} onClick={() => setPicked(null)} />
            <DocOptions state={options} justify="start" />
          </HStack>
          <Button label={t('docStart')} variant="primary" size="sm" isLoading={starting} isDisabled={isDisabled || options.engines.length === 0} onClick={start} />
        </HStack>
        <VStack gap={1} align="center" padding={6}>
          <Text weight="semibold" maxLines={1}>{picked.file.name}</Text>
          <Text color="secondary">{t(kind === 'subtitle' ? 'subtitleCueCount' : 'docParagraphCount', [count])}</Text>
        </VStack>
      </VStack>
    );
  }

  return (
    <VStack padding={4}>
      <FileInput
        mode="dropzone"
        label={t(kind === 'subtitle' ? 'subtitleChooseLabel' : 'docChooseLabel')}
        isLabelHidden
        accept={ACCEPT}
        placeholder={t('docDropHint')}
        description={t(kind === 'subtitle' ? 'subtitleFormats' : 'docFormats', [limitMb])}
        value={null}
        onChange={choose}
        isDisabled={isDisabled}
        status={problem ? { type: 'error', message: problem } : undefined}
      />
    </VStack>
  );
}
