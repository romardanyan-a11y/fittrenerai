import { describe, it, expect } from 'vitest';
import type { AnalysisExercise, AnalysisSet } from './analysis.js';
import {
  analyzeWorkout,
  pluralRu,
  workoutToTsv,
  workoutTotals,
  personalizeBaseWeight,
  sortForCatalog,
  catalogRank,
  e1rmEpley,
  e1rmBrzycki,
  predictedReps,
  readinessHue,
  readinessColor,
  readinessTextColor,
  readinessStatus,
  readinessLabel,
  averageReadiness,
  computeDelta,
  caloriesBurned,
  nutritionTargets,
  goalFromText,
  roundToPlate,
  stepWeight,
  cycleRpe,
  rpeColor,
  formatClock,
  suggestWeight,
  exerciseCount,
  setsForExercise,
  recommendLoad,
  computeReadiness,
  rpeFactor,
  volumeFactor,
  xpTotal,
  levelFromXp,
  streakWeeks,
  adviseSplit,
  platesFor,
  nearestAchievable,
  warmupLadder,
  decayConstant,
  daysUntilReadiness,
  projectReadiness,
  recoveryMultiplier,
  suggestDeload,
} from './index.js';

describe('e1RM', () => {
  it('Epley: 60x8 = 76', () => {
    expect(e1rmEpley(60, 8)).toBeCloseTo(76, 5);
  });
  it('Epley: 100x1 = 100', () => {
    expect(e1rmEpley(100, 1)).toBeCloseTo(100 * (1 + 1 / 30), 5);
  });
  it('Brzycki: 100x10', () => {
    expect(e1rmBrzycki(100, 10)).toBeCloseTo((100 * 36) / 27, 5);
  });
  it('predictedReps inverse of Epley', () => {
    const w = 80;
    const reps = 5;
    const est = e1rmEpley(w, reps);
    expect(predictedReps(est, w)).toBeCloseTo(reps, 5);
  });
  it('guards non-positive inputs', () => {
    expect(e1rmEpley(0, 5)).toBe(0);
    expect(e1rmEpley(50, 0)).toBe(0);
  });
});

describe('readiness colour/status', () => {
  it('hue at 0/40/100 matches the piecewise formula', () => {
    expect(readinessHue(0)).toBeCloseTo(0, 5);
    expect(readinessHue(40)).toBeCloseTo(25, 5);
    expect(readinessHue(100)).toBeCloseTo(130, 5);
  });
  it('hue mid partial band', () => {
    expect(readinessHue(70)).toBeCloseTo(25 + (30 / 60) * 105, 5);
  });
  it('dark vs light colour string', () => {
    expect(readinessColor(70, 'dark')).toBe(`hsl(${readinessHue(70)} 72% 48%)`);
    expect(readinessColor(70, 'light')).toBe(`hsl(${readinessHue(70)} 66% 34%)`);
  });
  it('null score => idle', () => {
    expect(readinessColor(null, 'dark')).toBe('var(--idle)');
  });
  it('текстовый цвет темнее графического в светлой теме, а в тёмной совпадает', () => {
    expect(readinessTextColor(70, 'light')).toBe(`hsl(${readinessHue(70)} 66% 27%)`);
    expect(readinessTextColor(70, 'dark')).toBe(readinessColor(70, 'dark'));
    expect(readinessTextColor(null, 'light')).toBe('var(--text-mute)');
  });
  it('status bands 75/40', () => {
    expect(readinessStatus(80)).toBe('ready');
    expect(readinessStatus(75)).toBe('ready');
    expect(readinessStatus(40)).toBe('partial');
    expect(readinessStatus(39)).toBe('fatigued');
    expect(readinessStatus(null)).toBeNull();
  });
  it('labels in Russian', () => {
    expect(readinessLabel(90)).toBe('Восстановлена');
    expect(readinessLabel(50)).toBe('Частично');
    expect(readinessLabel(10)).toBe('Утомлена');
  });
  it('average ignores nulls', () => {
    expect(averageReadiness([80, null, 40])).toBe(60);
    expect(averageReadiness([null, null])).toBeNull();
  });
});

describe('delta vs previous', () => {
  it('positive delta is rounded percent, up', () => {
    // prev 60x8 => e=76; now best 65x8 => e=82.33 => +8%
    const d = computeDelta({ weight: 60, reps: 8 }, [{ weight: 65, reps: 8, done: true }]);
    expect(d?.direction).toBe('up');
    expect(d?.label).toBe('+8%');
  });
  it('negative delta uses minus glyph and coral', () => {
    const d = computeDelta({ weight: 60, reps: 8 }, [{ weight: 55, reps: 8, done: true }]);
    expect(d?.direction).toBe('down');
    expect(d?.label.startsWith('−')).toBe(true);
  });
  it('null when no done set', () => {
    expect(computeDelta({ weight: 60, reps: 8 }, [{ weight: 65, reps: 8, done: false }])).toBeNull();
  });
  it('null when no prev', () => {
    expect(computeDelta(null, [{ weight: 65, reps: 8, done: true }])).toBeNull();
  });
});

