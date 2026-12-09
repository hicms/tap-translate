// A workspace "engine" is one provider/model pair from the extension's own settings.

import type { ModelParameters, Settings } from '../types';
import { TapTranslateError } from '../errors';
import { isConnectionConfigured } from '../provider/connection';

export interface EngineChoice {
  providerId: string;
  providerName: string;
  modelId: string;
  modelName: string;
  /** The provider's bundled icon id and API address, which together pick the icon shown beside the model. */
  icon?: string;
  apiBase?: string;
}

export interface WorkspaceEngine extends EngineChoice {
  apiBase: string;
  apiKey: string;
  customHeaders: Record<string, string>;
  modelParameters: ModelParameters;
}

const KEY_SEPARATOR = '\u001f';

/** Stable id of one provider/model pair, used as a select value and a React key. */
export function engineKey(choice: Pick<EngineChoice, 'providerId' | 'modelId'>): string {
  return `${choice.providerId}${KEY_SEPARATOR}${choice.modelId}`;
}

/** The label shown for an engine: the model, with its provider when that adds information. */
export function engineLabel(choice: EngineChoice, providerCount: number): string {
  return providerCount > 1 ? `${choice.modelName} · ${choice.providerName}` : choice.modelName;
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
      icon: provider.icon,
      apiBase: provider.apiBase,
    })));
}

/** The active provider's active model when it is usable, otherwise the first usable engine. */
export function defaultEngineKey(settings: EngineSettings, engines: readonly EngineChoice[]): string {
  const provider = settings.providers.find((item) => item.id === settings.activeProviderId);
  const active = engines.find((engine) => engine.providerId === provider?.id && engine.modelId === provider.activeModelId);
  return engineKey(active ?? engines[0] ?? { providerId: '', modelId: '' });
}

/** The engine a record was made with, or the default engine when that one is gone; null when none is usable. */
export function resolveEngineOrDefault(settings: EngineSettings, providerId?: string, modelId?: string): WorkspaceEngine | null {
  for (const attempt of [() => resolveEngine(settings, providerId, modelId), () => resolveEngine(settings)]) {
    try {
      return attempt();
    } catch {
      // Not usable; the next candidate stands in.
    }
  }
  return null;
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
