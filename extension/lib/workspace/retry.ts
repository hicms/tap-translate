// Runs one upstream call again, a short while later, when it failed for a reason that may pass (rate limit, timeout).

import { isAbortError, toUserFacingError } from '../errors';

const RETRIES = 2;
const RETRY_DELAY_MS = 1500;

export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>;

/** Resolves early, without an error, when `signal` aborts. */
export const sleepUnlessAborted: Sleep = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => {
    clearTimeout(timer);
    resolve();
  }, { once: true });
});

export async function withRetries<T>(work: () => Promise<T>, signal: AbortSignal, sleep: Sleep = sleepUnlessAborted): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (signal.aborted || isAbortError(error)) throw error;
      if (attempt >= RETRIES || !toUserFacingError(error).retryable) throw error;
      await sleep(RETRY_DELAY_MS * (attempt + 1), signal);
      if (signal.aborted) throw error;
    }
  }
}
