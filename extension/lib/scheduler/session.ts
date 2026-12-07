import { installContentPolicy } from '../collector/content-policy';
import type { PublicSessionConfig, TranslateStatus, TranslationPayload, TranslationUnit } from '../types';
import { collectUnits, collectUnitsAsync, setMaxUnitChars, dedupeNestedRoots, revealContentRoot, mutationHasNewContent, mutationIndexDelta } from '../collector';
import { yieldToMain } from '../runtime/yield';
import {
  renderBatch,
  renderError,
  restoreDom,
  clearNode,
  restoreUnit,
  readShellDecisions,
  applyShellDecisions,
  type ShellReservation,
} from '../renderer';
import { lookup, store } from '../cache';
import { hasTranslationText, isUntranslatedSentence } from '../translation-result';
import { resolveTagged } from '../rich-tags';
import { isLikelyAlreadyTarget } from '../provider';
import { hasTargetScript } from '../provider/lang';
import { translateBatchViaPort, isAbortError } from '../messaging';
import { getUiMessage } from '../i18n';
import { isExtensionContextInvalidated, isMalformedResponse, toUserFacingError, userFacing, type TapTranslateErrorCode } from '../errors';
import { BatchResults, type SlotJob } from './batch-results';
import { adaptiveBatchSize, canAffordRetry, retryDelay } from './backoff';
import { LoadingIndicators } from '../renderer/loading';
import {
  RootRegistry,
  diagnoseFrames,
  summarizeDiagnostics,
  type WatchRoot,
} from '../roots';

const PREFETCH_MARGIN = '100% 0px';
const FLUSH_DEBOUNCE_MS = 250;
/** Steady-state render coalesce window. */
const RENDER_BUFFER_MS = 150;
/**
 * During the first viewport settle, hold paints longer so multiple batch
 * results land in one layout turn (cuts cumulative CLS from staggered inserts).
 */
const RENDER_BUFFER_INITIAL_MS = 320;
const INITIAL_SETTLE_MS = 1_200;
const INITIAL_MAX_MS = 8_000;
/** Soft CPU budget per index turn — leave headroom under the 50ms Long Task floor. */
const INDEX_SLICE_MS = 12;
/**
 * Soft CPU budget per render flush turn. A viewport batch can hold 50+ block
 * companions; rendering them all in one rAF callback exceeds the 50ms Long
 * Task floor on slower machines, so oversized flushes continue next frame.
 */
const RENDER_SLICE_MS = 24;
/**
 * Units rendered per renderBatch call inside a flush. Small enough that one
 * chunk cannot overshoot the slice budget by more than a few ms; large enough
 * to keep the read/write pass coalescing effective.
 */
const RENDER_CHUNK_SIZE = 8;

export type DisposeReason =
  | 'restore'
  | 'replace'
  | 'stop'
  | 'navigation'
  | 'reinject'
  | 'context-invalidated'
  | 'disabled';

type EntryStatus = 'idle' | 'queued' | 'inflight' | 'done' | 'error';

interface Entry {
  unit: TranslationUnit;
  attempts: number;
  status: EntryStatus;
  retryTimer: ReturnType<typeof setTimeout> | null;
}

export interface PageResult {
  success: boolean;
  count: number;
  failed: number;
  total: number;
  watching: boolean;
  error?: string;
  code?: TapTranslateErrorCode;
  sessionId?: string;
  shadowRoots?: number;
  frames?: {
    sameOrigin: number;
    crossOrigin: number;
    opaque: number;
  };
  /** See TranslateStatus.perf — returned so E2E can read index cost without a second relay. */
  perf?: {
    lastIndexMs?: number;
    lastMutationIndexMs?: number;
  };
}

export function configChanged(
  a: PublicSessionConfig | null | undefined,
  b: PublicSessionConfig | null | undefined,
): boolean {
  if (!a || !b) return false;
  return (
    a.revision !== b.revision
    || JSON.stringify(a.siteProfile) !== JSON.stringify(b.siteProfile)
    || JSON.stringify(a.siteContentRule) !== JSON.stringify(b.siteContentRule)
    || a.targetLang !== b.targetLang
    || a.mode !== b.mode
    || a.providerFingerprint !== b.providerFingerprint
  );
}

/**
 * Per-frame translation session. Owns observers, queues, ports, and counts.
 * After `dispose()`, in-flight batch results are ignored (late-response guard).
 */
export class ContentSession {
  readonly id: string;
  readonly config: PublicSessionConfig;

