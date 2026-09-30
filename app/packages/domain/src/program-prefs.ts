/**
 * Настройки программы, которые тренер выбирает в мастере ИИ (просьба владельца:
 * «спросить, отдыхать между подходами много или мало… много-много вопросов»).
 * Каждая настройка меняет цифры программы, а не только подпись:
 *
 *  - отдых — секунды отдыха (короче — тренировка быстрее, но в следующих подходах
 *    меньше повторов; дольше — больше силы в тяжёлой базе);
 *  - усилие — насколько близко к отказу (RPE): «с запасом» — на повтор дальше,
 *    «до отказа» — изоляция до отказа, база по-прежнему с запасом (безопасность);
 *  - темп — «уступающая · пауза · подъём · пауза» в секундах; медленная уступающая
 *    фаза делает тот же вес тяжелее, поэтому рабочий вес ниже (~5 %);
 *  - модель циклов — как меняются мезоциклы (блоки 4–6 недель) внутри макроцикла
 *    (всей программы): «волна» — одинаковые блоки с ростом, «блоки» — накопление →
 *    интенсификация → реализация.
 */

export type RestPref = 'short' | 'standard' | 'long';
export type EffortPref = 'easy' | 'standard' | 'hard';
export type TempoPref = 'controlled' | 'slow_eccentric' | 'explosive';
export type CycleModel = 'wave' | 'blocks';
/** Задача мезоцикла (блока). base — обычный блок «волны». */
export type MesoEmphasis = 'base' | 'accumulation' | 'intensification' | 'realization';
type Role = 'main' | 'secondary' | 'accessory' | 'core';

export interface ProgramPrefs {
  rest?: RestPref;
  effort?: EffortPref;
  tempo?: TempoPref;
  model?: CycleModel;
}

export const REST_PREF_RU: Record<RestPref, { label: string; hint: string }> = {
  short: { label: 'Меньше', hint: 'база ~2 мин, изоляция ~45–60 с — тренировка быстрее, объём тот же' },
  standard: { label: 'Как нужно', hint: 'база 2,5–3 мин, изоляция ~1–1,5 мин — по упражнению' },
  long: { label: 'Больше', hint: 'база 3–4 мин — больше повторов в тяжёлых подходах, тренировка дольше' },
};

export const EFFORT_PREF_RU: Record<EffortPref, { label: string; hint: string }> = {
  easy: { label: 'С запасом', hint: 'каждый подход на повтор дальше от отказа — мягче, для входа или стресса' },
  standard: { label: 'Как нужно', hint: 'запас 3 → 2 → 1 повтор от недели к неделе, изоляция чуть ближе к отказу' },
  hard: { label: 'До отказа', hint: 'изоляция — до отказа в каждом подходе; тяжёлая база всё равно с запасом' },
};

export const TEMPO_PREF_RU: Record<TempoPref, { label: string; hint: string }> = {
  controlled: { label: 'Под контролем', hint: 'опускать 2 с, поднимать уверенно — темп 2-0-1-0' },
  slow_eccentric: { label: 'Медленно вниз', hint: 'опускать 3 с с паузой — тот же вес тяжелее, поэтому вес ниже ~5 %' },
  explosive: { label: 'Взрывно вверх', hint: 'опускать под контролем, поднимать как можно быстрее — для силы и мощности' },
};

export const CYCLE_MODEL_RU: Record<CycleModel, { label: string; hint: string }> = {
  wave: { label: 'Волна', hint: 'каждый блок — вход, набор, интенсив и разгрузка; от блока к блоку веса растут' },
  blocks: { label: 'Блоки', hint: 'сначала накопление (больше повторов), потом интенсификация, в конце — реализация (тяжелее и меньше)' },
};

export const MESO_EMPHASIS_RU: Record<MesoEmphasis, { label: string; hint: string }> = {
  base: { label: 'Базовый блок', hint: 'сила и мышцы вместе' },
  accumulation: { label: 'Накопление', hint: 'больше повторов и подходов, дальше от отказа' },
  intensification: { label: 'Интенсификация', hint: 'повторы как обычно, веса тяжелее' },
  realization: { label: 'Реализация', hint: 'тяжело и меньше: проявить набранную силу' },
};

