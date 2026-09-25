/**
 * Как дозировать нагрузку в программе — по данным исследований, а не по мифу
 * «на массу 8–12 повторов, на силу 3–6, на тонус 15–20».
 *
 * Что известно (Schoenfeld 2017/2021, Refalo 2023, Helms, Pelland 2024 и др.):
 *  - мышцы растут примерно одинаково в широком диапазоне ~5–30 повторов, если
 *    подход доведён близко к отказу (в запасе 0–3 повтора);
 *  - сила специфична к весу: ей нужны тяжёлые подходы, но и они растят мышцы;
 *  - решает недельный объём на мышцу (≈10–20 тяжёлых подходов) и частота
 *    не реже двух раз в неделю — так объём распределяется по тренировкам;
 *  - изоляцию безопасно вести ближе к отказу, тяжёлую базу — с запасом;
 *  - «тонуса» как отдельной цели нет: форма = мышцы + жир, а жир — это питание.
 *
 * Поэтому цель «масса/сила/тонус» не выбирается: в каждой программе есть и то,
 * и другое. Повторы задаёт роль упражнения и опыт человека, усилие растёт по
 * неделям блока (запас 3 → 2 → 1 повтор), затем разгрузка.
 */
import { clamp } from './units.js';

export type PrescriptionLevel = 'beginner' | 'intermediate' | 'advanced';
export type PrescriptionRole = 'main' | 'secondary' | 'accessory' | 'core';
/**
 * Зона повторов: heavy — тяжёлый день базы (сила), volume — объёмный день базы,
 * moderate — второстепенные многосуставные, light — изоляция, core — кор.
 */
export type RepZone = 'heavy' | 'volume' | 'moderate' | 'light' | 'core';

const REP_ZONES: Record<RepZone, Record<PrescriptionLevel, [number, number]>> = {
  // новичку тяжёлое — умеренно: техника важнее максимального веса
  heavy: { beginner: [6, 8], intermediate: [4, 6], advanced: [3, 5] },
  volume: { beginner: [8, 12], intermediate: [6, 10], advanced: [6, 10] },
  moderate: { beginner: [8, 12], intermediate: [8, 12], advanced: [6, 10] },
  light: { beginner: [10, 15], intermediate: [10, 15], advanced: [10, 20] },
  core: { beginner: [10, 15], intermediate: [12, 20], advanced: [12, 20] },
};

const SETS_BY_ROLE: Record<PrescriptionRole, Record<PrescriptionLevel, number>> = {
  main: { beginner: 3, intermediate: 3, advanced: 4 },
  secondary: { beginner: 3, intermediate: 3, advanced: 3 },
  accessory: { beginner: 2, intermediate: 3, advanced: 3 },
  core: { beginner: 2, intermediate: 2, advanced: 3 },
};

/** Отдых: после тяжёлой базы дольше — короткий отдых мешает и силе, и росту мышц. */
export const REST_BY_ZONE: Record<RepZone, number> = { heavy: 180, volume: 150, moderate: 120, light: 75, core: 60 };

export const REP_ZONE_RU: Record<RepZone, string> = {
  heavy: 'тяжёлый день', volume: 'объёмный день', moderate: 'многосуставное', light: 'изоляция', core: 'кор',
};

export function repRange(zone: RepZone, level: PrescriptionLevel = 'intermediate'): [number, number] {
  return REP_ZONES[zone][level] ?? REP_ZONES[zone].intermediate;
}

/** Целевые повторы (под них считается вес, их подставляем в тренировку) — середина диапазона. */
export function targetReps([lo, hi]: [number, number]): number {
  return Math.round((lo + hi) / 2);
}

export function setsForRole(role: PrescriptionRole, level: PrescriptionLevel = 'intermediate'): number {
  return SETS_BY_ROLE[role][level] ?? SETS_BY_ROLE[role].intermediate;
}

export function zoneOf(role: PrescriptionRole, heavyDay: boolean): RepZone {
  if (role === 'main') return heavyDay ? 'heavy' : 'volume';
  if (role === 'secondary') return 'moderate';
  if (role === 'accessory') return 'light';
  return 'core';
}

/**
 * Целевое RPE подхода. `weekRpe` — RPE основной работы на этой неделе блока
 * (запас 3 → 2 → 1 повтор). Изоляцию ведём на полповтора ближе к отказу: там это
 * безопасно и даёт стимул. Тяжёлые подходы базы — с запасом не меньше 1–1,5.
 */
