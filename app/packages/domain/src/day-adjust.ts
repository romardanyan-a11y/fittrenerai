/**
 * Самочувствие дня → рабочие веса (просьба владельца: «оценка должна влиять на рабочие
 * веса… прям автоматически»). Два сигнала:
 *  - отметка клиента «как ты сегодня» (сон, мышцы, энергия — 1…5, где 1 — плохо);
 *  - модель восстановления мышц (0…100): мышца, нагруженная вчера, ещё не готова.
 * Поправка только вниз: хороший день — не повод прибавлять сверх плана, прогрессия
 * идёт по программе. И не ниже −15 % — дальше это уже другая тренировка, её решает тренер.
 */

export interface DayCheckIn {
  sleepQuality: number;
  soreness: number;
  energy: number;
}

export interface DayAdjust {
  /** множитель веса по самочувствию: 1 — как в плане */
  factor: number;
  /** почему — словами для тренера и клиента */
  reasons: string[];
}

export function checkinAdjust(c: DayCheckIn | null | undefined): DayAdjust {
  if (!c) return { factor: 1, reasons: [] };
  const vals = [c.sleepQuality, c.soreness, c.energy];
  const lows = vals.filter((v) => v <= 2).length;
  if (!lows) return { factor: 1, reasons: [] };
  const reasons: string[] = [];
  if (c.sleepQuality <= 2) reasons.push(c.sleepQuality <= 1 ? 'почти не спал' : 'плохо спал');
  if (c.soreness <= 2) reasons.push(c.soreness <= 1 ? 'сильно болят мышцы' : 'болят мышцы');
  if (c.energy <= 2) reasons.push(c.energy <= 1 ? 'совсем нет сил' : 'мало сил');
  // один сигнал «так себе» — −5 %; совсем плохо или два сигнала сразу — −10 %
  const bad = Math.min(...vals) <= 1 || lows >= 2;
  return { factor: bad ? 0.9 : 0.95, reasons };
}

/** Множитель по восстановлению главных мышц упражнения (самая уставшая решает). */
export function muscleAdjust(readiness: number | null | undefined): number {
  if (readiness == null) return 1;
  if (readiness < 40) return 0.92;
  if (readiness < 60) return 0.96;
  return 1;
}

/** Итог: самочувствие × мышцы, не ниже 0,85. */
export function combinedFactor(day: number, muscle: number): number {
  return Math.max(0.85, Math.round(day * muscle * 1000) / 1000);
}
