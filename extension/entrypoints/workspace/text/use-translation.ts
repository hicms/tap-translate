import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbortError, TapTranslateError } from '../../../lib/errors';
import type { Settings } from '../../../lib/types';
import { translateInWorkspace } from '../../../lib/workspace/client';
import { resolveEngine, type EngineChoice } from '../../../lib/workspace/engine';
import { WorkspaceDataError } from '../../../lib/workspace/errors';
import { detectLang } from '../../../lib/workspace/languages';
import { hasApiHostPermissions, requestApiHostPermissions } from '../../../lib/workspace/permission';
import type { TranslationMode } from '../../../lib/workspace/prompt';
import { workspaceStore } from '../../../lib/workspace/store';

export interface SelectedEngine extends EngineChoice {
  key: string;
  label: string;
}

export interface EngineResult {
  key: string;
  label: string;
  status: 'loading' | 'done' | 'error';
  text: string;
  /** The thrown error; the page turns it into a message. */
  error?: unknown;
}

export interface TextOutput {
  phase: 'idle' | 'running' | 'done';
  src: string;
  from: string;
  to: string;
  detected: string | null;
  results: EngineResult[];
  edited: boolean;
}

export const IDLE_OUTPUT: TextOutput = {
  phase: 'idle', src: '', from: 'auto', to: 'en', detected: null, results: [], edited: false,
};

export const TYPING_DELAY_MS = 600;
const OPTION_DELAY_MS = 40;

interface Options {
  text: string;
  from: string;
  to: string;
  engines: SelectedEngine[];
  mode: TranslationMode;
  styleId: string;
  glossaryId: string;
  settings: Settings;
  onDetected: (code: string | null) => void;
  onTargetChange: (code: string) => void;
}

/** A style or glossary deleted since it was picked simply stops applying. */
const whenMissing = <T,>(fallback: T) => (error: unknown): T => {
  if (error instanceof WorkspaceDataError && error.code === 'notFound') return fallback;
  throw error;
};

