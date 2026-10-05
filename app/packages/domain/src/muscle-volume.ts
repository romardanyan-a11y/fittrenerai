import { MUSCLE_RU, TRACKED_MUSCLES, VOLUME_TARGETS, muscleTarget, normMuscle, type MuscleInfo, type PrescriptionLevel } from './prescription.js';

/**
 * Объём программы по мышцам — сколько рабочих подходов в неделю получает каждая.
 *
 * Подход засчитывается мышце целиком, если она в упражнении основная, и половиной, если
 * помогает: в жиме лёжа грудь получает подход, трицепс и передняя дельта — по половине.
 * Это «дробный» подсчёт: в мета-регрессии Pelland и соавт. (2024, 67 исследований) он
 * предсказывал рост мышц лучше, чем «только основная мышца» или «всем по целому подходу».
 * Кор не считаем: у него своя дозировка.
 *
 * Передняя дельта показана, но без нижней нормы: ей хватает жимов, добирать её отдельными
 * подъёмами перед собой не нужно — важно только, чтобы не было перебора.
 */
export const VOLUME_MUSCLES: readonly string[] = [...TRACKED_MUSCLES, 'front_delts'];

// В большой базе (ExerciseDB) почти у 600 упражнений вместо головки дельты стоит просто
// «плечи». Без уточнения эти подходы терялись: махи в стороны из базы не давали средней
// дельте ничего. Головку определяем по названию и типу движения.
const REAR = /rear|reverse fly|face pull|задн|развед[её]ни[яе][^,]*наклон|наклон[^,]*развед|обратн[^,]*развед|к лицу/i;
const SIDE = /lateral|side raise|upright|в сторон|протяжк|к подбородку/i;
const FRONT_RAISE = /front raise|перед собой/i;
const OVERHEAD = /overhead|military|shoulder press|arnold|push press|над голов|армейск|арнольд|жим[^,]*(сидя|стоя)/i;
const PRESS = /press|push|dip|жим|отжим|брус/i;
const PULL = /\brow|pull|chin|тяг|подтяг/i;

/**
 * «Плечи» → передняя, средняя или задняя дельта: жимы — передняя (жим над головой — ещё и
 * средняя помогает), махи в стороны и тяга к подбородку — средняя, разведения в наклоне,
 * тяга к лицу и тяги — задняя. Остальные мышцы не трогаем.
 */
export function refineMuscles(m: MuscleInfo, hint: { name?: string; movementType?: string | null } = {}): MuscleInfo {
  if (!m.primary.includes('shoulders') && !m.secondary.includes('shoulders')) return m;
  const name = hint.name ?? '';
  const mt = hint.movementType ?? '';
  const pull = PULL.test(name) || mt === 'pull';
  const primaryHeads = (): { p: string[]; s: string[] } => {
    if (REAR.test(name)) return { p: ['rear_delts'], s: [] };
    if (SIDE.test(name)) return { p: ['side_delts'], s: [] };
    if (FRONT_RAISE.test(name)) return { p: ['front_delts'], s: [] };
    if (OVERHEAD.test(name)) return { p: ['front_delts'], s: ['side_delts'] };
    if (PRESS.test(name) || mt === 'push') return { p: ['front_delts'], s: [] };
    if (pull) return { p: ['rear_delts'], s: [] };
    return { p: ['side_delts'], s: [] };
  };
  const secondaryHead = REAR.test(name) || pull ? 'rear_delts' : SIDE.test(name) ? 'side_delts' : 'front_delts';
  const heads = m.primary.includes('shoulders') ? primaryHeads() : { p: [], s: [] };
  const primary = [...new Set([...m.primary.filter((x) => x !== 'shoulders'), ...heads.p])];
  const secondary = [...new Set([
    ...m.secondary.filter((x) => x !== 'shoulders'),
    ...heads.s,
    ...(m.secondary.includes('shoulders') ? [secondaryHead] : []),
  ])].filter((x) => !primary.includes(x));
  return { primary, secondary };
}

/** Доля подхода по мышцам у одного упражнения: основная — 1, помогающая — 0,5. Только мышцы VOLUME_MUSCLES. */
export function muscleShares(m: MuscleInfo): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of m.primary.map(normMuscle)) if (VOLUME_MUSCLES.includes(s)) out[s] = 1;
  for (const s of m.secondary.map(normMuscle)) if (VOLUME_MUSCLES.includes(s) && !(s in out)) out[s] = 0.5;
  return out;
}

