import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { loadWindowMode, saveWindowMode, type WindowMode } from '../../lib/workspace/window-pref';
import { useWorkspaceText } from './use-text';
import './window-frame.css';

const icon = {
  width: 14,
  height: 14,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
} as const;

function ShrinkIcon() {
  return (
    <svg {...icon}>
      <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
    </svg>
  );
}

function MaximizeIcon() {
  return (
    <svg {...icon}>
      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </svg>
  );
}

interface WindowState {
  mode: WindowMode;
  toggle: () => void;
}

const WindowContext = createContext<WindowState | null>(null);

/** Lets the workspace fill the page or sit in a smaller panel; the browser window itself is never resized. */
export function WindowFrame({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<WindowMode>(loadWindowMode);
  const state = useMemo<WindowState>(() => ({
    mode,
    toggle: () => {
      const next: WindowMode = mode === 'compact' ? 'max' : 'compact';
      saveWindowMode(next);
      setMode(next);
    },
  }), [mode]);
  return (
    <WindowContext.Provider value={state}>
      <div className="ws-stage" data-window={mode}>
        <div className="ws-window">{children}</div>
      </div>
    </WindowContext.Provider>
  );
}

/** Switches between the full page and the small panel; renders nothing outside a frame. */
export function WindowModeButton() {
  const text = useWorkspaceText();
  const state = useContext(WindowContext);
  if (!state) return null;
  const compact = state.mode === 'compact';
  return (
    <Button
      id="windowModeBtn"
      variant="ghost"
      size="sm"
      icon={compact ? <MaximizeIcon /> : <ShrinkIcon />}
      label={text(compact ? 'windowMaximize' : 'windowCompact')}
      onClick={state.toggle}
    />
  );
}
