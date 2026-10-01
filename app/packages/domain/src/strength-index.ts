/**
 * «Индекс силы» и баланс мышц (как Strength Score у Caliber и Fitbod — идея из ночного
 * разбора). Пять базовых движений уже переводятся в расчётный максимум (strength.ts:
 * история тренировок с поправкой на снаряд — гантели и тренажёры тоже), а нормативы
 * учитывают вес тела и пол (strengthLevel). Здесь — одна цифра 0…100 и где перекос.
 *
 * Шкала: начальный 0–25, новичок 25–50, средний 50–75, продвинутый 75–100, элита — 100.
 * Считаются только настоящие цифры — по тренировкам, от тренера, из описания; оценка
 * по анкете и «от других движений» индекс не надувают.
 */
import { LIFTS, LIFT_RU, STRENGTH_LEVELS, strengthLevel, type Lift, type BaselineSource } from './strength.js';

const REAL: ReadonlySet<BaselineSource> = new Set(['history', 'coach', 'note']);

export type StrengthGroupKey = 'chest' | 'back' | 'legs' | 'shoulders';
export const STRENGTH_GROUPS: ReadonlyArray<{ key: StrengthGroupKey; label: string; lifts: readonly Lift[] }> = [
  { key: 'chest', label: 'Грудь', lifts: ['bench'] },
  { key: 'back', label: 'Спина', lifts: ['row', 'deadlift'] },
  { key: 'legs', label: 'Ноги', lifts: ['squat', 'deadlift'] },
  { key: 'shoulders', label: 'Плечи', lifts: ['ohp'] },
];

export interface StrengthIndexLift {
  lift: Lift;
  label: string;
  kg: number;
  score: number;
  level: string;
}
export interface StrengthIndexResult {
  /** 0…100; null — настоящих цифр меньше двух */
  index: number | null;
  /** уровень по среднему баллу */
  level: string | null;
  lifts: StrengthIndexLift[];
  groups: Array<{ key: StrengthGroupKey; label: string; score: number | null }>;
  /** где перекос — до двух самых заметных */
  insights: string[];
  /** по скольким движениям из пяти посчитано */
  basedOn: number;
}

/** Балл движения 0…100 по нормативам (с весом тела и полом); null — не посчитать. */
export function liftScore(lift: Lift, kg: number, bodyWeightKg: number | null | undefined, sex?: string | null): number | null {
  const lv = strengthLevel(lift, kg, bodyWeightKg, sex);
  if (!lv) return null;
  return Math.round(Math.min(100, (lv.index + lv.progress) * 25));
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const levelOfScore = (s: number) => STRENGTH_LEVELS[Math.min(4, Math.floor(s / 25))]!;

export function strengthIndex(
  baselines: Partial<Record<Lift, { kg: number; source: BaselineSource }>>,
  bodyWeightKg: number | null | undefined,
  sex?: string | null,
): StrengthIndexResult {
  const lifts: StrengthIndexLift[] = [];
  for (const l of LIFTS) {
    const b = baselines[l];
    if (!b || !REAL.has(b.source)) continue;
    const score = liftScore(l, b.kg, bodyWeightKg, sex);
    if (score == null) continue;
    lifts.push({ lift: l, label: LIFT_RU[l], kg: b.kg, score, level: levelOfScore(score) });
  }
  const by = new Map(lifts.map((x) => [x.lift, x.score]));
  const mean = lifts.length >= 2 ? Math.round(avg(lifts.map((x) => x.score))!) : null;
  const groups = STRENGTH_GROUPS.map((g) => {
    const s = avg(g.lifts.flatMap((l) => (by.has(l) ? [by.get(l)!] : [])));
    return { key: g.key, label: g.label, score: s == null ? null : Math.round(s) };
  });
  return { index: mean, level: mean == null ? null : levelOfScore(mean), lifts, groups, insights: balanceInsights(by), basedOn: lifts.length };
}

/**
 * Где перекос: жим против тяги, верх против низа, присед против становой, грудь против
 * плеч. Разница меньше 15–20 баллов — это норма разброса, о ней не говорим.
 */
function balanceInsights(by: Map<Lift, number>): string[] {
  const out: Array<{ gap: number; text: string }> = [];
  const g = (l: Lift) => by.get(l);
  const push = (gap: number, min: number, text: string) => { if (gap >= min) out.push({ gap, text }); };
  const bench = g('bench'), row = g('row'), squat = g('squat'), dead = g('deadlift'), ohp = g('ohp');
  if (bench != null && row != null) {
    push(bench - row, 15, 'Тяга отстаёт от жима — добавь горизонтальную тягу в каждую тренировку верха: баланс бережёт плечи.');
    push(row - bench, 20, 'Жим отстаёт от тяги — больше жимов в тренировках верха.');
  }
  const upper = avg([bench, ohp, row].filter((x): x is number => x != null));
  const lower = avg([squat, dead].filter((x): x is number => x != null));
  if (upper != null && lower != null) {
    push(lower - upper, 15, 'Верх отстаёт от ног — в тренировках верха больше рабочих подходов жимов и тяг.');
    push(upper - lower, 15, 'Ноги отстают от верха — присед или жим ногами и румынская тяга каждую неделю.');
  }
  if (squat != null && dead != null) {
    push(dead - squat, 20, 'Присед отстаёт от становой — квадрицепсам больше работы: присед, жим ногами, выпады.');
    push(squat - dead, 20, 'Становая отстаёт от приседа — задней поверхности больше работы: румынская тяга, гиперэкстензия.');
  }
  if (bench != null && ohp != null) push(bench - ohp, 20, 'Плечи отстают от груди — жим стоя или сидя в каждую тренировку верха.');
  return out.sort((a, b) => b.gap - a.gap).slice(0, 2).map((x) => x.text);
}

/**
 * Рост индекса — только по движениям, которые были и тогда, и сейчас: иначе новые
 * (обычно слабее — их только начали) тянули бы среднее вниз при росте каждого.
 * null — общих движений нет.
 */
export function strengthIndexTrend(now: StrengthIndexResult, before: StrengthIndexResult): number | null {
  const was = new Map(before.lifts.map((l) => [l.lift, l.score]));
  const deltas = now.lifts.flatMap((l) => (was.has(l.lift) ? [l.score - was.get(l.lift)!] : []));
  return deltas.length ? Math.round(deltas.reduce((s, x) => s + x, 0) / deltas.length) : null;
}
