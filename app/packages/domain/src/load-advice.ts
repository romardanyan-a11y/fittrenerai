/**
 * Совет веса до первого подхода («Можно 62,5 кг, а не 52,5 · Поставить 62,5») — показывать или нет.
 * Сам вес считает recommendLoad (ai-engine.ts); здесь только условие, когда строке место на экране.
 */
export interface LoadAdviceInput {
  /** вес по прошлому разу; null — совета нет */
  recWeight: number | null;
  /** вес ближайшего несделанного рабочего подхода */
  curWeight: number;
  /** повторы прошлого раза; null — прошлого раза нет */
  prevReps: number | null;
  /** повторы по плану сегодня */
  plannedReps: number;
  /** сделано рабочих подходов в упражнении */
  doneOfEx: number;
  /** человек сам правил вес или повторы либо уже нажал «Поставить» — решение за ним (разбор 03.11.2026, №1) */
  dismissed: boolean;
  /** веса на сегодня уже снижены (восстановление, самочувствие, «лёгкий день») */
  dayLighter: boolean;
  /** разгрузочная неделя: вес ниже обычного специально */
  deload: boolean;
}

export function loadAdviceVisible(i: LoadAdviceInput): boolean {
  if (i.dismissed || i.dayLighter || i.deload || i.doneOfEx > 0) return false;
  if (i.recWeight == null || !(i.curWeight > 0) || i.recWeight === i.curWeight) return false;
  // другие повторы — другой вес: 60 × 10 ничего не говорит про 15 повторов, там прав план
  if (i.prevReps == null || Math.abs(i.prevReps - i.plannedReps) > 2) return false;
  // дальше 25 % — скорее другой снаряд (гантель против пары), а не прогрессия
  return Math.abs(i.recWeight - i.curWeight) / i.curWeight <= 0.25;
}
