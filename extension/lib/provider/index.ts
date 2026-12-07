import type { Settings } from '../types';
import { buildRequestHeaders } from '../settings/schema';
import {
  TapTranslateError, classifyHttpStatus, httpErrorDetail, isAbortError, isRequestTooLarge,
  type TapTranslateErrorCode,
} from '../errors';
import { buildPlainTextPrompt, buildSystemPrompt } from './prompt';
import { parseTranslationArray } from './parse';
import { applyModelParameters } from './parameters';
import { fetchCompletion } from './local-request';

export { PROMPT_VERSION } from './prompt';
export { isLikelyAlreadyTarget } from './lang';

function estimateMaxTokens(texts: string[]): number {
  const chars = texts.reduce((n, t) => n + t.length, 0);
  // ~1 token per 4 chars of source; ×3 headroom for expansion + JSON overhead.
  // Floor is high enough that a short batch still survives if a thinking-capable
  // model ignores our disable flag and spends some budget on reasoning.
  return Math.min(8192, Math.max(1024, Math.ceil((chars / 4) * 3) + 128));
}

/** Per-request context that is not part of the saved provider settings. */
export interface TranslateContext {
  sitePrompt?: string;
}

async function callLLM(
  texts: string[], settings: Settings, signal?: AbortSignal, singleAttempt = false, context: TranslateContext = {},
): Promise<string> {
  const plainText = settings.modelParameters.responseFormat === 'plain_text';
  const indexed: Record<string, string> = {};
  texts.forEach((t, i) => {
    indexed[String(i)] = t;
  });

  const tokenLimit = estimateMaxTokens(texts);
  const body = applyModelParameters(
    {
      model: settings.model || 'deepseek-v4-flash',
      messages: [
        { role: 'system', content: plainText
          ? buildPlainTextPrompt(settings.targetLang, settings.modelParameters.systemPrompt, context.sitePrompt)
          : [buildSystemPrompt(settings.targetLang, context.sitePrompt), settings.modelParameters?.systemPrompt].filter(Boolean).join('\n\n') },
        { role: 'user', content: plainText ? texts[0] : JSON.stringify(indexed) },
      ],
    },
    settings,
    tokenLimit,
  );

  let choice = await requestCompletion(body, settings, signal);
  const incomplete = (finish: unknown): TapTranslateError => {
    const detail = `incomplete response (finish_reason=${String(finish)})`;
    // A truncated batch can fit once it is split; a truncated single text cannot.
    return finish === 'length' ? new BatchTooLargeError('RESPONSE_MALFORMED', detail)
      : new TapTranslateError('RESPONSE_MALFORMED', { detail });
  };
  // Retry only an automatic budget, once, without replacing the user's cap.
  // Use the actual field/value after thinking and vendor parameter resolution.
  const tokenField = 'max_completion_tokens' in body ? 'max_completion_tokens' : 'max_tokens';
  const budget = Number(body[tokenField]);
  const largerBudget = Math.min(16384, budget * 2);
  if (!singleAttempt && plainText && choice?.finish_reason === 'length'
    && !settings.modelParameters.maxTokens && largerBudget > budget) {
    signal?.throwIfAborted();
    try {
      choice = await requestCompletion({ ...body, [tokenField]: largerBudget }, settings, signal);
    } catch (error) {
      // The model may cap output below the doubled budget. Report the real
      // problem (truncation) rather than the rejected recovery request.
      if (error instanceof BatchTooLargeError) throw incomplete('length');
      throw error;
    }
  }
  const finish = choice?.finish_reason;
  if ((plainText && finish !== 'stop') || (finish != null && finish !== 'stop')) {
    throw incomplete(finish);
  }
  const message = choice?.message;
  const content = message?.content;
  if (typeof content === 'string' && content.trim()) return content;
  // Legacy providers sometimes put their final JSON in reasoning_content.
  // Plain text never uses reasoning as a translation.
  if (!plainText) {
    const reasoning = message?.reasoning_content;
    if (typeof reasoning === 'string' && reasoning.trim()) {
      const jsonish = reasoning.match(/\{[\s\S]*\}/);
      if (jsonish?.[0]) return jsonish[0];
    }
  }
  throw new TapTranslateError('RESPONSE_MALFORMED', { detail: 'empty translation response' });
}

/** The request or its output exceeded a model limit; a smaller batch may succeed. */
class BatchTooLargeError extends TapTranslateError {
  constructor(code: TapTranslateErrorCode, detail: string) {
    super(code, { detail });
  }
}

