import { useMemo, useRef } from 'react';
import { useToast } from '@astryxdesign/core/Toast';

/** Errors stay until dismissed, infos hide on their own; the same message shown twice merges into one toast. */
export function useNotify() {
  const showToast = useToast();
  const latest = useRef(showToast);
  latest.current = showToast;
  return useMemo(() => {
    const send = (type: 'info' | 'error', body: string) => latest.current({ body, type, uniqueID: `${type}:${body}` });
    return { error: (body: string) => send('error', body), info: (body: string) => send('info', body) };
  }, []);
}