describe('calories', () => {
  it('uses body weight from profile, not hardcoded', () => {
    // 5 подходов → потолок активного времени 5*150=750с; прошло 600с < потолка → активны все 600с
    const a = caloriesBurned({ bodyKg: 80, elapsedSec: 600, doneSets: 5 });
    const b = caloriesBurned({ bodyKg: 100, elapsedSec: 600, doneSets: 5 });
    expect(b).toBeGreaterThan(a);
  });
  it('MET-модель по активному времени (80кг, 10 мин, 5 подходов)', () => {
    const kcalPerMin = (5 * 3.5 * 80) / 200;
    expect(caloriesBurned({ bodyKg: 80, elapsedSec: 600, doneSets: 5 })).toBe(Math.round(kcalPerMin * (600 / 60)));
  });
  it('простой не раздувает калории сверх выполненной работы', () => {
    // час «на экране», но сделано лишь 2 подхода → активное время ограничено 2*150=300с
    const idle = caloriesBurned({ bodyKg: 80, elapsedSec: 3600, doneSets: 2 });
    const active = caloriesBurned({ bodyKg: 80, elapsedSec: 300, doneSets: 2 });
    expect(idle).toBe(active);
    expect(idle).toBeLessThan(caloriesBurned({ bodyKg: 80, elapsedSec: 3600, doneSets: 100 }));
  });
});

describe('nutrition', () => {
  it('loss < maintain < gain по калориям', () => {
    const base = { weightKg: 80, heightCm: 180, sex: 'male' as const, age: 30 };
    const loss = nutritionTargets({ ...base, goal: 'loss' }).kcal;
    const maintain = nutritionTargets({ ...base, goal: 'maintain' }).kcal;
    const gain = nutritionTargets({ ...base, goal: 'gain' }).kcal;
    expect(loss).toBeLessThan(maintain);
    expect(maintain).toBeLessThan(gain);
  });
  it('макросы согласованы с калориями (± округление)', () => {
    const t = nutritionTargets({ weightKg: 80, heightCm: 180, sex: 'male', age: 30, goal: 'maintain' });
    const fromMacros = t.protein * 4 + t.fat * 9 + t.carbs * 4;
    expect(Math.abs(fromMacros - t.kcal)).toBeLessThanOrEqual(8);
  });
  it('распознаёт цель из свободного текста', () => {
    expect(goalFromText('Похудение к лету')).toBe('loss');
    expect(goalFromText('набор мышечной массы')).toBe('gain');
    expect(goalFromText('поддержание формы')).toBe('maintain');
  });
});

describe('units / steppers', () => {
  it('rounds to 2.5 plates', () => {
    expect(roundToPlate(61.2)).toBe(60);
    expect(roundToPlate(63.9)).toBe(65);
  });
  it('weight stepper never below 0', () => {
    expect(stepWeight(2.5, -1)).toBe(0);
    expect(stepWeight(0, -1)).toBe(0);
    expect(stepWeight(60, 1)).toBe(62.5);
  });
  it('rpe cycle', () => {
    expect(cycleRpe(null)).toBe(6);
    expect(cycleRpe(6)).toBe(7);
    expect(cycleRpe(10)).toBeNull();
  });
  it('rpe colour bands', () => {
    expect(rpeColor(9)).toBe('var(--fatigued)');
    expect(rpeColor(8)).toBe('var(--text-dim)');
    expect(rpeColor(7)).toBe('var(--ready)');
  });
  it('clock format', () => {
    expect(formatClock(125)).toBe('2:05');
    expect(formatClock(0)).toBe('0:00');
  });
});

describe('AI engine', () => {
  it('weight = base × style × intensity, rounded to 2.5', () => {
    // 100 × 1.12 (strength) × 1.0 (medium) = 112 -> 112.5
    expect(suggestWeight(100, 'strength', 'medium')).toBe(112.5);
    // 100 × 0.78 (endurance) × 0.85 (light) = 66.3 -> 67.5? 66.3/2.5=26.52 -> 27.5? no, round(26.52)=27 ->67.5
    expect(suggestWeight(100, 'endurance', 'light')).toBe(roundToPlate(100 * 0.78 * 0.85));
  });
  it('exercise count clamps 3..9', () => {
    expect(exerciseCount(30)).toBe(3); // round(2.3)=2 -> clamp 3
    expect(exerciseCount(60)).toBe(5); // round(4.6)=5
    expect(exerciseCount(180)).toBe(9); // round(13.8)=14 -> clamp 9
  });
  it('fatigued primary muscle reduces sets', () => {
    expect(setsForExercise('hypertrophy', 80)).toBe(4);
    expect(setsForExercise('hypertrophy', 30)).toBe(3);
  });
  it('load rec: top of range, fresh -> increase', () => {
    const r = recommendLoad({
      lastWeightKg: 100, lastReps: 10, lastRpe: 7, targetReps: [8, 10],
      daysSinceLast: 3, readiness: 80, level: 'intermediate',
    });
    expect(r.recommendedWeightKg!).toBeGreaterThan(100);
  });
  it('load rec: long break reduces', () => {
    const r = recommendLoad({
      lastWeightKg: 100, lastReps: 8, lastRpe: 9, targetReps: [8, 10],
      daysSinceLast: 30, readiness: 80, level: 'intermediate',
    });
    expect(r.recommendedWeightKg!).toBeLessThan(100);
  });
});

