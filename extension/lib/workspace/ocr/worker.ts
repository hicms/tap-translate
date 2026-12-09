// Runs the OCR networks on ONNX Runtime's WebAssembly backend, off the page's thread. Single-threaded: more threads
// need cross-origin isolation, which extension pages do not have.

import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { charsFromDictionary, OcrError, recognizeImage, type ModelRunner, type OcrModels } from './engine';
import type { OcrRequest, OcrResponse } from './worker-protocol';

ort.env.wasm.wasmPaths = { wasm: wasmUrl };
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;

const post = (message: OcrResponse) => (self as unknown as Worker).postMessage(message);

function runnerOf(session: ort.InferenceSession): ModelRunner {
  const inputName = session.inputNames[0]!;
  const outputName = session.outputNames[0]!;
  return async ({ data, dims }) => {
    const outputs = await session.run({ [inputName]: new ort.Tensor('float32', data, [...dims]) });
    const output = outputs[outputName]!;
    return { data: output.data as Float32Array, dims: output.dims };
  };
}

let models: OcrModels | null = null;

async function init(message: Extract<OcrRequest, { type: 'init' }>) {
  try {
    const options: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    const [det, rec] = await Promise.all([
      ort.InferenceSession.create(message.det, options),
      ort.InferenceSession.create(message.rec, options),
    ]);
    models = { detect: runnerOf(det), recognize: runnerOf(rec), chars: charsFromDictionary(message.dictionary) };
    post({ type: 'ready' });
  } catch (error) {
    post({ type: 'initError', message: error instanceof Error ? error.message : String(error) });
  }
}

async function run(message: Extract<OcrRequest, { type: 'run' }>) {
  const { id } = message;
  if (!models) return post({ type: 'error', id, code: 'failed', message: 'not initialised' });
  try {
    const image = { width: message.width, height: message.height, data: message.data };
    const result = await recognizeImage(image, models, { onProgress: (done, total) => post({ type: 'progress', id, done, total }) });
    post({ type: 'result', id, result });
  } catch (error) {
    const code = error instanceof OcrError ? error.code : 'failed';
    post({ type: 'error', id, code, message: error instanceof Error ? error.message : String(error) });
  }
}

self.addEventListener('message', (event: MessageEvent<OcrRequest>) => {
  if (event.data.type === 'init') void init(event.data);
  else void run(event.data);
});