/** Норма подходов в неделю: как у генератора, а у передней дельты — без нижней границы. */
export function volumeTarget(m: string, level: PrescriptionLevel, emphasis: ReadonlySet<string>): [number, number] {
  if (m === 'front_delts' && !emphasis.has(m)) return [0, VOLUME_TARGETS[level].minor[1]];
  return muscleTarget(m, level, emphasis);
}

export interface VolumeRow { muscle: string; label: string; sets: number; min: number; max: number; focus: boolean }

/**
 * Строки «Объём по мышцам» по дням недели: сумма подходов × доля мышцы. Норма — своя
 * у программы (targets, как её посчитал генератор с акцентом), иначе по уровню.
 */
export function programVolumeRows(
  days: ReadonlyArray<{ exercises: ReadonlyArray<{ exerciseId: string; role?: string | null; sets: number }> }>,
  sharesOf: (id: string) => Record<string, number> | null | undefined,
  opts: { level: PrescriptionLevel; emphasis?: ReadonlySet<string>; targets?: ReadonlyMap<string, [number, number]> },
): VolumeRow[] {
  const emphasis = opts.emphasis ?? new Set<string>();
  const v = new Map<string, number>();
  for (const d of days) {
    for (const e of d.exercises) {
      if (e.role === 'core') continue;
      const sh = sharesOf(e.exerciseId);
      if (!sh) continue;
      for (const [m, k] of Object.entries(sh)) v.set(m, (v.get(m) ?? 0) + e.sets * k);
    }
  }
  return VOLUME_MUSCLES.map((m) => {
    const [min, max] = opts.targets?.get(m) ?? volumeTarget(m, opts.level, emphasis);
    return { muscle: m, label: MUSCLE_RU[m] ?? m, sets: Math.round((v.get(m) ?? 0) * 2) / 2, min, max, focus: emphasis.has(m) };
  }).filter((r) => r.sets > 0 || r.min > 0);
}

export interface VolumePart {
  /** номер дня в неделе, с 0 */
  day: number;
  exerciseId: string;
  sets: number;
  /** 1 — мышца основная, 0,5 — помогает */
  share: number;
  /** подходов в объём мышцы: sets × share */
  value: number;
}

/**
 * Откуда у мышцы её подходы: упражнения недели с долей мышцы — «Жим лёжа 4 × 1 = 4,
 * брусья 3 × 0,5 = 1,5». Тренер спросил, почему объём такой; ответ — по строкам.
 */
export function volumeBreakdown(
  days: ReadonlyArray<{ exercises: ReadonlyArray<{ exerciseId: string; role?: string | null; sets: number }> }>,
  sharesOf: (id: string) => Record<string, number> | null | undefined,
  muscle: string,
): VolumePart[] {
  const out: VolumePart[] = [];
  days.forEach((d, day) => {
    for (const e of d.exercises) {
      if (e.role === 'core') continue;
      const share = sharesOf(e.exerciseId)?.[muscle];
      if (share) out.push({ day, exerciseId: e.exerciseId, sets: e.sets, share, value: e.sets * share });
    }
  });
  return out.sort((a, b) => b.value - a.value || a.day - b.day);
}

const LOWER = new Set(['quads', 'hamstrings', 'glutes', 'calves']);

/**
 * Куда добрать мышце объём: в день, где она уже работает больше всего (там её разминка и
 * логика дня). Нигде не работает — в самый короткий из дней той же половины тела (махи — в
 * день верха, а не в день ног); таких нет — в самый короткий день недели.
 */
export function dayForMuscle(
  days: ReadonlyArray<{ exercises: ReadonlyArray<{ exerciseId: string; role?: string | null; sets: number }> }>,
  sharesOf: (id: string) => Record<string, number> | null | undefined,
  muscle: string,
): number {
  const parts = volumeBreakdown(days, sharesOf, muscle);
  if (parts.length) {
    const byDay = new Map<number, number>();
    for (const p of parts) byDay.set(p.day, (byDay.get(p.day) ?? 0) + p.value);
    return [...byDay.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
  }
  const lower = LOWER.has(muscle);
  const total = days.map((d, i) => {
    const sets = d.exercises.reduce((n, e) => n + e.sets, 0);
    // своя половина тела: хоть одно упражнение дня бьёт в мышцы того же низа или верха
    const same = d.exercises.some((e) => e.role !== 'core' && Object.keys(sharesOf(e.exerciseId) ?? {}).some((m) => LOWER.has(m) === lower));
    return { i, sets, same };
  });
  const pool = total.some((t) => t.same) ? total.filter((t) => t.same) : total;
  return [...pool].sort((a, b) => a.sets - b.sets || a.i - b.i)[0]?.i ?? 0;
}