describe('fatigue engine', () => {
  it('rpe factor bands', () => {
    expect(rpeFactor(6)).toBe(0.7);
    expect(rpeFactor(8)).toBe(1.2);
    expect(rpeFactor(10)).toBe(1.8);
  });
  it('recent heavy work lowers readiness; decay recovers it', () => {
    const fresh = computeReadiness([{ contributions: { chest: 1 }, rpe: 9, daysSince: 0 }]);
    const old = computeReadiness([{ contributions: { chest: 1 }, rpe: 9, daysSince: 7 }]);
    expect(fresh.chest!).toBeLessThan(old.chest!);
    expect(old.chest!).toBeLessThanOrEqual(100);
  });
  it('big muscle groups recover slower than small ones for identical stress', () => {
    const r = computeReadiness([
      { contributions: { back: 1 }, rpe: 9, daysSince: 2 },
      { contributions: { biceps: 1 }, rpe: 9, daysSince: 2 },
    ]);
    expect(r.back!).toBeLessThan(r.biceps!);
  });
  it('decayConstant is larger (faster decay) for small muscles than big ones', () => {
    expect(decayConstant('biceps')).toBeGreaterThan(decayConstant('back'));
    expect(decayConstant('unknown_slug')).toBeCloseTo(Math.LN2 / 2.6, 5);
  });
  it('subjectively hard but light-load session stays fatigued next day (RPE leads, not weight)', () => {
    // лёгкий вес → низкий intensityFactor, но высокий RPE: усилие должно вести
    const sets = Array.from({ length: 4 }, () => ({
      contributions: { biceps: 1 }, rpe: 9, setType: 'working', daysSince: 1, intensityFactor: 0.5,
    }));
    const r = computeReadiness(sets);
    // спустя день после тяжёлой (по ощущениям) сессии мышца НЕ должна быть полностью зелёной
    expect(r.biceps!).toBeLessThan(75);
  });
  it('intensity factor scales stress: heavier relative effort -> lower readiness', () => {
    const light = computeReadiness([
      { contributions: { quads: 1 }, rpe: 8, daysSince: 0, intensityFactor: 0.6 },
    ]);
    const heavy = computeReadiness([
      { contributions: { quads: 1 }, rpe: 8, daysSince: 0, intensityFactor: 1.3 },
    ]);
    expect(heavy.quads!).toBeLessThan(light.quads!);
  });
  it('volume factor: more reps in a set = more fatigue at the same RPE', () => {
    const five = computeReadiness([{ contributions: { chest: 1 }, rpe: 10, daysSince: 0, reps: 5 }]);
    const twenty = computeReadiness([{ contributions: { chest: 1 }, rpe: 10, daysSince: 0, reps: 20 }]);
    expect(twenty.chest!).toBeLessThan(five.chest!);
  });
  it('volume factor is neutral (1.0) at 10 reps and when reps are unknown', () => {
    expect(volumeFactor(10)).toBeCloseTo(1, 5);
    expect(volumeFactor(null)).toBe(1);
    expect(volumeFactor(0)).toBe(1);
  });
  it('volume factor saturates: a 40-rep set is not four times a 10-rep set', () => {
    expect(volumeFactor(40)).toBeLessThanOrEqual(1.5);
    expect(volumeFactor(1)).toBeGreaterThanOrEqual(0.65);
  });
  it('heavy set to failure beats a light set to failure at equal reps', () => {
    // тот же RPE и те же повторы, но вес у рабочего максимума против половинного
    const heavy = computeReadiness([
      { contributions: { quads: 1 }, rpe: 10, daysSince: 0, reps: 5, intensityFactor: 1.35 },
    ]);
    const light = computeReadiness([
      { contributions: { quads: 1 }, rpe: 10, daysSince: 0, reps: 5, intensityFactor: 0.6 },
    ]);
    expect(heavy.quads!).toBeLessThan(light.quads!);
  });
  it('daysUntilReadiness returns 0 when already at/above target', () => {
    expect(daysUntilReadiness('chest', 80, 75)).toBe(0);
    expect(daysUntilReadiness('chest', 75, 75)).toBe(0);
  });
  it('daysUntilReadiness predicts a positive horizon below target, consistent with decay', () => {
    const days = daysUntilReadiness('chest', 40, 75);
    expect(days).not.toBeNull();
    expect(days!).toBeGreaterThan(0);
    // Feeding that many days back into computeReadiness should land ~at the target.
    const projected = computeReadiness([{ contributions: { chest: 1 }, rpe: 10, daysSince: 0 }]);
    void projected;
    const k = decayConstant('chest');
    const remainingNow = (100 - 40) / 10;
    const remainingAtDays = remainingNow * Math.exp(-k * days!);
    expect(100 - remainingAtDays * 10).toBeCloseTo(75, 5);
  });
  it('projectReadiness is the inverse of daysUntilReadiness (round trip lands on target)', () => {
    const days = daysUntilReadiness('back', 30, 75)!;
    expect(projectReadiness('back', 30, days)).toBe(75);
  });
  it('projectReadiness(0) returns the current score unchanged; further out never decreases', () => {
    expect(projectReadiness('chest', 55, 0)).toBe(55);
    expect(projectReadiness('chest', 55, 3)).toBeGreaterThan(55);
    expect(projectReadiness('chest', 55, 30)).toBeLessThanOrEqual(100);
  });
});

