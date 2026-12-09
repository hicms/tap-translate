// Keeps the downloaded model files in the Cache API: it holds large binary bodies without the structured-clone copies
// IndexedDB makes, and is visible to the page and its workers alike.

import type { ModelStorage, OcrModelId } from './models';

const CACHE_NAME = 'tap-translate-ocr-models';
// The key only has to be a unique URL; nothing is ever fetched from it.
const key = (id: OcrModelId) => `https://ocr-models.invalid/${id}`;

export function createCacheModelStorage(): ModelStorage {
  return {
    async get(id) {
      const hit = await (await caches.open(CACHE_NAME)).match(key(id));
      return hit ? new Uint8Array(await hit.arrayBuffer()) : null;
    },
    async put(id, bytes) {
      await (await caches.open(CACHE_NAME)).put(key(id), new Response(bytes as BufferSource));
    },
    async remove(id) {
      await (await caches.open(CACHE_NAME)).delete(key(id));
    },
  };
}

export const cacheModelsAvailable = () => typeof caches !== 'undefined';
