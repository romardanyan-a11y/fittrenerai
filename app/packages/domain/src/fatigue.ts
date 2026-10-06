/**
 * Deterministic recovery / readiness engine.
 * Source of truth: 06_AI_SYSTEM_SPEC ("Recovery/Readiness Engine").
 * ВАЖНО: считается «вживую» при каждом чтении (не замороженный снимок на момент
 * последней тренировки) — время с последнего подхода течёт реально между заходами
 * в приложение. См. server.ts readinessDto.
 */
import { clamp } from './units.js';
import type { ReadinessStatus } from './readiness.js';

/** RPE -> stress multiplier (06_AI_SYSTEM_SPEC). */
export function rpeFactor(rpe: number | null): number {
  if (rpe == null) return 1.0;
  if (rpe <= 6) return 0.7;
  if (rpe === 7) return 1.0;
  if (rpe === 8) return 1.2;
  if (rpe === 9) return 1.5;
  return 1.8; // 10+
}

export const SET_TYPE_FACTOR: Record<string, number> = {
  working: 1.0,
  warmup: 0.4,
  amrap: 1.3,
  backoff: 0.8,
  rest_pause: 1.2,
};

/**
 * Скорость восстановления РАЗНАЯ для разных мышечных групп: крупные (ноги, спина,
 * грудь) восстанавливаются медленнее мелких (руки, плечи, кор) — физиологический
 * факт, использованный в реальных программах периодизации.
 * Задан через период полураспада (дни) → переведён в константу экспоненты.
 */
const HALF_LIFE_DAYS: Record<string, number> = {
  // крупные группы — медленное восстановление (~3–3.5 дня)
  chest: 3.2, back: 3.2, lats: 3.2, quads: 3.4, hamstrings: 3.4, glutes: 3.2, lower_back: 3.6,
  // средние — ~2.6 дня
  shoulders: 2.6, traps: 2.6, adductors: 2.6, abductors: 2.6,
  // мелкие группы — быстрее, но не «за одну ночь» (~1.9–2.1 дня): после тяжёлой сессии
  // мышца не должна быть полностью зелёной уже назавтра
  front_delts: 1.9, side_delts: 1.9, rear_delts: 1.9,
  biceps: 1.9, triceps: 1.9, forearms: 1.7, calves: 2.1, abs: 1.8, obliques: 1.8,
};
const DEFAULT_HALF_LIFE_DAYS = 2.6;

/**
 * k = ln(2) / half-life — экспоненциальная константа затухания для мышцы.
 * recoveryMult растягивает/сжимает период полураспада под конкретного клиента
 * (>1 — восстанавливается медленнее базовой модели, <1 — быстрее). Персонализация
 * не меняет форму кривой, только её масштаб по времени — модель остаётся честной.
 */
export function decayConstant(muscleSlug: string, recoveryMult = 1): number {
  const halfLife = (HALF_LIFE_DAYS[muscleSlug] ?? DEFAULT_HALF_LIFE_DAYS) * recoveryMult;
  return Math.LN2 / halfLife;
}

export interface RecoveryProfile {
  /** возраст, лет (из birthDate). null — если неизвестен. */
  age?: number | null;
  /** уровень: beginner | intermediate | advanced. */
  level?: string | null;
  /**
   * Средняя «свежесть мышц» по недавним чек-инам, 1..5 (1 = сильно болят,
   * 5 = свежие). null — если клиент ничего не отмечал.
   */
  avgSoreness?: number | null;
}

/**
 * Персональный множитель периода полураспада восстановления. Базовая модель = 1.0.
 * Складывается из объективных (возраст, тренированность) и субъективного (болезненность
 * из чек-инов) сигналов, ограничен 0.8..1.6, чтобы один фактор не «сломал» модель.
 * >1 — клиент восстанавливается медленнее среднего, <1 — быстрее.
 */
