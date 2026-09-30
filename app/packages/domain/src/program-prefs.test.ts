import { describe, it, expect } from 'vitest';
import {
  restFor, tempoFor, tempoLoadFactor, effortRpe, mesoEmphasis, emphasisShift, hasBackToBack, splitForWeekdays,
} from './program-prefs.js';
import { expandProgram, completeBaselines, cyclePlan, type LoadModel, type MicroDay } from './strength.js';

describe('настройки программы из мастера', () => {
  it('отдых: короче / дольше, кратно 15 с и не меньше 45', () => {
    expect(restFor(180, 'short')).toBe(120);
    expect(restFor(180, 'long')).toBe(240);
    expect(restFor(180)).toBe(180);
    expect(restFor(60, 'short')).toBe(45);
  });

  it('темп: медленная уступающая — тот же вес тяжелее (−5 %), у кора темпа нет', () => {
    expect(tempoFor('main', 'slow_eccentric')).toBe('3-1-1-0');
    expect(tempoFor('accessory', 'explosive')).toBe('2-0-1-0');
    expect(tempoFor('core', 'slow_eccentric')).toBeUndefined();
    expect(tempoLoadFactor('3-1-1-0')).toBe(0.95);
    expect(tempoLoadFactor('2-0-X-0')).toBe(1);
    expect(tempoLoadFactor(undefined)).toBe(1);
  });

  it('усилие: «с запасом» — на повтор дальше, «до отказа» — только изоляция', () => {
    expect(effortRpe(8, 'main', 'easy')).toBe(7);
    expect(effortRpe(8, 'accessory', 'hard')).toBe(10);
    expect(effortRpe(8, 'main', 'hard')).toBe(8);
    expect(effortRpe(6, 'main', 'easy', true)).toBe(6);
    expect(effortRpe(null, 'core', 'hard')).toBeNull();
  });

  it('задачи мезоциклов: волна — базовые, блоки — накопление → интенсификация → реализация', () => {
    expect([0, 1, 2].map((b) => mesoEmphasis(b, 3))).toEqual(['base', 'base', 'base']);
    expect([0, 1, 2].map((b) => mesoEmphasis(b, 3, 'blocks'))).toEqual(['accumulation', 'intensification', 'realization']);
    expect([0, 1].map((b) => mesoEmphasis(b, 2, 'blocks'))).toEqual(['accumulation', 'realization']);
    expect([0, 1, 2, 3].map((b) => mesoEmphasis(b, 4, 'blocks'))).toEqual(['accumulation', 'intensification', 'accumulation', 'realization']);
    expect(mesoEmphasis(0, 1, 'blocks')).toBe('base');
    expect(emphasisShift('accumulation', 'main').reps).toBe(2);
    expect(emphasisShift('realization', 'accessory').sets).toBe(-1);
    expect(emphasisShift('realization', 'core')).toEqual({ reps: 0, rpe: 0, sets: 0 });
  });

  it('дни подряд: «всё тело» по соседним дням меняется на схему с разными мышцами', () => {
    expect(hasBackToBack([1, 2])).toBe(true);
    expect(hasBackToBack([0, 6])).toBe(true); // вс + сб по кругу недели
    expect(hasBackToBack([1, 3, 5])).toBe(false);
    expect(splitForWeekdays([1, 2], 'auto')).toBe('upperlower');
    expect(splitForWeekdays([1, 2, 3], 'auto')).toBe('ppl');
    expect(splitForWeekdays([1, 3, 5], 'auto')).toBe('auto');
    expect(splitForWeekdays([1, 2], 'fullbody')).toBe('fullbody');
  });
});

describe('настройки меняют цифры программы', () => {
  const micro: MicroDay[] = [{
    title: 'Жим', focus: ['грудь'],
    exercises: [
      { exerciseId: 'bench', role: 'main', sets: 4, reps: 5 },
      { exerciseId: 'fly', role: 'accessory', sets: 3, reps: 12 },
    ],
  }];
  const bench: LoadModel = { lift: 'bench', ratio: 1, perHand: false, step: 2.5 };
  const fly: LoadModel = { lift: 'bench', ratio: 0.16, perHand: true, step: 2 };
  const models = new Map<string, LoadModel | null>([['bench', bench], ['fly', fly]]);
  const baselines = completeBaselines({ bench: { kg: 150, source: 'coach' } });
  const first = (prefs: Parameters<typeof expandProgram>[0]['prefs'], week = 0) =>
    expandProgram({ micro, weeks: 12, baselines, models, prefs })[week]!.days[0]!.exercises;

  it('короткий отдых — меньше секунд, длинный — больше', () => {
    expect(first({ rest: 'short' })[0]!.restSeconds).toBeLessThan(first({})[0]!.restSeconds);
    expect(first({ rest: 'long' })[0]!.restSeconds).toBeGreaterThan(first({})[0]!.restSeconds);
  });

  it('медленная уступающая фаза: темп в программе и вес ниже', () => {
    const slow = first({ tempo: 'slow_eccentric' })[0]!;
    const norm = first({})[0]!;
    expect(slow.tempo).toBe('3-1-1-0');
    expect(norm.tempo).toBe('2-0-1-0');
    expect(slow.weightKg!).toBeLessThan(norm.weightKg!);
  });

  it('«с запасом» — легче, «до отказа» — изоляция на RPE 10', () => {
    expect(first({ effort: 'easy' })[0]!.weightKg!).toBeLessThan(first({})[0]!.weightKg!);
    expect(first({ effort: 'hard' })[1]!.targetRpe).toBe(10);
  });

  it('блоки: в накоплении повторов больше, в реализации база короче и тяжелее', () => {
    const plan = expandProgram({ micro, weeks: 12, baselines, models, prefs: { model: 'blocks' } });
    expect(plan.map((w) => w.emphasis)).toEqual([
      ...Array(5).fill('accumulation'), ...Array(5).fill('intensification'), ...Array(2).fill('realization'),
    ]);
    const acc = plan[1]!.days[0]!.exercises[0]!;
    const wave = expandProgram({ micro, weeks: 12, baselines, models })[1]!.days[0]!.exercises[0]!;
    expect(acc.reps).toBe(wave.reps + 2);
    const real = plan[10]!.days[0]!.exercises;
    const waveReal = expandProgram({ micro, weeks: 12, baselines, models })[10]!.days[0]!.exercises;
    expect(real[0]!.reps).toBe(waveReal[0]!.reps - 1);
    expect(real[1]!.sets).toBe(waveReal[1]!.sets - 1);
    // волна — все блоки базовые
    expect(new Set(expandProgram({ micro, weeks: 12, baselines, models }).map((w) => w.emphasis))).toEqual(new Set(['base']));
  });

  it('разметка циклами: 12 недель среднего уровня — 3 мезоцикла', () => {
    const plan = cyclePlan(12, 'intermediate', 'blocks');
    expect(plan.map((b) => [b.fromWeek, b.toWeek, b.emphasis])).toEqual([
      [1, 5, 'accumulation'], [6, 10, 'intensification'], [11, 12, 'realization'],
    ]);
    expect(plan[0]!.weeks.map((w) => w.phase)).toEqual(['intro', 'build', 'build', 'peak', 'deload']);
    expect(cyclePlan(4, 'intermediate', 'blocks').map((b) => b.emphasis)).toEqual(['base']);
  });
});
