import { describe, expect, it, vi } from 'vitest';
import type { Region } from '../lib/workspace/graphics';
import { cleanLineText, groupLines } from '../lib/workspace/image/group';
import { dominantColor, luminance } from '../lib/workspace/image/render';
import { estimateSourceFontSize, fitText, isRtlText, wrapText } from '../lib/workspace/image/text-fit';
import { translateRegions, type RegionRequest } from '../lib/workspace/image/translate';
import type { OcrLine } from '../lib/workspace/ocr/engine';
import { TapTranslateError } from '../lib/errors';

const line = (text: string, x: number, y: number, w = 200, h = 20, confidence = 95): OcrLine => ({ text, x, y, w, h, confidence });

describe('groupLines', () => {
  it('joins stacked lines of one paragraph and keeps separate blocks apart', () => {
    const blocks = groupLines([
      line('The quick brown', 10, 10),
      line('fox jumps over', 10, 34),
      line('Footer text here', 10, 300),
    ]);
    expect(blocks.map((block) => block.text)).toEqual(['The quick brown fox jumps over', 'Footer text here']);
    expect(blocks[0]).toMatchObject({ x: 10, y: 10, w: 200, h: 44, lineCount: 2 });
  });

  it('joins a hyphenated word and CJK lines without a space', () => {
    expect(groupLines([line('inter-', 0, 0), line('national law', 0, 24)])[0]!.text).toBe('international law');
    expect(groupLines([line('今天天气', 0, 0), line('很好啊', 0, 24)])[0]!.text).toBe('今天天气很好啊');
  });

  it('drops low-confidence lines, symbol-only lines and one-character blocks', () => {
    expect(groupLines([line('Maybe', 0, 0, 100, 20, 20)], { minConfidence: 50 })).toEqual([]);
    expect(groupLines([line('---', 0, 0)])).toEqual([]);
    expect(groupLines([line('A', 0, 0)])).toEqual([]);
  });

  it('does not join lines of different heights or far apart columns', () => {
    expect(groupLines([line('Title', 0, 0, 200, 40), line('small print', 0, 44, 200, 14)])).toHaveLength(2);
    expect(groupLines([line('left column', 0, 0, 100), line('right column', 600, 24, 100)])).toHaveLength(2);
  });

  it('weights the confidence by text length', () => {
    const [block] = groupLines([line('short', 0, 0, 100, 20, 60), line('a much longer second line', 0, 24, 100, 20, 100)]);
    expect(block!.confidence).toBeGreaterThan(85);
    expect(block!.confidence).toBeLessThan(100);
  });
});

describe('cleanLineText', () => {
  it('removes the spaces the recognizer puts between CJK characters and around punctuation', () => {
    expect(cleanLineText('你 好 ， 世界')).toBe('你好，世界');
    expect(cleanLineText('  hello   world ')).toBe('hello world');
  });
});

const measure = (text: string, size: number) => text.length * size * 0.5;

describe('text fitting', () => {
  it('wraps at the width and keeps closing punctuation off a line start', () => {
    expect(wrapText('aaa bbb ccc', 6, 2, measure)).toEqual(['aaa', 'bbb', 'ccc']);
    const lines = wrapText('你好世界，再见', 5, 2, measure);
    expect(lines.every((entry) => !entry.startsWith('，'))).toBe(true);
    expect(lines.join('')).toBe('你好世界，再见');
  });

  it('splits a word longer than the line and keeps explicit line breaks', () => {
    expect(wrapText('abcdefgh', 4, 2, measure)).toEqual(['abcd', 'efgh']);
    expect(wrapText('one\ntwo', 100, 2, measure)).toEqual(['one', 'two']);
    expect(wrapText('', 10, 2, measure)).toEqual(['']);
  });

  it('picks the largest font that fits and flags text that cannot fit', () => {
    const fits = fitText({ text: 'hello world', boxW: 60, boxH: 20, measure, minFont: 8, maxFont: 20 });
    expect(fits.overflow).toBe(false);
    expect(fits.lines.length * fits.fontSize * fits.lineHeight).toBeLessThanOrEqual(20);
    const bigger = fitText({ text: 'hello world', boxW: 60, boxH: 20, measure, minFont: 8, maxFont: fits.fontSize + 1 });
    expect(bigger.fontSize).toBe(fits.fontSize);
    const tight = fitText({ text: 'a very long translation that cannot fit anywhere', boxW: 20, boxH: 10, measure, minFont: 8, maxFont: 10 });
    expect(tight).toMatchObject({ overflow: true, fontSize: 8 });
    expect(tight.neededHeight).toBeGreaterThan(10);
  });

  it('detects right-to-left text and estimates the source font from its size', () => {
    expect(isRtlText('مرحبا بالعالم')).toBe(true);
    expect(isRtlText('hello')).toBe(false);
    expect(isRtlText('123')).toBe(false);
    expect(estimateSourceFontSize('', 100, 30)).toBe(30);
    expect(estimateSourceFontSize('你好', 100, 100)).toBeGreaterThan(estimateSourceFontSize('你好你好你好', 100, 100));
  });
});

