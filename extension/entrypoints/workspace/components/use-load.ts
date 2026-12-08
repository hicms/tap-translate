import { useCallback, useEffect, useRef, useState } from 'react';

interface LoadState<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
}

/** Runs `loader` on mount and again whenever `key` changes or `reload` is called; stale answers are dropped. */
export function useLoad<T>(loader: () => Promise<T>, key: string) {
  const [state, setState] = useState<LoadState<T>>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  const latest = useRef(loader);
  latest.current = loader;

  useEffect(() => {
    let alive = true;
    setState((current) => ({ ...current, loading: true }));
    latest.current().then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (error: unknown) => alive && setState((current) => ({ ...current, error, loading: false })),
    );
    return () => {
      alive = false;
    };
  }, [key, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  const setData = useCallback((data: T) => setState((current) => ({ ...current, data })), []);
  return { ...state, reload, setData };
}

export function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
