import { useLocale } from '../../ui/locale';
import { workspaceMessage, type WorkspaceKey } from '../../lib/workspace/messages';

export function useWorkspaceText() {
  const { locale } = useLocale();
  return (key: WorkspaceKey, subs?: (string | number)[]) => workspaceMessage(key, subs, locale);
}
