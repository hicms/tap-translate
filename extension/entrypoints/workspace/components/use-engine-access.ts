import { useCallback } from 'react';
import { TapTranslateError } from '../../../lib/errors';
import { resolveEngineOrDefault } from '../../../lib/workspace/engine';
import { requestApiHostPermissions } from '../../../lib/workspace/permission';
import { useWorkspaceSettings } from '../settings-context';
import { useErrorText } from '../use-error-text';
import { useNotify } from '../use-notify';

/**
 * Runs `work` once the chosen engine can be reached: its API host is granted first. It answers null, after telling
 * the user why, when there is no usable engine, the permission is refused or the work fails.
 * Call it first thing in a click handler: the browser only shows the permission prompt while the click's user
 * gesture is still valid, so nothing may be awaited before it.
 */
export function useEngineAccess() {
  const settings = useWorkspaceSettings();
  const errorText = useErrorText();
  const notify = useNotify();
  return useCallback(async <T,>(providerId: string, modelId: string, work: () => Promise<T>): Promise<T | null> => {
    try {
      const engine = resolveEngineOrDefault(settings, providerId, modelId);
      if (!engine) throw new TapTranslateError('CONFIG_REQUIRED');
      if (!(await requestApiHostPermissions([engine.apiBase]))) throw new TapTranslateError('PERMISSION_REQUIRED');
      return await work();
    } catch (error) {
      notify.error(errorText(error));
      return null;
    }
  }, [settings, notify, errorText]);
}
