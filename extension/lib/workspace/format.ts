/** One line of at most `max` characters, whitespace collapsed. */
export function excerpt(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const chars = [...flat];
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : flat;
}

/** Month-day and clock time; the year is added only when it is not the current one. */
export function shortTime(timestamp: number, now: Date = new Date()): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  const monthDay = `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return date.getFullYear() === now.getFullYear() ? monthDay : `${String(date.getFullYear()).slice(2)}-${monthDay}`;
}
