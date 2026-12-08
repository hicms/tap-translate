import { Suspense, useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from '@astryxdesign/core/AppShell';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { LinkProvider } from '@astryxdesign/core/Link';
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { Spinner } from '@astryxdesign/core/Spinner';
import { LayerProvider } from '@astryxdesign/core/Layer';
import { ToastViewport } from '@astryxdesign/core/Toast';
import { LocaleProvider } from '../../ui/locale';
import type { Settings } from '../../lib/types';
import { AppLink } from './link';
import { WorkspaceSettingsProvider } from './settings-context';
import { Glyph } from './components/glyph';
import { startDocQueue } from '../../lib/workspace/doc-host';
import { DETAIL_PAGES, navigationPath, WORKSPACE_PAGES, type WorkspacePage } from './routes';
import { useWorkspaceText } from './use-text';

function Navigation() {
  const text = useWorkspaceText();
  const active = navigationPath(useLocation().pathname);
  const item = (page: WorkspacePage) => {
    const isMode = page.group === 'translate';
    const icon = isMode
      ? <img src={`workspace/illustrations/${page.illustration}.png`} alt="" width={36} height={36} draggable={false} />
      : <Glyph name={page.glyph} size={20} />;
    return (
      <SideNavItem
        key={page.path}
        label={text(page.labelKey)}
        href={page.path}
        size={isMode ? 'lg' : 'md'}
        icon={icon}
        selectedIcon={icon}
        isSelected={page.path === active}
      />
    );
  };
  return (
    <SideNav
      aria-label={text('navLabel')}
      header={
        <SideNavHeading
          heading="TapTranslate"
          headingHref={WORKSPACE_PAGES[0]!.path}
          icon={<img src="icons/icon48.png" alt="" width={28} height={28} />}
        />
      }
    >
      {WORKSPACE_PAGES.filter((page) => page.group === 'translate').map(item)}
      <SideNavSection title={text('navLibrary')}>
        {WORKSPACE_PAGES.filter((page) => page.group === 'library').map(item)}
      </SideNavSection>
    </SideNav>
  );
}

function Content() {
  const text = useWorkspaceText();
  // Translating a document is done by the open workspace page, which stops when the last one closes.
  useEffect(() => startDocQueue(), []);
  return (
    <Layout
      content={
        <LayoutContent isScrollable>
          <Suspense fallback={<Spinner label={text('loading')} />}>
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

export function WorkspaceApp({ settings }: { settings: Settings }) {
  return (
    <LocaleProvider locale={settings.uiLocale} title="workspaceTitle">
      <LinkProvider component={AppLink}>
        <LayerProvider>
          <ToastViewport position="bottomEnd">
            <WorkspaceSettingsProvider initial={settings}>
              <HashRouter>
                <AppShell variant="wash" sideNav={<Navigation />}>
                  <Content />
                </AppShell>
              </HashRouter>
            </WorkspaceSettingsProvider>
          </ToastViewport>
        </LayerProvider>
      </LinkProvider>
    </LocaleProvider>
  );
}
