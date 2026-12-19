import { lazy, type ComponentType } from 'react';
import { matchPath } from 'react-router-dom';
import type { WorkspaceKey } from '../../lib/workspace/messages';
import { SETTINGS_SECTIONS, settingsPath, type SettingsSection } from '../../lib/workspace/settings-route';
import type { GlyphName } from './components/glyph';

interface PageBase {
  path: string;
  Page: ComponentType;
}

/** A translation mode; it shows a large illustration in the navigation. */
export interface ModePage extends PageBase {
  group: 'translate';
  labelKey: WorkspaceKey;
  illustration: string;
}

/** Saved material (history, favorites, glossaries, styles); it is reached from the menu at the foot of the rail and shows a small icon there. */
export interface LibraryPage extends PageBase {
  group: 'library';
  labelKey: WorkspaceKey;
  glyph: GlyphName;
}

/** One section of the settings; it is listed in the same menu as the saved material, under a divider, and is named from the page catalog. */
export interface SettingsPage extends PageBase {
  group: 'settings';
  section: SettingsSection;
  glyph: GlyphName;
}

export type WorkspacePage = ModePage | LibraryPage | SettingsPage;

const SETTINGS_GLYPHS: Record<SettingsSection, GlyphName> = { connection: 'plug', reading: 'eye', auto: 'swap', sites: 'globe', data: 'database' };

// One component serves every section, so moving between sections keeps the unsaved edits.
const SettingsRoute = lazy(() => import('./pages/settings'));

/** A page reached from another page, not from the navigation; `parent` is the navigation entry that stays selected. */
export interface DetailPage {
  path: string;
  parent: string;
  Page: ComponentType;
}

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
    group: 'translate',
    path: '/doc',
    labelKey: 'navDoc',
    illustration: 'tab-doc',
    Page: lazy(() => import('./pages/document')),
  },
  {
    group: 'translate',
    path: '/subtitle',
    labelKey: 'navSubtitle',
    illustration: 'tab-subtitle',
    Page: lazy(() => import('./pages/subtitle')),
  },
  {
    group: 'translate',
    path: '/image',
    labelKey: 'navImage',
    illustration: 'tab-image',
    Page: lazy(() => import('./pages/image')),
  },
  {
    group: 'translate',
    path: '/graphic',
    labelKey: 'navGraphic',
    illustration: 'tab-graphic',
    Page: lazy(() => import('./pages/graphic')),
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
  ...SETTINGS_SECTIONS.map((section): SettingsPage => ({ group: 'settings', path: settingsPath(section), section, glyph: SETTINGS_GLYPHS[section], Page: SettingsRoute })),
];

const ImagePage = lazy(() => import('./pages/image'));

export const DETAIL_PAGES: DetailPage[] = [
  { path: '/image/:id', parent: '/image', Page: ImagePage },
  { path: '/graphic/:id', parent: '/graphic', Page: lazy(() => import('./pages/graphic-editor')) },
  { path: '/read/:id', parent: '/doc', Page: lazy(() => import('./pages/reader')) },
];

/** The navigation entry a location belongs to. */
export function navigationPath(pathname: string): string | null {
  const own = WORKSPACE_PAGES.find((page) => pathname.startsWith(page.path));
  if (own) return own.path;
  return DETAIL_PAGES.find((page) => matchPath(page.path, pathname))?.parent ?? null;
}