/** Секунды отдыха по предпочтению — кратно 15 с, не меньше 45. */
export function restFor(base: number, rest: RestPref = 'standard'): number {
  const k = rest === 'short' ? 0.65 : rest === 'long' ? 1.35 : 1;
  return Math.max(45, Math.round((base * k) / 15) * 15);
}

/**
 * Темп «уступающая-пауза-подъём-пауза» (секунды, X — взрывно). У кора темпа нет:
 * там счёт идёт секундами удержания или повторами.
 */
export function tempoFor(role: Role, tempo: TempoPref = 'controlled'): string | undefined {
  if (role === 'core') return undefined;
  if (tempo === 'slow_eccentric') return role === 'main' || role === 'secondary' ? '3-1-1-0' : '3-0-1-1';
  if (tempo === 'explosive') return role === 'main' || role === 'secondary' ? '2-0-X-0' : '2-0-1-0';
  return '2-0-1-0';
}

/**
 * Во сколько раз тяжелее тот же вес при таком темпе: медленная уступающая фаза
 * (3 с и дольше) — меньше повторов с тем же весом, поэтому рабочий вес ~5 % ниже.
 */
export function tempoLoadFactor(tempo: string | null | undefined): number {
  const ecc = Number(tempo?.split('-')[0]);
  return Number.isFinite(ecc) && ecc >= 3 ? 0.95 : 1;
}

/** Целевое RPE с учётом усилия. Разгрузка и кор — как были. */
export function effortRpe(rpe: number | null, role: Role, effort: EffortPref = 'standard', deload = false): number | null {
  if (rpe == null || deload || effort === 'standard') return rpe;
  if (effort === 'easy') return Math.max(6, rpe - 1);
  // «до отказа»: изоляция — до отказа, второстепенные — на полповтора ближе; тяжёлая база не меняется
  if (role === 'accessory') return 10;
  if (role === 'secondary') return Math.min(9, rpe + 0.5);
  return rpe;
}

/**
 * Задача мезоцикла (блока) внутри макроцикла. «Волна» — все блоки базовые.
 * «Блоки»: из двух — накопление и реализация; из трёх и больше — последний
 * реализация, остальные чередуют накопление и интенсификацию.
 */
export function mesoEmphasis(block: number, blocks: number, model: CycleModel = 'wave'): MesoEmphasis {
  if (model !== 'blocks' || blocks <= 1) return 'base';
  if (block >= blocks - 1) return 'realization';
  if (blocks === 2) return 'accumulation';
  return block % 2 === 0 ? 'accumulation' : 'intensification';
}

/**
 * Как задача блока меняет дозировку: сдвиг диапазона повторов, RPE и подходов.
 * Накопление — +2 повтора и полповтора запаса сверху, изоляции подход больше;
 * реализация — база на повтор короче и на полповтора тяжелее, изоляции подход меньше
 * (меньше утомления — больше силы в главном).
 */
export function emphasisShift(e: MesoEmphasis, role: Role): { reps: number; rpe: number; sets: number } {
  if (role === 'core') return { reps: 0, rpe: 0, sets: 0 };
  if (e === 'accumulation') return { reps: 2, rpe: -0.5, sets: role === 'accessory' ? 1 : 0 };
  if (e === 'realization') return { reps: role === 'main' ? -1 : 0, rpe: role === 'main' ? 0.5 : 0, sets: role === 'accessory' ? -1 : 0 };
  if (e === 'intensification') return { reps: role === 'main' ? -1 : 0, rpe: 0, sets: 0 };
  return { reps: 0, rpe: 0, sets: 0 };
}

/** Дни недели идут подряд (пн + вт, вс + пн) — одну мышцу два дня подряд грузить не стоит. */
export function hasBackToBack(weekdays: readonly number[]): boolean {
  const s = new Set(weekdays);
  return weekdays.some((d) => s.has((d + 1) % 7));
}

/**
 * Схема недели с учётом дней: при «Авто» и тренировках подряд «всё тело» меняем
 * на схему, где соседние дни грузят разные мышцы (2 дня — верх/низ, 3 — жим/тяга/ноги).
 */
export function splitForWeekdays<S extends string>(weekdays: readonly number[], split: S | 'auto'): S | 'auto' | 'upperlower' | 'ppl' {
  if (split !== 'auto' || weekdays.length < 2 || !hasBackToBack(weekdays)) return split;
  if (weekdays.length === 2) return 'upperlower';
  if (weekdays.length === 3) return 'ppl';
  return split;
}
