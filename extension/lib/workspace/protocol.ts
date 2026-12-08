// Messages between the workspace page and the background worker. The page never
// sees API keys: it names a provider and model, the worker resolves them.

import { z } from 'zod';
import type { TapTranslateErrorCode } from '../errors';
import { MAX_EXPLAIN_CHARS, MAX_TEXT_CHARS } from './limits';
import { TRANSLATION_MODES } from './prompt';

export const WORKSPACE_PORT_NAME = 'tap-translate-workspace';

const engineFields = {
  requestId: z.string().min(1).max(100),
  providerId: z.string().max(200).optional(),
  modelId: z.string().max(200).optional(),
};

export const workspaceRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('wsTranslate'),
    ...engineFields,
    text: z.string().min(1).max(MAX_TEXT_CHARS),
    from: z.string().min(1).max(20),
    to: z.string().min(1).max(20),
    mode: z.enum(TRANSLATION_MODES),
    stylePrompt: z.string().max(2000),
    entries: z.array(z.object({ src: z.string().max(500), dst: z.string().max(500) })).max(20000),
    stream: z.boolean(),
  }),
  z.object({
    action: z.literal('wsExplain'),
    ...engineFields,
    text: z.string().min(1).max(MAX_EXPLAIN_CHARS),
    to: z.string().min(1).max(20),
  }),
  z.object({ action: z.literal('wsCancel'), requestId: engineFields.requestId }),
]);

export type WorkspaceRequest = z.infer<typeof workspaceRequestSchema>;
export type WorkspaceTranslateRequest = Extract<WorkspaceRequest, { action: 'wsTranslate' }>;
export type WorkspaceExplainRequest = Extract<WorkspaceRequest, { action: 'wsExplain' }>;

export type WorkspaceEvent =
  | { action: 'wsDelta'; requestId: string; text: string }
  | { action: 'wsDone'; requestId: string; text: string }
  | { action: 'wsError'; requestId: string; code: TapTranslateErrorCode; error: string };
