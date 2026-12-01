import { describe, expect, it } from 'vitest';
import { createSpaceTrigger, type SpacePress } from '../lib/input-translate/trigger';

const field = {} as EventTarget;
const press = (time: number, extra: Partial<SpacePress> = {}): SpacePress => ({
  key: ' ', time, target: field, ...extra,
});

describe('createSpaceTrigger', () => {
  it('fires on the third press inside the interval, then starts over', () => {
    const trigger = createSpaceTrigger();
    expect([0, 100, 200].map((time) => trigger.press(press(time), 500))).toEqual([false, false, true]);
    expect([300, 400, 500].map((time) => trigger.press(press(time), 500))).toEqual([false, false, true]);
  });

  it('accepts a gap equal to the interval and rejects a longer one', () => {
    const trigger = createSpaceTrigger();
    expect([0, 500, 1000].map((time) => trigger.press(press(time), 500))).toEqual([false, false, true]);
    expect([2000, 2501, 2700].map((time) => trigger.press(press(time), 500))).toEqual([false, false, false]);
  });

  it('uses the interval passed with each press', () => {
    const trigger = createSpaceTrigger();
    trigger.press(press(0), 100);
    trigger.press(press(300), 400);
    expect(trigger.press(press(600), 400)).toBe(true);
  });

  it('starts a new sequence when a long gap interrupts presses', () => {
    const trigger = createSpaceTrigger();
    trigger.press(press(0), 300);
    trigger.press(press(100), 300);
    expect(trigger.press(press(1000), 300)).toBe(false);
    expect(trigger.press(press(1100), 300)).toBe(false);
    expect(trigger.press(press(1200), 300)).toBe(true);
  });

  it.each([
    ['another key', { key: 'a' }],
    ['a held key', { repeat: true }],
    ['an IME composition', { composing: true }],
    ['a modified space', { modified: true }],
  ])('is interrupted by %s', (_name, extra) => {
    const trigger = createSpaceTrigger();
    trigger.press(press(0), 500);
    trigger.press(press(50), 500);
    expect(trigger.press(press(100, extra), 500)).toBe(false);
    expect(trigger.press(press(150), 500)).toBe(false);
    expect(trigger.press(press(200), 500)).toBe(false);
    expect(trigger.press(press(250), 500)).toBe(true);
  });

  it('ignores a bare modifier key between presses', () => {
    const trigger = createSpaceTrigger();
    trigger.press(press(0), 500);
    trigger.press(press(50, { key: 'Shift' }), 500);
    trigger.press(press(100), 500);
    expect(trigger.press(press(150), 500)).toBe(true);
  });

  it('does not carry a sequence to another field', () => {
    const trigger = createSpaceTrigger();
    trigger.press(press(0), 500);
    trigger.press(press(50), 500);
    expect(trigger.press(press(100, { target: {} as EventTarget }), 500)).toBe(false);
  });

  it('restarts after reset', () => {
    const trigger = createSpaceTrigger();
    trigger.press(press(0), 500);
    trigger.press(press(50), 500);
    trigger.reset();
    expect(trigger.press(press(100), 500)).toBe(false);
  });
});