  private disposed = false;
  private disposeReason: DisposeReason | null = null;
  /** Bumped on dispose so async work can detect staleness cheaply. */
  private generation = 0;

  private readonly entries = new Map<HTMLElement, Entry>();
  private readonly loading: LoadingIndicators;
  private readonly activePorts = new Set<chrome.runtime.Port>();
  private queue: Entry[] = [];
  private inflight = 0;
  private pendingRetries = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private consecutiveFailures = 0;
  /** Automatic retry attempts spent this session (manual retry excluded). */
  private retryCost = 0;
  private counts = { translated: 0, failed: 0, total: 0 };
  private lastIndexMs = 0;
  private lastMutationIndexMs = 0;

  private renderBuf: { unit: TranslationUnit; payload: TranslationPayload }[] = [];
  private renderTimer: ReturnType<typeof setTimeout> | null = null;
  private initialCheck: (() => void) | null = null;

  private io: IntersectionObserver | null = null;
  private registry: RootRegistry | null = null;
  private moTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingMutations: MutationRecord[] = [];
  private pendingReveals = new Set<Element>();
  private watching = false;
  /** True while awaiting the first viewport drain — longer render coalesce. */
  private initialDrainActive = false;
  private diagnostics = summarizeDiagnostics(0, []);
  /** Aborts all in-flight port batches for this session. */
  private batchAbort: AbortController | null = null;

  constructor(config: PublicSessionConfig) {
    this.id = config.sessionId;
    this.config = config;
    this.loading = new LoadingIndicators(config.uiLocale);
  }

  get alive(): boolean {
    return !this.disposed;
  }

  status(): TranslateStatus {
    const translating = this.inflight > 0 || this.queue.length > 0 || this.pendingRetries > 0;
    return {
      translating: translating && this.alive,
      count: this.counts.translated,
      failed: this.counts.failed,
      total: this.counts.total,
      watching: this.watching && this.alive,
      sessionId: this.id,
      revision: this.config.revision,
      shadowRoots: this.diagnostics.shadowRoots,
      frames: this.diagnostics.frames,
      perf: {
        lastIndexMs: this.lastIndexMs,
        lastMutationIndexMs: this.lastMutationIndexMs,
      },
    };
  }

  /**
   * Start indexing + viewport scheduling. Resolves after the first visible
   * batch settles (or max wait), while watchers keep running.
   */
  async start(): Promise<PageResult> {
    if (this.disposed) {
      return this.pageResult(false, 'SESSION_CANCELLED', 'session disposed');
    }
    if (this.config.disabled) {
      this.dispose('disabled');
      return this.pageResult(false, 'PAGE_UNSUPPORTED', 'site disabled');
    }

    installContentPolicy(document, this.config.siteContentRule, this.config.siteProfile);
    setMaxUnitChars(this.config.maxUnitChars);
    try {
      this.batchAbort?.abort();
      this.batchAbort = new AbortController();
      this.io = new IntersectionObserver((records) => this.onIntersect(records), {
        rootMargin: PREFETCH_MARGIN,
      });
      this.watching = true;
      this.initialDrainActive = true;

      this.startMutationWatch();
      await this.indexFullDocument();

      if (!this.counts.total) {
        this.initialDrainActive = false;
        return this.pageResult(true);
      }

      await this.awaitInitialDrain();
      this.initialDrainActive = false;
      // Paint any renders still held in the initial coalesce window.
      if (this.renderTimer) {
        clearTimeout(this.renderTimer);
        this.renderTimer = null;
      }
      this.flushRenders();
      if (this.disposed) {
        return this.pageResult(false, 'SESSION_CANCELLED', 'session disposed');
      }
      return this.pageResult(true);
    } catch (err) {
      this.initialDrainActive = false;
      console.error('[TapTranslate] ContentSession.start:', err);
      if (isAbortError(err)) {
        return this.pageResult(false, 'SESSION_CANCELLED', 'aborted');
      }
      const uf = toUserFacingError(err);
      return this.pageResult(false, uf.code, uf.detail);
    }
  }

