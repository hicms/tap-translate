import { useCallback, useEffect, useState } from 'react';
import { isSpeechSupported, speak, stopSpeaking } from '../../../lib/workspace/speech';
import { useNotify } from '../use-notify';
import { useWorkspaceText } from '../use-text';

export type SpeechTarget = 'src' | 'dst';

export function useSpeech() {
  const text = useWorkspaceText();
  const notify = useNotify();
  const [speaking, setSpeaking] = useState<SpeechTarget | null>(null);

  const stop = useCallback(() => {
    stopSpeaking();
    setSpeaking(null);
  }, []);

  const start = useCallback((target: SpeechTarget, content: string, lang: string) => {
    setSpeaking(target);
    speak(content, lang, (failed) => {
      setSpeaking((current) => (current === target ? null : current));
      if (failed) notify.error(text('speechFailed'));
    });
  }, [notify, text]);

  useEffect(() => stopSpeaking, []);
  return { speaking, supported: isSpeechSupported(), start, stop };
}
