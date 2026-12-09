import { describe, expect, it, vi } from 'vitest';
import { WorkspaceDataError } from '../lib/workspace/errors';
import type { Region } from '../lib/workspace/graphics';
import { NoTextError } from '../lib/workspace/image/errors';
import { resolveContext, translateFound, translateImage, type PipelineStage } from '../lib/workspace/image/pipeline';

const options = { from: 'en', to: 'zh', providerId: 'p', modelId: 'm', stylePrompt: '', entries: [] };
const found = (...texts: string[]): Region[] => texts.map((src, index) => ({ x: index, y: 0, w: 10, h: 10, src, dst: '' }));
const noSleep = async () => undefined;

describe('translateImage', () => {
  it('reads the text and then translates it, reporting each stage', async () => {
    const stages: PipelineStage[] = [];
    const recognize = vi.fn(async (_blob: Blob, _from: string, run: { onProgress: (done: number, total: number) => void }) => {
      run.onProgress(1, 1);
      return found('hello there', 'good bye');
    });
    const translate = vi.fn(async (request: { text: string }) => request.text.toUpperCase());
    const out = await translateImage(new Blob(), options, {
      signal: new AbortController().signal, onStage: (stage) => stages.push(stage), recognize, translate, sleep: noSleep,
    });
    expect(stages).toEqual(['ocr', 'translate']);
    expect(out.map((region) => region.dst)).toEqual(['HELLO THERE', 'GOOD BYE']);
    expect(recognize.mock.calls[0]![1]).toBe('en');
  });

  it('says so when the image has no text, without translating anything', async () => {
    const translate = vi.fn();
    await expect(translateImage(new Blob(), options, {
      signal: new AbortController().signal, recognize: async () => [], translate,
    })).rejects.toBeInstanceOf(NoTextError);
    expect(translate).not.toHaveBeenCalled();
  });

  it('stops between reading and translating when cancelled', async () => {
    const controller = new AbortController();
    const translate = vi.fn();
    const run = translateImage(new Blob(), options, {
      signal: controller.signal, translate,
      recognize: async () => {
        controller.abort();
        return found('some text');
      },
    });
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(translate).not.toHaveBeenCalled();
  });
});

describe('translateFound', () => {
  it('translates only the given regions', async () => {
    const translate = vi.fn(async () => 'x');
    const out = await translateFound(found('one', 'two'), options, { signal: new AbortController().signal, translate }, [0]);
    expect(out.map((region) => region.dst)).toEqual(['x', '']);
  });
});

describe('resolveContext', () => {
  const missing = () => Promise.reject(new WorkspaceDataError('notFound', 'style'));
  it('reads the style prompt and the glossary terms', async () => {
    const store = {
      styles: { resolvePrompt: vi.fn(async () => 'formal') },
      glossaries: { resolveEntries: vi.fn(async () => [{ src: 'a', dst: 'b' }]) },
    };
    expect(await resolveContext(store as never, { styleId: 's', glossaryId: 'g' })).toEqual({ stylePrompt: 'formal', entries: [{ src: 'a', dst: 'b' }] });
    expect(await resolveContext(store as never, { styleId: '', glossaryId: '' })).toEqual({ stylePrompt: '', entries: [] });
  });

  it('lets a deleted style or glossary stop applying but reports other failures', async () => {
    const gone = { styles: { resolvePrompt: missing }, glossaries: { resolveEntries: missing } };
    expect(await resolveContext(gone as never, { styleId: 's', glossaryId: 'g' })).toEqual({ stylePrompt: '', entries: [] });
    const broken = { styles: { resolvePrompt: async () => { throw new Error('disk'); } }, glossaries: { resolveEntries: async () => [] } };
    await expect(resolveContext(broken as never, { styleId: 's', glossaryId: '' })).rejects.toThrow('disk');
  });
});
