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