  /** Stop observers/ports but keep translated DOM and entry bookkeeping. */
  pause(): void {
    if (this.disposed) return;
    this.loading.clearAll();
    if (this.renderTimer) clearTimeout(this.renderTimer);
    this.renderTimer = null;
    // A response can be done while its paint is still buffered. Pausing must
    // leave that source untouched and make it eligible again on resume.
    for (const { unit } of this.renderBuf) {
      const entry = this.entries.get(unit.el);
      if (!entry || entry.unit !== unit || entry.status !== 'done') continue;
      entry.status = 'idle';
      this.counts.translated = Math.max(0, this.counts.translated - 1);
    }
    this.renderBuf = [];
    // Bump generation so in-flight dispatch continuations (flushNow/finalize/
    // fail) go stale: a paused session must not keep dispatching queued batches.
    this.generation++;
    this.batchAbort?.abort();
    this.batchAbort = null;
    this.registry?.dispose();
    this.registry = null;
    this.io?.disconnect();
    if (this.moTimer) clearTimeout(this.moTimer);
    this.moTimer = null;
    this.pendingMutations = [];
    this.pendingReveals.clear();
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    for (const entry of this.entries.values()) {
      if (entry.retryTimer) clearTimeout(entry.retryTimer);
      entry.retryTimer = null;
      // Batches cancelled above must not stay stranded — make them schedulable.
      if (entry.status === 'queued' || entry.status === 'inflight') {
        entry.status = 'idle';
      }
    }
    // Dispatch finally-blocks skip stale generations, so counters are owned here.
    this.queue = [];
    this.inflight = 0;
    this.pendingRetries = 0;
    this.disconnectPorts();
    this.watching = false;
    this.io = null;
  }

  /** Re-attach observers after `pause()` without wiping entries. */
  resumeWatch(): void {
    if (this.disposed) return;
    if (this.watching && this.io) return;
    this.batchAbort?.abort();
    this.batchAbort = new AbortController();
    this.io = new IntersectionObserver((records) => this.onIntersect(records), {
      rootMargin: PREFETCH_MARGIN,
    });
    this.watching = true;
    // Reset entries stranded mid-flight (e.g. by an older pause) so they can
    // be re-queued when visible again.
    for (const entry of this.entries.values()) {
      if (entry.status === 'queued' || entry.status === 'inflight') {
        entry.status = 'idle';
      }
    }
    this.startObserving();
    this.startMutationWatch();
    this.ignoreFloating(this.indexFullDocument());
  }

  restore(): void {
    this.dispose('restore');
    this.flushRenders();
    restoreDom();
  }

  dispose(reason: DisposeReason = 'stop'): void {
    if (this.disposed) return;
    this.loading.clearAll();
    this.disposed = true;
    this.disposeReason = reason;
    this.generation++;
    this.watching = false;
    this.initialDrainActive = false;

    this.batchAbort?.abort();
    this.batchAbort = null;

    for (const entry of this.entries.values()) {
      if (entry.retryTimer) clearTimeout(entry.retryTimer);
    }
    this.entries.clear();
    this.queue = [];
    this.inflight = 0;
    this.pendingRetries = 0;
    this.consecutiveFailures = 0;
    this.retryCost = 0;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (this.renderTimer) clearTimeout(this.renderTimer);
    this.renderTimer = null;
    this.renderBuf = [];
    this.pendingShells = [];
    this.disconnectPorts();
    this.io?.disconnect();
    this.registry?.dispose();
    this.registry = null;
    if (this.moTimer) clearTimeout(this.moTimer);
    this.moTimer = null;
    this.pendingMutations = [];
    this.pendingReveals.clear();
    this.io = null;
    this.initialCheck?.();
    this.initialCheck = null;
  }

  private pageResult(success: boolean, code?: TapTranslateErrorCode, detail?: string): PageResult {
    const uf = code ? userFacing(code, detail) : undefined;
    const locale = this.config.uiLocale || 'en';
    const error = uf
      ? getUiMessage(uf.messageKey, null, locale)
      : undefined;
    return {
      success,
      count: this.counts.translated,
      failed: this.counts.failed,
      total: this.counts.total,
      watching: this.watching && this.alive,
      error,
      code,
      sessionId: this.id,
      shadowRoots: this.diagnostics.shadowRoots,
      frames: this.diagnostics.frames,
      perf: {
        lastIndexMs: this.lastIndexMs,
        lastMutationIndexMs: this.lastMutationIndexMs,
      },
    };
  }

