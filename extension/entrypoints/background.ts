import { configForFrame, frameConfigRequestSchema } from '../lib/settings/frame-config';
import {
  getSettings, saveSettings, effectiveForHost, hostOf, upsertSiteRule,
} from '../lib/settings/storage';
import { createDefaultSettings, normalizeInputTranslate, normalizeTargetLang } from '../lib/settings/schema';
import {
  activateAfterAccessGranted, injectIntoOpenTabs, syncInputTranslateScript,
} from '../lib/input-translate/register';
import { buildPublicSessionConfig } from '../lib/settings/session-config';
import {
  clearPendingSiteAuto, readPendingSiteAutos,
} from '../lib/settings/pending-site-auto';
import { translateTexts } from '../lib/provider';
import { sitePromptFor } from '../lib/sites/prompts';
import { ensureCatalogs, getUiMessage } from '../lib/i18n';
import {
  ensureContentScript,
  ensureFrameContentScript,
  isRestrictedUrl,
  originPattern,
  runSelectionInFrame,
  sendToContentFrames,
} from '../lib/inject';
import {
  PORT_NAME,
  type BatchRequestMsg,
  type BatchCancelMsg,
  type PortInboundMsg,
} from '../lib/messaging';
import { createFairGate, GLOBAL_TRANSLATE_LIMIT } from '../lib/scheduler/global-gate';
import { getOnboardingState, openOnboardingPage } from '../lib/settings/onboarding';
import { isConnectionConfigured } from '../lib/provider/connection';
import { createContextMenuManager } from '../lib/context-menu';
import { invalidateChangedCache } from '../lib/cache';
import { reconcileCloudSync, scheduleCloudSync, SYNC_ALARM } from '../lib/sync/cloud-sync';
import { handleWorkspacePort, isWorkspacePort } from '../lib/workspace/background';
import { WORKSPACE_PORT_NAME } from '../lib/workspace/protocol';
import { stagePendingImage } from '../lib/workspace/image/handoff';
import { openWorkspaceWindow } from '../lib/workspace/window';

const CONTEXT_MENU_ID = 'tap-translate-translate-selection';
const IMAGE_MENU_ID = 'tap-translate-translate-image';
const translateGate = createFairGate(GLOBAL_TRANSLATE_LIMIT);

function isBatchRequest(msg: PortInboundMsg): msg is BatchRequestMsg {
  return msg.action === 'translateBatch';
}

function isBatchCancel(msg: PortInboundMsg): msg is BatchCancelMsg {
  return msg.action === 'translateCancel';
}

function isActivatePendingSiteAutoMessage(message: unknown): message is { action: 'activatePendingSiteAuto'; tabId: number } {
  return Boolean(
    message
    && typeof message === 'object'
    && (message as { action?: unknown }).action === 'activatePendingSiteAuto'
    && typeof (message as { tabId?: unknown }).tabId === 'number',
  );
}

