import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAbortError, TapTranslateError } from '../lib/errors';
import { defaultModelParameters } from '../lib/settings/model-parameters';
import { chatCompletion, TrimEmitter } from '../lib/workspace/chat';
import type { WorkspaceEngine } from '../lib/workspace/engine';
import { explainText } from '../lib/workspace/explain';
import { detectLang } from '../lib/workspace/languages';
import {
  buildMessages, pickGlossary, prepareLines, splitLong, type PromptOptions,
} from '../lib/workspace/prompt';
import { translateText, type TranslateOptions } from '../lib/workspace/translate';

const engine: WorkspaceEngine = {
  providerId: 'p1',
  providerName: 'Test',
  modelId: 'm1',
  modelName: 'test-model',
  apiBase: 'https://api.example.com/v1',
  apiKey: 'sk-test',
  customHeaders: {},
  modelParameters: { ...defaultModelParameters(), temperature: 0 },
};

const options: TranslateOptions = { from: 'en', to: 'zh', mode: 'standard', stylePrompt: '', entries: [] };

interface ChatBody {
  model: string;
  stream: boolean;
  messages: Array<{ role: string; content: string }>;
  response_format?: unknown;
}

/** The text the chat request asks to translate: the last line block of the user message. */
function sourceOf(body: ChatBody): string {
  const user = body.messages.at(-1)!.content;
  return user.slice(user.indexOf('\n\n') + 2).replace(/^[\s\S]*(?:不要额外解释。|without additional explanation\.)\n\n/, '');
}