describe('авто-разгрузка', () => {
  it('падение готовности 3 недели подряд + перегруз объёма => предложить разгрузку', () => {
    const s = suggestDeload({ weeklyReadiness: [70, 55, 40], overMuscleCount: 3 });
    expect(s).not.toBeNull();
    expect(s!.reason).toMatch(/третью неделю подряд/);
  });
  it('готовность падает, но объём в норме => не предлагать', () => {
    expect(suggestDeload({ weeklyReadiness: [70, 55, 40], overMuscleCount: 1 })).toBeNull();
  });
  it('объём выше нормы, но готовность растёт => не предлагать', () => {
    expect(suggestDeload({ weeklyReadiness: [40, 55, 70], overMuscleCount: 3 })).toBeNull();
  });
  it('готовность не монотонно падает (просела и отскочила) => не предлагать', () => {
    expect(suggestDeload({ weeklyReadiness: [70, 40, 55], overMuscleCount: 3 })).toBeNull();
  });
  it('недостаточно данных (NaN — пустая неделя) => не предлагать', () => {
    expect(suggestDeload({ weeklyReadiness: [70, NaN, 40], overMuscleCount: 3 })).toBeNull();
  });
});

describe('personalised recovery', () => {
  it('baseline profile (young intermediate, no check-ins) => multiplier 1.0', () => {
    expect(recoveryMultiplier({ age: 25, level: 'intermediate' })).toBeCloseTo(1.0, 5);
    expect(recoveryMultiplier({})).toBeCloseTo(1.0, 5);
  });
  it('age above 30 and beginner level slow recovery (multiplier > 1)', () => {
    expect(recoveryMultiplier({ age: 50, level: 'intermediate' })).toBeGreaterThan(1);
    expect(recoveryMultiplier({ age: 25, level: 'beginner' })).toBeGreaterThan(1);
  });
  it('advanced level and fresh check-ins speed recovery (multiplier < 1)', () => {
    expect(recoveryMultiplier({ age: 25, level: 'advanced', avgSoreness: 5 })).toBeLessThan(1);
  });
  it('sore check-ins slow recovery vs fresh ones', () => {
    const sore = recoveryMultiplier({ age: 30, level: 'intermediate', avgSoreness: 1 });
    const fresh = recoveryMultiplier({ age: 30, level: 'intermediate', avgSoreness: 5 });
    expect(sore).toBeGreaterThan(fresh);
  });
  it('multiplier is clamped to a safe 0.8..1.6 band', () => {
    expect(recoveryMultiplier({ age: 90, level: 'beginner', avgSoreness: 1 })).toBeLessThanOrEqual(1.6);
    expect(recoveryMultiplier({ age: 20, level: 'advanced', avgSoreness: 5 })).toBeGreaterThanOrEqual(0.8);
  });
  it('slower-recovering client stays more fatigued at the same days-since', () => {
    const base = computeReadiness([{ contributions: { back: 1 }, rpe: 9, daysSince: 3 }], 1.0);
    const slow = computeReadiness([{ contributions: { back: 1 }, rpe: 9, daysSince: 3 }], 1.4);
    expect(slow.back!).toBeLessThan(base.back!);
  });
  it('multiplier lengthens the recovery ETA', () => {
    const base = daysUntilReadiness('back', 40, 75, 1.0)!;
    const slow = daysUntilReadiness('back', 40, 75, 1.4)!;
    expect(slow).toBeGreaterThan(base);
  });
});

