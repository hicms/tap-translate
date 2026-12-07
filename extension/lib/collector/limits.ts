/** Per-block character limit; kept free of other imports so content scripts and settings can share it. */
export const UNIT_CHARS_LIMIT = { min: 200, max: 50000, default: 8000 } as const;
