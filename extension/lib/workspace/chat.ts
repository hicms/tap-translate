// One OpenAI-compatible chat completion for the workspace, optionally streamed (SSE).
// Request headers, model parameters, local-endpoint handling and error codes are
// the page-translation ones; only the streaming consumption is new.

import { buildRequestHeaders } from '../settings/schema';
import {
  TapTranslateError, classifyHttpStatus, httpErrorDetail, isAbortError,
} from '../errors';
import { applyModelParameters } from '../provider/parameters';
import { fetchCompletion } from '../provider/local-request';
import type { ChatMessage } from './prompt';
import type { WorkspaceEngine } from './engine';

export const UPSTREAM_TIMEOUT_MS = 120_000;
const RETRY_DELAY_MS = 300;

/** Drops leading whitespace of the first piece and holds trailing whitespace back until more text follows. */
export class TrimEmitter {
  private started = false;
  private pending = '';

  constructor(private readonly emit: (piece: string) => void) {}

  push(delta: string): void {
    let piece = delta;
    if (!this.started) {
      piece = piece.replace(/^\s+/, '');
      if (!piece) return;
      this.started = true;
    }
    const body = piece.replace(/\s+$/, '');
    const whitespace = piece.slice(body.length);
    if (body) {
      const out = this.pending + body;
      this.pending = whitespace;
      this.emit(out);
    } else {
      this.pending += whitespace;
    }
  }
}

export interface ChatOptions {
  signal?: AbortSignal;
  /** When set the request is streamed and every piece of text is passed here. */
  onDelta?: (piece: string) => void;
}

class RetryableUpstreamError extends TapTranslateError {}

function tokenLimit(messages: ChatMessage[]): number {
  const chars = messages.reduce((total, message) => total + message.content.length, 0);
  return Math.min(8192, Math.max(1024, chars * 3 + 128));
}

function parseSseLine(line: string): string {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) return '';
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === '[DONE]') return '';
  try {
    const content = (JSON.parse(payload) as { choices?: Array<{ delta?: { content?: unknown } }> })
      ?.choices?.[0]?.delta?.content;
    return typeof content === 'string' ? content : '';
  } catch {
    return '';
  }
}

async function readStream(body: ReadableStream<Uint8Array>, onPiece: (piece: string) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const piece = parseSseLine(buffer.slice(0, newline));
        if (piece) onPiece(piece);
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode();
    const piece = parseSseLine(buffer);
    if (piece) onPiece(piece);
  } finally {
    reader.releaseLock();
  }
}

async function attempt(
  engine: WorkspaceEngine, messages: ChatMessage[], options: ChatOptions, onEmitted: () => void,
): Promise<string> {
  const stream = Boolean(options.onDelta);
  const body = applyModelParameters(
    { model: engine.modelName, messages, stream },
    // A JSON-object response format would break plain-text translation.
    { apiBase: engine.apiBase, model: engine.modelName, modelParameters: { ...engine.modelParameters, responseFormat: 'auto' } },
    tokenLimit(messages),
  );

  const controller = new AbortController();
  const relay = () => controller.abort();
  options.signal?.addEventListener('abort', relay, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, UPSTREAM_TIMEOUT_MS);

  try {
    options.signal?.throwIfAborted();
    let response: Response;
    try {
      response = await fetchCompletion(`${engine.apiBase.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: buildRequestHeaders(engine),
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (timedOut) throw new TapTranslateError('UPSTREAM_TIMEOUT', { detail: 'translation timed out' });
      throw new RetryableUpstreamError('NETWORK_ERROR', {
        detail: error instanceof Error ? error.message : String(error), cause: error,
      });
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      const code = classifyHttpStatus(response.status, errorText);
      const detail = httpErrorDetail(response.status, errorText);
      throw response.status >= 500 ? new RetryableUpstreamError(code, { detail }) : new TapTranslateError(code, { detail });
    }

    const isSse = (response.headers.get('content-type') ?? '').includes('text/event-stream');
    let full = '';
    try {
      if (stream && response.body && isSse) {
        await readStream(response.body, (piece) => {
          full += piece;
          onEmitted();
          options.onDelta!(piece);
        });
      } else {
        // Non-streamed answer, or a gateway that ignores `stream`.
        const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> } | null;
        const content = data?.choices?.[0]?.message?.content;
        full = typeof content === 'string' ? content : '';
        if (stream && full) {
          onEmitted();
          options.onDelta!(full);
        }
      }
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (timedOut) throw new TapTranslateError('UPSTREAM_TIMEOUT', { detail: 'translation timed out' });
      if (error instanceof TapTranslateError) throw error;
      if (isAbortError(error)) throw new RetryableUpstreamError('NETWORK_ERROR', { detail: 'connection interrupted' });
      throw new RetryableUpstreamError('NETWORK_ERROR', {
        detail: error instanceof Error ? error.message : String(error), cause: error,
      });
    }
    return full;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', relay);
  }
}

/** One completion call, retried once after a 5xx or network failure that produced no output. */
export async function chatCompletion(
  engine: WorkspaceEngine, messages: ChatMessage[], options: ChatOptions = {},
): Promise<string> {
  let emitted = false;
  let failure: unknown;
  for (let round = 0; round < 2; round += 1) {
    try {
      return await attempt(engine, messages, options, () => { emitted = true; });
    } catch (error) {
      if (!(error instanceof RetryableUpstreamError) || emitted) throw error;
      failure = error;
    }
    if (round === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      options.signal?.throwIfAborted();
    }
  }
  throw failure;
}
