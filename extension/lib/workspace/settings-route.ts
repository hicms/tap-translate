// The settings live in the workspace, one route per section; the popup and the setup page link to the same routes.

export const SETTINGS_SECTIONS = ['connection', 'reading', 'auto', 'sites', 'data'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** The page-catalog key that names each section, in the menu and as the page title. */
export const SETTINGS_LABEL_KEYS: Record<SettingsSection, string> = {
  connection: 'navConnection',
  reading: 'navReading',
  auto: 'navAuto',
  sites: 'navSites',
  data: 'navData',
};

export function settingsPath(section: SettingsSection = 'connection'): string {
  return `/settings/${section}`;
}

/** The hash that opens a section on the workspace page. */
export function settingsHash(section: SettingsSection = 'connection'): string {
  return `#${settingsPath(section)}`;
}

export function settingsSection(pathname: string): SettingsSection | undefined {
  return SETTINGS_SECTIONS.find((section) => pathname === settingsPath(section));
}
