import { describe, expect, it, vi } from 'vitest';
import { OcrClient, OcrClientError, type WorkerLike } from '../lib/workspace/ocr/client';
import type { OcrResult } from '../lib/workspace/ocr/engine';
import type { OcrRequest, OcrResponse } from '../lib/workspace/ocr/worker-protocol';
import { fileOf, memoryStorage, specFor } from './helpers/ocr-models';

const image = { width: 2, height: 1, data: new Uint8Array(6) };
const result: OcrResult = { width: 2, height: 1, lines: [{ text: 'hi', confidence: 90, x: 0, y: 0, w: 2, h: 1 }] };

class FakeWorker implements WorkerLike {
  readonly requests: OcrRequest[] = [];
  terminated = false;
  private messageListeners = new Set<(event: MessageEvent<OcrResponse>) => void>();
  private errorListeners = new Set<(event: ErrorEvent) => void>();

  constructor(private readonly behaviour: { initError?: string; reply?: (request: Extract<OcrRequest, { type: 'run' }>, send: (message: OcrResponse) => void) => void } = {}) {}

  send(message: OcrResponse) { for (const listener of [...this.messageListeners]) listener({ data: message } as MessageEvent<OcrResponse>); }
  fail(message: string) { for (const listener of [...this.errorListeners]) listener({ message } as ErrorEvent); }
  get listenerCount() { return this.messageListeners.size + this.errorListeners.size; }

  postMessage(message: OcrRequest) {
    this.requests.push(message);
    queueMicrotask(() => {
      if (message.type === 'init') this.send(this.behaviour.initError ? { type: 'initError', message: this.behaviour.initError } : { type: 'ready' });
      else this.behaviour.reply?.(message, (response) => this.send(response));
    });
  }
  terminate() { this.terminated = true; }
  addEventListener(type: string, listener: never) {
    if (type === 'message') this.messageListeners.add(listener);
    else this.errorListeners.add(listener);
  }
  removeEventListener(type: string, listener: never) {
    if (type === 'message') this.messageListeners.delete(listener);
    else this.errorListeners.delete(listener);
  }
}

async function setup(behaviour?: ConstructorParameters<typeof FakeWorker>[0]) {
  const det = fileOf(100, 1);
  const rec = fileOf(200, 2);
  const specs = [await specFor('det', det), await specFor('rec', rec)];
  const storage = memoryStorage({ det: det.slice(), rec: rec.slice() });
  const workers: FakeWorker[] = [];
  const client = new OcrClient(storage, () => {
    const worker = new FakeWorker(behaviour);
    workers.push(worker);
    return worker;
  }, specs);
  return { client, workers, storage };
}

const replyWithResult = (request: Extract<OcrRequest, { type: 'run' }>, send: (message: OcrResponse) => void) => {
  send({ type: 'progress', id: request.id, done: 1, total: 1 });
  send({ type: 'result', id: request.id, result });
};

describe('OcrClient', () => {
  it('starts the worker with the stored models and the dictionary, then returns the result and progress', async () => {
    const { client, workers } = await setup({ reply: replyWithResult });
    const onProgress = vi.fn();
    expect(await client.recognize(image, { onProgress })).toEqual(result);
    expect(onProgress).toHaveBeenCalledWith(1, 1);
    const init = workers[0]!.requests[0]!;
    expect(init.type).toBe('init');
    if (init.type === 'init') {
      expect(init.det).toHaveLength(100);
      expect(init.rec).toHaveLength(200);
      expect(init.dictionary.length).toBeGreaterThan(1000);
    }
  });

  it('reuses one worker for several images and leaves no listeners behind', async () => {
    const { client, workers } = await setup({ reply: replyWithResult });
    await Promise.all([client.recognize(image), client.recognize(image), client.recognize(image)]);
    expect(workers).toHaveLength(1);
    expect(workers[0]!.requests.filter((request) => request.type === 'run')).toHaveLength(3);
    // Only the start-up error listener remains.
    expect(workers[0]!.listenerCount).toBe(1);
  });

  it('runs images one after another', async () => {
    const order: string[] = [];
    const { client } = await setup({
      reply: (request, send) => {
        order.push(`run ${request.id}`);
        setTimeout(() => { order.push(`done ${request.id}`); send({ type: 'result', id: request.id, result }); }, 5);
      },
    });
    await Promise.all([client.recognize(image), client.recognize(image)]);
    expect(order).toEqual(['run 1', 'done 1', 'run 2', 'done 2']);
  });

  it('reports models that are not downloaded as missing', async () => {
    const { client, storage } = await setup();
    storage.files.clear();
    await expect(client.recognize(image)).rejects.toMatchObject({ code: 'missing' });
  });

  it('reports a worker that cannot load the models, and tries again with a fresh one next time', async () => {
    const { client, workers } = await setup({ initError: 'bad model' });
    await expect(client.recognize(image)).rejects.toMatchObject({ code: 'init' });
    expect(workers[0]!.terminated).toBe(true);
    await expect(client.recognize(image)).rejects.toMatchObject({ code: 'init' });
    expect(workers).toHaveLength(2);
  });

  it('passes on an error from the worker and keeps the worker for the next image', async () => {
    let calls = 0;
    const { client, workers } = await setup({
      reply: (request, send) => {
        calls += 1;
        if (calls === 1) send({ type: 'error', id: request.id, code: 'badOutput', message: 'x' });
        else replyWithResult(request, send);
      },
    });
    await expect(client.recognize(image)).rejects.toMatchObject({ code: 'badOutput' });
    await expect(client.recognize(image)).resolves.toEqual(result);
    expect(workers).toHaveLength(1);
  });

  it('replaces a worker that crashes', async () => {
    const { client, workers } = await setup({ reply: () => undefined });
    const pending = client.recognize(image);
    await vi.waitFor(() => expect(workers[0]?.requests.some((request) => request.type === 'run')).toBe(true));
    workers[0]!.fail('boom');
    await expect(pending).rejects.toMatchObject({ code: 'failed' });
    expect(workers[0]!.terminated).toBe(true);
  });

  it('terminates the busy worker when aborted, and starts a new one after', async () => {
    const { client, workers } = await setup({ reply: () => undefined });
    const controller = new AbortController();
    const pending = client.recognize(image, { signal: controller.signal });
    await vi.waitFor(() => expect(workers[0]?.requests.some((request) => request.type === 'run')).toBe(true));
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(OcrClientError);
    expect(workers[0]!.terminated).toBe(true);
    await expect(client.recognize(image, { signal: controller.signal })).rejects.toMatchObject({ code: 'aborted' });
  });
});
