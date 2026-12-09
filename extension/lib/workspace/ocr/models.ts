// The two PP-OCRv6 networks are not shipped with the extension (about 30 MB); they are downloaded once, on request,
// checked against fixed sizes and SHA-256 hashes, and kept in the browser's cache storage.

export type OcrModelId = 'det' | 'rec';

export interface OcrModelSpec {
  id: OcrModelId;
  url: string;
  bytes: number;
  sha256: string;
}

// Pinned to a repository revision so the file cannot change under the hash. Apache-2.0, PaddlePaddle/PP-OCRv6_small_{det,rec}_onnx.
export const OCR_MODELS: readonly OcrModelSpec[] = [
  {
    id: 'det',
    url: 'https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx/resolve/28fe5895c24fd108c19eb3e8479f4ab385fbfc62/inference.onnx',
    bytes: 9_880_512,
    sha256: 'd73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e',
  },
  {
    id: 'rec',
    url: 'https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx/resolve/b8f84f0b80c529de40b4fbb3544b84fa7233a513/inference.onnx',
    bytes: 21_159_378,
    sha256: '5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634',
  },
];

export const OCR_MODELS_TOTAL_BYTES = OCR_MODELS.reduce((sum, model) => sum + model.bytes, 0);

export interface ModelStorage {
  get(id: OcrModelId): Promise<Uint8Array | null>;
  put(id: OcrModelId, bytes: Uint8Array): Promise<void>;
  remove(id: OcrModelId): Promise<void>;
}

export type ModelErrorCode = 'network' | 'badSize' | 'badHash' | 'aborted' | 'storage' | 'missing';

export class ModelError extends Error {
  constructor(readonly code: ModelErrorCode) {
    super(`ocr model: ${code}`);
    this.name = 'ModelError';
  }
}

export interface DownloadProgress {
  loaded: number;
  total: number;
}

export interface DownloadOptions {
  signal?: AbortSignal;
  onProgress?: (progress: DownloadProgress) => void;
  fetchImpl?: typeof fetch;
  /** The files to fetch; the pinned models unless a test substitutes its own. */
  models?: readonly OcrModelSpec[];
}

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function readBody(response: Response, spec: OcrModelSpec, onChunk: (size: number) => void): Promise<Uint8Array> {
  const out = new Uint8Array(spec.bytes);
  let received = 0;
  const append = (chunk: Uint8Array) => {
    // A longer body than announced is refused before it is buffered, so a wrong file cannot use memory.
    if (received + chunk.length > spec.bytes) throw new ModelError('badSize');
    out.set(chunk, received);
    received += chunk.length;
    onChunk(chunk.length);
  };
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      append(value);
    }
  } else {
    append(new Uint8Array(await response.arrayBuffer()));
  }
  if (received !== spec.bytes) throw new ModelError('badSize');
  return out;
}

async function downloadOne(spec: OcrModelSpec, options: DownloadOptions, onChunk: (size: number) => void): Promise<Uint8Array> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(spec.url, { signal: options.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch (error) {
    throw options.signal?.aborted || (error instanceof DOMException && error.name === 'AbortError') ? new ModelError('aborted') : new ModelError('network');
  }
  if (!response.ok) throw new ModelError('network');
  let bytes: Uint8Array;
  try {
    bytes = await readBody(response, spec, onChunk);
  } catch (error) {
    if (error instanceof ModelError) throw error;
    throw options.signal?.aborted || (error instanceof DOMException && error.name === 'AbortError') ? new ModelError('aborted') : new ModelError('network');
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  if (hex(digest) !== spec.sha256) throw new ModelError('badHash');
  return bytes;
}

/** Downloads every model that is not stored yet. A file is stored only after its size and hash are right. */
export async function downloadModels(storage: ModelStorage, options: DownloadOptions = {}): Promise<void> {
  const specs = options.models ?? OCR_MODELS;
  const total = specs.reduce((sum, spec) => sum + spec.bytes, 0);
  let loaded = 0;
  const report = () => options.onProgress?.({ loaded, total });
  report();
  for (const spec of specs) {
    const existing = await storage.get(spec.id).catch(() => null);
    if (existing?.length === spec.bytes) {
      loaded += spec.bytes;
      report();
      continue;
    }
    const before = loaded;
    const bytes = await downloadOne(spec, options, (size) => {
      loaded += size;
      report();
    }).catch((error: unknown) => {
      loaded = before;
      throw error;
    });
    try {
      await storage.put(spec.id, bytes);
    } catch {
      throw new ModelError('storage');
    }
  }
}

export async function modelsInstalled(storage: ModelStorage, specs: readonly OcrModelSpec[] = OCR_MODELS): Promise<boolean> {
  for (const spec of specs) {
    const bytes = await storage.get(spec.id).catch(() => null);
    if (bytes?.length !== spec.bytes) return false;
  }
  return true;
}

/** The stored model files, or a 'missing' error when they are not downloaded (or are damaged). */
export async function loadModels(storage: ModelStorage, specs: readonly OcrModelSpec[] = OCR_MODELS): Promise<Record<OcrModelId, Uint8Array>> {
  const out: Partial<Record<OcrModelId, Uint8Array>> = {};
  for (const spec of specs) {
    const bytes = await storage.get(spec.id).catch(() => null);
    if (bytes?.length !== spec.bytes) throw new ModelError('missing');
    out[spec.id] = bytes;
  }
  return out as Record<OcrModelId, Uint8Array>;
}

export async function removeModels(storage: ModelStorage): Promise<void> {
  for (const spec of OCR_MODELS) await storage.remove(spec.id);
}
