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

/**
 * Насколько подход «стоит» для восстановления — по запасу повторов (RPE 10 = отказ, 8 = запас 2).
 * Близость к отказу — главный рычаг: шесть подходов с запасом 5 проходят за 6 часов, три до
 * отказа — за двое-трое суток (Morán-Navarro 2017; Refalo 2023: −8 / −13 / −25 % скорости при
 * запасе 3 / 1 / 0). Тяжесть не отмечена — считаем обычным рабочим подходом.
 * Отдельно от rpeFactor: тот — про нагрузку на карте и в недельном объёме.
 */
export function effortFactor(rpe: number | null): number {
  if (rpe == null) return 0.9;
  if (rpe <= 5) return 0.25;
  if (rpe <= 6) return 0.5;
  if (rpe <= 7) return 0.65;
  if (rpe <= 8) return 1.0;
  if (rpe <= 9) return 1.1;
  return 1.25;
}

export const SET_TYPE_FACTOR: Record<string, number> = {
  working: 1.0,
  // разминка не утомляет мышцу: иначе лесенка перед жимом отнимала готовность, как рабочие подходы
  warmup: 0,
  amrap: 1.3,
  backoff: 0.8,
  rest_pause: 1.2,
};

/**
 * Сколько времени мышце нужно на восстановление — по исследованиям, а не «чем больше мышца,
 * тем дольше» (пересмотрено 13.10.2026 по вопросу владельца: «грудь на нуле — через три дня
 * только 50 %?»). Источники и цифры — docs/RECOVERY_SCIENCE.md.
 *
 * Что показывают работы на тренированных людях (сила, скорость штанги, прыжок):
 *  • подходы с запасом 3–5 повторов: всё возвращается за 6–24 ч, даже если подходов вдвое больше
 *    (Morán-Navarro 2017; González-Badillo 2016);
 *  • обычная тяжёлая работа до отказа, 3–6 подходов: 24–72 ч (Refalo 2023; Pareja-Blanco 2017);
 *  • предельный объём, 8–10 подходов до отказа одним упражнением: 72–96 ч (Bartolomei 2017;
 *    Ferreira 2017);
 *  • размер мышцы сам по себе срок не задаёт: руки и грудь повреждаются не меньше ног
 *    (Chen 2011, 2019).
 *
 * Модель: усталость убывает по экспоненте с периодом полураспада около 23 часов. Десять
 * «полных» подходов на мышцу дают ноль; с нуля — около 50 % через сутки, 77 % через двое,
 * 89 % через трое. Раньше период был 3,2 дня: с нуля 50 % набиралось только на четвёртый день.
 */
const BASE_HALF_LIFE_DAYS = 0.95;

/**
 * Поправка по мышце — небольшая, ±15 %. Ноги и поясница после тяжёлых многосуставных движений
 * отходят дольше (Belcher 2019: присед — до 72 ч, жим — только сразу после); икры и пресс —
 * чуть быстрее. Руки и дельты — как все: при прямой работе они повреждаются не меньше крупных
 * мышц, а «быстрее» казалось потому, что им обычно достаётся половина нагрузки — это уже учтено
 * долей участия мышцы в упражнении.
 */
const MUSCLE_RECOVERY: Record<string, number> = {
  quads: 1.15, hamstrings: 1.15, glutes: 1.15, lower_back: 1.15, adductors: 1.1,
  calves: 0.9, abs: 0.85, obliques: 0.85,
};

/** Период полураспада усталости мышцы, дни (без поправки на человека). */
export function halfLifeDays(muscleSlug: string): number {
  return BASE_HALF_LIFE_DAYS * (MUSCLE_RECOVERY[muscleSlug] ?? 1);
}

/**
 * k = ln(2) / half-life — экспоненциальная константа затухания для мышцы.
 * recoveryMult растягивает/сжимает период полураспада под конкретного клиента
 * (>1 — восстанавливается медленнее базовой модели, <1 — быстрее). Персонализация
 * не меняет форму кривой, только её масштаб по времени — модель остаётся честной.
 */
export function decayConstant(muscleSlug: string, recoveryMult = 1): number {
  return Math.LN2 / (halfLifeDays(muscleSlug) * recoveryMult);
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
  /** сколько тренировок уже записано в приложении — у новичка от этого зависит срок */
  workoutsDone?: number | null;
}

/**
 * Персональный множитель времени восстановления. Базовая модель (1.0) — человек со стажем,
 * привычные упражнения. >1 — восстанавливается медленнее, <1 — быстрее; 0.8..2.
 *
 *  • Опыт — главный фактор, и в сторону новичка. Непривычная нагрузка повреждает мышцу сильнее:
 *    у нетренированных сила после одной и той же работы на третий день ещё на 40 % ниже, у
 *    тренированных — уже в норме (Newton 2008); повреждения максимальны в первую неделю и почти
 *    уходят к десятой (Damas 2016). Поэтому новичку: первые тренировки ×1,6, первые два месяца
 *    ×1,4, дальше ×1,25. Было +10 %.
 *  • Опытному — почти как среднему (×0,95): данных, что стаж ускоряет восстановление после
 *    одинаково тяжёлой работы, нет — атлетам со стажем 7–8 лет после отказа нужны те же 48–72 ч.
 *  • Возраст: до 40 разницы нет, 40–59 — около +7 %, 60+ — +15 % (данные слабые и разноречивые:
 *    Fernandes 2025, метаанализ — без разницы; Fernandes 2019 — умеренно дольше у сорокалетних).
 *  • Пол не учитываем: надёжной разницы между тренировками нет (Nuckols 2026; Marshall 2020).
 *  • Самочувствие мышц из отметок «Как ты сегодня?»: болят — медленнее, свежие — быстрее.
 */
