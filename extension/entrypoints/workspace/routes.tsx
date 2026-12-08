import { lazy, type ComponentType } from 'react';
import type { WorkspaceKey } from '../../lib/workspace/messages';

export interface WorkspacePage {
  path: string;
  labelKey: WorkspaceKey;
  illustration: string;
  Page: ComponentType;
}

// Pages are added here as each one ships, so the navigation never lists a dead entry.
export const WORKSPACE_PAGES: WorkspacePage[] = [
  {
    path: '/text',
    labelKey: 'navText',
    illustration: 'tab-text',
    Page: lazy(() => import('./pages/text')),
  },
];