export default defineBackground(() => {
  const activatingSiteAutoTabs = new Set<number>();

  // MV3 kills the service worker after ~30s of *extension* idleness — and an
  // in-flight fetch does not reset that clock, while chrome API calls do.
  // Slow upstream batches (the port protocol allows 60s) would otherwise die
  // mid-flight, so ping a cheap API on an interval while batches are active.
  let activeBatches = 0;
  let keepAliveTimer: ReturnType<typeof setInterval> | null = null;

  function trackBatchStart(): void {
    activeBatches += 1;
    if (keepAliveTimer) return;
    keepAliveTimer = setInterval(() => {
      try {
        chrome.runtime.getPlatformInfo(() => void chrome.runtime.lastError);
      } catch {
        /* worker tearing down */
      }
    }, 20_000);
  }

  function trackBatchEnd(): void {
    activeBatches = Math.max(0, activeBatches - 1);
    if (activeBatches > 0 || !keepAliveTimer) return;
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }

  const contextMenuManager = createContextMenuManager(CONTEXT_MENU_ID, async (uiLocale) => {
    await ensureCatalogs();
    return getUiMessage('contextMenuTranslateSelection', null, uiLocale);
  });
  const imageMenuManager = createContextMenuManager(IMAGE_MENU_ID, async (uiLocale) => {
    await ensureCatalogs();
    return getUiMessage('contextMenuTranslateImage', null, uiLocale);
  }, ['image']);

  chrome.runtime.onInstalled.addListener((details) => {
    void (async () => {
      if (details.reason === 'install') {
        const stored = await getSettings();
        await saveSettings({ ...createDefaultSettings(), ...stored });
        const onboarding = await getOnboardingState();
        if (!onboarding.completed) openOnboardingPage();
      }
      const settings = await getSettings();
      // Install/update/reload is the only lifecycle that creates the item.
      // Context menus persist across ordinary MV3 service-worker cold starts.
      await Promise.all([contextMenuManager.recreate(settings.uiLocale), imageMenuManager.recreate(settings.uiLocale)]);
    })();
  });

  // Registered scripts persist across restarts; this repairs drift after updates or restores.
  void getSettings()
    .then((settings) => syncInputTranslateScript(settings.inputTranslate.enabled))
    .catch((error) => console.warn('[TapTranslate] input translation script sync failed:', error));

  // Alarms can be lost on browser restart; this worker wakes often, so only the schedule is repaired here.
  void scheduleCloudSync().catch((error) => console.warn('[TapTranslate] cloud sync schedule failed:', error));
  chrome.runtime.onStartup.addListener(() => { void reconcileCloudSync(); });
  chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === SYNC_ALARM) void reconcileCloudSync(); });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') invalidateChangedCache(changes);
    if (area === 'sync' && changes.inputTranslate) {
      const enabled = normalizeInputTranslate(changes.inputTranslate.newValue).enabled;
      const wasEnabled = normalizeInputTranslate(changes.inputTranslate.oldValue).enabled;
      void syncInputTranslateScript(enabled)
        .then(() => (enabled && !wasEnabled ? injectIntoOpenTabs() : undefined))
        .catch((error) => console.warn('[TapTranslate] input translation script sync failed:', error));
    }
    if (area === 'sync' && changes.uiLocale) {
      void (async () => {
        const settings = await getSettings();
        await Promise.all([
          contextMenuManager.updateOrRecreate(settings.uiLocale),
          imageMenuManager.updateOrRecreate(settings.uiLocale),
        ]);
      })();
    }
  });

  // Access granted later, from Settings or the browser's own site access controls, has to take
  // effect at once instead of at the next restart or page load.
  chrome.permissions.onAdded.addListener((added) => {
    if (!added.origins?.length) return;
    void getSettings()
      .then((settings) => (settings.inputTranslate.enabled ? activateAfterAccessGranted() : undefined))
      .catch((error) => console.warn('[TapTranslate] input translation script sync failed:', error));
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === IMAGE_MENU_ID) {
      void openImageInWorkspace(info, tab);
      return;
    }
    if (info.menuItemId !== CONTEXT_MENU_ID || !tab?.id) return;
    const tabId = tab.id;
    const frameId = typeof info.frameId === 'number' ? info.frameId : 0;
    // Prefer menu-provided selectionText: clicking the item often clears
    // window.getSelection() before the content script runs.
    const selectedText = typeof info.selectionText === 'string' ? info.selectionText : '';

    // Start the target-frame liveness check immediately. It reuses a current
    // binding and injects only when missing/orphaned; repeated selections must
    // not re-execute tap-translate.js and accumulate overlay listeners.
    const frameReady = ensureFrameContentScript(tabId, frameId);

    void (async () => {
      const settings = await getSettings();
      const config = await buildPublicSessionConfig(settings, hostOf(tab.url));
      const targetReady = await frameReady;
      if (!targetReady && !(await ensureContentScript(tabId))) {
        console.warn('[TapTranslate] selection translate: inject failed for tab', tabId);
        try {
          await chrome.action.setBadgeText({ tabId, text: '!' });
          await chrome.action.setBadgeBackgroundColor({ tabId, color: '#b91c1c' });
        } catch {
          /* ignore */
        }
        return;
      }
      // Deliver via executeScript (same pattern as frame relay). tabs.sendMessage
      // to a just-injected frame is flaky after context-menu activeTab races.
      const delivered = await runSelectionInFrame(tabId, frameId, config, selectedText);
      if (!delivered) {
        console.warn('[TapTranslate] selection translate: frame did not handle message', {
          tabId,
          frameId,
        });
        try {
          await chrome.action.setBadgeText({ tabId, text: '!' });
          await chrome.action.setBadgeBackgroundColor({ tabId, color: '#b91c1c' });
        } catch {
          /* ignore */
        }
      } else {
        try {
          await chrome.action.setBadgeText({ tabId, text: '' });
        } catch {
          /* ignore */
        }
      }
    })();
  });

  async function openImageInWorkspace(info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab): Promise<void> {
    if (!info.srcUrl) return;
    try {
      const pending = await stagePendingImage({
        url: info.srcUrl,
        tabId: tab?.id,
        frameId: typeof info.frameId === 'number' ? info.frameId : 0,
      });
      await openWorkspaceWindow(`#/image?pending=${pending}`);
    } catch (error) {
      console.warn('[TapTranslate] image translate: could not open the workspace', error);
    }
  }

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name === WORKSPACE_PORT_NAME) {
      if (isWorkspacePort(port)) handleWorkspacePort(port, { onRequestStart: trackBatchStart, onRequestEnd: trackBatchEnd });
      else port.disconnect();
      return;
    }
    if (port.name !== PORT_NAME) return;
    // The toolbar popup has no tab. Content scripts still require one.
    const fromPopup = port.sender?.id === chrome.runtime.id
      && port.sender.url === chrome.runtime.getURL('popup.html');
    if (!fromPopup && !port.sender?.tab?.id) {
      try {
        port.disconnect();
      } catch {
        /* ignore */
      }
      return;
    }

    const controllers = new Map<string, AbortController>();

    port.onDisconnect.addListener(() => {
      for (const ac of controllers.values()) ac.abort();
      controllers.clear();
    });

    port.onMessage.addListener((raw: PortInboundMsg) => {
      if (isBatchCancel(raw)) {
        controllers.get(raw.requestId)?.abort();
        controllers.delete(raw.requestId);
        return;
      }
      if (!isBatchRequest(raw)) return;

      void (async () => {
        const ac = new AbortController();
        controllers.set(raw.requestId, ac);
        trackBatchStart();
        try {
          const settings = await getSettings();
          const targetLang = normalizeTargetLang(raw.targetLang ?? settings.targetLang);
          // The hostname comes from the browser-reported sender frame, never from the message.
          const sitePrompt = fromPopup ? '' : sitePromptFor(settings, hostOf(port.sender?.url));
          const translations = await translateGate.run(
            () => translateTexts(raw.texts, { ...settings, targetLang }, ac.signal, 0, raw.singleAttempt === true, { sitePrompt }),
            ac.signal,
          );
          if (ac.signal.aborted) return;
          port.postMessage({
            action: 'batchResult',
            requestId: raw.requestId,
            sessionId: raw.sessionId,
            success: true,
            translations,
          });
        } catch (err) {
          if (ac.signal.aborted) return;
          if (err instanceof DOMException && err.name === 'AbortError') return;
          const { TapTranslateError, toUserFacingError } = await import('../lib/errors');
          const uf = toUserFacingError(err);
          const message = err instanceof TapTranslateError
            ? (err.detail || err.code)
            : (err instanceof Error ? err.message : String(err));
          console.error('[TapTranslate] batch translation failed:', uf.code, message);
          try {
            port.postMessage({
              action: 'batchResult',
              requestId: raw.requestId,
              sessionId: raw.sessionId,
              success: false,
              error: uf.detail || uf.code,
              code: uf.code,
            });
          } catch {
            /* port gone */
          }
        } finally {
          controllers.delete(raw.requestId);
          trackBatchEnd();
        }
      })();
    });
  });

  async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab;
  }

  function sendToContent(tabId: number, message: Parameters<typeof sendToContentFrames>[1]): Promise<unknown> {
    return sendToContentFrames(tabId, message);
  }

  async function activatePendingSiteAuto(tabId: number): Promise<void> {
    if (activatingSiteAutoTabs.has(tabId)) return;
    activatingSiteAutoTabs.add(tabId);
    try {
      const pending = (await readPendingSiteAutos()).find((item) => item.tabId === tabId);
      if (!pending) return;

      const tab = await chrome.tabs.get(tabId).catch(() => undefined);
      if (
        !tab?.url
        || isRestrictedUrl(tab.url)
        || hostOf(tab.url) !== pending.host
        || originPattern(tab.url) !== pending.origin
      ) {
        await clearPendingSiteAuto(tabId);
        return;
      }

      const granted = await chrome.permissions.contains({ origins: [pending.origin] }).catch(() => false);
      if (!granted) return;

      const settings = await upsertSiteRule(pending.host, { auto: true, disabled: false });
      // The durable setting is written; no stale intent can enable a later tab.
      await clearPendingSiteAuto(tabId);
      if (!isConnectionConfigured(settings)) return;

      const eff = effectiveForHost(settings, pending.host);
      if (!eff.auto || eff.disabled) return;
      if (!(await ensureContentScript(tabId))) return;
      const config = await buildPublicSessionConfig(settings, pending.host, {
        mode: eff.mode,
        targetLang: eff.targetLang,
      });
      await sendToContent(tabId, { action: 'translatePage', config });
    } finally {
      activatingSiteAutoTabs.delete(tabId);
    }
  }

  async function activateSiteAutosForAddedOrigins(origins: string[]): Promise<void> {
    // The popup queues its intent immediately before opening the native
    // permission dialog. Retry briefly in case permissions.onAdded reaches the
    // worker before that storage write has become observable.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const pending = await readPendingSiteAutos();
      const matching = pending.filter((item) => origins.includes(item.origin));
      if (matching.length) {
        await Promise.all(matching.map((item) => activatePendingSiteAuto(item.tabId)));
        return;
      }
      if (attempt < 2) await new Promise<void>((resolve) => setTimeout(resolve, 100));
    }
  }

  chrome.permissions.onAdded.addListener((permissions) => {
    if (permissions.origins?.length) {
      void activateSiteAutosForAddedOrigins(permissions.origins);
    }
  });

  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (frameConfigRequestSchema.safeParse(message).success) {
      if (_sender.id !== chrome.runtime.id || !_sender.tab || !_sender.url) return undefined;
      void getSettings().then(settings => configForFrame(settings, _sender.url!, message)).then(
        config => sendResponse({ config }),
        () => sendResponse({ error: 'Invalid frame configuration' }),
      );
      return true;
    }

    if (!isActivatePendingSiteAutoMessage(message)) return undefined;
    void activatePendingSiteAuto(message.tabId).then(
      () => sendResponse({ success: true }),
      () => sendResponse({ success: false }),
    );
    return true;
  });

  // Auto-translate on navigation for sites the user opted in (and already
  // granted host permission for). Never prompts for permission here.
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.status !== 'complete' || isRestrictedUrl(tab.url)) return;
    void (async () => {
      const settings = await getSettings();
      if (!isConnectionConfigured(settings)) return;
      const host = hostOf(tab.url);
      const eff = effectiveForHost(settings, host);
      if (!eff.auto || eff.disabled) return;

      const pattern = originPattern(tab.url!);
      if (!pattern) return;
      const granted = await chrome.permissions.contains({ origins: [pattern] }).catch(() => false);
      if (!granted) return;

      if (!(await ensureContentScript(tabId))) return;
      const config = await buildPublicSessionConfig(settings, host, {
        mode: eff.mode,
        targetLang: eff.targetLang,
      });
      await sendToContent(tabId, { action: 'translatePage', config });
    })();
  });

  chrome.commands?.onCommand.addListener((command) => {
    void (async () => {
      const tab = await activeTab();
      if (!tab?.id) return;
      const settings = await getSettings();
      if (!isConnectionConfigured(settings)) {
        openOnboardingPage();
        return;
      }
      const host = hostOf(tab.url);
      const eff = effectiveForHost(settings, host);
      if (eff.disabled) return;
      if (!(await ensureContentScript(tab.id))) return;

      if (command === 'toggle-translate') {
        const status = (await sendToContent(tab.id, { action: 'getStatus' })) as
          | { count?: number; watching?: boolean }
          | null;
        if (status && (status.watching || (status.count ?? 0) > 0)) {
          await sendToContent(tab.id, { action: 'restoreOriginal' });
        } else {
          const config = await buildPublicSessionConfig(settings, host, {
            mode: eff.mode,
            targetLang: eff.targetLang,
          });
          await sendToContent(tab.id, { action: 'translatePage', config });
        }
      } else if (command === 'toggle-mode') {
        const mode = eff.mode === 'bilingual' ? 'replace' : 'bilingual';
        const next = await saveSettings({ mode });
        const config = await buildPublicSessionConfig(next, host, {
          mode,
          targetLang: eff.targetLang,
        });
        await sendToContent(tab.id, { action: 'toggleMode', config });
      }
    })();
  });
});
