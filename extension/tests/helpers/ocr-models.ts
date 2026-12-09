import type { ModelStorage, OcrModelId, OcrModelSpec } from '../../lib/workspace/ocr/models';

export function memoryStorage(initial: Partial<Record<OcrModelId, Uint8Array>> = {}): ModelStorage & { files: Map<OcrModelId, Uint8Array> } {
  const files = new Map(Object.entries(initial) as [OcrModelId, Uint8Array][]);
  return {
    files,
    get: async (id) => files.get(id) ?? null,
    put: async (id, bytes) => { files.set(id, bytes); },
    remove: async (id) => { files.delete(id); },
  };
}

export async function specFor(id: OcrModelId, bytes: Uint8Array): Promise<OcrModelSpec> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  const sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return { id, url: `https://models.test/${id}.onnx`, bytes: bytes.length, sha256 };
}

export const fileOf = (length: number, seed: number) => Uint8Array.from({ length }, (_, i) => (i * 31 + seed) % 256);
