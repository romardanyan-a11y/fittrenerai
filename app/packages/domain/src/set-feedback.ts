/**
 * Подсказка после подхода (просьба владельца: «ты сделал меньше, сделал лучше, побил
 * рекорд… дыши глубоко, эксцентрическую фазу соблюдай… оставлять запас или нет»).
 *
 * Сравнение — по максимуму на раз (repmax.ts): «60 × 8» и «62,5 × 6» на одной шкале.
 * С прошлым разом сравниваем без поправки на запас (там его нет); с рекордом — так же,
 * как считает сервер (запас из RPE), чтобы «рекорд» совпадал с графиком прогресса.
 */
import { estimate1rm } from './repmax.js';

export type SetFeedbackKind = 'record' | 'better' | 'less' | 'short' | 'easy' | 'failure' | 'cue';

export interface SetFeedback {
  kind: SetFeedbackKind;
  title: string;
  hint?: string;
  /**
   * Совет сразу действием на оставшиеся подходы (как пересчёт следующего подхода в
   * Alpha Progression): down — на 5 % легче, up — на шаг блина тяжелее.
   */
  adjust?: 'down' | 'up';
}

export interface SetFeedbackInput {
  weight: number;
  reps: number;
  rpe: number | null;
  /** упражнение на время — в reps секунды */
  timed: boolean;
  plannedReps: number | null;
  /** из программы: целевое RPE и темп */
  targetRpe: number | null;
  tempo: string | null;
  /** лучший подход прошлой тренировки */
  prev: { weight: number; reps: number } | null;
  /** рекорд до этого подхода: 1ПМ (кг) для упражнений с весом, иначе повторы/секунды */
  best: number | null;
  /** многосуставное (жим, присед, тяга) — другие подсказки по технике */
  compound: boolean;
  /** номер подхода с 1 — подсказки по технике чередуются */
  setIndex: number;
}

const fmt = (kg: number) => String(Math.round(kg * 10) / 10).replace('.', ',');

function rirOf(rpe: number | null | undefined): number {
  return rpe != null ? Math.min(4, Math.max(0, 10 - rpe)) : 0;
}

function repsWord(n: number): string {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'повтор';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'повтора';
  return 'повторов';
}

/** Подсказки по технике: из темпа и запаса плана, дыхание, корпус или «сожми мышцу». */
export function techniqueCues(o: { tempo: string | null; targetRpe: number | null; compound: boolean; timed?: boolean }): string[] {
  if (o.timed) return ['Дыши ровно, не задерживай дыхание', 'Держи корпус прямым — таз не проваливается', 'Последние секунды — самые полезные, дотерпи'];
  const cues: string[] = [];
  const [ecc, pause, con] = (o.tempo ?? '').split('-');
  const e = Number(ecc);
  if (Number.isFinite(e) && e >= 3) cues.push(`Опускай ${e} секунды — медленная уступающая фаза даёт больше роста`);
  else cues.push('Опускай под контролем, не бросай вес');
  if (Number(pause) >= 1) cues.push(`Пауза ${Number(pause)} с внизу — без отскока`);
  if (con === 'X') cues.push('Поднимай взрывно — как можно быстрее, но чисто');
  if (o.targetRpe != null) {
    const rir = Math.round(rirOf(o.targetRpe));
    cues.push(rir === 0
      ? 'Этот подход — до отказа, но без потери техники'
      : `Оставь ${rir} ${repsWord(rir)} в запасе — последний трудный, но чистый`);
  }
  cues.push('Дыши: вдох — на опускании, выдох — на усилии');
  cues.push(o.compound ? 'Перед повтором напряги пресс — корпус как камень' : 'В верхней точке сожми мышцу на секунду');
  return cues;
}

export function setFeedback(i: SetFeedbackInput): SetFeedback {
  const cues = techniqueCues({ tempo: i.tempo, targetRpe: i.targetRpe, compound: i.compound, timed: i.timed });
  const cue = cues[(Math.max(1, i.setIndex) - 1) % cues.length]!;
  if (!(i.reps > 0)) return { kind: 'cue', title: 'Подход засчитан', hint: cue };

  // на время и без веса — растут секунды и повторы
  if (i.timed || !(i.weight > 0)) {
    const unit = i.timed ? 'с' : repsWord(i.reps);
    if (i.best != null && i.reps > i.best) {
      return { kind: 'record', title: i.timed ? `Рекорд: ${i.reps} с!` : `Рекорд: ${i.reps} ${unit}!`, hint: `было ${i.best}` };
    }
    if (i.prev && i.reps > i.prev.reps) return { kind: 'better', title: `Лучше прошлого раза: +${i.reps - i.prev.reps}${i.timed ? ' с' : ''}`, hint: cue };
    if (i.prev && i.reps < i.prev.reps - 2) return { kind: 'less', title: 'Меньше, чем в прошлый раз — бывает', hint: 'Не гонись за цифрой: сегодня главное — чисто.' };
    return { kind: 'cue', title: i.prev ? 'Как в прошлый раз' : 'Подход засчитан', hint: cue };
  }

  // на два повтора и больше сверх плана, и не на пределе — вес лёгкий: зеркало «тяжеловат»
  const easy = !!i.plannedReps && i.reps >= i.plannedReps + 2 && (i.rpe == null || i.rpe <= 8.5);
  const curRec = estimate1rm(i.weight, i.reps, rirOf(i.rpe));
  if (i.best != null && i.best > 0 && curRec > i.best * 1.005) {
    return { kind: 'record', title: `Новый рекорд! ≈ ${fmt(curRec)} кг на раз`, hint: `было ${fmt(i.best)} кг — ${fmt(i.weight)} × ${i.reps}`, ...(easy ? { adjust: 'up' as const } : {}) };
  }
  if (i.rpe != null && i.rpe >= 10 && i.targetRpe != null && i.targetRpe <= 8.5) {
    return { kind: 'failure', title: 'Это был отказ', hint: `По плану — запас ${Math.round(rirOf(i.targetRpe))}. Следующий подход чуть легче или на повтор меньше.`, adjust: 'down' };
  }
  if (i.plannedReps && i.reps <= i.plannedReps - 2) {
    return { kind: 'short', title: `${i.reps} из ${i.plannedReps} — вес тяжеловат`, hint: 'Следующий подход можно на 5 % легче: полный подход лучше рваного.', adjust: 'down' };
  }
  if (easy) {
    return { kind: 'easy', title: `${i.reps} из ${i.plannedReps} — вес лёгкий`, hint: 'Следующие подходы можно тяжелее: так вес растёт вместе с тобой.', adjust: 'up' };
  }
  const cur = estimate1rm(i.weight, i.reps);
  const prev = i.prev && i.prev.weight > 0 ? estimate1rm(i.prev.weight, i.prev.reps) : null;
  if (prev && cur > prev * 1.005) {
    return { kind: 'better', title: `Лучше прошлого раза: +${fmt(cur - prev)} кг к максимуму`, hint: `${fmt(i.prev!.weight)} × ${i.prev!.reps} → ${fmt(i.weight)} × ${i.reps}` };
  }
  if (prev && cur < prev * 0.95) {
    return { kind: 'less', title: 'Меньше, чем в прошлый раз — бывает', hint: 'Не гонись за цифрой: чистая техника сегодня — рост завтра.' };
  }
  return { kind: 'cue', title: prev ? 'Ровно как в прошлый раз' : 'Подход засчитан', hint: cue };
}
