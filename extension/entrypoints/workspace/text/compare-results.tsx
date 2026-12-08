import { Fragment } from 'react';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack } from '@astryxdesign/core/HStack';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { CopyButton } from '../components/copy-button';
import { PlainText } from '../components/plain-text';
import { useErrorText } from '../use-error-text';
import type { EngineResult } from './use-translation';

/** One block per engine, so the translations can be read against each other. */
export function CompareResults({ results }: { results: EngineResult[] }) {
  const errorText = useErrorText();
  return (
    <VStack gap={3}>
      {results.map((result, index) => (
        <Fragment key={result.key}>
          {index > 0 && <Divider />}
          <VStack gap={1}>
            <HStack justify="between" align="center" gap={2}>
              <Text type="label" color="secondary">{result.label}</Text>
              <CopyButton text={result.status === 'done' ? result.text : ''} />
            </HStack>
            {result.status === 'loading' && !result.text && <Spinner size="sm" />}
            {result.text && <PlainText text={result.text} />}
            {result.status === 'error' && <Text color="secondary">{errorText(result.error)}</Text>}
          </VStack>
        </Fragment>
      ))}
    </VStack>
  );
}
