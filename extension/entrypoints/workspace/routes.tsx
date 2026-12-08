import { lazy, type ComponentType } from 'react';
import type { WorkspaceKey } from '../../lib/workspace/messages';
import type { GlyphName } from './components/glyph';

interface PageBase {
  path: string;
  labelKey: WorkspaceKey;
  Page: ComponentType;
}

/** A translation mode; it shows a large illustration in the navigation. */
export interface ModePage extends PageBase {
  group: 'translate';
  illustration: string;
}

/** Saved material (history, favorites, glossaries, styles); it shows a small icon. */
export interface LibraryPage extends PageBase {
  group: 'library';
  glyph: GlyphName;
}

export type WorkspacePage = ModePage | LibraryPage;

// Pages are added here as each one ships, so the navigation never lists a dead entry.
export const WORKSPACE_PAGES: WorkspacePage[] = [
  {
    group: 'translate',
    path: '/text',
    labelKey: 'navText',
    illustration: 'tab-text',
    Page: lazy(() => import('./pages/text')),
  },
  {
    group: 'library',
    path: '/history',
    labelKey: 'navHistory',
    glyph: 'clock',
    Page: lazy(() => import('./pages/history')),
  },
  {
    group: 'library',
    path: '/favorites',
    labelKey: 'navFavorites',
    glyph: 'star',
    Page: lazy(() => import('./pages/favorites')),
  },
  {
    group: 'library',
    path: '/glossaries',
    labelKey: 'navGlossaries',
    glyph: 'glossary',
    Page: lazy(() => import('./pages/glossaries')),
  },
  {
    group: 'library',
    path: '/styles',
    labelKey: 'navStyles',
    glyph: 'sparkle',
    Page: lazy(() => import('./pages/styles')),
  },
];
