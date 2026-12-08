/** Random hex id; `bytes` of entropy. */
export function newId(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

let lastStamp = 0;

/** Millisecond timestamp that never repeats within this page, so newest-first ordering is stable. */
export function nextStamp(): number {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return lastStamp;
}
