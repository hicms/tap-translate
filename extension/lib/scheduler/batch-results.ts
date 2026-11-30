import type { TranslationPayload, TranslationUnit } from '../types';

export interface SlotJob<Entry> {
  entry: Entry;
  text: string;
  translation?: string;
  /** Set for a tagged paragraph: the translation already split back into slots. */
  slots?: string[];
}

/**
 * One job per requested string. A rich unit with a tag layout is one job (the
 * whole tagged paragraph); other rich units get one job per slot, kept in the
 * unit's original slot order.
 */
export class BatchResults<Entry extends { unit: TranslationUnit }> {
  readonly jobs: SlotJob<Entry>[];
  private readonly byEntry = new Map<Entry, SlotJob<Entry>[]>();

  constructor(entries: Entry[]) {
    this.jobs = entries.flatMap(entry => {
      const rich = entry.unit.rich;
      const texts = rich?.tags ? [rich.tags.text] : rich?.slots.length ? rich.slots : [entry.unit.text];
      const jobs = texts.map(text => ({ entry, text }));
      this.byEntry.set(entry, jobs);
      return jobs;
    });
  }

  payload(entry: Entry): TranslationPayload | undefined {
    const jobs = this.byEntry.get(entry)!;
    if (entry.unit.rich?.tags) return jobs[0]!.slots;
    const slots = jobs.map(job => job.translation);
    if (!slots.every((slot): slot is string => slot !== undefined)) return undefined;
    return entry.unit.rich?.slots.length ? slots : slots[0];
  }
}
