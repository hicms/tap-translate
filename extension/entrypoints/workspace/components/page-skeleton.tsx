import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack } from '@astryxdesign/core/HStack';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { VStack } from '@astryxdesign/core/VStack';
import { useWorkspaceText } from '../use-text';

const ROW_WIDTHS = ['100%', '92%', '100%', '78%', '96%', '85%'];

function Rows({ first }: { first: number }) {
  return (
    <VStack gap={3} width="100%">
      <Skeleton width="100%" height={36} radius={2} index={first} />
      {ROW_WIDTHS.map((width, index) => (
        <Skeleton key={index} width={width} height={20} radius={2} index={first + index + 1} />
      ))}
    </VStack>
  );
}

/**
 * Placeholder shapes shown while a page or its list loads, standing in for a centred spinner.
 * With a heading it mirrors the page card: a title row, a divider, then the content.
 */
export function PageSkeleton({ hasHeading = false }: { hasHeading?: boolean }) {
  const t = useWorkspaceText();
  const status = { role: 'status', 'aria-busy': true, 'aria-label': t('loading') } as const;
  if (!hasHeading) {
    return (
      <VStack padding={4} width="100%" {...status}>
        <Rows first={0} />
      </VStack>
    );
  }
  return (
    <Card padding={0} width="100%" {...status}>
      <VStack gap={0} minHeight="calc(var(--ws-page-height, 100vh) - 48px)">
        <HStack align="center" justify="between" gap={3} paddingInline={4} paddingBlock={3}>
          <Skeleton width={160} height={28} radius={2} index={0} />
          <Skeleton width={220} height={24} radius="rounded" index={1} />
        </HStack>
        <Divider />
        <VStack padding={4}>
          <Rows first={2} />
        </VStack>
      </VStack>
    </Card>
  );
}
