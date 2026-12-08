import { Heading } from '@astryxdesign/core/Heading';
import { useWorkspaceText } from '../use-text';

export default function TextPage() {
  const text = useWorkspaceText();
  return <Heading level={1}>{text('textTitle')}</Heading>;
}
