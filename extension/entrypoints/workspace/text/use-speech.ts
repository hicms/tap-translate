import { useCallback, useEffect, useState } from 'react';
import { isSpeechSupported, speak, stopSpeaking } from '../../../lib/workspace/speech';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

export type SpeechTarget = 'src' | 'dst';

/** `Target` names what is being read, so a page can tell which of several readable things is playing. */
export function useSpeech<Target extends string | number = SpeechTarget>() {
  const text = useWorkspaceText();
  const notify = useNotify();
  const [speaking, setSpeaking] = useState<Target | null>(null);

  const stop = useCallback(() => {
    stopSpeaking();
    setSpeaking(null);
  }, []);

  const start = useCallback((target: Target, content: string, lang: string) => {
    setSpeaking(target);
    speak(content, lang, (failed) => {
      setSpeaking((current) => (current === target ? null : current));
      if (failed) notify.error(text('speechFailed'));
    });
  }, [notify, text]);

  useEffect(() => stopSpeaking, []);
  return { speaking, supported: isSpeechSupported(), start, stop };
}
