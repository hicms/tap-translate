import { describe, expect, it } from 'vitest';
import { crc32, readZipEntry, writeZip, ZipError } from '../lib/workspace/zip';
import { bytesOf, deflatedZip } from './helpers/doc-files';

const text = (data: Uint8Array | null) => new TextDecoder().decode(data ?? new Uint8Array());

describe('workspace zip', () => {
  it('computes the standard CRC-32 check value', () => {
    expect(crc32(bytesOf('123456789'))).toBe(0xcbf43926);
  });

  it('reads back what it wrote, with non-ASCII names and empty entries', async () => {
    const zip = writeZip([
      { name: 'a/名字.txt', data: bytesOf('héllo 世界') },
      { name: 'empty.txt', data: new Uint8Array() },
    ]);
    expect(text(await readZipEntry(zip, 'a/名字.txt', 1000))).toBe('héllo 世界');
    expect((await readZipEntry(zip, 'empty.txt', 1000))?.length).toBe(0);
    expect(await readZipEntry(zip, 'missing.txt', 1000)).toBeNull();
  });

  it('inflates entries written with deflate', async () => {
    const body = 'repeat me. '.repeat(500);
    const zip = deflatedZip({ 'word/document.xml': body, 'other.txt': 'x' });
    expect(text(await readZipEntry(zip, 'word/document.xml', 100_000))).toBe(body);
    expect(text(await readZipEntry(zip, 'other.txt', 100_000))).toBe('x');
  });

  it('refuses an entry that inflates past the limit', async () => {
    const zip = deflatedZip({ 'bomb.txt': 'a'.repeat(100_000) });
    await expect(readZipEntry(zip, 'bomb.txt', 1000)).rejects.toMatchObject({ reason: 'tooLarge' });
  });

  it('reports a damaged archive as broken', async () => {
    await expect(readZipEntry(bytesOf('not a zip at all, just text'), 'a', 1000)).rejects.toBeInstanceOf(ZipError);
    const zip = deflatedZip({ 'a.txt': 'x'.repeat(50) });
    await expect(readZipEntry(zip.subarray(0, zip.length - 10), 'a.txt', 1000)).rejects.toMatchObject({ reason: 'broken' });
  });

  it('reports corrupt deflate data as broken', async () => {
    const zip = deflatedZip({ 'a.txt': 'hello hello hello hello' });
    const damaged = zip.slice();
    // The deflate stream starts right after the 30-byte local header and the 5-byte name.
    damaged.fill(0xff, 35, 40);
    await expect(readZipEntry(damaged, 'a.txt', 1000)).rejects.toMatchObject({ reason: 'broken' });
  });
});
