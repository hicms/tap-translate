import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { Heading } from '@astryxdesign/core/Heading';
import { VStack } from '@astryxdesign/core/VStack';
import { listEngines } from '../../../lib/workspace/engine';
import { readerRoute } from '../../../lib/workspace/reopen';
import { Glyph } from '../components/glyph';
import { NoEngineBanner } from '../components/no-engine-banner';
import { WorkspaceCard } from '../components/workspace-card';
import { DocList } from '../docs/doc-list';
import { UploadPanel } from '../docs/upload-panel';
import { useWorkspaceSettings } from '../settings-context';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

export default function DocumentPage() {
  const t = useWorkspaceText();
  const notify = useNotify();
  const navigate = useNavigate();
  const settings = useWorkspaceSettings();
  const [signal, setSignal] = useState(0);
  const noEngine = listEngines(settings).length === 0;

  return (
    <>
      {noEngine && <NoEngineBanner />}
      <WorkspaceCard
        title={t('docTitle')}
        tools={<Button label={t('navGlossaries')} variant="ghost" size="sm" icon={<Glyph name="glossary" />} onClick={() => navigate('/glossaries')} />}
      >
        <VStack gap={0}>
          <UploadPanel
            kind="doc"
            isDisabled={noEngine}
            onStarted={() => {
              notify.info(t('docStarted'));
              setSignal((value) => value + 1);
            }}
          />
          <Divider />
          <VStack gap={0} paddingInline={4} paddingBlockStart={4}>
            <Heading level={2} weight="semibold">{t('docRecords')}</Heading>
          </VStack>
          <DocList group="doc" reloadSignal={signal} onOpen={(doc) => navigate(readerRoute(doc.id))} />
        </VStack>
      </WorkspaceCard>
    </>
  );
}
