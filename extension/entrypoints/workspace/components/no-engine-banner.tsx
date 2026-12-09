import { useNavigate } from 'react-router-dom';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { settingsPath } from '../../../lib/workspace/settings-route';
import { useWorkspaceText } from '../use-text';

/** Points a user without any usable provider to the settings page. */
export function NoEngineBanner() {
  const t = useWorkspaceText();
  const navigate = useNavigate();
  return (
    <Banner
      status="info"
      title={t('noEngineTitle')}
      description={t('noEngineBody')}
      endContent={<Button label={t('openSettings')} variant="secondary" size="sm" onClick={() => navigate(settingsPath())} />}
    />
  );
}
