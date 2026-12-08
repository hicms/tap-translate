import type { DocStatus } from '../../../lib/workspace/docs';
import type { WorkspaceKey } from '../../../lib/workspace/messages';

export const STATUS_KEY: Record<DocStatus, WorkspaceKey> = {
  queued: 'docStatusQueued',
  processing: 'docStatusProcessing',
  done: 'docStatusDone',
  failed: 'docStatusFailed',
};

export const STATUS_VARIANT: Record<DocStatus, 'neutral' | 'info' | 'success' | 'error'> = {
  queued: 'neutral',
  processing: 'info',
  done: 'success',
  failed: 'error',
};