export function rpeFor(role: PrescriptionRole, zone: RepZone, weekRpe: number, deload: boolean, level: PrescriptionLevel = 'intermediate'): number | null {
  if (role === 'core') return null;
  if (deload) return 6;
  if (role === 'accessory') return Math.min(9.5, weekRpe + 0.5);
  if (zone === 'heavy') return Math.min(weekRpe, level === 'advanced' ? 9 : 8.5);
  return weekRpe;
}

/**
 * Какие основные движения на этой неделе «тяжёлые», какие «объёмные» —
 * дневная волнообразная периодизация. Движение, которое стоит в неделе дважды,
 * чередуется (тяжело → объёмно); стоящее один раз — по очереди внутри дня и
 * между днями, чтобы в одной тренировке не было двух тяжёлых баз подряд.
 * Во втором, четвёртом… блоке волна переворачивается — меньше монотонности.
 */
export function heavyDayMap(days: { exercises: { exerciseId: string; role: string }[] }[], block = 0): Map<string, boolean> {
  const total = new Map<string, number>();
  for (const d of days) for (const e of d.exercises) if (e.role === 'main') total.set(e.exerciseId, (total.get(e.exerciseId) ?? 0) + 1);
  const seen = new Map<string, number>();
  const out = new Map<string, boolean>();
  days.forEach((d, di) => {
    let mainIdx = 0;
    d.exercises.forEach((e, ei) => {
      if (e.role !== 'main') return;
      const n = seen.get(e.exerciseId) ?? 0;
      seen.set(e.exerciseId, n + 1);
      const base = (total.get(e.exerciseId) ?? 1) > 1 ? n % 2 === 0 : (di + mainIdx) % 2 === 0;
      out.set(`${di}:${ei}`, block % 2 === 1 ? !base : base);
      mainIdx += 1;
    });
  });
  return out;
}

/* ------------------------------ недельный объём ------------------------------ */

export interface MuscleInfo {
  primary: string[];
  secondary: string[];
}

/** Мышцы, на которые считаем объём. Широчайшие и «спина» — одна группа. */
const MAJOR = ['chest', 'back', 'quads', 'hamstrings', 'glutes', 'side_delts'] as const;
const MINOR = ['biceps', 'triceps', 'calves', 'rear_delts'] as const;

export const MUSCLE_RU: Record<string, string> = {
  chest: 'грудь', back: 'спина', quads: 'квадрицепс', hamstrings: 'бицепс бедра', glutes: 'ягодицы',
  side_delts: 'средняя дельта', biceps: 'бицепс', triceps: 'трицепс', calves: 'икры', rear_delts: 'задняя дельта',
};

/**
 * Норма тяжёлых подходов в неделю. Новичку хватает меньшего: он растёт почти
 * от любой нагрузки, а лишний объём только мешает учить технику и восстанавливаться.
 */
export const VOLUME_TARGETS: Record<PrescriptionLevel, { major: [number, number]; minor: [number, number] }> = {
  beginner: { major: [8, 12], minor: [4, 8] },
  intermediate: { major: [10, 16], minor: [6, 12] },
  advanced: { major: [12, 20], minor: [8, 14] },
};

function norm(slug: string): string {
  return slug === 'lats' ? 'back' : slug;
}

type Day = { title?: string; exercises: { exerciseId: string; role: PrescriptionRole | string; sets: number }[] };

/** Тяжёлые подходы в неделю по мышцам: основная мышца — целый подход, вспомогательная — половина. */
export function weeklyMuscleSets(days: Day[], musclesOf: (id: string) => MuscleInfo | null): Map<string, number> {
  const vol = new Map<string, number>();
  for (const d of days) {
    for (const e of d.exercises) {
      if (e.role === 'core') continue;
      const m = musclesOf(e.exerciseId);
      if (!m) continue;
      const prim = new Set(m.primary.map(norm));
      for (const s of prim) vol.set(s, (vol.get(s) ?? 0) + e.sets);
      for (const s of new Set(m.secondary.map(norm))) if (!prim.has(s)) vol.set(s, (vol.get(s) ?? 0) + e.sets * 0.5);
    }
  }
  return vol;
}