describe('dominantColor', () => {
  const solid = (r: number, g: number, b: number, a = 255) => (_x: number, _y: number, w: number, h: number) => {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) out.set([r, g, b, a], i * 4);
    return out;
  };

  it('returns the colour around the box', () => {
    expect(dominantColor(solid(10, 120, 250), 100, 100, 20, 20, 30, 30)).toEqual([10, 120, 250]);
  });

  it('reads inside the image when the box touches its edge', () => {
    const reads: number[][] = [];
    const read = (x: number, y: number, w: number, h: number) => {
      reads.push([x, y, w, h]);
      return solid(255, 255, 255)(x, y, w, h);
    };
    dominantColor(read, 50, 50, 0, 0, 50, 50);
    expect(reads.length).toBeGreaterThan(0);
    for (const [x, y, w, h] of reads) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x! + w!).toBeLessThanOrEqual(50);
      expect(y! + h!).toBeLessThanOrEqual(50);
    }
  });

  it('falls back to the box itself when no pixel around it is opaque, and tells dark from light', () => {
    expect(dominantColor(solid(1, 2, 3, 0), 40, 40, 5, 5, 10, 10)).toEqual([1, 2, 3]);
    expect(luminance([0, 0, 0])).toBeLessThan(0.55);
    expect(luminance([255, 255, 255])).toBeGreaterThan(0.55);
  });
});

const region = (src: string, dst = ''): Region => ({ x: 0, y: 0, w: 10, h: 10, src, dst });
const options = { from: 'en', to: 'zh', providerId: 'p', modelId: 'm', stylePrompt: 'plain', entries: [{ src: 'cat', dst: '猫' }, { src: 'dog', dst: '狗' }] };
const noSleep = async () => undefined;

describe('translateRegions', () => {
  it('translates each region with its own glossary terms and keeps the order', async () => {
    const requests: RegionRequest[] = [];
    const translate = vi.fn(async (request: RegionRequest) => {
      requests.push(request);
      return `[${request.text}]`;
    });
    const progress: number[] = [];
    const out = await translateRegions(
      [region('a cat'), region('   '), region('a dog')], options,
      { translate, signal: new AbortController().signal, onProgress: (done) => progress.push(done), sleep: noSleep },
    );
    expect(out.map((entry) => entry.dst)).toEqual(['[a cat]', '', '[a dog]']);
    expect(requests.find((request) => request.text === 'a cat')).toMatchObject({
      entries: [{ src: 'cat', dst: '猫' }], stylePrompt: 'plain', providerId: 'p', modelId: 'm', stream: false, mode: 'standard',
    });
    expect(progress).toEqual([0, 1, 2]);
  });

  it('translates only the chosen indices and leaves the input untouched', async () => {
    const input = [region('one', 'old'), region('two')];
    const translate = vi.fn(async () => 'new');
    const out = await translateRegions(input, options, { translate, signal: new AbortController().signal }, [1]);
    expect(out.map((entry) => entry.dst)).toEqual(['old', 'new']);
    expect(input[1]!.dst).toBe('');
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it('retries a failure that may pass and gives up on one that cannot', async () => {
    let calls = 0;
    const flaky = async () => {
      calls += 1;
      if (calls === 1) throw new TapTranslateError('RATE_LIMITED');
      return 'ok';
    };
    const out = await translateRegions([region('x y')], options, { translate: flaky, signal: new AbortController().signal, sleep: noSleep });
    expect(out[0]!.dst).toBe('ok');
    expect(calls).toBe(2);

    const broken = vi.fn(async () => {
      throw new TapTranslateError('CONFIG_REQUIRED');
    });
    await expect(translateRegions([region('a b'), region('c d')], options, { translate: broken, signal: new AbortController().signal, sleep: noSleep, parallel: 1 }))
      .rejects.toMatchObject({ code: 'CONFIG_REQUIRED' });
    expect(broken).toHaveBeenCalledTimes(1);
  });

  it('stops with an abort error when cancelled', async () => {
    const controller = new AbortController();
    const translate = vi.fn((_request: RegionRequest, signal: AbortSignal) => new Promise<string>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    const run = translateRegions([region('a b'), region('c d')], options, { translate, signal: controller.signal });
    controller.abort();
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
  });
});