function sse(text: string): Response {
  const encoder = new TextEncoder();
  const frames = [...text.match(/[\s\S]{1,3}/g) ?? []].map(
    (piece) => `data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`,
  );
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function json(content: string, status = 200): Response {
  const body = status === 200 ? { choices: [{ message: { content } }] } : { error: { message: content } };
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Installs a fetch that answers every chat request with `answer(body)`. */
function fakeModel(answer: (body: ChatBody) => string | Promise<string>) {
  const mock = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as ChatBody;
    const text = await answer(body);
    return body.stream ? sse(text) : json(text);
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('workspace prompt', () => {
  const prompt = (overrides: Partial<PromptOptions> = {}): PromptOptions => ({
    from: 'en', to: 'zh', mode: 'standard', stylePrompt: '', ...overrides,
  });

  it('uses the Chinese instruction when Chinese is involved and no system message for the standard mode', () => {
    expect(buildMessages('hello', prompt(), [])).toEqual([
      { role: 'user', content: '把下面的文本翻译成中文，不要额外解释。\n\nhello' },
    ]);
  });

  it('uses the English instruction otherwise and detects the source language for "auto"', () => {
    expect(buildMessages('hello', prompt({ from: 'en', to: 'fr' }), [])[0]!.content)
      .toBe('Translate the following segment into French, without additional explanation.\n\nhello');
    expect(buildMessages('你好', prompt({ from: 'auto', to: 'fr' }), [])[0]!.content)
      .toBe('把下面的文本翻译成法语，不要额外解释。\n\n你好');
  });

  it('puts the mode hint and the style into the system message and the glossary before the instruction', () => {
    const messages = buildMessages('GPU', prompt({ mode: 'literal', stylePrompt: '正式' }), [{ src: 'GPU', dst: '显卡' }]);
    expect(messages[0]).toEqual({
      role: 'system',
      content: '翻译要求：直译，忠实于原文的措辞与句式，不意译、不增删内容。\n翻译风格要求：正式',
    });
    expect(messages[1]!.content).toBe('参考下面的翻译：\nGPU 翻译成 显卡\n\n把下面的文本翻译成中文，不要额外解释。\n\nGPU');
  });

  it('picks glossary terms: ASCII terms by whole word, longest first, capped', () => {
    const entries = [
      { src: 'art', dst: '艺术' }, { src: 'GPU', dst: '显卡' }, { src: 'machine learning', dst: '机器学习' }, { src: '模型', dst: 'model' },
    ];
    const picked = pickGlossary(entries, 'The party used a gpu for machine learning, 模型 too.');
    expect(picked.map((entry) => entry.src)).toEqual(['machine learning', 'GPU', '模型']);
    expect(pickGlossary(entries, 'The party used a gpu for machine learning, 模型 too.', 2)).toHaveLength(2);
    expect(pickGlossary(entries, 'great art!').map((entry) => entry.src)).toEqual(['art']);
  });

  it('cuts long lines at sentence ends without losing text, and never splits a surrogate pair', () => {
    const sentence = '这是一个句子。'.repeat(80);
    const line = sentence.repeat(5);
    const chunks = splitLong(line, 1000);
    expect(chunks.every((chunk) => chunk.length <= 1000)).toBe(true);
    expect(chunks.join('')).toBe(line);

    const emoji = '😀'.repeat(1200);
    const pieces = splitLong(emoji, 1000);
    expect(pieces.every((piece) => piece.length <= 1000 && !/[\ud800-\udbff]$/.test(piece))).toBe(true);
    expect(pieces.join('')).toBe(emoji);
  });

  it('keeps blank, symbol-only, same-language and indented lines in place', () => {
    const lines = prepareLines('  Hello\r\n\n123 ---\n你好世界', 'auto', 'zh');
    expect(lines).toEqual([
      { kind: 'translate', lead: '  ', chunks: ['Hello'] },
      { kind: 'pass', raw: '' },
      { kind: 'pass', raw: '123 ---' },
      { kind: 'pass', raw: '你好世界' },
    ]);
    expect(prepareLines('Hello', 'en', 'en')).toEqual([{ kind: 'pass', raw: 'Hello' }]);
  });
});

describe('language detection', () => {
  it.each([
    ['Hello, how are you today?', 'en'],
    ['你好，世界', 'zh'],
    ['你們來個這時實過', 'zh-Hant'],
    ['こんにちは', 'ja'],
    ['안녕하세요', 'ko'],
    ['Привет, мир', 'ru'],
    ['Bonjour, je suis là pour vous', 'fr'],
    ['', 'en'],
  ])('detects %s as %s', (text, code) => {
    expect(detectLang(text)).toBe(code);
  });
});

describe('TrimEmitter', () => {
  it('drops leading whitespace and holds trailing whitespace back until more text follows', () => {
    const pieces: string[] = [];
    const trim = new TrimEmitter((piece) => pieces.push(piece));
    for (const delta of ['  ', ' He', 'llo ', ' ', 'wor', 'ld \n']) trim.push(delta);
    expect(pieces.join('')).toBe('Hello  world');
  });
});

describe('chatCompletion', () => {
  it('streams deltas and sends the engine settings without a JSON response format', async () => {
    const mock = fakeModel(() => '你好，世界');
    const pieces: string[] = [];
    const result = await chatCompletion(
      { ...engine, modelParameters: { ...engine.modelParameters, responseFormat: 'json_object' } },
      [{ role: 'user', content: 'hi' }],
      { onDelta: (piece) => pieces.push(piece) },
    );
    expect(result).toBe('你好，世界');
    expect(pieces.join('')).toBe('你好，世界');
    expect(pieces.length).toBeGreaterThan(1);
    const [url, init] = mock.mock.calls[0]!;
    expect(String(url)).toBe('https://api.example.com/v1/chat/completions');
    const body = JSON.parse(String(init?.body)) as ChatBody;
    expect(body).toMatchObject({ model: 'test-model', stream: true });
    expect(body.response_format).toBeUndefined();
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
  });

  it('accepts a gateway that answers a streamed request with plain JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json('你好')));
    const pieces: string[] = [];
    expect(await chatCompletion(engine, [{ role: 'user', content: 'hi' }], { onDelta: (piece) => pieces.push(piece) })).toBe('你好');
    expect(pieces).toEqual(['你好']);
  });

  it('retries once after a 5xx and succeeds', async () => {
    const mock = vi.fn()
      .mockResolvedValueOnce(json('busy', 503))
      .mockResolvedValueOnce(json('好'));
    vi.stubGlobal('fetch', mock);
    expect(await chatCompletion(engine, [{ role: 'user', content: 'hi' }])).toBe('好');
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a client error and reports its code', async () => {
    const mock = vi.fn().mockResolvedValue(json('bad key', 401));
    vi.stubGlobal('fetch', mock);
    await expect(chatCompletion(engine, [{ role: 'user', content: 'hi' }])).rejects.toMatchObject({ code: 'AUTH_INVALID' });
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it('rejects with an abort error when the caller cancels', async () => {
    const controller = new AbortController();
    vi.stubGlobal('fetch', vi.fn((_url: unknown, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    })));
    const pending = chatCompletion(engine, [{ role: 'user', content: 'hi' }], { signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    await expect(pending).rejects.toSatisfy(isAbortError);
  });

  it('reports a timeout when the upstream never answers', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url: unknown, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    })));
    const pending = chatCompletion(engine, [{ role: 'user', content: 'hi' }]);
    const outcome = pending.then(() => undefined, (error: unknown) => error);
    await vi.advanceTimersByTimeAsync(120_001);
    const error = await outcome;
    expect(error).toBeInstanceOf(TapTranslateError);
    expect(error).toMatchObject({ code: 'UPSTREAM_TIMEOUT' });
  });
});

