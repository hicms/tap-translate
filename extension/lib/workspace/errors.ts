// Failures of the workspace data layer. Pages turn `code` into a localized message,
// so the data layer never carries user-facing text.

export type WorkspaceDataErrorCode =
  | 'invalid'
  | 'duplicate'
  | 'limit'
  | 'notFound'
  | 'builtin';

export class WorkspaceDataError extends Error {
  constructor(readonly code: WorkspaceDataErrorCode, readonly field?: string) {
    super(field ? `${code}: ${field}` : code);
    this.name = 'WorkspaceDataError';
  }
}

/** A trimmed, non-empty string of at most `max` UTF-16 units, or an 'invalid' error naming the field. */
export function requireText(value: unknown, field: string, max: number, options: { trim?: boolean } = {}): string {
  if (typeof value !== 'string') throw new WorkspaceDataError('invalid', field);
  const text = options.trim === false ? value : value.trim();
  if (!text.trim() || text.length > max) throw new WorkspaceDataError('invalid', field);
  return text;
}