/** В сколько дней недели мышца работает основной. */
export function muscleFrequency(days: Day[], musclesOf: (id: string) => MuscleInfo | null): Map<string, number> {
  const freq = new Map<string, number>();
  for (const d of days) {
    const hit = new Set<string>();
    for (const e of d.exercises) for (const s of musclesOf(e.exerciseId)?.primary ?? []) hit.add(norm(s));
    for (const s of hit) freq.set(s, (freq.get(s) ?? 0) + 1);
  }
  return freq;
}

/** Сколько рабочих подходов влезает в тренировку: ~3 минуты на подход с отдыхом. */
export function sessionSetBudget(minutes: number): number {
  return clamp(Math.round(minutes / 3) + 1, 8, 40);
}

/** Акценты мастера («Грудь», «Ягодицы»…) → мышцы, которым добавить объёма. */
const FOCUS_TO_MUSCLES: Array<[RegExp, string[]]> = [
  [/груд/i, ['chest']],
  [/спин|широч/i, ['back']],
  [/ягод/i, ['glutes']],
  [/ног|квадр|бедр/i, ['quads', 'hamstrings', 'glutes']],
  [/плеч|дельт/i, ['side_delts', 'rear_delts']],
  [/рук/i, ['biceps', 'triceps']],
  [/бицепс(?! бедра)/i, ['biceps']],
  [/трицепс/i, ['triceps']],
  [/икр/i, ['calves']],
];
export function emphasisMuscles(focus: string[]): string[] {
  const out = new Set<string>();
  for (const f of focus) for (const [re, ms] of FOCUS_TO_MUSCLES) if (re.test(f)) ms.forEach((m) => out.add(m));
  return [...out];
}

/**
 * Выравнивает недельный объём: добирает подходы мышцам ниже нормы и снимает
 * лишнее там, где выше (сначала за счёт изоляции), не выходя за время тренировки;
 * база — не больше 4 подходов, изоляция — не больше 5. Упражнения не добавляет и не убирает —
 * только подходы, чтобы не ломать задуманную тренером или моделью раскладку.
 * Возвращает пояснения к тому, что исправить не получилось.
 */
export function balanceWeeklyVolume<D extends Day>(days: D[], opts: {
  level?: PrescriptionLevel;
  minutes: number;
  musclesOf: (id: string) => MuscleInfo | null;
  emphasis?: string[];
}): { days: D[]; notes: string[] } {
  const level = opts.level ?? 'intermediate';
  const t = VOLUME_TARGETS[level];
  const emph = new Set(opts.emphasis ?? []);
  const target = (m: string): [number, number] => {
    const [lo, hi] = (MAJOR as readonly string[]).includes(m) ? t.major : t.minor;
    return emph.has(m) ? [lo + 3, hi + 4] : [lo, hi];
  };
  const out = days.map((d) => ({ ...d, exercises: d.exercises.map((e) => ({ ...e })) })) as D[];
  const budget = sessionSetBudget(opts.minutes);
  const daySets = (d: Day) => d.exercises.reduce((n, e) => n + e.sets, 0);
  const primaryOf = (id: string) => (opts.musclesOf(id)?.primary ?? []).map(norm);
  const tracked = [...MAJOR, ...MINOR] as string[];
  const stuck = new Set<string>();

  // добираем: мышца с наибольшим недобором, +1 подход упражнению, где она основная
  for (let guard = 0; guard < 80; guard++) {
    const vol = weeklyMuscleSets(out, opts.musclesOf);
    const need = tracked
      .filter((m) => !stuck.has(m) && (vol.get(m) ?? 0) < target(m)[0])
      .sort((a, b) => (target(b)[0] - (vol.get(b) ?? 0)) - (target(a)[0] - (vol.get(a) ?? 0)))[0];
    if (!need) break;
    let best: { e: Day['exercises'][number]; score: number } | null = null;
    for (const d of out) {
      if (daySets(d) >= budget) continue;
      for (const e of d.exercises) {
        // потолок по роли: тяжёлую базу не раздуваем — лишние подходы там бьют по
        // восстановлению сильнее всего; объём добирает изоляция
        const cap = e.role === 'main' ? 4 : e.role === 'secondary' ? 4 : 5;
        if (e.role === 'core' || e.sets >= cap || !primaryOf(e.exerciseId).includes(need)) continue;
        // изоляции — в первую очередь: она добавляет объём, почти не утомляя остальное
        const score = e.sets + (e.role === 'accessory' ? 0 : e.role === 'secondary' ? 0.5 : 1.5);
        if (!best || score < best.score) best = { e, score };
      }
    }
    if (!best) { stuck.add(need); continue; }
    best.e.sets += 1;
  }

  // снимаем лишнее: сначала изоляцию, не ниже двух подходов
  for (let guard = 0; guard < 80; guard++) {
    const vol = weeklyMuscleSets(out, opts.musclesOf);
    const over = tracked.find((m) => (vol.get(m) ?? 0) > target(m)[1]);
    if (!over) break;
    let cut: Day['exercises'][number] | null = null;
    for (const d of out) {
      for (const e of d.exercises) {
        if (e.sets <= 2 || e.role === 'main' || !primaryOf(e.exerciseId).includes(over)) continue;
        if (!cut || (e.role === 'accessory' && cut.role !== 'accessory') || e.sets > cut.sets) cut = e;
      }
    }
    if (!cut) break;
    cut.sets -= 1;
  }

  const notes: string[] = [];
  const vol = weeklyMuscleSets(out, opts.musclesOf);
  const freq = muscleFrequency(out, opts.musclesOf);
  for (const m of MAJOR) {
    const v = vol.get(m) ?? 0;
    const [lo] = target(m);
    if (v < lo - 1) notes.push(`Мало подходов на «${MUSCLE_RU[m] ?? m}»: ${Math.round(v)} в неделю при норме от ${lo} — добавьте упражнение.`);
    else if (days.length >= 3 && (freq.get(m) ?? 0) < 2 && v > 0) {
      const ru = MUSCLE_RU[m] ?? m;
      notes.push(`${ru[0]!.toUpperCase()}${ru.slice(1)} тренируется раз в неделю — лучше дважды: объём распределится.`);
    }
  }
  return { days: out, notes: notes.slice(0, 3) };
}

