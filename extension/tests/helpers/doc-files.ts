import { deflateRawSync } from 'node:zlib';
import { crc32 } from '../../lib/workspace/zip';

const u16 = (value: number) => new Uint8Array([value & 0xff, (value >>> 8) & 0xff]);
const u32 = (value: number) => new Uint8Array([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff]);
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

/** A ZIP whose entries are deflated, the way Word and unzip tools write them. */
export function deflatedZip(entries: Record<string, string | Uint8Array>): Uint8Array {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const raw = typeof content === 'string' ? encoder.encode(content) : content;
    const packed = new Uint8Array(deflateRawSync(raw));
    const nameBytes = encoder.encode(name);
    const common = [u16(20), u16(0), u16(8), u16(0), u16(0x21), u32(crc32(raw)), u32(packed.length), u32(raw.length), u16(nameBytes.length), u16(0)];
    const local = join(u32(0x04034b50), ...common, nameBytes, packed);
    centrals.push(join(u32(0x02014b50), u16(20), ...common, u16(0), u16(0), u16(0), u32(0), u32(offset), nameBytes));
    locals.push(local);
    offset += local.length;
  }
  const directory = join(...centrals);
  const end = join(u32(0x06054b50), u16(0), u16(0), u16(centrals.length), u16(centrals.length), u32(directory.length), u32(offset), u16(0));
  return join(...locals, directory, end);
}

const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/** A .docx whose body is the given paragraph XML. */
export function docxWith(bodyXml: string): Uint8Array {
  return deflatedZip({
    '[Content_Types].xml': '<Types/>',
    'word/document.xml': `<?xml version="1.0"?><w:document xmlns:w="${WORD_NS}"><w:body>${bodyXml}</w:body></w:document>`,
  });
}

export const bytesOf = (text: string) => new TextEncoder().encode(text);
