import { useQuery } from '@tanstack/react-query';
import type { BodyMeasurement } from '@fit/shared';
import { api } from '../../api/index.js';

/** Дробное — с запятой, как везде в приложении. */
export const fmtNum = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
/** Тысячи — через неразрывный пробел: «2 450». */
export const fmtKcal = (n: number) => Math.round(n).toLocaleString('ru-RU');
/** «+1,8» и «−0,3»: минус настоящий, ноль без знака. */
export function signed(n: number): string {
  // сначала округляем: −0,04 иначе напечатается как «−0»
  const r = Math.round(n * 10) / 10;
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${fmtNum(Math.abs(r))}`;
}

/**
 * Еда по дням и подходы по мышцам за 4 недели. Ключ внутри «nutrition»: записал еду —
 * расход пересчитывается вместе с дневником, сколько бы мест ни писало в него.
 */
export function useInsights(clientId: string) {
  return useQuery({
    queryKey: ['nutrition', clientId, 'insights'],
    queryFn: () => api.getInsights(clientId),
    enabled: !!clientId,
    staleTime: 60_000,
  });
}

/**
 * Взвешивания из замеров, старые первыми: за день домен берёт последнее записанное, а замеры
 * приходят новыми вперёд, и исправленный вес иначе проигрывал утреннему. Дата без времени
 * остаётся собой, полная переводится в местный день.
 */
export function weighInsOf(list: readonly BodyMeasurement[]): Array<{ date: string; kg: number }> {
  return [...list]
    .reverse()
    .sort((a, b) => a.measuredAt.localeCompare(b.measuredAt))
    .filter((m) => m.weightKg != null)
    .map((m) => ({
      date: m.measuredAt.length <= 10 ? m.measuredAt : new Date(m.measuredAt).toLocaleDateString('en-CA'),
      kg: m.weightKg!,
    }));
}

/** Советы домена написаны человеку на «ты»; тренер читает их о клиенте — на «вы». */
const FORMAL: ReadonlyArray<[RegExp, string]> = [
  [/Сделай/g, 'Сделайте'],
  [/Добавь/g, 'Добавьте'],
  [/Посмотри/g, 'Посмотрите'],
  [/Записывай/g, 'Записывайте'],
];
export function toFormal(text: string): string {
  return FORMAL.reduce((t, [from, to]) => t.replace(from, to), text);
}

export interface MacroTargets {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

/**
 * Нормы под новые калории: белок остаётся (он считается от веса, а не от калорий), жиры
 * меняются в той же доле, углеводы — остаток. Границы — те же, что проверяет сервер.
 */
export function rescaleMacros(current: MacroTargets, kcal: number): MacroTargets {
  const protein = Math.min(400, Math.max(20, current.protein));
  const fat = Math.min(300, Math.max(10, Math.round(current.kcal > 0 ? (current.fat * kcal) / current.kcal : (kcal * 0.27) / 9)));
  const carbs = Math.min(900, Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4)));
  return { kcal, protein, fat, carbs };
}