/* ------------------------------ разовая тренировка ------------------------------ */

export type DayIntensity = 'light' | 'medium' | 'heavy';

/** Многосуставное ли упражнение: тип движения, а для неразмеченных — сколько мышц работает. */
export function isCompoundMovement(ex: { movementType?: string | null; primaryMuscles?: string[]; secondaryMuscles?: string[] }): boolean {
  const t = ex.movementType ?? '';
  if (t === 'isolation' || t === 'core') return false;
  if (['push', 'pull', 'squat', 'hinge', 'lunge', 'carry'].includes(t)) return true;
  return (ex.primaryMuscles?.length ?? 0) + (ex.secondaryMuscles?.length ?? 0) >= 3;
}

/**
 * Дозировка упражнения разовой тренировки. Интенсивность — не «цель», а поправка
 * на самочувствие и восстановление: в тяжёлый день база идёт 4–6 повторов,
 * в лёгкий — дальше от отказа и на подход меньше.
 */
export function workoutPrescription(opts: {
  compound: boolean;
  core?: boolean;
  intensity?: DayIntensity;
  level?: PrescriptionLevel;
  /** Тяжёлые 4–6 — только первым одному-двум крупным базовым движениям тяжёлого дня. */
  heavySlot?: boolean;
}): { sets: number; repsMin: number; repsMax: number; rpe: number | null; restSeconds: number } {
  const intensity = opts.intensity ?? 'medium';
  const level = opts.level ?? 'intermediate';
  const zone: RepZone = opts.core ? 'core' : opts.compound ? (intensity === 'heavy' && opts.heavySlot ? 'heavy' : 'volume') : 'light';
  const [repsMin, repsMax] = repRange(zone, level);
  const weekRpe = intensity === 'light' ? 7 : intensity === 'heavy' ? 8.5 : 8;
  const role: PrescriptionRole = opts.core ? 'core' : opts.compound ? 'main' : 'accessory';
  const sets = Math.max(2, setsForRole(role === 'main' ? 'secondary' : role, level) - (intensity === 'light' ? 1 : 0));
  return { sets, repsMin, repsMax, rpe: rpeFor(role, zone, weekRpe, false, level), restSeconds: REST_BY_ZONE[zone] };
}

/** Схема по умолчанию для упражнения, добавленного вручную: 3 рабочих подхода по ~10. */
export const DEFAULT_SET_SCHEME = { sets: 3, reps: 10 } as const;
