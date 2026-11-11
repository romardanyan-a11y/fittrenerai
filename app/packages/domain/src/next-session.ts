/**
 * Веса на следующий раз (двойная прогрессия): сначала добираем повторы до верха, потом вес.
 *
 * targetReps — верх повторов. targetRepsMin — низ диапазона, если он есть: 8 повторов из плана
 * «8–10» — это попадание, а не «на 2 меньше плана».
 *
 * Смотрим на рабочие подходы — от 90 % самого тяжёлого, разминка в счёт не идёт. Для снижения
 * берём медиану: один просевший подход в конце — обычная усталость, а не повод снимать вес.
 */
import { stepForEquipment } from './swap.js';

export interface NextSessionInput {
  name: string;
  sets: ReadonlyArray<{ weight: number; reps: number; rpe: number | null; done: boolean }>;
  targetReps: number;
  targetRepsMin?: number;
  targetRpe: number | null;
  equipment?: readonly string[];
  /**
   * Сколько рабочих подходов сняло «Мало времени»: их нет в списке, но по плану они были.
   * Сделать урезанный план — не то же, что весь: прибавки за него нет.
   */
  cutSets?: number;
}

export interface NextSessionLoad {
  weight: number;
  reps: number;
  why: string;
  kind: 'up' | 'same' | 'down';
}

/**
 * Что приходит с телефона, если на вопрос о тяжести не ответили: отметка подхода ставит 8
 * (store/workout.ts). На это число опираются усталость, журнал и «Тяжесть» в списке, поэтому оно
 * остаётся, а здесь это «ответа нет». «Норм» в списке — та же восьмёрка и значит то же: как задумано.
 */
export const UNANSWERED_RPE = 8;

const WORKING_SHARE = 0.9;
const DROP = 0.95;
/** План по запасу не задан: подход в отказ всё равно не даёт прибавки. */
const DEFAULT_RESERVE = 1;

const fmt = (kg: number) => String(Math.round(kg * 100) / 100).replace('.', ',');
const round2 = (x: number) => Math.round(x * 100) / 100;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function nextSessionLoad(ex: NextSessionInput): NextSessionLoad | null {
  const target = ex.targetReps;
  if (!Number.isFinite(target) || target <= 0) return null;
  const isSet = (s: { weight: number; reps: number }) => Number.isFinite(s?.weight) && s.weight > 0 && Number.isFinite(s?.reps) && s.reps > 0;
  const done = ex.sets.filter((s) => s?.done && isSet(s));
  if (!done.length) return null;

  const top = Math.max(...done.map((s) => s.weight));
  const working = done.filter((s) => s.weight >= top * WORKING_SHARE);
  // несделанный рабочий подход: вес записан или ещё нет; несделанная разминка не в счёт
  const missed = ex.sets.some((s) => s && !s.done && !(s.weight > 0 && s.weight < top * WORKING_SHARE));
  // мусор вместо числа — как будто не сжимали
  const cut = typeof ex.cutSets === 'number' && Number.isFinite(ex.cutSets) && ex.cutSets >= 1 ? Math.round(ex.cutSets) : 0;
  const skipped = missed || cut > 0;
  const low = ex.targetRepsMin != null && Number.isFinite(ex.targetRepsMin) && ex.targetRepsMin > 0 && ex.targetRepsMin <= target ? ex.targetRepsMin : target;
  const step = stepForEquipment(ex.equipment ?? []);

  const planReserve = ex.targetRpe != null && Number.isFinite(ex.targetRpe) ? 10 - ex.targetRpe : null;
  const needReserve = planReserve ?? DEFAULT_RESERVE;
  // запас только из настоящих ответов: подход без ответа — плановый и прибавке не мешает
  const reserveOf = (s: { rpe: number | null }) => (
    s.rpe == null || !Number.isFinite(s.rpe) || s.rpe === UNANSWERED_RPE ? null : Math.max(0, 10 - s.rpe)
  );
  const reserves = working.map(reserveOf).filter((r): r is number => r != null);
  const allReps = working.every((s) => s.reps >= target);
  const enoughReserve = reserves.every((r) => r >= needReserve);
  const typicalReps = median(working.map((s) => s.reps));

  if (!skipped && allReps && enoughReserve) {
    // про запас говорим, только если человек о нём сказал: 8 с телефона — это «ответа нет»
    const plan = reserves.length ? 'по плану и с запасом' : 'по плану';
    return { weight: round2(top + step), reps: low, kind: 'up', why: `Все подходы ${plan}: можно прибавить ${fmt(step)} кг.` };
  }

  const fewReps = typicalReps <= low - 2;
  // на пределе — большинство подходов: один ответ «тяжело» среди плановых вес держит, но не снижает
  const atLimit = planReserve != null && planReserve >= 2 && reserves.length > 0 && median(working.map((s) => reserveOf(s) ?? planReserve)) === 0 && typicalReps <= target;
  if (fewReps || atLimit) {
    let lighter = Math.round((top * DROP) / step) * step;
    // шаг снаряда бывает крупнее 5 %: иначе округление вернуло бы тот же вес
    if (lighter >= top) lighter = top - step;
    if (lighter > 0) {
      return {
        weight: round2(lighter),
        reps: target,
        kind: 'down',
        why: fewReps
          ? 'Повторов заметно меньше плана: возьми на 5 % легче, чтобы все подходы получились чисто.'
          : 'Подходы шли на пределе: возьми на 5 % легче и оставь запас.',
      };
    }
  }

  // всё сделанное — по плану, но план урезали по времени: тот же вес, а в следующий раз весь объём
  const planned = done.length + cut;
  const why = cut > 0 && !missed && allReps && enoughReserve
    ? `Сделано ${done.length} из ${planned} подходов — тренировку сжимали по времени. Оставь тот же вес и в следующий раз сделай все ${planned}.`
    : skipped
      ? `Сделаны не все подходы: оставь тот же вес и добери их по ${target} повторов.`
      : allReps
        ? 'Повторы есть, но запаса меньше плана: оставь тот же вес, пусть станет легче.'
        : `Оставь тот же вес и добери до ${target} повторов в каждом подходе.`;
  return { weight: round2(top), reps: target, kind: 'same', why };
}