  private disconnectPorts(): void {
    for (const port of this.activePorts) {
      try {
        port.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.activePorts.clear();
  }

  private errMsg(code: TapTranslateErrorCode = 'UNKNOWN'): string {
    const lang = this.config.uiLocale || 'en';
    const key = userFacing(code).messageKey;
    return getUiMessage(key, null, lang);
  }

  private renderOpts() {
    return { targetLang: this.config.targetLang, uiLocale: this.config.uiLocale };
  }

  private effectiveBatchSize(): number {
    const base = Math.max(1, this.config.batchSize || 6);
    return adaptiveBatchSize(base, this.consecutiveFailures);
  }

  /**
   * Block-shell floors applied last frame, settled at the start of the next
   * flush frame (read pass runs while layout is still clean → no forced layout).
   */
  private pendingShells: ShellReservation[] = [];

  private flushRenders(): void {
    // Frame-start order matters — every layout read happens before the frame's
    // first DOM write, so no read forces a synchronous layout:
    //   1. read last frame's filled shell heights (clean layout)
    //   2. pre-measure this flush's block host heights (still clean)
    //   3. apply shell keep/clear writes + render chunks (writes only)
    const settling = this.pendingShells;
    this.pendingShells = [];
    const decisions = settling.length ? readShellDecisions(settling) : [];

    const items = this.renderBuf.filter(({ unit }) => this.owns(unit));
    this.renderBuf = [];
    if (this.disposed && this.disposeReason === 'restore') {
      // DOM is about to be restored; skip pending paints.
      return;
    }

    const measured = new Map<HTMLElement, number>();
    for (const { unit } of items) {
      if (unit.kind !== 'block' || measured.has(unit.el)) continue;
      try {
        measured.set(unit.el, unit.el.getBoundingClientRect().height);
      } catch {
        /* jsdom / detached */
      }
    }

    if (decisions.length) applyShellDecisions(decisions);

    if (!items.length) return;
    const mode = this.config.mode ?? 'bilingual';
    const opts = this.renderOpts();
    // Time-slice oversized flushes across frames: render in fixed small chunks
    // and hand the remainder to the next frame once the soft CPU budget is
    // spent, so every rAF task stays under the Long Task floor even on slow
    // shared-CPU machines. Shell reservations returned by renderBatch are
    // settled at the start of the next flush frame.
    const sliceEnd = performance.now() + RENDER_SLICE_MS;
    let done = 0;
    while (done < items.length) {
      const chunk = items.slice(done, done + RENDER_CHUNK_SIZE);
      done += chunk.length;
      this.pendingShells.push(...this.loading.render(chunk.map(({ unit }) => unit),
        () => renderBatch(chunk, mode, opts, measured)));
      if (done >= items.length) break;
      if (performance.now() < sliceEnd) continue;
      // Re-queue the remainder ahead of anything buffered since, then yield
      // the rest of the flush to the next frame.
      this.renderBuf = items.slice(done).concat(this.renderBuf);
      requestAnimationFrame(() => this.flushRenders());
      return;
    }
    // Settle this frame's shells at the next frame start (clean-layout reads).
    if (this.pendingShells.length) {
      requestAnimationFrame(() => this.flushRenders());
    }
  }

  private bufferRender(unit: TranslationUnit, payload: TranslationPayload): void {
    if (this.disposed) return;
    this.renderBuf.push({ unit, payload });
    if (!this.renderTimer) {
      const delay = this.initialDrainActive ? RENDER_BUFFER_INITIAL_MS : RENDER_BUFFER_MS;
      this.renderTimer = setTimeout(() => {
        this.renderTimer = null;
        if (this.disposed) {
          this.renderBuf = [];
          return;
        }
        requestAnimationFrame(() => this.flushRenders());
      }, delay);
    }
  }

  private unobserve(entry: Entry): void {
    this.io?.unobserve(entry.unit.el);
  }

  private enqueue(entry: Entry): void {
    if (!this.alive || entry.status !== 'idle') return;

    if (isLikelyAlreadyTarget(entry.unit.text, this.config.targetLang)) {
      entry.status = 'done';
      this.counts.translated++;
      this.unobserve(entry);
      this.checkSettle();
      return;
    }
    entry.status = 'queued';
    this.loading.update(entry.unit, 'queued');
    this.queue.push(entry);
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (!this.alive) return;
    const budget = this.effectiveBatchSize();
    let weight = 0;
    for (const e of this.queue) {
      weight += this.slotWeight(e);
      if (weight >= budget) break;
    }
    if (weight >= budget) {
      this.flushNow();
    } else if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.flushNow();
      }, FLUSH_DEBOUNCE_MS);
    }
  }

  private slotWeight(entry: Entry): number {
    const rich = entry.unit.rich;
    return rich?.tags ? 1 : Math.max(1, rich?.slots?.length ?? 1);
  }

  private flushNow(): void {
    if (!this.alive) return;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    const concurrency = Math.max(1, this.config.maxConcurrent || 3);
    while (this.queue.length && this.inflight < concurrency) {
      const budget = this.effectiveBatchSize();
      const batch: Entry[] = [];
      let weight = 0;
      while (
        this.queue.length
        && (batch.length === 0 || weight + this.slotWeight(this.queue[0]) <= budget)
      ) {
        const next = this.queue.shift()!;
        batch.push(next);
        weight += this.slotWeight(next);
      }
      void this.dispatch(batch);
    }
  }

  private async dispatch(batch: Entry[]): Promise<void> {
    if (!this.alive) return;
    const gen = this.generation;
    this.inflight++;
    for (const e of batch) e.status = 'inflight';

    const results = new BatchResults(batch);
    const finalizeEntry = (entry: Entry): void => {
      if (entry.status !== 'inflight') return;
      const payload = results.payload(entry);
      if (payload === undefined) this.fail(entry, userFacing('RESPONSE_MALFORMED', 'empty'), gen);
      else this.succeed(entry, payload, gen);
    };

    try {
      const config = this.config;
      const cached = await lookup(results.jobs.map(job => job.text), config);
      if (!this.isCurrent(gen)) return;

      const missJobs: SlotJob<Entry>[] = [];
      const repairs: SlotJob<Entry>[] = [];
      const accept = (job: SlotJob<Entry>, translation: string): boolean => {
        const rich = job.entry.unit.rich;
        const slots = rich?.tags ? resolveTagged(rich, translation, config.targetLang) : undefined;
        if (rich?.tags ? !slots : isUntranslatedSentence(job.text, translation, config.targetLang)) {
          repairs.push(job);
          return false;
        }
        job.translation = translation;
        job.slots = slots;
        return true;
      };
      results.jobs.forEach((job, i) => {
        const hit = cached[i];
        if (hasTranslationText(hit)) accept(job, hit);
        else missJobs.push(job);
      });

      const waiting = new Set([...missJobs, ...repairs].map(job => job.entry));
      for (const entry of batch) {
        if (!this.owns(entry.unit)) continue;
        if (waiting.has(entry)) this.loading.update(entry.unit, 'translating');
        else finalizeEntry(entry);
      }

      if (missJobs.length) {
        try {
          const translations = await translateBatchViaPort(missJobs.map(job => job.text), {
            sessionId: this.id,
            targetLang: config.targetLang,
            ports: this.activePorts,
            signal: this.batchAbort?.signal,
          });
          if (!this.isCurrent(gen)) return;

          this.consecutiveFailures = 0;
          const fresh: { text: string; translation: string }[] = [];
          missJobs.forEach((job, i) => {
            const tr = translations[i];
            if (hasTranslationText(tr) && accept(job, tr)) {
              fresh.push({ text: job.text, translation: tr });
            }
          });
          if (fresh.length) this.ignoreFloating(store(fresh, config));
        } catch (err) {
          if (!this.isCurrent(gen)) return;
          if (isExtensionContextInvalidated(err)) {
            this.dispose('context-invalidated');
            return;
          }
          // Session pause/dispose/restore cancelled the fetch — not a unit failure.
          if (isAbortError(err)) return;
          this.consecutiveFailures++;
          const detail = err instanceof Error ? err.message : String(err);
          console.error('[TapTranslate] batch:', detail);
          const uf = toUserFacingError(err);
          // A tagged paragraph the model cannot answer in usable form still has the slot-by-slot path.
          const tagged = isMalformedResponse(err) ? missJobs.filter(job => job.entry.unit.rich?.tags) : [];
          repairs.push(...tagged);
          for (const e of new Set(missJobs.filter(job => !tagged.includes(job)).map(job => job.entry))) this.fail(e, uf, gen);
        }
      }

      const repairing = new Set(repairs.map(job => job.entry));
      for (const entry of batch) if (!repairing.has(entry)) finalizeEntry(entry);
      for (const job of repairs) await this.repairSentence(job, gen);
      for (const entry of repairing) finalizeEntry(entry);
    } finally {
      if (this.isCurrent(gen)) {
        this.inflight = Math.max(0, this.inflight - 1);
        this.flushNow();
        this.checkSettle();
      }
    }
  }

  private async repairSentence(job: SlotJob<Entry>, gen: number): Promise<void> {
    const { entry, text } = job;
    if (!this.isCurrent(gen) || entry.status !== 'inflight' || !this.owns(entry.unit)) return;
    this.loading.update(entry.unit, 'retrying');
    const { targetLang } = this.config;
    const request = (texts: string[], singleAttempt?: true) => translateBatchViaPort(texts, {
      sessionId: this.id,
      targetLang,
      ports: this.activePorts,
      signal: this.batchAbort?.signal,
      singleAttempt,
    });
    const stale = (): boolean => !this.isCurrent(gen) || !this.owns(entry.unit);
    try {
      const rich = entry.unit.rich;
      const [translation] = await request([text], true).catch((err: unknown) => {
        if (rich?.tags && isMalformedResponse(err)) return [];
        throw err;
      });
      if (stale()) return;
      if (rich?.tags) {
        const slots = hasTranslationText(translation) ? resolveTagged(rich, translation, targetLang) : undefined;
        if (slots && hasTargetScript(slots.join(' '), targetLang)) {
          job.translation = translation;
          job.slots = slots;
          this.ignoreFloating(store([{ text, translation }], this.config));
          return;
        }
        // The model could not keep the tags: translate the slots one by one instead.
        const parts = await request(rich.slots);
        if (stale()) return;
        const joined = parts.join(' ');
        if (
          parts.length === rich.slots.length && parts.every(hasTranslationText)
          && hasTargetScript(joined, targetLang)
          && !isUntranslatedSentence(rich.slots.join(' '), joined, targetLang)
        ) job.slots = parts;
        else this.fail(entry, userFacing('RESPONSE_UNTRANSLATED'), gen);
      } else if (hasTranslationText(translation) && hasTargetScript(translation, targetLang)) {
        job.translation = translation;
        this.ignoreFloating(store([{ text, translation }], this.config));
      } else {
        this.fail(entry, userFacing('RESPONSE_UNTRANSLATED'), gen);
      }
    } catch (err) {
      if (!this.isCurrent(gen) || isAbortError(err)) return;
      if (isExtensionContextInvalidated(err)) this.dispose('context-invalidated');
      else this.fail(entry, { ...toUserFacingError(err), retryable: false }, gen);
    }
  }

  private isCurrent(gen: number): boolean {
    return this.alive && this.generation === gen;
  }

  private owns(unit: TranslationUnit): boolean {
    return unit.el.isConnected && this.entries.get(unit.el)?.unit === unit;
  }

  /**
   * Floating async work (re-index, cache store) must never reject unhandled:
   * aborts from pause/dispose are expected, anything else is logged.
   */
  private ignoreFloating(p: Promise<unknown>): void {
    void p.catch((err) => {
      if (isAbortError(err)) return;
      console.error('[TapTranslate] background task failed:', err);
    });
  }

  private succeed(entry: Entry, payload: TranslationPayload, gen: number): void {
    if (!this.isCurrent(gen) || !this.owns(entry.unit)) return;
    this.loading.ready(entry.unit.el);
    entry.status = 'done';
    this.counts.translated++;
    this.bufferRender(entry.unit, payload);
    this.unobserve(entry);
  }

  private fail(
    entry: Entry,
    error: ReturnType<typeof toUserFacingError> | string,
    gen: number,
  ): void {
    if (!this.isCurrent(gen) || !this.owns(entry.unit)) return;
    entry.attempts++;
    const uf = typeof error === 'string' ? toUserFacingError(new Error(error)) : error;
    // Non-retryable failures (auth/model/config…) go terminal immediately:
    // retrying them only burns the page retry budget and delays the real error.
    const delay = uf.retryable === false ? -1 : retryDelay(entry.attempts);
    if (delay < 0 || !canAffordRetry(this.retryCost)) {
      entry.status = 'error';
      this.counts.failed++;
      const locale = this.config.uiLocale || 'en';
      const message = getUiMessage(uf.messageKey, null, locale);
      const detailParts = [uf.detail];
      if (delay >= 0 && !canAffordRetry(this.retryCost)) {
        detailParts.push('page retry budget exhausted');
      }
      const detail = detailParts.filter(Boolean).join(' · ') || undefined;
      if (detail) console.info('[TapTranslate] translation error detail:', uf.code, detail);
      this.loading.render([entry.unit], () => renderError(entry.unit, message, detail, this.renderOpts()));
      return;
    }
    this.retryCost++;
    this.loading.update(entry.unit, 'retrying');
    entry.status = 'idle';
    this.pendingRetries++;
    entry.retryTimer = setTimeout(() => {
      entry.retryTimer = null;
      this.pendingRetries = Math.max(0, this.pendingRetries - 1);
      if (!this.isCurrent(gen)) return;
      if (entry.status === 'idle') this.requeue(entry);
      this.checkSettle();
    }, delay);
  }

  private requeue(entry: Entry): void {
    if (!this.alive) return;
    entry.status = 'queued';
    this.loading.update(entry.unit, 'queued');
    this.queue.push(entry);
    this.scheduleFlush();
  }

  private manualRetry(entry: Entry): void {
    if (!this.alive || entry.status === 'inflight' || entry.status === 'queued') return;
    if (entry.status === 'error') this.counts.failed = Math.max(0, this.counts.failed - 1);
    clearNode(entry.unit.el);
    entry.attempts = 0;
    entry.status = 'idle';
    this.requeue(entry);
  }

  /** Re-queue every unit currently in `error` status. Returns how many were queued. */
  retryFailed(): number {
    if (!this.alive) return 0;
    let n = 0;
    for (const entry of Array.from(this.entries.values())) {
      if (entry.status !== 'error') continue;
      this.manualRetry(entry);
      n++;
    }
    if (n) this.flushNow();
    return n;
  }

  private checkSettle(): void {
    if (this.queue.length === 0 && this.inflight === 0 && this.pendingRetries === 0) {
      this.initialCheck?.();
    }
  }

  private ensureEntry(unit: TranslationUnit): Entry | null {
    if (this.entries.has(unit.el)) return null;
    const entry: Entry = { unit, attempts: 0, status: 'idle', retryTimer: null };
    this.entries.set(unit.el, entry);
    return entry;
  }

  private dropEntry(host: HTMLElement): void {
    const entry = this.entries.get(host);
    if (!entry) return;
    this.loading.clear(host);
    if (entry.retryTimer) clearTimeout(entry.retryTimer);
    this.unobserve(entry);
    this.queue = this.queue.filter((e) => e !== entry);
    this.entries.delete(host);
    if (entry.status === 'done') this.counts.translated = Math.max(0, this.counts.translated - 1);
    if (entry.status === 'error') this.counts.failed = Math.max(0, this.counts.failed - 1);
    this.counts.total = Math.max(0, this.counts.total - 1);
  }

  private startObserving(): void {
    if (!this.io) return;
    for (const entry of this.entries.values()) {
      if (entry.unit.el.isConnected) this.io.observe(entry.unit.el);
    }
  }

  private onIntersect(records: IntersectionObserverEntry[]): void {
    if (!this.alive) return;
    for (const rec of records) {
      if (!rec.isIntersecting) continue;
      const entry = this.entries.get(rec.target as HTMLElement);
      if (entry && entry.status === 'idle') this.enqueue(entry);
    }
  }

  /**
   * Full-document index — used only on session start / resume.
   * Cooperative: wide forests are collected in child batches; registration
   * also yields so a 20k page does not produce a multi-hundred-ms Long Task.
   * `lastIndexMs` counts active CPU only (excludes yield waits).
   */
  private async indexScopes(scopes: WatchRoot[]): Promise<number> {
    if (!this.alive || !this.io) return 0;
    let added = 0;
    let cpuMs = 0;
    let sliceCpu = 0;

    for (const scope of scopes) {
      if (!this.alive || !this.io) break;
      const collected = await collectUnitsAsync(scope, {
        budgetMs: INDEX_SLICE_MS,
        signal: this.batchAbort?.signal,
      });
      cpuMs += collected.cpuMs;
      sliceCpu = 0;

      for (const unit of collected.units) {
        if (!this.alive || !this.io) break;
        const t0 = performance.now();
        const entry = this.ensureEntry(unit);
        if (entry) {
          this.counts.total++;
          this.io.observe(unit.el);
          added++;
        }
        const dt = performance.now() - t0;
        cpuMs += dt;
        sliceCpu += dt;
        if (sliceCpu >= INDEX_SLICE_MS) {
          await yieldToMain();
          if (!this.alive || !this.io) break;
          sliceCpu = 0;
        }
      }
    }

    if (added) this.checkSettle();
    return cpuMs;
  }

  private refreshDiagnostics(): void {
    const shadowCount = this.registry
      ? this.registry.roots.filter((r) => r instanceof ShadowRoot).length
      : 0;
    this.diagnostics = summarizeDiagnostics(shadowCount, diagnoseFrames());
  }

  private async indexFullDocument(): Promise<void> {
    if (!this.alive || !this.io || !this.registry) return;
    const cpuMs = await this.indexScopes(this.registry.roots);
    this.refreshDiagnostics();
    this.lastIndexMs = cpuMs;
  }

  /**
   * Incremental re-index from MutationRecords: only scan added/changed roots,
   * drop disconnected hosts, and invalidate characterData hosts.
   */
  private indexFromMutations(mutations: MutationRecord[], revealedRoots: Element[] = []): void {
    if (!this.alive || !this.io) return;
    const t0 = performance.now();

    this.registry?.pruneDisconnected();
    this.refreshDiagnostics();

    const delta = mutationIndexDelta(mutations, this.entries.keys(), revealedRoots);

    for (const host of delta.removed) {
      this.dropEntry(host);
    }

    // Restore + drop first so re-collection can see source text without DONE.
    for (const host of delta.invalidated) {
      try {
        restoreUnit(host);
      } catch {
        /* ignore */
      }
      this.dropEntry(host);
    }

    // Sweep any other disconnected hosts the mutation list might have missed.
    for (const host of Array.from(this.entries.keys())) {
      if (!host.isConnected) this.dropEntry(host);
    }

    const toAdd = [...delta.added];
    for (const host of delta.invalidated) {
      if (!host.isConnected) continue;
      for (const unit of collectUnits(host)) toAdd.push(unit);
    }

    let added = 0;
    const seen = new Set<HTMLElement>();
    for (const unit of toAdd) {
      if (!unit.el.isConnected || seen.has(unit.el)) continue;
      seen.add(unit.el);
      const entry = this.ensureEntry(unit);
      if (entry) {
        this.counts.total++;
        this.io.observe(unit.el);
        added++;
      }
    }
    if (added || delta.removed.length || delta.invalidated.length) this.checkSettle();
    this.lastMutationIndexMs = performance.now() - t0;
  }

  private startMutationWatch(): void {
    if (!this.alive || this.registry) return;
    this.registry = new RootRegistry(
      (mutations) => {
        if (!this.alive) return;
        for (const mutation of mutations) {
          if (mutation.type === 'attributes') this.pendingReveals.add(mutation.target as Element);
          else this.pendingMutations.push(mutation);
        }
        this.scheduleMutationIndex();
      },
      (addedRoots) => {
        if (!this.alive) return;
        this.ignoreFloating(this.indexScopes(addedRoots));
        this.refreshDiagnostics();
      },
      (root) => {
        if (!this.alive) return;
        this.pendingReveals.add(root);
        this.scheduleMutationIndex();
      },
    );
    this.registry.bootstrap(document);
    this.refreshDiagnostics();
  }

  private scheduleMutationIndex(): void {
    // A fixed coalescing window prevents continuous scroll/style mutations
    // from postponing discovery indefinitely.
    if (this.moTimer) return;
    this.moTimer = setTimeout(() => {
      this.moTimer = null;
      const batch = this.pendingMutations;
      this.pendingMutations = [];
      const reveals = dedupeNestedRoots([...this.pendingReveals].filter(root => root.isConnected).map(revealContentRoot));
      this.pendingReveals.clear();
      if (!this.alive || !this.watching) return;
      // Attribute/animation changes do not invalidate translated source. Reuse
      // the cooperative index and existing host deduplication for new units.
      if (reveals.length) this.ignoreFloating(this.indexScopes(reveals));
      if (!batch.length) return;
      const lateShadows = this.registry?.rescan(document) ?? [];
      if (lateShadows.length) this.ignoreFloating(this.indexScopes(lateShadows));
      if (mutationHasNewContent(batch)) {
        this.indexFromMutations(batch);
        return;
      }
      if (lateShadows.length) this.refreshDiagnostics();
      let pruned = false;
      for (const host of Array.from(this.entries.keys())) {
        if (!host.isConnected) {
          this.dropEntry(host);
          pruned = true;
        }
      }
      this.registry?.pruneDisconnected();
      if (pruned) this.checkSettle();
    }, 320);
  }

  private awaitInitialDrain(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(maxTimer);
        clearTimeout(idleTimer);
        this.initialCheck = null;
        resolve();
      };
      this.initialCheck = () => {
        if (this.queue.length === 0 && this.inflight === 0 && this.pendingRetries === 0) finish();
      };
      const idleTimer = setTimeout(() => this.initialCheck?.(), INITIAL_SETTLE_MS);
      const maxTimer = setTimeout(finish, INITIAL_MAX_MS);
    });
  }
}