interface CompletionChoice {
  message?: { content?: unknown; reasoning_content?: unknown };
  finish_reason?: unknown;
}

async function requestCompletion(
  body: Record<string, unknown>, settings: Settings, signal?: AbortSignal,
): Promise<CompletionChoice | undefined> {
  const url = `${settings.apiBase.replace(/\/$/, '')}/chat/completions`;
  let response: Response;
  try {
    response = await fetchCompletion(url, {
      method: 'POST',
      headers: buildRequestHeaders(settings),
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (isAbortError(err)) throw err;
    throw new TapTranslateError('NETWORK_ERROR', {
      detail: err instanceof Error ? err.message : String(err),
      cause: err,
    });
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const code = classifyHttpStatus(response.status, errText);
    // Keep the provider's reason; a bare status hides why a request was rejected.
    const detail = httpErrorDetail(response.status, errText);
    if (isRequestTooLarge(response.status, errText)) throw new BatchTooLargeError(code, detail);
    throw new TapTranslateError(code, { detail });
  }

  try {
    const data = (await response.json()) as { choices?: CompletionChoice[] } | null;
    return data?.choices?.[0];
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new TapTranslateError('RESPONSE_MALFORMED', { detail: 'invalid completion response', cause: error });
  }
}

/**
 * Translate an array of strings, preserving order and length. On a malformed
 * response, bisects the batch and retries each half *serially* under the same
 * AbortSignal so parse-failure storms cannot amplify concurrency.
 */
export async function translateTexts(
  texts: string[],
  settings: Settings,
  signal?: AbortSignal,
  depth = 0,
  singleAttempt = false,
  context: TranslateContext = {},
): Promise<string[]> {
  if (!texts.length) return [];
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  let content: string;
  try {
    if (settings.modelParameters.responseFormat === 'plain_text') {
      // Rich-text slots and direct callers can still supply multiple texts.
      // Serial calls retain the outer scheduler's concurrency and cancellation.
      const translations: string[] = [];
      for (const text of texts) {
        signal?.throwIfAborted();
        translations.push(await callLLM([text], settings, signal, singleAttempt, context));
        signal?.throwIfAborted();
      }
      return translations;
    }
    content = await callLLM(texts, settings, signal, false, context);
  } catch (err) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    // Too much input or output for one JSON request: smaller halves may fit.
    // Plain text already sends one text per request, so splitting cannot help.
    if (err instanceof BatchTooLargeError && settings.modelParameters.responseFormat !== 'plain_text'
      && canBisect(texts, depth, singleAttempt)) {
      return bisect(texts, settings, signal, depth, context);
    }
    // A fetch/body abort without our signal being cancelled is an upstream
    // interruption. Keep it retryable rather than cancelling the page session.
    if (isAbortError(err)) {
      throw new TapTranslateError('NETWORK_ERROR', {
        detail: err instanceof Error ? err.message : String(err),
        cause: err,
      });
    }
    throw err;
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  try {
    const translations = parseTranslationArray(content, texts.length);
    // Keep valid siblings in a partial batch, but a wholly empty response must
    // still fail (including single-text JSON mode) and enter the retry path.
    if (!translations.some(text => text.trim())) throw new Error('empty translation response');
    return translations;
  } catch (error) {
    if (!canBisect(texts, depth, singleAttempt)) {
      throw new TapTranslateError('RESPONSE_MALFORMED', {
        detail: `unparseable translation response (${error instanceof Error ? error.message : 'unknown'})`,
        cause: error,
      });
    }
    return bisect(texts, settings, signal, depth, context);
  }
}

// Cap bisect depth so a pathological parser cannot explode into O(n) serial
// LLM calls beyond a fixed budget (2^depth leaves).
const MAX_BISECT_DEPTH = 4;

function canBisect(texts: string[], depth: number, singleAttempt: boolean): boolean {
  return !singleAttempt && texts.length > 1 && depth < MAX_BISECT_DEPTH;
}

async function bisect(
  texts: string[], settings: Settings, signal: AbortSignal | undefined, depth: number, context: TranslateContext,
): Promise<string[]> {
  const mid = Math.ceil(texts.length / 2);
  const left = await translateTexts(texts.slice(0, mid), settings, signal, depth + 1, false, context);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const right = await translateTexts(texts.slice(mid), settings, signal, depth + 1, false, context);
  return [...left, ...right];
}