describe('gamification', () => {
  it('опыт растёт от тренировок, подходов, тоннажа, рекордов и серии', () => {
    const base = { workouts: 1, sets: 10, tonnage: 2000, prs: 0, streakWeeks: 0 };
    const xp = xpTotal(base);
    expect(xp).toBe(40 + 20 + 10); // 1 тренировка + 10 подходов + 2 тонны
    expect(xpTotal({ ...base, prs: 2 })).toBe(xp + 50);
    expect(xpTotal({ ...base, streakWeeks: 3 })).toBe(xp + 45);
  });
  it('регулярность весит больше разового подвига', () => {
    const регулярно = xpTotal({ workouts: 4, sets: 40, tonnage: 4000, prs: 0, streakWeeks: 4 });
    const разово = xpTotal({ workouts: 1, sets: 40, tonnage: 16000, prs: 1, streakWeeks: 0 });
    expect(регулярно).toBeGreaterThan(разово);
  });
  it('уровень и остаток до следующего считаются по порогам', () => {
    expect(levelFromXp(0).level).toBe(1);
    expect(levelFromXp(199).level).toBe(1);
    expect(levelFromXp(200).level).toBe(2);
    const p = levelFromXp(300);
    expect(p.level).toBe(2);
    expect(p.xpInLevel).toBe(100);
    expect(p.xpForLevel).toBe(400);
    expect(p.xpToNext).toBe(300);
  });
  it('на максимальном уровне следующего нет', () => {
    const p = levelFromXp(999_999);
    expect(p.level).toBe(10);
    expect(p.xpToNext).toBeNull();
    expect(p.xpForLevel).toBeNull();
  });
  it('серия недель обрывается пропущенной неделей', () => {
    const now = new Date('2026-08-20T12:00:00Z'); // четверг
    const d = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000);
    expect(streakWeeks([d(1), d(8), d(15)], now)).toBe(3);
    expect(streakWeeks([d(1), d(15)], now)).toBe(1); // пропущена прошлая неделя
    expect(streakWeeks([], now)).toBe(0);
  });
  it('пустая текущая неделя не обнуляет серию — она ещё не кончилась', () => {
    const now = new Date('2026-08-20T12:00:00Z');
    const d = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000);
    expect(streakWeeks([d(8), d(15)], now)).toBe(2);
  });
});

describe('блины и разминка', () => {
  it('подбирает блины на сторону и считает фактический вес', () => {
    const r = platesFor(100, 20);
    // жадный подбор от тяжёлых: 25+15 на сторону вместо 20+15+5 — меньше блинов вешать
    expect(r.perSide).toEqual([25, 15]);
    expect(r.total).toBe(100);
    expect(r.approximate).toBe(false);
  });
  it('87.5 набирается точно', () => {
    const r = platesFor(87.5, 20);
    expect(r.total).toBe(87.5);
    expect(r.perSide.reduce((a, b) => a + b, 0)).toBeCloseTo(33.75, 5);
  });
  it('честно помечает недостижимый вес', () => {
    const r = platesFor(88, 20);
    expect(r.approximate).toBe(true);
    expect(r.total).toBeLessThan(88);
  });
  it('пустой гриф — без блинов', () => {
    expect(platesFor(20, 20).perSide).toEqual([]);
  });
  it('ближайшие достижимые веса — снизу и сверху', () => {
    const n = nearestAchievable(88, 20);
    expect(n.down).toBe(87.5);
    expect(n.up).toBe(90);
  });
  it('лесенка разминки растёт по весу и падает по повторам', () => {
    const l = warmupLadder(100, 20);
    expect(l.length).toBeGreaterThanOrEqual(3);
    expect(l[0]!.weightKg).toBe(20);
    for (let i = 1; i < l.length; i++) {
      expect(l[i]!.weightKg).toBeGreaterThan(l[i - 1]!.weightKg);
      expect(l[i]!.reps).toBeLessThanOrEqual(l[i - 1]!.reps);
    }
    expect(l[l.length - 1]!.weightKg).toBeLessThan(100);
  });
  it('разминка не нужна, если рабочий вес не тяжелее грифа', () => {
    expect(warmupLadder(20, 20)).toEqual([]);
    expect(warmupLadder(15, 20)).toEqual([]);
  });
  it('все ступени разминки — достижимые веса', () => {
    for (const s of warmupLadder(122.5, 20)) {
      expect(platesFor(s.weightKg, 20).approximate).toBe(false);
    }
  });
});

