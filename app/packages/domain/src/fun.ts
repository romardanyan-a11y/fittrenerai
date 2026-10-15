import { pluralRu } from './analysis.js';

/**
 * Тоннаж тренировки понятным сравнением — «как 4 легковушки 🚗» (как шуточные
 * сравнения в карточках-итогах Hevy). Сухие «6,2 т» не впечатляют, а «4 машины» — да.
 * Берём самый тяжёлый предмет, которого выходит от 2 до 12 штук.
 */
const THINGS: Array<{ kg: number; emoji: string; forms: [string, string, string] }> = [
  { kg: 11_000, emoji: '🚌', forms: ['автобус', 'автобуса', 'автобусов'] },
  { kg: 5_000, emoji: '🐘', forms: ['слон', 'слона', 'слонов'] },
  { kg: 1_400, emoji: '🚗', forms: ['легковушка', 'легковушки', 'легковушек'] },
  { kg: 600, emoji: '🐄', forms: ['корова', 'коровы', 'коров'] },
  { kg: 400, emoji: '🎹', forms: ['рояль', 'рояля', 'роялей'] },
  { kg: 200, emoji: '🏍', forms: ['мотоцикл', 'мотоцикла', 'мотоциклов'] },
  { kg: 30, emoji: '🐕', forms: ['лабрадор', 'лабрадора', 'лабрадоров'] },
  { kg: 5, emoji: '🐈', forms: ['кот', 'кота', 'котов'] },
];

export function tonnageComparison(kg: number): { emoji: string; text: string } | null {
  if (!(kg >= 10)) return null;
  for (const t of THINGS) {
    // целых штук — не преувеличиваем: 900 кг — это 2 рояля, а не «2 коровы»
    const n = Math.floor(kg / t.kg);
    if (n >= 2 && n <= 12) return { emoji: t.emoji, text: pluralRu(n, ...t.forms) };
  }
  return null;
}

export interface WorkoutSnapshot { daysAgo: number; tonnageKg: number; minutes: number | null; sets: number }

/**
 * 1–2 факта об этой тренировке из настоящих цифр (как итоги Apple Workout Buddy, но без
 * выдумок): «самый большой тоннаж за месяц», «самая долгая за две недели», возвращение.
 * history — прошлые тренировки за ~30 дней (без текущей); totalBefore — всего тренировок раньше.
 */
export function workoutFacts(cur: Omit<WorkoutSnapshot, 'daysAgo'>, history: WorkoutSnapshot[], totalBefore: number): string[] {
  const facts: string[] = [];
  if (totalBefore === 0) return ['Первая тренировка — начало положено'];
  if (!history.length) return ['Первая тренировка за месяц — с возвращением!'];
  const within = (days: number) => history.filter((h) => h.daysAgo <= days);
  const month = within(30);
  const twoWeeks = within(14);
  const max = (list: WorkoutSnapshot[], f: (h: WorkoutSnapshot) => number) => list.reduce((m, h) => Math.max(m, f(h)), 0);
  if (cur.tonnageKg > 0 && month.length >= 3 && cur.tonnageKg > max(month, (h) => h.tonnageKg)) facts.push('Самый большой тоннаж за месяц');
  else if (cur.tonnageKg > 0 && twoWeeks.length >= 2 && cur.tonnageKg > max(twoWeeks, (h) => h.tonnageKg)) facts.push('Больше всего поднято за две недели');
  const timed = twoWeeks.filter((h) => h.minutes != null);
  if (cur.minutes != null && timed.length >= 2 && cur.minutes > max(timed, (h) => h.minutes ?? 0)) facts.push('Самая долгая тренировка за две недели');
  if (facts.length < 2 && month.length >= 3 && cur.sets > max(month, (h) => h.sets)) facts.push('Больше всего подходов за месяц');
  return facts.slice(0, 2);
}

/**
 * Следующая «вещь» по тоннажу за всё время (15.10.2026, «ещё 1,2 т — до веса синего кита»):
 * цель видна и близка. Веса — общеизвестные округлённые: легковушка 1,4 т, слон 5 т,
 * автобус 11 т, фура 40 т, синий кит 150 т, Статуя Свободы 225 т, МКС 420 т,
 * Эйфелева башня 7 300 т.
 */
// родительный падеж: «до веса синего кита» — без рода у глагола (клиенту — без «поднял/подняла»)
const BIG: Array<{ kg: number; gen: string }> = [
  { kg: 1_400, gen: 'легковушки' },
  { kg: 5_000, gen: 'слона' },
  { kg: 11_000, gen: 'автобуса' },
  { kg: 40_000, gen: 'фуры' },
  { kg: 150_000, gen: 'синего кита' },
  { kg: 225_000, gen: 'Статуи Свободы' },
  { kg: 420_000, gen: 'МКС' },
  { kg: 7_300_000, gen: 'Эйфелевой башни' },
];
export function tonnageNext(kg: number): { done: string | null; next: string; leftKg: number; targetKg: number } | null {
  const i = BIG.findIndex((b) => kg < b.kg);
  if (i < 0) return null;
  return { done: i > 0 ? BIG[i - 1]!.gen : null, next: BIG[i]!.gen, leftKg: BIG[i]!.kg - kg, targetKg: BIG[i]!.kg };
}