export function recoveryMultiplier(p: RecoveryProfile): number {
  let m = 1;
  // возраст: после 30 восстановление замедляется, ~6% за десятилетие, потолок +0.3
  if (p.age != null && p.age > 30) m += Math.min(0.06 * ((p.age - 30) / 10), 0.3);
  // тренированность: у новичка больше микроповреждений и дольше DOMS; продвинутый адаптирован
  if (p.level === 'beginner') m += 0.1;
  else if (p.level === 'advanced') m -= 0.05;
  // субъективная болезненность: soreness=1 (сильно болят) → медленнее, =5 (свежие) → быстрее
  if (p.avgSoreness != null) m += (3 - clamp(p.avgSoreness, 1, 5)) * 0.05;
  return clamp(m, 0.8, 1.6);
}

/** Scales accumulated fatigue into the 0..100 readiness deduction. */
const FATIGUE_SCALE = 10;

export interface FatigueSetInput {
  /** muscle slug -> contribution 0..1 for this exercise */
  contributions: Record<string, number>;
  rpe: number | null;
  setType?: string;
  daysSince: number; // реальное время (дни, дробно) между подходом и «сейчас»
  /**
   * Насколько тяжёлым был подход относительно лучшего усилия в этом же упражнении
   * за окно (0.75..1.35) — вес заметно модулирует усталость, но не подменяет усилие:
   * субъективно тяжёлый подход с лёгким весом (высокий RPE) всё равно утомляет
   * мышцу. 1.0 по умолчанию, если сравнивать не с чем.
   */
  intensityFactor?: number;
  /**
   * Сделанные повторы. Объём работы — самостоятельный источник усталости: подход
   * на 5 и на 20 повторов при одинаковом RPE утомляют мышцу по-разному. null/undefined
   * → нейтральный множитель (данных о повторах нет).
   */
  reps?: number | null;
}

/**
 * Объёмный множитель подхода. Нормирован на 10 повторов (= 1.0), растёт как корень
 * (удвоение повторов не удваивает усталость — работает утомление, а не арифметика)
 * и ограничен 0.65..1.5, чтобы марафонский подход на 40 повторов не «сжигал» мышцу
 * сильнее, чем это бывает в реальности.
 */
export function volumeFactor(reps: number | null | undefined): number {
  if (reps == null || !Number.isFinite(reps) || reps <= 0) return 1;
  return clamp(Math.sqrt(reps / 10), 0.65, 1.5);
}

/**
 * Compute readiness per muscle from a flat list of recent sets.
 * readiness = clamp(100 - remaining_fatigue * SCALE, 0, 100)
 * Вызывается с РЕАЛЬНЫМ daysSince на каждое чтение — мышцы «зеленеют» сами
 * по мере прохождения времени, без необходимости в новой тренировке.
 */
export function computeReadiness(sets: FatigueSetInput[], recoveryMult = 1): Record<string, number> {
  const fatigue: Record<string, number> = {};
  for (const s of sets) {
    const rf = rpeFactor(s.rpe);
    const stf = SET_TYPE_FACTOR[s.setType ?? 'working'] ?? 1.0;
    // усилие (RPE) по-прежнему ведёт, но вес влияет заметно: подход на рабочем максимуме
    // утомляет сильнее такого же по ощущениям подхода с половинным весом
    const intensity = clamp(s.intensityFactor ?? 1, 0.75, 1.35);
    // объём: пять повторов и двадцать при одном RPE — разная работа для мышцы
    const volume = volumeFactor(s.reps);
    for (const [muscle, contribution] of Object.entries(s.contributions)) {
      // decay — per-мышце: одна и та же тренировка «отпускает» бицепс раньше, чем спину
      const decay = Math.exp(-decayConstant(muscle, recoveryMult) * Math.max(0, s.daysSince));
      const stress = contribution * rf * stf * intensity * volume * decay;
      fatigue[muscle] = (fatigue[muscle] ?? 0) + stress;
    }
  }
  const readiness: Record<string, number> = {};
  for (const [muscle, f] of Object.entries(fatigue)) {
    readiness[muscle] = Math.round(clamp(100 - f * FATIGUE_SCALE, 0, 100));
  }
  return readiness;
}

/** Status bands per 06_AI_SYSTEM_SPEC (0-39 fatigued, 40-74 partial, 75-100 ready). */
export function fatigueStatusBand(score: number): ReadinessStatus {
  if (score < 40) return 'fatigued';
  if (score < 75) return 'partial';
  return 'ready';
}