describe('translateText', () => {
  it('streams line by line in order and keeps untouched lines and indentation', async () => {
    fakeModel((body) => `[${sourceOf(body)}]`);
    const pieces: string[] = [];
    const result = await translateText('Hello\n\n  World\n123', engine, options, { onDelta: (piece) => pieces.push(piece) });
    expect(result).toBe('[Hello]\n\n  [World]\n123');
    expect(pieces.join('')).toBe(result);
  });

  it('joins pieces of a long line with a space, or without one for Chinese and Japanese targets', async () => {
    fakeModel((body) => `<${sourceOf(body).length}>`);
    const line = 'Sentence number one is here. '.repeat(120);
    const spaced = await translateText(line, engine, { ...options, to: 'fr' }, { onDelta: () => undefined });
    expect(spaced).toMatch(/^<\d+>( <\d+>)+$/);
    const joined = await translateText(line, engine, { ...options, to: 'ja' });
    expect(joined).toMatch(/^<\d+>(<\d+>)+$/);
  });

  it('returns the same text without streaming', async () => {
    fakeModel((body) => `[${sourceOf(body)}]`);
    expect(await translateText('Hello\n\nWorld', engine, options)).toBe('[Hello]\n\n[World]');
  });

  it('runs at most four upstream calls at once', async () => {
    let active = 0;
    let peak = 0;
    fakeModel(async (body) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return sourceOf(body);
    });
    const text = Array.from({ length: 12 }, (_, index) => `Line ${index}`).join('\n');
    await translateText(text, engine, options);
    expect(peak).toBeLessThanOrEqual(4);
    expect(peak).toBeGreaterThan(1);
  });

  it('cancels the remaining calls when one fails', async () => {
    let sibling: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as ChatBody;
      if (sourceOf(body) === 'bad') return Promise.resolve(json('bad key', 401));
      sibling = init?.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    }));
    await expect(translateText('bad\nslow', engine, options)).rejects.toMatchObject({ code: 'AUTH_INVALID' });
    expect(sibling?.aborted).toBe(true);
  });

  it('fails on an empty model answer', async () => {
    fakeModel(() => '   ');
    await expect(translateText('Hello', engine, options)).rejects.toMatchObject({ code: 'RESPONSE_MALFORMED' });
  });
});

describe('explainText', () => {
  function modes() {
    return fakeModel((body) => {
      const system = body.messages.find((message) => message.role === 'system')?.content ?? '';
      const tag = system.includes('直译') ? 'L' : system.includes('流畅') ? 'F' : 'T';
      return `${tag}(${sourceOf(body)})`;
    });
  }

  it('assembles translation, alternative renderings, back-translation and examples', async () => {
    modes();
    const markdown = await explainText('hello', 'zh', engine);
    expect(markdown).toContain('### hello');
    expect(markdown).toContain('**译文**：T(hello)');
    expect(markdown).toContain('**语言方向**：英语 → 中文（简体）');
    expect(markdown).toContain('- 直译：L(hello)');
    expect(markdown).toContain('- 意译：F(hello)');
    expect(markdown).toContain('#### 回译参考\n\nT(T(hello))');
    expect(markdown).toContain('1. Can you explain what "hello" means?\n   - T(Can you explain what "hello" means?)');
    expect(markdown).toContain('不包含词性、音标等词典信息');
  });

  it('skips alternatives, back-translation and examples for long text', async () => {
    const mock = modes();
    const markdown = await explainText('word '.repeat(60), 'en', engine);
    expect(markdown).not.toContain('Other renderings');
    expect(markdown).not.toContain('Back-translation');
    expect(markdown).not.toContain('Example sentences');
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it('translates into the other of Chinese and English when source and target match', async () => {
    modes();
    const markdown = await explainText('你好世界', 'zh', engine);
    expect(markdown).toContain('> 原文与目标语言相同，以下改译为 英语。');
    expect(markdown).toContain('中文（简体） → 英语');
  });

  it('keeps going when an optional part fails', async () => {
    fakeModel((body) => {
      const system = body.messages.find((message) => message.role === 'system')?.content ?? '';
      if (system.includes('直译')) throw new Error('boom');
      return `T(${sourceOf(body)})`;
    });
    const markdown = await explainText('hello', 'en', engine);
    expect(markdown).toContain('**Translation**: T(hello)');
    expect(markdown).not.toContain('Literal');
  });
});
