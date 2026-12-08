// Page side of the workspace port. Each call opens its own port, so cancelling
// one engine's request never touches the others in a side-by-side comparison.

import { TapTranslateError } from '../errors';
import {
  WORKSPACE_PORT_NAME,
  type WorkspaceEvent,
  type WorkspaceExplainRequest,
  type WorkspaceRequest,
  type WorkspaceTranslateRequest,
} from './protocol';

export interface ClientOptions {
  signal?: AbortSignal;
  onDelta?: (piece: string) => void;
}

type Input<T> = Omit<T, 'requestId' | 'action'>;

function newRequestId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `ws-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isEvent(value: unknown, requestId: string): value is WorkspaceEvent {
  return Boolean(value && typeof value === 'object'
    && (value as WorkspaceEvent).requestId === requestId
    && ['wsDelta', 'wsDone', 'wsError'].includes((value as WorkspaceEvent).action));
}

function request(
  message: Input<WorkspaceTranslateRequest> & { action: 'wsTranslate' } | Input<WorkspaceExplainRequest> & { action: 'wsExplain' },
  options: ClientOptions,
): Promise<string> {
  const requestId = newRequestId();
  return new Promise<string>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const port = chrome.runtime.connect({ name: WORKSPACE_PORT_NAME });
    let settled = false;

    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', onAbort);
      try {
        port.disconnect();
      } catch {
        /* already closed */
      }
      outcome();
    };
    const onAbort = () => {
      try {
        port.postMessage({ action: 'wsCancel', requestId } satisfies WorkspaceRequest);
      } catch {
        /* port gone */
      }
      finish(() => reject(new DOMException('Aborted', 'AbortError')));
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    port.onMessage.addListener((event: unknown) => {
      if (!isEvent(event, requestId)) return;
      if (event.action === 'wsDelta') options.onDelta?.(event.text);
      else if (event.action === 'wsDone') finish(() => resolve(event.text));
      else finish(() => reject(new TapTranslateError(event.code, { detail: event.error })));
    });
    port.onDisconnect.addListener(() => {
      finish(() => reject(options.signal?.aborted
        ? new DOMException('Aborted', 'AbortError')
        : new TapTranslateError('UPSTREAM_UNAVAILABLE', {
          detail: chrome.runtime.lastError?.message || 'translation port disconnected',
        })));
    });

    try {
      port.postMessage({ ...message, requestId } as WorkspaceRequest);
    } catch (error) {
      finish(() => reject(error instanceof Error ? error : new Error(String(error))));
    }
  });
}

export function translateInWorkspace(
  input: Input<WorkspaceTranslateRequest>, options: ClientOptions = {},
): Promise<string> {
  return request({ ...input, action: 'wsTranslate' }, options);
}

export function explainInWorkspace(input: Input<WorkspaceExplainRequest>, options: ClientOptions = {}): Promise<string> {
  return request({ ...input, action: 'wsExplain' }, options);
}
