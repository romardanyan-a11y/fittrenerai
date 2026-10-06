/**
 * Вес при замене упражнения — по образцу «Ромы» владельца (06.10.2026: «перерасчёт весов
 * какой-то неправильный»). Раньше вес нового упражнения считался из таблицы «базовых весов»
 * на 40 упражнений, а для остальных 1300 — как 20 кг: штанга 80 → разводка «80 кг на
 * гантель», присед 100 → жим ногами «700 кг»; своё тело оставляло старый вес.
 *
 * Порядок (от самого надёжного):
 * 1. Своя история нового упражнения — расчётный максимум последней тренировки (не ниже 97 %
 *    лучшего за 6 недель до неё), вес — под нужные повторы и запас.
 * 2. Перенос с того, что человек поднимает сейчас: подход старого упражнения → максимум
 *    базового движения (по его коэффициенту) → максимум нового → вес под повторы. Между
 *    разными движениями (жим ↔ присед) — через силовые программы или типичное соотношение.
 * 3. Силовые программы (1ПМ пяти движений) — как посчитал бы генератор.
 * 4. Иначе — без веса: «подбери вес», а не выдуманное число.
 */
import { e1rmFromSet, LIFT_RATIO, percentOf1RM, type Baselines, type LoadModel } from './strength.js';

export interface SwapHistorySet {
  weightKg: number;
  reps: number;
  /** день тренировки */
  date: Date;
}

export type SwapSource = 'history' | 'transfer' | 'program' | 'none';

export interface SwapResult {
  weightKg: number | null;
  source: SwapSource;
  /** последняя тренировка нового упражнения — «в прошлый раз 60 × 8» */
  last: { weightKg: number; reps: number; date: Date } | null;
}

const DAY = 86_400_000;

/**
 * Округление под снаряд: гантели — по 2 кг (до 10 кг — по 1), гири — по 4, блины и стеки —
 * по 2,5. Если округление вверх перевалило за 2,5 % — шаг вниз: лишний вес хуже недобора.
 */
export function roundForModel(raw: number, model: LoadModel): number | null {
  return roundStep(raw, model.step);
}

/** То же по шагу снаряда (в приложении модели упражнения нет — шаг по оборудованию). */
export function roundStep(raw: number, modelStep: number): number | null {
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const step = modelStep === 2 && raw < 10 ? 1 : modelStep;
  let w = Math.round(raw / step) * step;
  if (w > raw * 1.025) w -= step;
  w = Math.round(w * 100) / 100;
  return w >= 1 ? w : null;
}

/**
 * Расчётный максимум по своей истории: последняя тренировка, но не ниже 97 % лучшего за
 * 6 недель до неё (одна неудачная тренировка не обрушит вес). Подходы на 1–15 повторов,
 * не старше 120 дней — старое уже не про сегодняшнюю силу.
 */
export function ownEstimate(history: SwapHistorySet[], now: Date): { e1rm: number; last: SwapResult['last'] } | null {
  const usable = history
    .filter((s) => s.weightKg > 0 && s.reps >= 1 && s.reps <= 15 && now.getTime() - s.date.getTime() <= 120 * DAY)
    .sort((a, b) => b.date.getTime() - a.date.getTime());
  if (!usable.length) return null;
  const lastDay = usable[0]!.date.toDateString();
  const lastSets = usable.filter((s) => s.date.toDateString() === lastDay);
  const top = lastSets.reduce((b, s) => (e1rmFromSet(s.weightKg, s.reps) > e1rmFromSet(b.weightKg, b.reps) ? s : b));
  const lastE = e1rmFromSet(top.weightKg, top.reps);
  const since = usable[0]!.date.getTime() - 42 * DAY;
  const recentBest = Math.max(...usable.filter((s) => s.date.getTime() >= since).map((s) => e1rmFromSet(s.weightKg, s.reps)));
  return { e1rm: Math.max(lastE, 0.97 * recentBest), last: { weightKg: top.weightKg, reps: top.reps, date: top.date } };
}

