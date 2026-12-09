import { describe, expect, it, vi } from 'vitest';
import {
  downloadModels, loadModels, ModelError, modelsInstalled, OCR_MODELS, OCR_MODELS_TOTAL_BYTES, removeModels,
} from '../lib/workspace/ocr/models';
import { fileOf, memoryStorage, specFor } from './helpers/ocr-models';

const detBytes = fileOf(1000, 1);
const recBytes = fileOf(2500, 2);

async function setup() {
  const specs = [await specFor('det', detBytes), await specFor('rec', recBytes)];
  const bodies = new Map([[specs[0]!.url, detBytes], [specs[1]!.url, recBytes]]);
  const fetchImpl = vi.fn(async (url: string | URL | Request) => {
    const body = bodies.get(String(url));
    if (!body) return new Response('', { status: 404 });
    // Delivered in pieces, as a network stream is.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < body.length; i += 400) controller.enqueue(body.slice(i, i + 400));
        controller.close();
      },
    });
    return new Response(stream);
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
  return { specs, bodies, fetchImpl };
}

describe('pinned models', () => {
  it('are fetched from fixed revisions with a hash each, about 30 MB in all', () => {
    expect(OCR_MODELS.map((model) => model.id)).toEqual(['det', 'rec']);
    for (const model of OCR_MODELS) {
      expect(model.url).toMatch(/^https:\/\/huggingface\.co\/PaddlePaddle\/PP-OCRv6_small_(det|rec)_onnx\/resolve\/[0-9a-f]{40}\/inference\.onnx$/);
      expect(model.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(OCR_MODELS_TOTAL_BYTES).toBe(9_880_512 + 21_159_378);
  });
});

describe('downloadModels', () => {
  it('stores each file after checking it and reports progress up to the total', async () => {
    const { specs, fetchImpl } = await setup();
    const storage = memoryStorage();
    const progress: number[] = [];
    await downloadModels(storage, { models: specs, fetchImpl, onProgress: ({ loaded, total }) => { progress.push(loaded); expect(total).toBe(3500); } });
    expect(storage.files.get('det')).toEqual(detBytes);
    expect(storage.files.get('rec')).toEqual(recBytes);
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(3500);
    expect([...progress].sort((a, b) => a - b)).toEqual(progress);
    expect(await modelsInstalled(storage, specs)).toBe(true);
  });

  it('asks for the file without credentials or a referrer', async () => {
    const { specs, fetchImpl } = await setup();
    await downloadModels(memoryStorage(), { models: specs, fetchImpl });
    expect(fetchImpl.mock.calls[0]![1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  });

  it('skips files that are already stored', async () => {
    const { specs, fetchImpl } = await setup();
    const storage = memoryStorage({ det: detBytes });
    await downloadModels(storage, { models: specs, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String(fetchImpl.mock.calls[0]![0])).toBe(specs[1]!.url);
  });

  it('rejects a file with the wrong content and stores nothing of it', async () => {
    const { specs, bodies, fetchImpl } = await setup();
    const tampered = detBytes.slice();
    tampered[10] = (tampered[10]! + 1) % 256;
    bodies.set(specs[0]!.url, tampered);
    const storage = memoryStorage();
    await expect(downloadModels(storage, { models: specs, fetchImpl })).rejects.toMatchObject({ code: 'badHash' });
    expect(storage.files.size).toBe(0);
  });

  it('rejects bodies that are shorter or longer than announced', async () => {
    const { specs, bodies, fetchImpl } = await setup();
    bodies.set(specs[0]!.url, detBytes.slice(0, 900));
    await expect(downloadModels(memoryStorage(), { models: specs, fetchImpl })).rejects.toMatchObject({ code: 'badSize' });
    bodies.set(specs[0]!.url, fileOf(1200, 1));
    await expect(downloadModels(memoryStorage(), { models: specs, fetchImpl })).rejects.toMatchObject({ code: 'badSize' });
  });

  it('reports HTTP errors and network failures as network', async () => {
    const { specs } = await setup();
    const missing = vi.fn(async () => new Response('', { status: 503 })) as unknown as typeof fetch;
    await expect(downloadModels(memoryStorage(), { models: specs, fetchImpl: missing })).rejects.toMatchObject({ code: 'network' });
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
    await expect(downloadModels(memoryStorage(), { models: specs, fetchImpl: offline })).rejects.toMatchObject({ code: 'network' });
  });

  it('stops when aborted and keeps what was finished', async () => {
    const { specs, fetchImpl } = await setup();
    const storage = memoryStorage();
    const controller = new AbortController();
    const aborting = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url) === specs[1]!.url) {
        controller.abort();
        throw new DOMException('aborted', 'AbortError');
      }
      return fetchImpl(url, init);
    }) as unknown as typeof fetch;
    await expect(downloadModels(storage, { models: specs, fetchImpl: aborting, signal: controller.signal })).rejects.toMatchObject({ code: 'aborted' });
    expect(storage.files.has('det')).toBe(true);
    expect(storage.files.has('rec')).toBe(false);
    expect(await modelsInstalled(storage, specs)).toBe(false);
  });

  it('reports a storage failure', async () => {
    const { specs, fetchImpl } = await setup();
    const storage = { ...memoryStorage(), put: async () => { throw new Error('quota'); } };
    await expect(downloadModels(storage, { models: specs, fetchImpl })).rejects.toMatchObject({ code: 'storage' });
  });
});

describe('stored models', () => {
  it('loads both files, and reports missing or damaged ones', async () => {
    const specs = [await specFor('det', detBytes), await specFor('rec', recBytes)];
    expect(await loadModels(memoryStorage({ det: detBytes, rec: recBytes }), specs)).toEqual({ det: detBytes, rec: recBytes });
    await expect(loadModels(memoryStorage({ det: detBytes }), specs)).rejects.toBeInstanceOf(ModelError);
    await expect(loadModels(memoryStorage({ det: detBytes, rec: recBytes.slice(1) }), specs)).rejects.toMatchObject({ code: 'missing' });
  });

  it('removes both files', async () => {
    const storage = memoryStorage({ det: detBytes, rec: recBytes });
    await removeModels(storage);
    expect(storage.files.size).toBe(0);
  });
});
