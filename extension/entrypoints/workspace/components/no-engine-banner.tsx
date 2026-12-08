import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { useWorkspaceText } from '../use-text';

/** Points a user without any usable provider to the settings page. */
export function NoEngineBanner() {
  const t = useWorkspaceText();
  return (
    <Banner
      status="info"
      title={t('noEngineTitle')}
      description={t('noEngineBody')}
      endContent={<Button label={t('openSettings')} variant="secondary" size="sm" onClick={() => void chrome.runtime.openOptionsPage()} />}
    />
  );
}
