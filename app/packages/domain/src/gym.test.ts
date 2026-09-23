import { describe, it, expect } from 'vitest';
import { nextGymFocus, type GymExercise } from './gym.js';

const ex = (id: string, orderIndex: number, done: boolean[], supersetGroup: string | null = null): GymExercise => ({
  id, orderIndex, supersetGroup, sets: done.map((d) => ({ done: d })),
});

describe('режим зала: следующий подход', () => {
  it('остаётся в упражнении, пока в нём есть подходы', () => {
    const exs = [ex('a', 0, [true, false, false]), ex('b', 1, [false])];
    expect(nextGymFocus(exs, 'a')).toBe('a');
  });

  it('упражнение закрыто — следующее по порядку', () => {
    const exs = [ex('a', 0, [true, true]), ex('b', 1, [false, false])];
    expect(nextGymFocus(exs, 'a')).toBe('b');
  });

  it('впереди всё сделано — возвращается к пропущенному в начале', () => {
    const exs = [ex('a', 0, [false]), ex('b', 1, [true]), ex('c', 2, [true])];
    expect(nextGymFocus(exs, 'c')).toBe('a');
  });

  it('порядок берётся из orderIndex, а не из позиции в массиве', () => {
    const exs = [ex('late', 5, [false]), ex('now', 1, [true]), ex('mid', 3, [false])];
    expect(nextGymFocus(exs, 'now')).toBe('mid');
  });

  it('суперсет чередует упражнения связки по кругу', () => {
    const exs = [ex('a1', 0, [true, false], 'g'), ex('a2', 1, [false, false], 'g'), ex('b', 2, [false])];
    expect(nextGymFocus(exs, 'a1')).toBe('a2');
    const round2 = [ex('a1', 0, [true, false], 'g'), ex('a2', 1, [true, false], 'g'), ex('b', 2, [false])];
    expect(nextGymFocus(round2, 'a2')).toBe('a1');
  });

  it('суперсет закончен — дальше обычное упражнение', () => {
    const exs = [ex('a1', 0, [true], 'g'), ex('a2', 1, [true], 'g'), ex('b', 2, [false])];
    expect(nextGymFocus(exs, 'a2')).toBe('b');
  });

  it('всё сделано — null', () => {
    const exs = [ex('a', 0, [true]), ex('b', 1, [true])];
    expect(nextGymFocus(exs, 'b')).toBeNull();
  });

  it('неизвестное упражнение — первое несделанное', () => {
    const exs = [ex('a', 0, [true]), ex('b', 1, [false])];
    expect(nextGymFocus(exs, 'zzz')).toBe('b');
  });
});
