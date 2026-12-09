import fs from 'node:fs';
import path from 'node:path';

/** Looks keys up in a shipped page catalog: the extension fetches it, which jsdom cannot, so `chrome.i18n.getMessage` stands in. */
export function shippedMessages(directory: 'en' | 'zh_CN'): (key: string) => string {
  const catalog = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public', '_locales', directory, 'messages.json'), 'utf8'),
  ) as Record<string, { message: string }>;
  return (key) => catalog[key]?.message ?? '';
}
