import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAbortError, TapTranslateError } from '../lib/errors';
import { parseSettings } from '../lib/settings/schema';
import type { Settings } from '../lib/types';
import { handleWorkspacePort, isWorkspacePort } from '../lib/workspace/background';
import { explainInWorkspace, translateInWorkspace } from '../lib/workspace/client';
import { WORKSPACE_PORT_NAME } from '../lib/workspace/protocol';

vi.mock('../lib/settings/storage', () => ({ getSettings: vi.fn() }));
const { getSettings } = await import('../lib/settings/storage');

type Listener = (value: unknown) => void;

class FakePort {
  peer!: FakePort;
  readonly messages: unknown[] = [];
  private readonly message: Listener[] = [];
  private readonly disconnects: Array<() => void> = [];
  disconnected = false;
  sender?: { id?: string; url?: string };
  constructor(readonly name: string) {}
  postMessage = (value: unknown) => {
    if (this.disconnected) throw new Error('Attempting to use a disconnected port object');
    this.peer.messages.push(value);
    queueMicrotask(() => this.peer.message.forEach((listener) => listener(value)));
  };
  disconnect = () => {
    if (this.disconnected) return;
    this.disconnected = true;
    this.peer.disconnected = true;
    queueMicrotask(() => this.peer.disconnects.forEach((listener) => listener()));
  };
  onMessage = { addListener: (listener: Listener) => this.message.push(listener) };
  onDisconnect = { addListener: (listener: () => void) => this.disconnects.push(listener) };
}

function connectedPair(name: string): { client: FakePort; server: FakePort } {
  const client = new FakePort(name);
  const server = new FakePort(name);
  client.peer = server;
  server.peer = client;
  return { client, server };
}

function settings(): Settings {
  return parseSettings({
    schemaVersion: 4,
    connectionMode: 'direct',
    apiBase: 'https://api.example.com/v1',
    apiKey: 'sk-test',
    model: 'test-model',
    targetLang: 'zh-CN',
    uiLocale: 'en',
    mode: 'bilingual',
    maxConcurrent: 3,
    batchSize: 6,
    customHeaders: {},
    siteRules: [],
    revision: 0,
  });
}

function sse(text: string): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const piece of text.match(/[\s\S]{1,2}/g) ?? []) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

const hooks = { onRequestStart: vi.fn(), onRequestEnd: vi.fn() };
let servers: FakePort[];

const request = {
  text: 'Hello', from: 'en', to: 'zh', mode: 'standard' as const, stylePrompt: '', entries: [], stream: true,
};

beforeEach(() => {
  servers = [];
  hooks.onRequestStart.mockClear();
  hooks.onRequestEnd.mockClear();
  vi.mocked(getSettings).mockResolvedValue(settings());
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'ext-id',
      getURL: (path: string) => `chrome-extension://ext-id/${path}`,
      connect: ({ name }: { name: string }) => {
        const { client, server } = connectedPair(name);
        servers.push(server);
        handleWorkspacePort(server as unknown as chrome.runtime.Port, hooks);
        return client;
      },
      lastError: undefined,
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('workspace port', () => {
  it('streams deltas to the page and resolves with the full text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => sse('你好')));
    const pieces: string[] = [];
    const text = await translateInWorkspace(request, { onDelta: (piece) => pieces.push(piece) });
    expect(text).toBe('你好');
    expect(pieces.join('')).toBe('你好');
    expect(hooks.onRequestStart).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(hooks.onRequestEnd).toHaveBeenCalledOnce());
  });

  it('resolves the active provider, and sends the key only upstream', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '好' } }] }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await translateInWorkspace({ ...request, stream: false })).toBe('好');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
    expect(JSON.stringify(servers[0]!.peer.messages)).not.toContain('sk-test');
  });

  it('returns the explanation text', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      return new Response(JSON.stringify({ choices: [{ message: { content: `T(${body.messages.at(-1)!.content.length})` } }] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }));
    expect(await explainInWorkspace({ text: 'hello', to: 'zh' })).toContain('**译文**：T(');
  });

  it('maps an upstream failure to a coded error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":{"message":"bad key"}}', { status: 401 })));
    await expect(translateInWorkspace(request)).rejects.toMatchObject({ code: 'AUTH_INVALID' });
    await vi.waitFor(() => expect(hooks.onRequestEnd).toHaveBeenCalledOnce());
  });

  it('reports a missing provider as a configuration error without calling upstream', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const error = await translateInWorkspace({ ...request, providerId: 'missing' }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TapTranslateError);
    expect(error).toMatchObject({ code: 'CONFIG_REQUIRED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('cancels the upstream request when the page aborts', async () => {
    let upstream: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((_url: unknown, init?: RequestInit) => {
      upstream = init?.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    }));
    const controller = new AbortController();
    const pending = translateInWorkspace(request, { signal: controller.signal });
    await vi.waitFor(() => expect(upstream).toBeDefined());
    controller.abort();
    await expect(pending).rejects.toSatisfy(isAbortError);
    await vi.waitFor(() => expect(upstream?.aborted).toBe(true));
    await vi.waitFor(() => expect(hooks.onRequestEnd).toHaveBeenCalledOnce());
  });

  it('ignores messages that name no request', async () => {
    const { client, server } = connectedPair(WORKSPACE_PORT_NAME);
    handleWorkspacePort(server as unknown as chrome.runtime.Port, hooks);
    client.postMessage('nonsense');
    client.postMessage({ action: 'wsTranslate', text: 'x' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(client.messages).toEqual([]);
    expect(hooks.onRequestStart).not.toHaveBeenCalled();
  });

  it('answers a rejected request with an error instead of leaving the page waiting', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const error = await translateInWorkspace({ ...request, stylePrompt: 'x'.repeat(2001) }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TapTranslateError);
    expect(error).toMatchObject({ code: 'RESPONSE_MALFORMED' });
    expect((error as TapTranslateError).detail).toContain('stylePrompt');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(hooks.onRequestStart).not.toHaveBeenCalled();
  });

  it('accepts only the extension\'s own workspace page', () => {
    const port = (overrides: Partial<{ name: string; id: string; url: string }>) => ({
      name: overrides.name ?? WORKSPACE_PORT_NAME,
      sender: { id: overrides.id ?? 'ext-id', url: overrides.url ?? 'chrome-extension://ext-id/workspace.html' },
    }) as unknown as chrome.runtime.Port;
    expect(isWorkspacePort(port({}))).toBe(true);
    expect(isWorkspacePort(port({ url: 'chrome-extension://ext-id/workspace.html#/text' }))).toBe(true);
    expect(isWorkspacePort(port({ url: 'chrome-extension://ext-id/popup.html#/workspace.html' }))).toBe(false);
    expect(isWorkspacePort(port({ url: 'chrome-extension://ext-id/popup.html' }))).toBe(false);
    expect(isWorkspacePort(port({ id: 'other' }))).toBe(false);
    expect(isWorkspacePort(port({ name: 'something-else' }))).toBe(false);
    expect(isWorkspacePort({ name: WORKSPACE_PORT_NAME, sender: { id: 'ext-id', url: 'https://evil.example/', tab: { id: 1 } } } as unknown as chrome.runtime.Port)).toBe(false);
  });
});