/** Максимум базового движения `to` по максимуму движения `from` — через силовые или типичное соотношение. */
function liftToLift(kg: number, from: LoadModel['lift'], to: LoadModel['lift'], baselines: Baselines | null, sex: 'male' | 'female'): number {
  if (from === to) return kg;
  if (baselines?.[from]?.kg && baselines[to]?.kg) return kg * (baselines[to].kg / baselines[from].kg);
  const r = LIFT_RATIO[sex];
  return kg * (r[to] / r[from]);
}

export function swapLoad(input: {
  /** новое упражнение; null — своё тело или снаряд, где число было бы гаданием */
  to: LoadModel | null;
  /** старое упражнение */
  from: LoadModel | null;
  /** что человек поднимает в старом сейчас: самый тяжёлый подход (план или сделанный) */
  fromSet: { weightKg: number | null; reps: number } | null;
  /** сколько повторов нужно в новом и с каким RPE (по умолчанию 8 — запас 2 повтора) */
  reps: number;
  rpe?: number | null;
  /** своя история нового упражнения */
  toHistory?: SwapHistorySet[];
  baselines?: Baselines | null;
  sex?: 'male' | 'female';
  now?: Date;
}): SwapResult {
  const now = input.now ?? new Date();
  const own = ownEstimate(input.toHistory ?? [], now);
  const last = own?.last ?? null;
  const to = input.to;
  if (!to) return { weightKg: null, source: 'none', last };
  const reps = Math.max(1, Math.round(input.reps || 10));
  const pct = percentOf1RM(reps, input.rpe ?? 8);

  if (own) {
    const w = roundForModel(own.e1rm * pct, to);
    if (w) return { weightKg: w, source: 'history', last };
  }

  const from = input.from;
  const fs = input.fromSet;
  if (from && fs?.weightKg && fs.weightKg > 0) {
    // старый подход считаем сделанным с тем же запасом, что нужен в новом: при тех же
    // повторах вес меняется ровно в пропорции упражнений, без лишних −5 %. Повторов —
    // не больше 15: на 30 формула Эпли уже врёт
    const fromE = fs.weightKg / percentOf1RM(Math.min(15, Math.max(1, fs.reps || reps)), input.rpe ?? 8);
    const liftKg = liftToLift(fromE / from.ratio, from.lift, to.lift, input.baselines ?? null, input.sex ?? 'male');
    const w = roundForModel(liftKg * to.ratio * pct, to);
    if (w) return { weightKg: w, source: 'transfer', last };
  }

  const b = input.baselines;
  if (b?.[to.lift]?.kg) {
    const w = roundForModel(b[to.lift].kg * to.ratio * pct, to);
    if (w) return { weightKg: w, source: 'program', last };
  }
  return { weightKg: null, source: 'none', last };
}

/** Шаг веса по оборудованию: гири — 4 кг, гантели — 2, остальное — 2,5. */
export function stepForEquipment(equipment: readonly string[]): number {
  if (equipment.includes('kettlebell')) return 4;
  if (equipment.includes('dumbbell') || equipment.includes('dumbbells')) return 2;
  return 2.5;
}

/**
 * Подходы старого упражнения → вес каждого в новом. Разминка и «лесенка» сохраняются:
 * каждый подход в той же доле от рабочего, что и был. Без веса в новом — без веса везде.
 */
export function scaleSets(oldWeights: Array<number | null>, oldTop: number | null, newTop: number | null, step: number | null): Array<number | null> {
  if (newTop == null || !step) return oldWeights.map(() => null);
  if (!oldTop || oldTop <= 0) return oldWeights.map(() => newTop);
  return oldWeights.map((w) => {
    if (w == null || w <= 0) return newTop;
    if (w >= oldTop) return newTop;
    return roundStep(newTop * (w / oldTop), step) ?? newTop;
  });
}
