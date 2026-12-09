import type { ReactNode } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { VStack } from '@astryxdesign/core/VStack';
import { WindowModeButton } from '../window-frame';

interface Props {
  title: string;
  tools?: ReactNode;
  /** Pins the card to the window height so the page never scrolls and the content scrolls inside. */
  isFixedHeight?: boolean;
  children: ReactNode;
}

/** The one large card every workspace page lives in: the title with optional tools at the right, then the content. */
export function WorkspaceCard({ title, tools, isFixedHeight, children }: Props) {
  // The frame sets the page height: the full window when maximized, the panel's height when small.
  const height = 'calc(var(--ws-page-height, 100vh) - 48px)';
  return (
    <Card padding={0} width="100%">
      <VStack gap={0} height={isFixedHeight ? height : undefined} minHeight={isFixedHeight ? undefined : height}>
        <HStack align="center" justify="between" wrap="wrap" gap={3} paddingInline={4} paddingBlock={2}>
          <Heading level={1} weight="semibold">{title}</Heading>
          <HStack align="center" gap={2}>{tools}<WindowModeButton /></HStack>
        </HStack>
        <Divider />
        <StackItem size="fill">{children}</StackItem>
      </VStack>
    </Card>
  );
}