/** Debounced automatic translation plus explicit runs, for one engine or several side by side. */
export function useTextTranslation(options: Options) {
  const [output, setOutput] = useState<TextOutput>(IDLE_OUTPUT);
  const latest = useRef(options);
  latest.current = options;
  const controller = useRef<AbortController | null>(null);
  const runId = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const previousText = useRef(options.text);
  const recorded = useRef(new Set<string>());

  const cancel = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    runId.current++;
  }, []);

  const reset = useCallback(() => {
    cancel();
    setOutput(IDLE_OUTPUT);
  }, [cancel]);

  const run = useCallback(async (manual: boolean) => {
    const current = latest.current;
    const src = current.text;
    if (!src.trim() || current.engines.length === 0) return;
    const detected = current.from === 'auto' ? detectLang(src) : null;
    // Plain "en" is only a Latin-script guess, so it never overrides a deliberate English target.
    if (detected && detected !== 'en' && detected === current.to) {
      current.onTargetChange(detected === 'zh' ? 'en' : 'zh');
      return;
    }
    current.onDetected(detected);

    const failures = new Map<string, unknown>();
    const apiBases: string[] = [];
    for (const engine of current.engines) {
      try {
        apiBases.push(resolveEngine(current.settings, engine.providerId, engine.modelId).apiBase);
      } catch (error) {
        failures.set(engine.key, error);
      }
    }

    cancel();
    const mine = controller.current = new AbortController();
    const id = runId.current;
    const patch = (key: string, fields: Partial<EngineResult>) => setOutput((state) => (
      runId.current !== id ? state : { ...state, results: state.results.map((r) => (r.key === key ? { ...r, ...fields } : r)) }
    ));
    const failed = (key: string, error: unknown): Partial<EngineResult> => ({ status: 'error', text: '', error: failures.get(key) ?? error });
    setOutput({
      phase: 'running', src, from: current.from, to: current.to, detected, edited: false,
      results: current.engines.map((engine) => (failures.has(engine.key)
        ? { key: engine.key, label: engine.label, status: 'error', text: '', error: failures.get(engine.key) }
        : { key: engine.key, label: engine.label, status: 'loading', text: '' })),
    });
    const runnable = current.engines.filter((engine) => !failures.has(engine.key));
    const finish = () => setOutput((state) => (runId.current !== id ? state : { ...state, phase: 'done' }));

    // The permission prompt needs the click's user gesture, so nothing may be awaited before it.
    const granted = runnable.length === 0
      || (manual ? await requestApiHostPermissions(apiBases) : await hasApiHostPermissions(apiBases));
    if (runId.current !== id) return;
    if (!granted) {
      for (const engine of runnable) patch(engine.key, failed(engine.key, new TapTranslateError('PERMISSION_REQUIRED')));
      finish();
      return;
    }

    let stylePrompt: string;
    let entries: Awaited<ReturnType<typeof workspaceStore.glossaries.resolveEntries>>;
    try {
      [stylePrompt, entries] = await Promise.all([
        current.styleId ? workspaceStore.styles.resolvePrompt(current.styleId).catch(whenMissing('')) : '',
        current.glossaryId ? workspaceStore.glossaries.resolveEntries(current.glossaryId).catch(whenMissing([])) : [],
      ]);
    } catch (error) {
      if (runId.current !== id) return;
      for (const engine of runnable) patch(engine.key, failed(engine.key, error));
      finish();
      return;
    }
    if (runId.current !== id) return;

    const succeeded: Array<{ label: string; text: string }> = [];
    await Promise.all(runnable.map(async (engine) => {
      let streamed = '';
      try {
        const translated = await translateInWorkspace({
          text: src, from: current.from, to: current.to, mode: current.mode, stylePrompt, entries, stream: true,
          providerId: engine.providerId, modelId: engine.modelId,
        }, {
          signal: mine.signal,
          onDelta: (piece) => {
            streamed += piece;
            patch(engine.key, { text: streamed });
          },
        });
        patch(engine.key, { status: 'done', text: translated });
        succeeded.push({ label: engine.label, text: translated });
      } catch (error) {
        if (isAbortError(error)) return;
        patch(engine.key, failed(engine.key, error));
      }
    }));
    if (runId.current !== id) return;
    finish();

    for (const item of succeeded) {
      const key = [current.from, current.to, item.label, src, item.text].join('\u0000');
      if (recorded.current.has(key)) continue;
      recorded.current.add(key);
      workspaceStore.history
        .add({ type: 'text', src, dst: item.text, from: detected ?? current.from, to: current.to, model: item.label })
        .catch((error: unknown) => console.warn('[TapTranslate] history not saved', error));
    }
  }, [cancel]);

  const signature = JSON.stringify([
    options.text, options.from, options.to, options.engines.map((engine) => engine.key),
    options.mode, options.styleId, options.glossaryId,
  ]);
  const hasText = options.text.trim() !== '';
  const { onDetected } = options;
  useEffect(() => {
    if (!hasText) {
      reset();
      onDetected(null);
      previousText.current = latest.current.text;
      return;
    }
    const textChanged = previousText.current !== latest.current.text;
    previousText.current = latest.current.text;
    timer.current = window.setTimeout(() => void run(false), textChanged ? TYPING_DELAY_MS : OPTION_DELAY_MS);
    return () => {
      window.clearTimeout(timer.current);
      cancel();
    };
  }, [signature, hasText, run, cancel, reset, onDetected]);

  const translateNow = useCallback(() => {
    if (!latest.current.text.trim()) return;
    window.clearTimeout(timer.current);
    void run(true);
  }, [run]);

  useEffect(() => cancel, [cancel]);

  const applyEdit = useCallback((value: string) => setOutput((state) => ({
    ...state,
    edited: state.edited || value !== state.results[0]?.text,
    results: state.results.map((result, index) => (index === 0 ? { ...result, text: value } : result)),
  })), []);

  return { output, translateNow, reset, applyEdit };
}
