import { Suspense } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from '@astryxdesign/core/AppShell';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { LinkProvider } from '@astryxdesign/core/Link';
import { SideNav, SideNavHeading, SideNavItem } from '@astryxdesign/core/SideNav';
import { Spinner } from '@astryxdesign/core/Spinner';
import { LayerProvider } from '@astryxdesign/core/Layer';
import { ToastViewport } from '@astryxdesign/core/Toast';
import { LocaleProvider } from '../../ui/locale';
import type { Settings } from '../../lib/types';
import { AppLink } from './link';
import { WorkspaceSettingsProvider } from './settings-context';
import { WORKSPACE_PAGES } from './routes';
import { useWorkspaceText } from './use-text';

function Navigation() {
  const text = useWorkspaceText();
  const { pathname } = useLocation();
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
      {WORKSPACE_PAGES.map((page) => {
        const icon = (
          <img src={`workspace/illustrations/${page.illustration}.png`} alt="" width={36} height={36} draggable={false} />
        );
        return (
          <SideNavItem
            key={page.path}
            label={text(page.labelKey)}
            href={page.path}
            size="lg"
            icon={icon}
            selectedIcon={icon}
            isSelected={pathname.startsWith(page.path)}
          />
        );
      })}
    </SideNav>
  );
}

function Content() {
  const text = useWorkspaceText();
  return (
    <Layout
      content={
        <LayoutContent isScrollable>
          <Suspense fallback={<Spinner label={text('loading')} />}>
            <Routes>
              {WORKSPACE_PAGES.map(({ path, Page }) => (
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