export interface DeloadSignal {
  /** средняя готовность по неделям, от старой к текущей — ровно 3 значения */
  weeklyReadiness: [number, number, number];
  /** сколько мышц на этой неделе выше своего рабочего диапазона (MAV-high) */
  overMuscleCount: number;
}

/**
 * Предложение разгрузочной недели: готовность падает третью неделю подряд
 * («год назад упал разок» — не повод, а вот три недели без разворота — уже
 * тенденция) И объём выше нормы сразу у нескольких мышц. Только одного из
 * двух признаков мало — готовность падает и от недосыпа/стресса без всякой
 * перегрузки, а объём разово выше нормы — нормальная тяжёлая неделя.
 */
export function suggestDeload(input: DeloadSignal): { reason: string } | null {
  const [w0, w1, w2] = input.weeklyReadiness;
  if ([w0, w1, w2].some((v) => Number.isNaN(v))) return null;
  const declining = w0 > w1 && w1 > w2;
  const volumeHigh = input.overMuscleCount >= 2;
  if (!declining || !volumeHigh) return null;
  return {
    reason: `готовность снижается третью неделю подряд, а объём выше нормы сразу у ${input.overMuscleCount} групп мышц — похоже, накопилась усталость. Стоит облегчить неделю`,
  };
}

/**
 * Прогноз готовности через `daysForward` дней вперёд без новой нагрузки —
 * зеркало daysUntilReadiness, для слайдера времени на карте тела («как будет
 * через 3 дня, если не тренироваться»). Decay одной мышцы одинаков для всех
 * вкладов в её усталость, поэтому проекция точна, а не грубая оценка.
 */
export function projectReadiness(muscleSlug: string, currentScore: number, daysForward: number, recoveryMult = 1): number {
  const score = clamp(currentScore, 0, 100);
  if (daysForward <= 0) return Math.round(score);
  const k = decayConstant(muscleSlug, recoveryMult);
  const remainingNow = (100 - score) / FATIGUE_SCALE;
  const remainingFuture = remainingNow * Math.exp(-k * daysForward);
  return Math.round(clamp(100 - remainingFuture * FATIGUE_SCALE, 0, 100));
}

/**
 * Через сколько дней (от «сейчас») мышца дойдёт до заданного порога готовности,
 * если больше её не нагружать — используется для прогноза «восстановится к четвергу».
 * currentScore/targetScore — 0..100. Возвращает null, если уже там или порог недостижим.
 */
export function daysUntilReadiness(muscleSlug: string, currentScore: number, targetScore = 75, recoveryMult = 1): number | null {
  if (currentScore >= targetScore) return 0;
  const k = decayConstant(muscleSlug, recoveryMult);
  const remainingFatigueNow = (100 - currentScore) / FATIGUE_SCALE;
  const remainingFatigueTarget = (100 - targetScore) / FATIGUE_SCALE;
  if (remainingFatigueTarget <= 0) return null; // target=100 недостижим асимптотически
  // remainingFatigueNow * exp(-k*t) = remainingFatigueTarget → t = ln(now/target) / k
  if (remainingFatigueNow <= remainingFatigueTarget) return 0;
  return Math.log(remainingFatigueNow / remainingFatigueTarget) / k;
}

/**
 * Привычки ускоряют восстановление (как в «Роме» владельца, 06.10.2026: «отметка привычек
 * влияет на восстановление»): отмеченные сегодня или вчера сон, белок, вода и «без алкоголя»
 * укорачивают время восстановления. Множитель к периоду восстановления: <1 — быстрее;
 * не меньше 0.8 — привычки не заменяют отдых.
 */
export const HABIT_RECOVERY: Record<string, number> = { sleep: 0.88, protein: 0.94, water: 0.97, noalc: 0.97 };
export function habitRecoveryFactor(done: Iterable<string>): number {
  let f = 1;
  for (const id of new Set(done)) f *= HABIT_RECOVERY[id] ?? 1;
  return Math.max(0.8, f);
}
/** «Быстрее на 14 %» — насколько привычки ускорили восстановление. */
export function habitBoostPct(factor: number): number {
  return Math.max(0, Math.round((1 / factor - 1) * 100));
}
