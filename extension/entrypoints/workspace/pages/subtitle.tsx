import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { Heading } from '@astryxdesign/core/Heading';
import { VStack } from '@astryxdesign/core/VStack';
import { listEngines } from '../../../lib/workspace/engine';
import { Glyph } from '../components/glyph';
import { NoEngineBanner } from '../components/no-engine-banner';
import { WorkspaceCard } from '../components/workspace-card';
import { DocList } from '../docs/doc-list';
import { SubtitleResult } from '../docs/subtitle-result';
import { UploadPanel } from '../docs/upload-panel';
import { useWorkspaceSettings } from '../settings-context';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

export default function SubtitlePage() {
  const t = useWorkspaceText();
  const notify = useNotify();
  const navigate = useNavigate();
  const settings = useWorkspaceSettings();
  const [params, setParams] = useSearchParams();
  const [signal, setSignal] = useState(0);
  const noEngine = listEngines(settings).length === 0;
  const openId = params.get('id');

  return (
    <>
      {noEngine && !openId && <NoEngineBanner />}
      <WorkspaceCard
        title={t('subtitleTitle')}
        tools={<Button label={t('navGlossaries')} variant="ghost" size="sm" icon={<Glyph name="glossary" />} onClick={() => navigate('/glossaries')} />}
      >
        {openId ? (
          <SubtitleResult
            key={openId}
            id={openId}
            onBack={() => {
              setSignal((value) => value + 1);
              setParams({});
            }}
          />
        ) : (
          <VStack gap={0}>
            <UploadPanel
              kind="subtitle"
              isDisabled={noEngine}
              onStarted={(doc) => {
                notify.info(t('docStarted'));
                setParams({ id: doc.id });
              }}
            />
            <Divider />
            <VStack gap={0} paddingInline={4} paddingBlockStart={4}>
              <Heading level={2} weight="semibold">{t('docRecords')}</Heading>
            </VStack>
            <DocList group="subtitle" reloadSignal={signal} onOpen={(doc) => setParams({ id: doc.id })} />
          </VStack>
        )}
      </WorkspaceCard>
    </>
  );
}