describe('подсказка что тренировать', () => {
  const week = { chest: 10, triceps: 6, quads: 1 };
  it('выбирает восстановившиеся группы', () => {
    const a = adviseSplit({
      readiness: { chest: 20, triceps: 25, quads: 90, hamstrings: 88, glutes: 92 },
      weekLoad: week,
    });
    expect(a?.split.key).toBe('legs');
    expect(a?.readinessScore).toBeGreaterThan(80);
  });
  it('предупреждает, какие группы сегодня трогать не стоит', () => {
    const a = adviseSplit({
      readiness: { chest: 15, shoulders: 20, triceps: 18, quads: 95 },
      weekLoad: week,
    });
    expect(a?.avoid.join(' ')).toContain('Жим');
  });
  it('при равной готовности выигрывает недобранный объём', () => {
    // готовность задаём ВСЕМ группам, иначе группа без данных считается свежей
    const same = 80;
    const a = adviseSplit({
      readiness: {
        chest: same, shoulders: same, front_delts: same, side_delts: same, triceps: same,
        back: same, lats: same, traps: same, rear_delts: same, biceps: same,
        quads: same, hamstrings: same, glutes: same, calves: same,
        abs: same, obliques: same, lower_back: same,
      },
      // кору тоже даём объём — иначе выиграет он как совсем нетронутый, и это правильно
      weekLoad: { chest: 30, shoulders: 10, triceps: 10, back: 20, lats: 15, quads: 1, abs: 12, lower_back: 8 },
    });
    expect(a?.split.key).toBe('legs');
  });
  it('группа без данных о готовности считается свежей, но не переоценивается', () => {
    const a = adviseSplit({ readiness: { chest: 90, shoulders: 90, triceps: 90 }, weekLoad: {} });
    // 85 «по умолчанию» у остальных против 90 у жима — жим и должен выиграть
    expect(a?.split.key).toBe('push');
  });
  it('объясняет решение словами', () => {
    const a = adviseSplit({ readiness: { quads: 90 }, weekLoad: { chest: 20 } });
    expect(a?.reason.length).toBeGreaterThan(10);
  });
});

describe('порядок каталога упражнений', () => {
  const core = (slug: string) => ['bench_press', 'squat', 'lunge'].includes(slug);
  const ex = (slug: string, nameRu: string, mediaId: string | null = null) => ({ slug, nameRu, mediaId });

  it('ядро с превью выше ядра без превью', () => {
    expect(catalogRank(ex('squat', 'Приседания', 'Squat'), core))
      .toBeLessThan(catalogRank(ex('lunge', 'Выпады'), core));
  });

  it('любое ядро выше не-ядра, даже если у того есть превью', () => {
    expect(catalogRank(ex('lunge', 'Выпады'), core))
      .toBeLessThan(catalogRank(ex('pinky_ext', 'Разгибание мизинца', 'Pinky'), core));
  });

  it('среди не-ядра превью поднимает наверх', () => {
    expect(catalogRank(ex('a', 'А', 'Media'), core)).toBeLessThan(catalogRank(ex('b', 'Б'), core));
  });

  it('внутри одного ранга — по алфавиту, а не как пришло', () => {
    const out = sortForCatalog([ex('squat', 'Приседания', 'M'), ex('bench_press', 'Жим лёжа', 'M')], core);
    expect(out.map((e) => e.nameRu)).toEqual(['Жим лёжа', 'Приседания']);
  });

  it('раскладывает вперемешку поданный список по четырём рангам', () => {
    const out = sortForCatalog(
      [ex('zzz', 'Ябеда'), ex('bench_press', 'Жим лёжа', 'M'), ex('aaa', 'Абв', 'M'), ex('lunge', 'Выпады')],
      core,
    );
    expect(out.map((e) => e.nameRu)).toEqual(['Жим лёжа', 'Выпады', 'Абв', 'Ябеда']);
  });

  it('не трогает исходный массив', () => {
    const input = [ex('zzz', 'Ябеда'), ex('bench_press', 'Жим лёжа', 'M')];
    sortForCatalog(input, core);
    expect(input.map((e) => e.nameRu)).toEqual(['Ябеда', 'Жим лёжа']);
  });
});

