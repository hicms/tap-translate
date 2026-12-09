// Adding images to a project and getting its translated pages out again.

import { safeFileName } from '../download';
import { WorkspaceDataError } from '../errors';
import type { GraphicPage, Region } from '../graphics';
import type { WorkspaceStore } from '../store';
import { writeZip } from '../zip';
import { baseName, prepareImageFile, type PreparedImage } from './file';

const NAME_ORDER = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Files in the order a person reads their names: "page2" before "page10". */
export const sortByName = (files: readonly File[]): File[] => [...files].sort((a, b) => NAME_ORDER.compare(a.name, b.name));

export interface AddProblem {
  name: string;
  error: unknown;
}

export interface AddPagesOptions {
  /** Called before each file, with how many are already done. */
  onProgress?: (done: number, total: number) => void;
  onPage?: (page: GraphicPage) => void;
  prepare?: (file: File) => Promise<PreparedImage>;
}

/** Adds the images to the end of a project one after another; a file that cannot be added is reported and skipped. */
export async function addImagePages(
  store: Pick<WorkspaceStore, 'graphics'>, projectId: string, files: readonly File[], options: AddPagesOptions = {},
): Promise<{ pages: GraphicPage[]; problems: AddProblem[] }> {
  const prepare = options.prepare ?? prepareImageFile;
  const ordered = sortByName(files);
  const pages: GraphicPage[] = [];
  const problems: AddProblem[] = [];
  for (const [index, file] of ordered.entries()) {
    options.onProgress?.(index, ordered.length);
    try {
      const image = await prepare(file);
      const page = await store.graphics.addPage(projectId, { blob: image.blob, width: image.width, height: image.height });
      pages.push(page);
      options.onPage?.(page);
    } catch (error) {
      problems.push({ name: file.name, error });
      // A full project takes no more images, so the rest is not tried.
      if (error instanceof WorkspaceDataError && error.code === 'limit') {
        problems.push(...ordered.slice(index + 1).map((rest) => ({ name: rest.name, error })));
        break;
      }
    }
  }
  options.onProgress?.(ordered.length, ordered.length);
  return { pages, problems };
}

/** "Trip_002.png": the title and the page's number, padded so the files sort in page order. */
export function pageFileName(title: string, index: number, total: number): string {
  const digits = Math.max(3, String(total).length);
  return `${safeFileName(baseName(title), 'images')}_${String(index + 1).padStart(digits, '0')}.png`;
}

/** "Trip_zh.zip": the title and the language the pages were translated into. */
export const archiveFileName = (title: string, to: string): string => `${safeFileName(baseName(title), 'images')}_${to}.zip`;

export interface PageToExport {
  regions: readonly Region[];
  /** The page's image; read when its turn comes, so only one page is held at a time. */
  load: () => Promise<Blob | null>;
}

// The archive is built in memory, so a project of very large pages stops short of exhausting it.
const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;

/** The translated pages as PNG files in one ZIP. */
export async function exportPagesZip(
  title: string,
  pages: readonly PageToExport[],
  render: (blob: Blob, regions: readonly Region[]) => Promise<Blob>,
  onProgress?: (done: number, total: number) => void,
): Promise<Blob> {
  const entries = [];
  let bytes = 0;
  for (const [index, page] of pages.entries()) {
    onProgress?.(index, pages.length);
    const source = await page.load();
    if (!source) throw new WorkspaceDataError('notFound', 'image');
    const png = await render(source, page.regions);
    bytes += png.size;
    if (bytes > MAX_ARCHIVE_BYTES) throw new WorkspaceDataError('limit', 'archive');
    entries.push({ name: pageFileName(title, index, pages.length), data: new Uint8Array(await png.arrayBuffer()) });
  }
  onProgress?.(pages.length, pages.length);
  return new Blob([writeZip(entries) as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}