export function recoveryMultiplier(p: RecoveryProfile): number {
  let m = 1;
  if (p.age != null) m += p.age >= 60 ? 0.15 : p.age >= 40 ? 0.07 : 0;
  if (p.level === 'beginner') {
    const done = p.workoutsDone;
    m += done == null ? 0.3 : done < 8 ? 0.6 : done < 24 ? 0.4 : 0.25;
  } else if (p.level === 'advanced') {
    m -= 0.05;
  }
  // soreness=1 (сильно болят) → +12 %, =5 (свежие) → −12 %
  if (p.avgSoreness != null) m += (3 - clamp(p.avgSoreness, 1, 5)) * 0.06;
  return clamp(m, 0.8, 2);
}

/**
 * Сколько пунктов готовности снимает один «полный» подход — на 10 повторов, с запасом 0–2,
 * мышца работает целиком. 10 — значит: три таких подхода оставляют мышцу на 70 %, шесть — на 40 %,
 * десять и больше — на нуле (дальше не копится, см. потолок). Вспомогательным мышцам достаётся
 * их доля участия — обычно около половины (как в метаанализе Pelland 2026).
 */
const FATIGUE_SCALE = 10;
/** Потолок накопленной усталости: готовность не уходит «в долг» ниже нуля. */
const FATIGUE_CAP = 100 / FATIGUE_SCALE;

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
  // Идём по времени от старых подходов к новым и держим по мышце «усталость на момент
  // последнего подхода»: к новому подходу старая усталость успевает частично уйти, и сумма
  // не выше потолка. Без потолка «лишняя» усталость копилась невидимо: мышца сутками стояла
  // на нуле, а ползунок прогноза (он знает только текущий процент) обещал рост.
  const ordered = [...sets].sort((a, b) => b.daysSince - a.daysSince);
  const state: Record<string, { f: number; at: number }> = {};
  for (const s of ordered) {
    const rf = effortFactor(s.rpe);
    const stf = SET_TYPE_FACTOR[s.setType ?? 'working'] ?? 1.0;
    // усилие (запас повторов) ведёт, но вес влияет заметно: подход на рабочем максимуме
    // утомляет сильнее такого же по ощущениям подхода с половинным весом
    const intensity = clamp(s.intensityFactor ?? 1, 0.75, 1.35);
    // объём: пять повторов и двадцать при одном RPE — разная работа для мышцы
    const volume = volumeFactor(s.reps);
    const at = Math.max(0, s.daysSince);
    for (const [muscle, contribution] of Object.entries(s.contributions)) {
      const prev = state[muscle];
      // decay — per-мышце: одна и та же тренировка «отпускает» пресс раньше, чем ноги
      const carried = prev ? prev.f * Math.exp(-decayConstant(muscle, recoveryMult) * Math.max(0, prev.at - at)) : 0;
      state[muscle] = { f: Math.min(FATIGUE_CAP, carried + contribution * rf * stf * intensity * volume), at };
    }
  }
  const readiness: Record<string, number> = {};
  for (const [muscle, st] of Object.entries(state)) {
    const now = st.f * Math.exp(-decayConstant(muscle, recoveryMult) * st.at);
    readiness[muscle] = Math.round(clamp(100 - now * FATIGUE_SCALE, 0, 100));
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
 * Режим немного ускоряет восстановление (как в «Роме» владельца, 06.10.2026: «отметка привычек
 * влияет на восстановление»): отмеченные сегодня или вчера сон, белок, вода и «без алкоголя»
 * укорачивают срок. Эффект скромный — так и в исследованиях: белок даёт небольшой плюс к
 * возврату силы за 24–72 ч (Pearson 2023), недосып бьёт по самочувствию и синтезу белка, но
 * само восстановление мышцы почти не задерживает (Dáttilo 2020). Всё вместе — не больше 15 %
 * (было до 25 %): привычки не заменяют отдых.
 */
export const HABIT_RECOVERY: Record<string, number> = { sleep: 0.93, protein: 0.95, water: 0.98, noalc: 0.98 };
export function habitRecoveryFactor(done: Iterable<string>): number {
  let f = 1;
  for (const id of new Set(done)) f *= HABIT_RECOVERY[id] ?? 1;
  return Math.max(0.85, f);
}
/** «Быстрее на 8 %» — насколько привычки ускорили восстановление. */
export function habitBoostPct(factor: number): number {
  return Math.max(0, Math.round((1 / factor - 1) * 100));
}
