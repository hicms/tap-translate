import { Suspense, useEffect, type MouseEvent } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from '@astryxdesign/core/AppShell';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Icon } from '@astryxdesign/core/Icon';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { LinkProvider } from '@astryxdesign/core/Link';
import { SideNav, SideNavHeading, SideNavItem } from '@astryxdesign/core/SideNav';
import { LayerProvider } from '@astryxdesign/core/Layer';
import { ToastViewport } from '@astryxdesign/core/Toast';
import { LocaleProvider } from '../../ui/locale';
import type { Settings } from '../../lib/types';
import { AppLink } from './link';
import { WorkspaceSettingsProvider } from './settings-context';
import { Glyph } from './components/glyph';
import { PageSkeleton } from './components/page-skeleton';
import { startDocQueue } from '../../lib/workspace/doc-host';
import { DETAIL_PAGES, navigationPath, WORKSPACE_PAGES } from './routes';
import { useWorkspaceText } from './use-text';
import { WindowFrame } from './window-frame';

function Navigation() {
  const text = useWorkspaceText();
  const active = navigationPath(useLocation().pathname);
  const modes = WORKSPACE_PAGES.filter((page) => page.group === 'translate');
  const library = WORKSPACE_PAGES.filter((page) => page.group === 'library');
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
      // Saved material sits at the foot of the rail under one name and opens from a menu, so the rail keeps the modes.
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
              isSelected={library.some((page) => page.path === active)}
            />
          )}
          items={library.map((page) => ({
            id: page.path,
            label: text(page.labelKey),
            href: page.path,
            icon: <Glyph name={page.glyph} size={20} />,
            endContent: page.path === active ? <Glyph name="check" size={18} /> : undefined,
          }))}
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

export function WorkspaceApp({ settings }: { settings: Settings }) {
  return (
    <LocaleProvider locale={settings.uiLocale} title="workspaceTitle">
      <LinkProvider component={AppLink}>
        <LayerProvider>
          <ToastViewport position="bottomEnd">
            <WorkspaceSettingsProvider initial={settings}>
              <HashRouter>
                <WindowFrame>
                  <AppShell variant="wash" sideNav={<Navigation />}>
                    <Content />
                  </AppShell>
                </WindowFrame>
              </HashRouter>
            </WorkspaceSettingsProvider>
          </ToastViewport>
        </LayerProvider>
      </LinkProvider>
    </LocaleProvider>
  );
}
