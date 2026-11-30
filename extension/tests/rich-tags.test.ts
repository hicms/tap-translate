// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { collectSlotTextNodes, collectUnits } from '../lib/collector';
import { buildTagLayout } from '../lib/collector/rich-layout';
import { decodeTagged, resolveTagged } from '../lib/rich-tags';

function layoutOf(html: string) {
  document.body.innerHTML = `<p id="p">${html}</p>`;
  const p = document.getElementById('p')!;
  return buildTagLayout(p, collectSlotTextNodes(p));
}

describe('buildTagLayout', () => {
  it('tags links and keeps hrefs out of the text', () => {
    const layout = layoutOf('See <a href="https://example.com/x?secret=1">the docs</a> and <a href="/y">this</a>.');
    expect(layout).toEqual({
      text: 'See <t1>the docs</t1> and <t2>this</t2>.',
      markers: ['<t1>', '</t1>', '<t2>', '</t2>'],
      gaps: [true, true, true, true, true],
    });
  });

  it('nests tags and merges wrappers that group the same slots as their child', () => {
    expect(layoutOf('See <a href="/x"><b>bold</b> link</a> now')?.text).toBe('See <t1><t2>bold</t2> link</t1> now');
    expect(layoutOf('Hello <a href="/x"><span>x</span></a>')?.text).toBe('Hello <t1>x</t1>');
  });

  it('separates slots that have no element boundary between them', () => {
    const br = layoutOf('line one<br>line two');
    expect(br).toEqual({ text: 'line one<t1/>line two', markers: ['<t1/>'], gaps: [true, true] });
    expect(layoutOf('Use <code>foo</code> to run')?.text).toBe('Use <t1/> to run');
  });

  it('records adjacent tags that hold no slot between them', () => {
    const layout = layoutOf('<b>one</b><i>two</i>');
    expect(layout?.text).toBe('<t1>one</t1><t2>two</t2>');
    expect(layout?.gaps).toEqual([false, true, false, true, false]);
  });

  it('builds nothing for a single slot or text that already looks like a tag', () => {
    expect(layoutOf('Just <a href="/x">one slot</a>')).toBeDefined();
    expect(layoutOf('<a href="/x">only slot</a>')).toBeUndefined();
    expect(layoutOf('Write &lt;t1&gt; in the <a href="/x">source</a>')).toBeUndefined();
  });

  it('is attached to collected rich units next to the slots', () => {
    document.body.innerHTML = '<main><p id="p">Read <a href="/x">the manual</a> first.</p></main>';
    Element.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, right: 400, bottom: 40, width: 400, height: 40 } as DOMRect);
    const unit = collectUnits().find(u => u.el.id === 'p');
    expect(unit?.rich?.slots).toEqual(['Read', 'the manual', 'first.']);
    expect(unit?.rich?.tags?.text).toBe('Read <t1>the manual</t1> first.');
  });
});

describe('decodeTagged', () => {
  const layout = layoutOf('See <a href="/x">the docs</a> and <a href="/y">this</a>.')!;

  it('returns one string per slot', () => {
    expect(decodeTagged(layout, '参见<t1>文档</t1>和 <t2>这个</t2>。')).toEqual(['参见', '文档', '和', '这个', '。']);
  });

  it('allows an empty slot when the translation moves its words elsewhere', () => {
    expect(decodeTagged(layout, '<t1>文档</t1>参见<t2>这个</t2>')).toEqual(['', '文档', '参见', '这个', '']);
  });

  it.each([
    ['a dropped tag', '参见<t1>文档</t1>和这个。'],
    ['reordered tags', '参见<t2>这个</t2>和<t1>文档</t1>。'],
    ['a renamed tag', '参见<a1>文档</a1>和<t2>这个</t2>。'],
    ['an extra tag', '参见<t1>文档</t1>和<t2>这个</t2><t3/>。'],
  ])('rejects %s', (_name, translation) => {
    expect(decodeTagged(layout, translation)).toBeUndefined();
  });

  it('rejects text written where the source had no slot', () => {
    const adjacent = layoutOf('<b>one</b><i>two</i>')!;
    expect(decodeTagged(adjacent, '<t1>一</t1><t2>二</t2>')).toEqual(['一', '二']);
    expect(decodeTagged(adjacent, '<t1>一</t1>、<t2>二</t2>')).toBeUndefined();
  });
});

describe('resolveTagged', () => {
  document.body.innerHTML = '<p id="p">Details are in <a href="/x">sand-ai/MAGI-2-preview</a> on Hugging Face today.</p>';
  const p = document.getElementById('p')!;
  const nodes = collectSlotTextNodes(p);
  const rich = {
    slots: nodes.map(n => n.nodeValue!.trim()),
    tags: buildTagLayout(p, nodes)!,
  };

  it('accepts a paragraph whose link label stays in the source language', () => {
    expect(resolveTagged(rich, '详情见 Hugging Face 上的<t1>sand-ai/MAGI-2-preview</t1>。', 'zh-CN'))
      .toEqual(['详情见 Hugging Face 上的', 'sand-ai/MAGI-2-preview', '。']);
  });

  it('rejects the source paragraph returned unchanged and unusable tags', () => {
    expect(resolveTagged(rich, rich.tags.text, 'zh-CN')).toBeUndefined();
    expect(resolveTagged(rich, '详情见 Hugging Face。', 'zh-CN')).toBeUndefined();
  });
});
