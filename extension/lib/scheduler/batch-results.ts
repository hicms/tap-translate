import type { TranslationPayload, TranslationUnit } from '../types';

export interface SlotJob<Entry> {
  entry: Entry;
  text: string;
  translation?: string;
}

/** One result per requested slot, kept in the unit's original slot order. */
export class BatchResults<Entry extends { unit: TranslationUnit }> {
  readonly jobs: SlotJob<Entry>[];
  private readonly byEntry = new Map<Entry, SlotJob<Entry>[]>();

  constructor(entries: Entry[]) {
    this.jobs = entries.flatMap(entry => {
      const slots = entry.unit.rich?.slots;
      const jobs = (slots?.length ? slots : [entry.unit.text]).map(text => ({ entry, text }));
      this.byEntry.set(entry, jobs);
      return jobs;
    });
  }

  payload(entry: Entry): TranslationPayload | undefined {
    const slots = this.byEntry.get(entry)!.map(job => job.translation);
    if (!slots.every((slot): slot is string => slot !== undefined)) return undefined;
    return entry.unit.rich?.slots.length ? slots : slots[0];
  }
}
