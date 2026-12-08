// A workspace "engine" is one provider/model pair from the extension's own settings.

import type { ModelParameters, Settings } from '../types';
import { TapTranslateError } from '../errors';
import { isConnectionConfigured } from '../provider/connection';

export interface EngineChoice {
  providerId: string;
  providerName: string;
  modelId: string;
  modelName: string;
}

export interface WorkspaceEngine extends EngineChoice {
  apiBase: string;
  apiKey: string;
  customHeaders: Record<string, string>;
  modelParameters: ModelParameters;
}

type EngineSettings = Pick<Settings, 'providers' | 'activeProviderId'>;

/** Every model of every provider that can currently make requests. */
export function listEngines(settings: EngineSettings): EngineChoice[] {
  return settings.providers
    .filter((provider) => isConnectionConfigured(provider))
    .flatMap((provider) => provider.models.map((model) => ({
      providerId: provider.id,
      providerName: provider.name,
      modelId: model.id,
      modelName: model.name,
    })));
}

/** The engine the user picked, or the active provider's active model when none is given. */
export function resolveEngine(settings: EngineSettings, providerId?: string, modelId?: string): WorkspaceEngine {
  const provider = settings.providers.find((item) => item.id === (providerId || settings.activeProviderId));
  const model = provider?.models.find((item) => item.id === (modelId || provider.activeModelId));
  if (!provider || !model || !isConnectionConfigured(provider)) {
    throw new TapTranslateError('CONFIG_REQUIRED', { detail: 'no usable provider and model' });
  }
  return {
    providerId: provider.id,
    providerName: provider.name,
    modelId: model.id,
    modelName: model.name,
    apiBase: provider.apiBase,
    apiKey: provider.apiKey,
    customHeaders: provider.customHeaders,
    modelParameters: model.parameters,
  };
}
