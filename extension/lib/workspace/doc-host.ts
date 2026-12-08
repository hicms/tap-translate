// Runs the document queue inside the workspace page. Several workspace tabs may be open, but a Web Lock
// lets only one of them work the queue; when it closes, the next one takes over and resumes.

import { getSettings } from '../settings/storage';
import { translateInWorkspace } from './client';
import { createDocQueue, type DocQueue } from './doc-queue';
import { hasApiHostPermissions } from './permission';
import { workspaceStore } from './store';

const LOCK_NAME = 'tap-translate-doc-queue';
const CHANNEL_NAME = 'tap-translate-docs';

type QueueMessage = { kind: 'kick' } | { kind: 'cancel'; id: string };

let local: DocQueue | null = null;

function post(message: QueueMessage): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.postMessage(message);
  channel.close();
}

/** Tells whichever tab runs the queue that a document was added, retried or restarted. */
export function kickDocQueue(): void {
  local?.kick();
  post({ kind: 'kick' });
}

/** Stops a document's current translation, in whichever tab it runs. */
export function cancelDocRun(id: string): void {
  local?.cancel(id);
  post({ kind: 'cancel', id });
}

/** Starts working the queue from this page; the returned function stops it. */
export function startDocQueue(): () => void {
  if (typeof indexedDB === 'undefined') return () => undefined;
  const queue = createDocQueue({
    store: workspaceStore,
    getSettings,
    translate: (request, signal) => translateInWorkspace(request, { signal }),
    hasPermission: hasApiHostPermissions,
  });
  local = queue;
  const stop = new AbortController();
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL_NAME);
  if (channel) {
    channel.onmessage = (event: MessageEvent<QueueMessage>) => {
      if (event.data?.kind === 'kick') queue.kick();
      else if (event.data?.kind === 'cancel') queue.cancel(event.data.id);
    };
  }
  const report = (error: unknown) => {
    if (!stop.signal.aborted) console.error('[TapTranslate] document queue stopped:', error);
  };
  if (navigator.locks) {
    navigator.locks.request(LOCK_NAME, { signal: stop.signal }, () => queue.run(stop.signal)).catch(report);
  } else {
    queue.run(stop.signal).catch(report);
  }
  return () => {
    stop.abort();
    channel?.close();
    if (local === queue) local = null;
  };
}
