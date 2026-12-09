import { useLocation } from 'react-router-dom';
import { SETTINGS_LABEL_KEYS, settingsSection } from '../../../lib/workspace/settings-route';
import { useLocale } from '../../../ui/locale';
import { WorkspaceCard } from '../components/workspace-card';
import { SettingsForm } from '../settings/settings-form';
import { usePublishWorkspaceSettings, useWorkspaceSettings } from '../settings-context';

export default function SettingsPage() {
  const { t } = useLocale();
  const section = settingsSection(useLocation().pathname) ?? 'connection';
  return (
    <WorkspaceCard title={t(SETTINGS_LABEL_KEYS[section])} isFixedHeight>
      <SettingsForm settings={useWorkspaceSettings()} section={section} onSaved={usePublishWorkspaceSettings()} />
    </WorkspaceCard>
  );
}
