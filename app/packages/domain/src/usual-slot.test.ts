import { describe, it, expect } from 'vitest';
import { usualSlot } from './usual-slot.js';

const at = (iso: string) => new Date(iso);
describe('обычное время тренировок', () => {
  it('вт и чт около 19:00', () => {
    const s = usualSlot([at('2026-10-06T19:05:00'), at('2026-10-08T18:50:00'), at('2026-10-13T19:20:00'), at('2026-10-15T19:00:00')], { now: at('2026-10-15T21:00:00') });
    expect(s).toEqual({ weekdays: [2, 4], time: '19:00' });
  });
  it('мало тренировок или вразнобой — нет', () => {
    expect(usualSlot([at('2026-10-06T19:00:00'), at('2026-10-08T19:00:00')], { now: at('2026-10-15T21:00:00') })).toBeNull();
    expect(usualSlot([at('2026-10-05T09:00:00'), at('2026-10-07T19:00:00'), at('2026-10-09T13:00:00'), at('2026-10-11T07:00:00')], { now: at('2026-10-15T21:00:00') })).toBeNull();
  });
});
