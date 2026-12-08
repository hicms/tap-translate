import { defaultModelParameters } from '../../lib/settings/model-parameters';
import { createDefaultSettings } from '../../lib/settings/schema';
import type { ProviderConfig, Settings } from '../../lib/types';

export function provider(id: string, modelId: string): ProviderConfig {
  return {
    id, name: `Provider ${id}`, connectionMode: 'direct', apiBase: `https://${id}.example.com/v1`, apiKey: 'key',
    persistApiKey: false, customHeaders: {}, activeModelId: modelId,
    models: [{ id: modelId, name: modelId, parameters: defaultModelParameters(), maxConcurrent: 2, batchSize: 4, maxUnitChars: 4000 }],
  };
}

export function settingsWith(providers: ProviderConfig[]): Settings {
  return { ...createDefaultSettings(), uiLocale: 'en', targetLang: 'en', providers, activeProviderId: providers[0]?.id ?? '' };
}
