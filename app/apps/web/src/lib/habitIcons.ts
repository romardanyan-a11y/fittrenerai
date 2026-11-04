import type { IconName } from '../components/Icon.js';

/**
 * Привычки — значками набора, а не эмодзи (облик «Мел и гриф»): стандартные и готовые
 * шаблоны. Эмодзи остаётся только у привычки, которой человек сам выбрал знак; «✅»,
 * который ставится своей привычке по умолчанию, — тоже значок (галочка), а не эмодзи.
 * DESIGN.md: «эмодзи иконками интерфейса не служат» — у шаблонов это был известный дрейф.
 */
export const HABIT_ICON: Record<string, IconName> = {
  sleep: 'sleep', protein: 'protein', water: 'drop', steps: 'steps', noalc: 'nope', creatine: 'pill', caffeine: 'cup',
  custom_omega3: 'pill', custom_vitd: 'pill', custom_magnesium: 'pill', custom_whey: 'protein', custom_multivit: 'pill',
  custom_nosugar: 'nope', custom_veggies: 'apple', custom_protbreakfast: 'protein', custom_bed23: 'moon',
  custom_noscreen: 'sleep', custom_walkout: 'steps', custom_stretch: 'timer', custom_fooddiary: 'note',
  custom_nofastfood: 'nope', custom_nosmoke: 'nope', custom_morningwater: 'drop', custom_breathe: 'timer',
};

/** Значок привычки или null — тогда показываем эмодзи, выбранный человеком. */
export function habitIcon(id: string, emoji?: string | null): IconName | null {
  return HABIT_ICON[id] ?? (!emoji || emoji === '✅' ? 'check' : null);
}
