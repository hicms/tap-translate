import { Suspense, useEffect, type MouseEvent, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from '@astryxdesign/core/AppShell';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Icon } from '@astryxdesign/core/Icon';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { LinkProvider } from '@astryxdesign/core/Link';
import { SideNav, SideNavHeading, SideNavItem } from '@astryxdesign/core/SideNav';
import { LayerProvider } from '@astryxdesign/core/Layer';
import { ToastViewport } from '@astryxdesign/core/Toast';
import { LocaleProvider, useLocale } from '../../ui/locale';
import type { Settings } from '../../lib/types';
import { AppLink } from './link';
import { useWorkspaceSettings, WorkspaceSettingsProvider } from './settings-context';
import { Glyph } from './components/glyph';
import { PageSkeleton } from './components/page-skeleton';
import { startDocQueue } from '../../lib/workspace/doc-host';
import { SETTINGS_LABEL_KEYS } from '../../lib/workspace/settings-route';
import { DETAIL_PAGES, navigationPath, WORKSPACE_PAGES } from './routes';
import { useWorkspaceText } from './use-text';
import { WindowFrame } from './window-frame';

function Navigation() {
  const text = useWorkspaceText();
  const { t: uiText } = useLocale();
  const active = navigationPath(useLocation().pathname);
  const modes = WORKSPACE_PAGES.filter((page) => page.group === 'translate');
  const library = WORKSPACE_PAGES.filter((page) => page.group === 'library');
  const settings = WORKSPACE_PAGES.filter((page) => page.group === 'settings');
  const selected = (path: string) => (path === active ? <Glyph name="check" size={18} /> : undefined);
  return (
    <SideNav
      aria-label={text('navLabel')}
      header={
        <SideNavHeading
          heading="云译"
          headingHref={WORKSPACE_PAGES[0]!.path}
          icon={<img src="icons/icon48.png" alt="" width={28} height={28} />}
        />
      }
      // Saved material and the settings sit at the foot of the rail under one name and open from a menu, so the rail keeps the modes.
      // The entry is a large row like the modes, which keeps its label in the same column as theirs.
      footer={
        <DropdownMenu
          placement="above"
          renderTrigger={({ ref, onClick, ...trigger }) => (
            <SideNavItem
              {...trigger}
              // SideNavItem writes its own aria-expanded and aria-controls after the props it is given, and leaves both
              // out when it has no children, so the menu's state is put back on the row here.
              ref={(element) => {
                ref(element);
                if (element) {
                  element.setAttribute('aria-expanded', String(trigger['aria-expanded']));
                  element.setAttribute('aria-controls', trigger['aria-controls']);
                }
              }}
              // SideNavItem types its click handler against Element, while the row it renders is a button.
              onClick={(event) => onClick(event as MouseEvent<HTMLElement>)}
              label={text('navMine')}
              size="lg"
              icon={<Glyph name="user" size={36} />}
              endContent={<Icon icon="chevronDown" size="sm" color="secondary" />}
              isSelected={[...library, ...settings].some((page) => page.path === active)}
            />
          )}
          // Four settings rows go past the menu's default height cap.
          menuMaxHeight={480}
          items={[
            ...library.map((page) => ({
              id: page.path,
              label: text(page.labelKey),
              href: page.path,
              icon: <Glyph name={page.glyph} size={20} />,
              endContent: selected(page.path),
            })),
            { type: 'divider' as const },
            ...settings.map((page) => ({
              id: page.path,
              label: uiText(SETTINGS_LABEL_KEYS[page.section]),
              href: page.path,
              icon: <Glyph name={page.glyph} size={20} />,
              endContent: selected(page.path),
            })),
          ]}
        />
      }
    >
      {modes.map((page) => {
        const icon = <img src={`workspace/illustrations/${page.illustration}.png`} alt="" width={36} height={36} draggable={false} />;
        return (
          <SideNavItem
            key={page.path}
            label={text(page.labelKey)}
            href={page.path}
            size="lg"
            icon={icon}
            selectedIcon={icon}
            isSelected={page.path === active}
          />
        );
      })}
    </SideNav>
  );
}

function Content() {
  // Translating a document is done by the open workspace page, which stops when the last one closes.
  useEffect(() => startDocQueue(), []);
  return (
    <Layout
      content={
        <LayoutContent isScrollable>
          <Suspense fallback={<PageSkeleton hasHeading />}>
            <Routes>
              {[...WORKSPACE_PAGES, ...DETAIL_PAGES].map(({ path, Page }) => (
                <Route key={path} path={path} element={<Page />} />
              ))}
              <Route path="*" element={<Navigate to={WORKSPACE_PAGES[0]!.path} replace />} />
            </Routes>
          </Suspense>
        </LayoutContent>
      }
    />
  );
}

// The language follows the saved settings, so saving a new one on the settings page changes the whole workspace.
function Localized({ children }: { children: ReactNode }) {
  return (
    <LocaleProvider locale={useWorkspaceSettings().uiLocale} title="workspaceTitle">
      {children}
    </LocaleProvider>
  );
}

export function WorkspaceApp({ settings }: { settings: Settings }) {
  return (
    <WorkspaceSettingsProvider initial={settings}>
      <Localized>
        <LinkProvider component={AppLink}>
          <LayerProvider>
            <ToastViewport position="bottomEnd">
              <HashRouter>
                <WindowFrame>
                  <AppShell variant="wash" sideNav={<Navigation />}>
                    <Content />
                  </AppShell>
                </WindowFrame>
              </HashRouter>
            </ToastViewport>
          </LayerProvider>
        </LinkProvider>
      </Localized>
    </WorkspaceSettingsProvider>
  );
}
