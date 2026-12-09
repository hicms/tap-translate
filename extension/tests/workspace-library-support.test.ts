import { describe, expect, it } from 'vitest';
import { safeFileName } from '../lib/workspace/download';
import { excerpt, shortTime } from '../lib/workspace/format';
import { shortLanguageName } from '../lib/workspace/languages';
import { historyRoute, parseTextRoute, textRoute } from '../lib/workspace/reopen';

describe('record formatting', () => {
  it('flattens whitespace and cuts by characters, not UTF-16 units', () => {
    expect(excerpt('a \n\n b\t c')).toBe('a b c');
    expect(excerpt('😀😀😀😀', 3)).toBe('😀😀😀…');
    expect(excerpt('short', 10)).toBe('short');
  });

  it('adds the year to a time only when it is not the current one', () => {
    const now = new Date(2026, 4, 20, 10, 0);
    expect(shortTime(new Date(2026, 0, 5, 9, 7).getTime(), now)).toBe('01-05 09:07');
    expect(shortTime(new Date(2025, 11, 31, 23, 59).getTime(), now)).toBe('25-12-31 23:59');
  });

  it('tags a language with one Chinese character or its upper-case code', () => {
    expect(shortLanguageName('zh', true)).toBe('中');
    expect(shortLanguageName('zh-Hant', true)).toBe('繁');
    expect(shortLanguageName('en', true)).toBe('英');
    expect(shortLanguageName('en', false)).toBe('EN');
    expect(shortLanguageName('zh-Hant', false)).toBe('ZH-T');
  });

  it('keeps letters of any script in a file name and drops what a file system rejects', () => {
    expect(safeFileName('产品/术语:v2?', 'glossary')).toBe('产品_术语_v2_');
    expect(safeFileName('  ', 'glossary')).toBe('glossary');
    expect(safeFileName('a\u0001b', 'x')).toBe('ab');
  });
});

describe('reopening a record in the text page', () => {
  it('round-trips text with characters that need escaping', () => {
    const route = textRoute({ src: 'a&b=c #1 你好', from: 'zh', to: 'en' });
    const [path, search] = route.split('?');
    expect(path).toBe('/text');
    expect(parseTextRoute(new URLSearchParams(search))).toEqual({ text: 'a&b=c #1 你好', from: 'zh', to: 'en' });
  });

  it('ignores a link without text and replaces unknown languages', () => {
    expect(parseTextRoute(new URLSearchParams('from=zh&to=en'))).toBeNull();
    expect(parseTextRoute(new URLSearchParams('text=%20%20'))).toBeNull();
    expect(parseTextRoute(new URLSearchParams('text=hi&from=xx&to=yy'))).toEqual({ text: 'hi', from: 'auto', to: '' });
  });

  it('routes text records to the text page and documents to their reader, and nothing else yet', () => {
    const base = { src: 'a', from: 'en', to: 'zh', refId: null };
    expect(historyRoute({ ...base, type: 'text' })).toBe('/text?text=a&from=en&to=zh');
    expect(historyRoute({ ...base, type: 'doc', refId: 'd1' })).toBe('/read/d1');
    expect(historyRoute({ ...base, type: 'doc' })).toBeNull();
    expect(historyRoute({ ...base, type: 'image' })).toBeNull();
    expect(historyRoute({ ...base, type: 'image', refId: 'i1' })).toBe('/image/i1');
    expect(historyRoute({ ...base, type: 'graphic' })).toBeNull();
    expect(historyRoute({ ...base, type: 'graphic', refId: 'g1' })).toBe('/graphic/g1');
  });
});
