// Background side of the workspace port: resolves the chosen provider and model,
// runs the translation or explanation and streams the result back.

import { TapTranslateError, toUserFacingError } from '../errors';
import { getSettings } from '../settings/storage';
import { resolveEngine } from './engine';
import { explainText } from './explain';
import { WORKSPACE_PORT_NAME, workspaceRequestSchema, type WorkspaceEvent, type WorkspaceRequest } from './protocol';
import { translateText } from './translate';

export interface WorkspacePortHooks {
  /** Called when a request starts and ends so the worker can stay alive while it runs. */
  onRequestStart: () => void;
  onRequestEnd: () => void;
}

/** Only the extension's own workspace page may use the port; it carries no tab. */
export function isWorkspacePort(port: chrome.runtime.Port): boolean {
  if (port.name !== WORKSPACE_PORT_NAME || port.sender?.id !== chrome.runtime.id || !port.sender.url) return false;
  // The sender URL carries the router's #/route, which says nothing about who the sender is.
  return port.sender.url.split(/[?#]/)[0] === chrome.runtime.getURL('workspace.html');
}

function messageOf(error: unknown): string {
  return error instanceof TapTranslateError ? (error.detail || error.code) : (error instanceof Error ? error.message : String(error));
}

async function run(request: Exclude<WorkspaceRequest, { action: 'wsCancel' }>, signal: AbortSignal, send: (event: WorkspaceEvent) => void): Promise<void> {
  const engine = resolveEngine(await getSettings(), request.providerId, request.modelId);
  if (request.action === 'wsExplain') {
    const text = await explainText(request.text, request.to, engine, { signal });
    send({ action: 'wsDone', requestId: request.requestId, text });
    return;
  }
  const options = {
    from: request.from, to: request.to, mode: request.mode, stylePrompt: request.stylePrompt, entries: request.entries,
  };
  const text = await translateText(request.text, engine, options, {
    signal,
    onDelta: request.stream ? (piece) => send({ action: 'wsDelta', requestId: request.requestId, text: piece }) : undefined,
  });
  send({ action: 'wsDone', requestId: request.requestId, text });
}

export function handleWorkspacePort(port: chrome.runtime.Port, hooks: WorkspacePortHooks): void {
  const controllers = new Map<string, AbortController>();
  const send = (event: WorkspaceEvent) => {
    try {
      port.postMessage(event);
    } catch {
      /* port gone */
    }
  };

  port.onDisconnect.addListener(() => {
    for (const controller of controllers.values()) controller.abort();
    controllers.clear();
  });

  port.onMessage.addListener((raw: unknown) => {
    const parsed = workspaceRequestSchema.safeParse(raw);
    if (!parsed.success) {
      // Dropping it silently would leave the page waiting for an answer that never comes.
      const requestId = (raw as { requestId?: unknown } | null)?.requestId;
      if (typeof requestId === 'string' && requestId) {
        const issue = parsed.error.issues[0];
        const where = issue?.path.join('.') || 'request';
        send({ action: 'wsError', requestId, code: 'RESPONSE_MALFORMED', error: `invalid request: ${where}: ${issue?.message ?? 'rejected'}` });
      }
      return;
    }
    const request = parsed.data;
    if (request.action === 'wsCancel') {
      controllers.get(request.requestId)?.abort();
      controllers.delete(request.requestId);
      return;
    }
    if (controllers.has(request.requestId)) return;

    const controller = new AbortController();
    controllers.set(request.requestId, controller);
    hooks.onRequestStart();
    void run(request, controller.signal, send)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const user = toUserFacingError(error);
        console.error('[TapTranslate] workspace request failed:', user.code, messageOf(error));
        send({ action: 'wsError', requestId: request.requestId, code: user.code, error: user.detail || user.code });
      })
      .finally(() => {
        controllers.delete(request.requestId);
        hooks.onRequestEnd();
      });
  });
}
