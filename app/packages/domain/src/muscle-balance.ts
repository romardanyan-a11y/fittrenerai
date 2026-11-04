/**
 * Баланс мышц за 4 недели: подходы в неделю против нормы и два перекоса: жимы против тяг
 * и перед бедра против задней поверхности.
 *
 * Значения приходят уже посчитанными по мышцам (основная — подход, помогающая — половина,
 * как в muscle-volume.ts). Пустая неделя — пауза: в среднее не идёт, за пропуск не ругаем.
 */
import { pluralRu } from './analysis.js';
import { VOLUME_MUSCLES, volumeTarget } from './muscle-volume.js';
import { MUSCLE_RU, TRACKED_MUSCLES, normMuscle, type PrescriptionLevel } from './prescription.js';

export type MuscleStatus = 'low' | 'ok' | 'high';

export interface MuscleBalanceRow {
  muscle: string;
  name: string;
  setsPerWeek: number;
  status: MuscleStatus;
}

export interface MuscleBalance {
  rows: MuscleBalanceRow[];
  /** жимы к тягам; одна из сторон пустая — null */
  pushPull: number | null;
  pushPullOff: boolean;
  /** перед бедра к задней поверхности; одна из сторон пустая — null */
  quadHam: number | null;
  quadHamOff: boolean;
  advice: string | null;
}

export interface MuscleBalanceOptions {
  /** по умолчанию средний */
  level?: PrescriptionLevel;
  emphasis?: ReadonlySet<string>;
}

const MAX_WEEKS = 4;
const PUSH = ['chest', 'front_delts', 'triceps'];
const PULL = ['back', 'rear_delts', 'biceps'];
const PUSH_PULL_MIN = 0.67;
const PUSH_PULL_MAX = 1.5;
const QUAD_HAM_MAX = 2;
/** При паре подходов в неделю отношение ничего не значит. */
const MIN_SETS_TO_JUDGE = 4;

const round1 = (x: number) => Math.round(x * 10) / 10;
const round2 = (x: number) => Math.round(x * 100) / 100;
const fmt = (x: number) => String(x).replace('.', ',');

const ratio = (a: number, b: number) => (a > 0 && b > 0 ? round2(a / b) : null);

export function muscleBalance(weeks: ReadonlyArray<Record<string, number>>, opts: MuscleBalanceOptions = {}): MuscleBalance {
  const level = opts.level ?? 'intermediate';
  const emphasis = opts.emphasis ?? new Set<string>();

  const totals = new Map<string, number>();
  let active = 0;
  for (const week of weeks.slice(-MAX_WEEKS)) {
    let any = false;
    for (const [muscle, sets] of Object.entries(week ?? {})) {
      if (!Number.isFinite(sets) || sets <= 0) continue;
      const m = normMuscle(muscle);
      if (!VOLUME_MUSCLES.includes(m)) continue;
      totals.set(m, (totals.get(m) ?? 0) + sets);
      any = true;
    }
    if (any) active += 1;
  }
  if (!active) return { rows: [], pushPull: null, pushPullOff: false, quadHam: null, quadHamOff: false, advice: null };

  const perWeek = (m: string) => round1((totals.get(m) ?? 0) / active);
  const rows: MuscleBalanceRow[] = [];
  for (const m of VOLUME_MUSCLES) {
    const sets = perWeek(m);
    const [min, max] = volumeTarget(m, level, emphasis);
    if (sets <= 0 && min <= 0) continue;
    rows.push({ muscle: m, name: MUSCLE_RU[m] ?? m, setsPerWeek: sets, status: sets < min ? 'low' : sets > max ? 'high' : 'ok' });
  }

  const sum = (ms: string[]) => ms.reduce((a, m) => a + (totals.get(m) ?? 0) / active, 0);
  const push = sum(PUSH);
  const pull = sum(PULL);
  const quads = sum(['quads']);
  const hams = sum(['hamstrings']);
  const pushPull = ratio(push, pull);
  const quadHam = ratio(quads, hams);
  const pushPullOff = push + pull >= MIN_SETS_TO_JUDGE && (pushPull == null || pushPull < PUSH_PULL_MIN || pushPull > PUSH_PULL_MAX);
  const quadHamOff = quads + hams >= MIN_SETS_TO_JUDGE && (quadHam == null ? quads > 0 : quadHam > QUAD_HAM_MAX);

  return { rows, pushPull, pushPullOff, quadHam, quadHamOff, advice: pickAdvice(perWeek, level, emphasis, pushPullOff, push > pull, quadHamOff) };
}

/** Совет один: самый большой недобор. Его нет, а перекос есть — про перекос. */
function pickAdvice(perWeek: (m: string) => number, level: PrescriptionLevel, emphasis: ReadonlySet<string>, pushPullOff: boolean, morePush: boolean, quadHamOff: boolean): string | null {
  let worst: { muscle: string; sets: number; min: number; gap: number } | null = null;
  for (const m of TRACKED_MUSCLES) {
    const sets = perWeek(m);
    const [min] = volumeTarget(m, level, emphasis);
    if (sets < min && (!worst || min - sets > worst.gap)) worst = { muscle: m, sets, min, gap: min - sets };
  }
  if (worst) {
    const add = pluralRu(Math.ceil(worst.gap), 'подход', 'подхода', 'подходов');
    // дробное число подходов читается «4,5 подхода»
    const now = Number.isInteger(worst.sets) ? pluralRu(worst.sets, 'подход', 'подхода', 'подходов') : `${fmt(worst.sets)} подхода`;
    return `Больше всего не хватает: ${MUSCLE_RU[worst.muscle] ?? worst.muscle} — ${now} в неделю при норме от ${worst.min}. Добавь ещё ${add} в неделю.`;
  }
  if (pushPullOff) {
    return morePush
      ? 'Жимов заметно больше, чем тяг. Добавь в неделю пару подходов тяг.'
      : 'Тяг заметно больше, чем жимов. Добавь в неделю пару подходов жимов.';
  }
  if (quadHamOff) return 'Перед бедра работает намного больше, чем задняя поверхность. Добавь румынскую тягу или сгибания ног.';
  return null;
}