describe('личный стартовый вес', () => {
  it('без анкеты возвращает табличный вес — старое поведение не меняется', () => {
    expect(personalizeBaseWeight(60, {})).toBe(60);
    expect(suggestWeight(60, 'hypertrophy', 'medium')).toBe(60);
  });

  it('упражнение со своим весом остаётся нулём', () => {
    expect(personalizeBaseWeight(0, { bodyWeightKg: 95, sex: 'male' })).toBe(0);
  });

  it('человек тяжелее эталона получает больше, легче — меньше', () => {
    const heavy = personalizeBaseWeight(60, { bodyWeightKg: 100 });
    const light = personalizeBaseWeight(60, { bodyWeightKg: 55 });
    expect(heavy).toBeGreaterThan(60);
    expect(light).toBeLessThan(60);
  });

  it('сила растёт медленнее веса тела: вдвое тяжелее — далеко не вдвое сильнее', () => {
    const at80 = personalizeBaseWeight(60, { bodyWeightKg: 80 });
    const at160 = personalizeBaseWeight(60, { bodyWeightKg: 160 });
    expect(at160 / at80).toBeLessThan(1.6); // линейный рост дал бы 2.0
    expect(at160 / at80).toBeGreaterThan(1.2);
  });

  it('женщине при том же весе предлагается меньше, чем мужчине', () => {
    const w = personalizeBaseWeight(60, { bodyWeightKg: 70, sex: 'female' });
    const m = personalizeBaseWeight(60, { bodyWeightKg: 70, sex: 'male' });
    expect(w).toBeLessThan(m);
  });

  it('уровень двигает вес в обе стороны', () => {
    const beginner = personalizeBaseWeight(60, { bodyWeightKg: 80, level: 'beginner' });
    const middle = personalizeBaseWeight(60, { bodyWeightKg: 80, level: 'intermediate' });
    const advanced = personalizeBaseWeight(60, { bodyWeightKg: 80, level: 'advanced' });
    expect(beginner).toBeLessThan(middle);
    expect(advanced).toBeGreaterThan(middle);
  });

  it('нелепые данные в анкете не дают нелепых рекомендаций', () => {
    for (const bw of [1, 30, 400]) {
      const w = personalizeBaseWeight(60, { bodyWeightKg: bw, sex: 'female', level: 'beginner' });
      expect(w).toBeGreaterThanOrEqual(60 * 0.35);
      expect(w).toBeLessThanOrEqual(60 * 1.6);
    }
  });

  it('итоговый вес всё так же кратен 2.5 кг', () => {
    const w = suggestWeight(60, 'strength', 'heavy', { bodyWeightKg: 63, sex: 'female', level: 'beginner' });
    expect(w % 2.5).toBe(0);
  });

  it('новичок 52 кг и опытный 95 кг получают РАЗНЫЕ веса — ради этого всё и делалось', () => {
    const her = suggestWeight(60, 'hypertrophy', 'medium', { bodyWeightKg: 52, sex: 'female', level: 'beginner' });
    const him = suggestWeight(60, 'hypertrophy', 'medium', { bodyWeightKg: 95, sex: 'male', level: 'advanced' });
    expect(her).toBeLessThan(him);
    expect(her).toBeLessThan(40);
    expect(him).toBeGreaterThan(60);
  });
});

describe('выгрузка тренировки текстом', () => {
  const workout = {
    clientName: 'Анна Соколова',
    title: 'Верх тела',
    date: new Date(2026, 8, 2),
    exercises: [
      {
        name: 'Жим лёжа',
        sets: [
          { setIndex: 1, weight: 60, reps: 10, rpe: 8, done: true, note: null },
          { setIndex: 2, weight: 62.5, reps: 8, rpe: 9, done: true, note: 'левое плечо щёлкает' },
          { setIndex: 3, weight: 62.5, reps: 8, rpe: null, done: false, note: null },
        ],
      },
      { name: 'Тяга верхнего блока', sets: [{ setIndex: 1, weight: 55, reps: 12, rpe: 7, done: true }] },
    ],
  };

  it('первая строка — кто, что и когда; вторая — заголовки столбцов', () => {
    const [head, cols] = workoutToTsv(workout).split('\n');
    expect(head).toBe('Анна Соколова · Верх тела · 02.09.2026');
    expect(cols?.split('\t')).toEqual(['Упражнение', '№', 'Вес', 'Повторы', 'RPE', 'Отмечен', 'Заметка']);
  });

  it('строка на подход, название упражнения повторяется — иначе не отсортировать в таблице', () => {
    const rows = workoutToTsv(workout).split('\n').slice(2);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toBe('Жим лёжа\t1\t60\t10\t8\tда\t');
    expect(rows[1]).toBe('Жим лёжа\t2\t62.5\t8\t9\tда\tлевое плечо щёлкает');
    expect(rows[2]).toBe('Жим лёжа\t3\t62.5\t8\t\tнет\t');
    expect(rows[3]).toBe('Тяга верхнего блока\t1\t55\t12\t7\tда\t');
  });

  it('перевод строки внутри заметки не ломает столбцы', () => {
    const tsv = workoutToTsv({
      exercises: [{ name: 'Присед', sets: [{ setIndex: 1, weight: 80, reps: 5, note: 'колено\nболит\tсбоку' }] }],
    });
    const rows = tsv.split('\n');
    expect(rows).toHaveLength(2); // заголовок столбцов + одна строка подхода
    expect(rows[1]?.split('\t')).toHaveLength(7);
    expect(rows[1]).toContain('колено болит сбоку');
  });

  it('шапка не пишется, если про тренировку ничего не известно', () => {
    const tsv = workoutToTsv({ exercises: [{ name: 'Присед', sets: [{ setIndex: 1, weight: 80, reps: 5 }] }] });
    expect(tsv.split('\n')[0]).toBe('Упражнение\t№\tВес\tПовторы\tRPE\tОтмечен\tЗаметка');
  });

  it('тоннаж считается только по отмеченным подходам', () => {
    // 60×10 + 62.5×8 = 1100; третий подход не отмечен и в тоннаж не идёт
    expect(workoutTotals(workout)).toEqual({ sets: 4, doneSets: 3, tonnage: 1760 });
  });
});

