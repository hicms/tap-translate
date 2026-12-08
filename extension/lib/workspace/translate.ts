// Line-aware text translation (ported from crates/core/src/mt.rs): blank and
// symbol-only lines pass through, long lines are cut at sentence ends, and the
// streamed variant emits lines strictly in order.

import { TapTranslateError } from '../errors';
import { createFairGate } from '../scheduler/global-gate';
import { chatCompletion, TrimEmitter } from './chat';
import type { WorkspaceEngine } from './engine';
import {
  buildMessages, joinsWithoutSpace, pickGlossary, prepareLines,
  type GlossaryPair, type PromptOptions, type TranslationMode,
} from './prompt';

/** Upstream calls running at the same time across all workspace requests. */
const MAX_PARALLEL = 4;

const upstreamGate = createFairGate(MAX_PARALLEL);

export interface TranslateOptions {
  /** A language code, or 'auto'. */
  from: string;
  to: string;
  mode: TranslationMode;
  stylePrompt: string;
  entries: readonly GlossaryPair[];
}

export interface RunOptions {
  signal?: AbortSignal;
  /** Receives the translation in order as it is produced; omit for one parallel, non-streamed pass. */
  onDelta?: (piece: string) => void;
}

/** A child controller that aborts with its parent and can be aborted on its own to cancel siblings. */
export function linkedController(parent?: AbortSignal): { controller: AbortController; dispose: () => void } {
  const controller = new AbortController();
  const relay = () => controller.abort();
  if (parent?.aborted) controller.abort();
  else parent?.addEventListener('abort', relay, { once: true });
  return { controller, dispose: () => parent?.removeEventListener('abort', relay) };
}

async function translateChunk(
  chunk: string, engine: WorkspaceEngine, options: TranslateOptions, run: RunOptions,
): Promise<string> {
  const prompt: PromptOptions = { from: options.from, to: options.to, mode: options.mode, stylePrompt: options.stylePrompt };
  const messages = buildMessages(chunk, prompt, pickGlossary(options.entries, chunk));
  const raw = await upstreamGate.run(() => {
    const trim = run.onDelta ? new TrimEmitter(run.onDelta) : undefined;
    return chatCompletion(engine, messages, {
      signal: run.signal,
      onDelta: trim ? (piece) => trim.push(piece) : undefined,
    });
  }, run.signal);
  const out = raw.trim();
  if (!out) throw new TapTranslateError('RESPONSE_MALFORMED', { detail: 'empty translation response' });
  return out;
}

export async function translateText(
  text: string, engine: WorkspaceEngine, options: TranslateOptions, run: RunOptions = {},
): Promise<string> {
  const lines = prepareLines(text, options.from, options.to);
  const separator = joinsWithoutSpace(options.to) ? '' : ' ';

  if (run.onDelta) {
    let out = '';
    const emit = (piece: string) => {
      if (!piece) return;
      out += piece;
      run.onDelta!(piece);
    };
    for (const [index, line] of lines.entries()) {
      if (index > 0) emit('\n');
      if (line.kind === 'pass') {
        emit(line.raw);
        continue;
      }
      emit(line.lead);
      for (const [position, chunk] of line.chunks.entries()) {
        if (position > 0) emit(separator);
        await translateChunk(chunk, engine, options, { signal: run.signal, onDelta: emit });
      }
    }
    return out;
  }

  // A failing piece cancels the others.
  const { controller, dispose } = linkedController(run.signal);
  try {
    const translated = await Promise.all(lines.map(async (line) => {
      if (line.kind === 'pass') return line.raw;
      const parts = await Promise.all(
        line.chunks.map((chunk) => translateChunk(chunk, engine, options, { signal: controller.signal })),
      );
      return `${line.lead}${parts.join(separator)}`;
    }));
    return translated.join('\n');
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    dispose();
  }
}
