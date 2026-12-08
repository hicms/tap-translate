import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { copyText } from '../../../lib/workspace/clipboard';
import { useWorkspaceText } from '../use-text';
import { Glyph } from './glyph';

interface CopyButtonProps {
  text: string;
  size?: 'sm' | 'md';
  isDisabled?: boolean;
  /** Shows this caption next to the icon instead of an icon-only button. */
  caption?: string;
  label?: string;
}

export function CopyButton({ text, size = 'sm', isDisabled, caption, label }: CopyButtonProps) {
  const t = useWorkspaceText();
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    if (!(await copyText(text))) return;
    setDone(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setDone(false), 1600);
  };
  const icon = <Glyph name={done ? 'check' : 'copy'} />;
  const name = done ? t('copied') : (label ?? t('copy'));
  if (caption) {
    return <Button label={done ? t('copied') : caption} variant="ghost" size={size} isDisabled={isDisabled || !text} icon={icon} onClick={copy} />;
  }
  return <IconButton label={name} tooltip={name} variant="ghost" size={size} isDisabled={isDisabled || !text} icon={icon} onClick={copy} />;
}