describe('разбор тренировки правилами', () => {
  const ex = (
    name: string,
    sets: AnalysisSet[],
    prevBestE1rm: number | null,
    timesPerformed: number,
  ): AnalysisExercise => ({ name, sets, prevBestE1rm, timesPerformed });

  it('рост определяется по расчётному максимуму, а не по весу на штанге', () => {
    // 65×10 (≈86.7) прогрессивнее, чем прошлые 70×5 (≈81.7) — вес на штанге меньше,
    // а расчётный максимум выше. Разрыв 6% — заведомо больше порога шума в 2%.
    const a = analyzeWorkout({ exercises: [ex('Жим лёжа', [{ weight: 65, reps: 10, rpe: 8, done: true }], 81.7, 3)] });
    expect(a.progress[0]?.trend).toBe('up');
    expect(a.progress[0]?.comment).toContain('вырос');
  });

  it('разница меньше 2% — это шум, а не прогресс', () => {
    const a = analyzeWorkout({ exercises: [ex('Присед', [{ weight: 100, reps: 5, rpe: 8, done: true }], 116, 5)] });
    expect(a.progress[0]?.trend).toBe('flat');
  });

  it('упражнение без истории помечается как первое, а не как провал', () => {
    const a = analyzeWorkout({ exercises: [ex('Тяга', [{ weight: 50, reps: 10, done: true }], null, 0)] });
    expect(a.progress[0]?.trend).toBe('new');
    expect(a.progress[0]?.comment).toContain('первый заход');
  });

  it('лёгкий RPE даёт совет прибавить, предельный — оставить вес', () => {
    const a = analyzeWorkout({
      exercises: [
        ex('Жим лёжа', [{ weight: 60, reps: 10, rpe: 7, done: true }], 78, 4),
        ex('Присед', [{ weight: 100, reps: 5, rpe: 10, done: true }], 115, 4),
      ],
    });
    expect(a.nextSession.some((s) => s.includes('Жим лёжа') && s.includes('прибавить'))).toBe(true);
    expect(a.nextSession.some((s) => s.includes('Присед') && s.includes('оставьте'))).toBe(true);
  });

  it('просадка перебивает совет по RPE: сначала вернуть прошлый вес', () => {
    const a = analyzeWorkout({ exercises: [ex('Жим лёжа', [{ weight: 55, reps: 8, rpe: 7, done: true }], 80, 6)] });
    expect(a.progress[0]?.trend).toBe('down');
    expect(a.nextSession[0]).toContain('вес не добавлять');
  });

  it('заметки подходов и ограничения клиента попадают в «на что смотреть»', () => {
    const a = analyzeWorkout({
      exercises: [ex('Жим лёжа', [{ weight: 60, reps: 10, done: true, note: 'левое плечо щёлкает' }], 78, 4)],
      constraints: ['Грыжа L4-L5 — без осевой нагрузки'],
    });
    expect(a.watch[0]).toContain('левое плечо щёлкает');
    expect(a.watch[1]).toContain('Грыжа');
  });

  it('неотмеченные подходы не идут в тоннаж и попадают в наблюдения', () => {
    const a = analyzeWorkout({
      exercises: [ex('Жим лёжа', [
        { weight: 60, reps: 10, done: true },
        { weight: 60, reps: 10, done: false },
      ], 78, 4)],
    });
    expect(a.headline).toContain('1 подход из 2');
    expect(a.headline).toContain('600 кг');
    expect(a.observations.some((o) => o.includes('Не отмечено 1 подход'))).toBe(true);
  });

  it('пустая тренировка не выдумывает выводов', () => {
    const a = analyzeWorkout({ exercises: [ex('Жим лёжа', [{ weight: 60, reps: 10, done: false }], 78, 4)] });
    expect(a.headline).toContain('ещё не начата');
    expect(a.nextSession).toHaveLength(0);
  });

  it('недельная карта: перегруженная группа и нетронутые', () => {
    const a = analyzeWorkout({
      exercises: [ex('Жим лёжа', [{ weight: 60, reps: 10, rpe: 8, done: true }], 78, 4)],
      weekLoad: [
        { muscle: 'Грудь', share: 0.45 },
        { muscle: 'Спина', share: 0.35 },
        { muscle: 'Ноги', share: 0.2 },
        { muscle: 'Икры', share: 0 },
      ],
    });
    expect(a.observations.some((o) => o.includes('Грудь') && o.includes('45%'))).toBe(true);
    expect(a.observations.some((o) => o.includes('почти не работали') && o.includes('Икры'))).toBe(true);
  });

  it('склонение подходов', () => {
    expect(pluralRu(1, 'подход', 'подхода', 'подходов')).toBe('1 подход');
    expect(pluralRu(3, 'подход', 'подхода', 'подходов')).toBe('3 подхода');
    expect(pluralRu(11, 'подход', 'подхода', 'подходов')).toBe('11 подходов');
    expect(pluralRu(21, 'подход', 'подхода', 'подходов')).toBe('21 подход');
  });
});
