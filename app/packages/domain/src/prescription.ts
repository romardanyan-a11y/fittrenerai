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
  // у опытных тоже 10–15: «10–20» в блоке накопления превращалось в «12–22» — по такому
  // диапазону вес почти никогда не прибавишь
  light: { beginner: [10, 15], intermediate: [10, 15], advanced: [10, 15] },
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

/** Потолок отдыха для тренировки до 45 минут: иначе 3 упражнения съедали всё время. */
const SHORT_SESSION_REST: Record<RepZone, number> = { heavy: 150, volume: 120, moderate: 90, light: 60, core: 45 };

/**
 * Отдых между подходами — по зоне, снаряду и длине тренировки.
 * Singer 2024 (мета-анализ, 9 работ): отдых дольше 60 с даёт небольшой плюс к росту мышц,
 * дольше 90 с разницы уже не видно. Три минуты нужны тяжёлой штанге — ради силы
 * (Schoenfeld 2016: 3 мин против 1 мин у тренированных). Гантели, гири и своё тело —
 * не дольше 2 минут: раньше выпады с гантелями по 5 кг дома шли с отдыхом 3 минуты, и в
 * 45 минут влезало три упражнения. Тренировка до 45 минут — отдых короче по всем зонам.
 * docs/PROGRAM_SCIENCE.md.
 */
export function restSecondsFor(zone: RepZone, opts: { barbell: boolean; minutes?: number | null }): number {
  let r = REST_BY_ZONE[zone];
  if (!opts.barbell && (zone === 'heavy' || zone === 'volume')) r = Math.min(r, 120);
  if (opts.minutes != null && opts.minutes <= 45) r = Math.min(r, SHORT_SESSION_REST[zone]);
  return r;
}

export const REP_ZONE_RU: Record<RepZone, string> = {
  heavy: 'тяжёлый день', volume: 'объёмный день', moderate: 'многосуставное', light: 'изоляция', core: 'кор',
};

export function repRange(zone: RepZone, level: PrescriptionLevel = 'intermediate'): [number, number] {
  return REP_ZONES[zone][level] ?? REP_ZONES[zone].intermediate;
}

/** Диапазоны, которыми пишут программы тренеры: после сдвигов блока приводим к ближайшему. */
const NICE_RANGES: Array<[number, number]> = [[3, 5], [4, 6], [5, 8], [6, 8], [6, 10], [8, 10], [8, 12], [10, 12], [10, 15], [12, 15], [15, 20]];

/**
 * Ближайший «человеческий» диапазон повторов: «12–17» → «12–15», «5–9» → «5–8».
 * prefer — куда склоняться при равенстве: вверх (накопление) или вниз (реализация).
 */
export function niceRange(lo: number, hi: number, prefer: 'up' | 'down' = 'up'): [number, number] {
  const mid = (lo + hi) / 2;
  const width = hi - lo;
  let best: [number, number] = NICE_RANGES[0]!;
  let score = Infinity;
  for (const r of NICE_RANGES) {
    const s = Math.abs((r[0] + r[1]) / 2 - mid) + Math.abs(r[1] - r[0] - width) * 0.5 + (prefer === 'up' ? -r[0] : r[0]) * 1e-3;
    if (s < score) { score = s; best = r; }
  }
  return [best[0], best[1]];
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
/** Мышцы, по которым считаем и показываем недельный объём: крупные, затем мелкие. */
export const TRACKED_MUSCLES: readonly string[] = [...MAJOR, ...MINOR];

export const MUSCLE_RU: Record<string, string> = {
  chest: 'грудь', back: 'спина', quads: 'квадрицепс', hamstrings: 'бицепс бедра', glutes: 'ягодицы',
  side_delts: 'средняя дельта', biceps: 'бицепс', triceps: 'трицепс', calves: 'икры', rear_delts: 'задняя дельта',
  front_delts: 'передняя дельта',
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

/** Широчайшие — это спина, отводящие бедро — средняя ягодичная, то есть ягодицы. */
/** Широчайшие считаем спиной, отводящие — ягодицами (так их и показываем). */
export function normMuscle(slug: string): string {
  return norm(slug);
}
function norm(slug: string): string {
  return slug === 'lats' ? 'back' : slug === 'abductors' ? 'glutes' : slug;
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

/**
 * Объём при акценте. Если тренер выбрал «Ягодицы», недельный объём идёт туда, а
 * остальным мышцам — поддерживающий: форму держат 3–10 подходов в неделю, и это
 * освобождает время и силы на главное. Раньше нормы были одни на все мышцы, и
 * девушке с целью «ноги и ягодицы» код сам добирал жим лёжа и по 6 подходов махов.
 */
export const FOCUS_SETS: Record<PrescriptionLevel, { major: [number, number]; minor: [number, number] }> = {
  beginner: { major: [10, 16], minor: [8, 12] },
  intermediate: { major: [14, 20], minor: [10, 16] },
  advanced: { major: [16, 24], minor: [12, 18] },
};
// поддержка — около трети «растущего» объёма: форму держат и 3–4 тяжёлых подхода в неделю
export const MAINTENANCE_SETS: Record<PrescriptionLevel, [number, number]> = {
  beginner: [3, 8],
  intermediate: [4, 10],
  advanced: [6, 12],
};

const MAINTAIN = new Set(['chest', 'back', 'quads', 'hamstrings', 'glutes']);

/** Норма подходов в неделю для мышцы: без акцента — обычная, с акцентом — фокус или поддержка. */
export function muscleTarget(m: string, level: PrescriptionLevel, emphasis: ReadonlySet<string>): [number, number] {
  const major = (MAJOR as readonly string[]).includes(m);
  if (emphasis.size === 0) return major ? VOLUME_TARGETS[level].major : VOLUME_TARGETS[level].minor;
  if (emphasis.has(m)) return major ? FOCUS_SETS[level].major : FOCUS_SETS[level].minor;
  // вне акцента минимум держим только крупным (грудь, спина, ноги); дельтам и рукам
  // хватает работы в жимах и тягах — их не добираем, только не даём разрастись
  return MAINTAIN.has(m) ? MAINTENANCE_SETS[level] : [0, MAINTENANCE_SETS[level][1]];
}

/** Мышцы, которые считаем «низом» и «верхом» — для уклона программы. */
const LOWER_MUSCLES = new Set(['glutes', 'quads', 'hamstrings', 'calves', 'adductors', 'abductors']);
const UPPER_MUSCLES = new Set(['chest', 'back', 'lats', 'side_delts', 'rear_delts', 'front_delts', 'biceps', 'triceps', 'traps']);
export type ProgramBias = 'lower' | 'upper' | 'balanced';
/**
 * Уклон программы по акценту: всё в акценте — ноги и ягодицы → «низ», всё —
 * верх тела → «верх», иначе или без акцента — ровно. От уклона зависит раскладка дней.
 */
export function programBias(emphasis: readonly string[]): ProgramBias {
  if (!emphasis.length) return 'balanced';
  if (emphasis.every((m) => LOWER_MUSCLES.has(m))) return 'lower';
  if (emphasis.every((m) => UPPER_MUSCLES.has(m))) return 'upper';
  return 'balanced';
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
  /**
   * Упражнение-изоляция на мышцу, которой не хватает объёма, — если подходами уже не
   * добрать (у всех её упражнений по 4). null — подходящего нет. Без функции — как раньше,
   * только пояснение «добавьте упражнение».
   */
  addFor?: (muscle: string, dayExerciseIds: ReadonlySet<string>) => string | null;
  /** сколько упражнений в дне можно иметь (exercisesForMinutes); добавленное — сверх шаблона на одно */
  maxExercises?: number;
}): { days: D[]; notes: string[] } {
  const level = opts.level ?? 'intermediate';
  const emph = new Set(opts.emphasis ?? []);
  const target = (m: string): [number, number] => muscleTarget(m, level, emph);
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
        // восстановлению сильнее всего; объём добирает изоляция, но не больше 4 подходов
        // на упражнение: шестой подход махов уже не даёт роста, только время
        const cap = 4;
        if (e.role === 'core' || e.sets >= cap || !primaryOf(e.exerciseId).includes(need)) continue;
        // изоляции — в первую очередь: она добавляет объём, почти не утомляя остальное
        const score = e.sets + (e.role === 'accessory' ? 0 : e.role === 'secondary' ? 0.5 : 1.5);
        if (!best || score < best.score) best = { e, score };
      }
    }
    if (!best) {
      // подходами не добрать — добавить изоляцию в день, где мышца уже работает и есть
      // время (Schoenfeld 2017: от 10 подходов в неделю на мышцу рост заметно больше).
      // Раньше генератор писал тренеру «добавьте упражнение» вместо того, чтобы добавить
      const add = opts.addFor ? (() => {
        const cands = out
          .filter((d) => daySets(d) + 3 <= budget && d.exercises.length < (opts.maxExercises ?? 6) + 1)
          .filter((d) => d.exercises.some((e) => e.role !== 'core' && (opts.musclesOf(e.exerciseId)?.primary ?? []).map(norm).includes(need)))
          .sort((a, b) => daySets(a) - daySets(b));
        for (const d of cands) {
          const id = opts.addFor!(need, new Set(d.exercises.map((e) => e.exerciseId)));
          if (id) return { d, id };
        }
        return null;
      })() : null;
      if (!add) { stuck.add(need); continue; }
      const coreAt = add.d.exercises.findIndex((e) => e.role === 'core');
      const ex = { exerciseId: add.id, role: 'accessory', sets: 3, reps: targetReps(repRange('light', level)), altExerciseId: null } as unknown as D['exercises'][number];
      add.d.exercises.splice(coreAt < 0 ? add.d.exercises.length : coreAt, 0, ex);
      continue;
    }
    best.e.sets += 1;
  }

  // снимаем лишнее: сначала изоляцию, не ниже двух подходов. Мышцу, у которой снимать
  // уже нечего, пропускаем дальше — раньше на ней цикл обрывался и до остальных не доходил
  const done = new Set<string>();
  for (let guard = 0; guard < 120; guard++) {
    const vol = weeklyMuscleSets(out, opts.musclesOf);
    const over = tracked.find((m) => !done.has(m) && (vol.get(m) ?? 0) > target(m)[1]);
    if (!over) break;
    let cut: Day['exercises'][number] | null = null;
    for (const d of out) {
      for (const e of d.exercises) {
        if (e.sets <= 2 || e.role === 'main' || !primaryOf(e.exerciseId).includes(over)) continue;
        if (!cut || (e.role === 'accessory' && cut.role !== 'accessory') || e.sets > cut.sets) cut = e;
      }
    }
    if (!cut) { done.add(over); continue; }
    cut.sets -= 1;
  }

  const notes: string[] = [];
  const vol = weeklyMuscleSets(out, opts.musclesOf);
  const freq = muscleFrequency(out, opts.musclesOf);
  // с акцентом сначала говорим о фокусных мышцах — остальным хватает поддержки
  const order = emph.size ? [...[...emph].filter((m) => tracked.includes(m)), ...MAJOR.filter((m) => !emph.has(m))] : [...MAJOR];
  for (const m of order) {
    const v = vol.get(m) ?? 0;
    const [lo] = target(m);
    if (v < lo - 1) notes.push(`Мало подходов на «${MUSCLE_RU[m] ?? m}»: ${Math.round(v)} в неделю при норме от ${lo} — добавьте упражнение.`);
    else if (days.length >= 3 && (freq.get(m) ?? 0) < 2 && v > 0 && (emph.size === 0 || emph.has(m))) {
      const ru = MUSCLE_RU[m] ?? m;
      notes.push(`${ru[0]!.toUpperCase()}${ru.slice(1)} тренируется раз в неделю — лучше дважды: объём распределится.`);
    }
  }
  return { days: out, notes: notes.slice(0, 3) };
}

/* --------------------------- название и метки дня --------------------------- */

/** Мышцы для подписей: дельты — «плечи», пресс и косые — кор (в названия не идут). */
function labelMuscle(slug: string): string | null {
  const n = norm(slug);
  if (n === 'front_delts' || n === 'side_delts' || n === 'rear_delts') return 'shoulders';
  if (n === 'abs' || n === 'obliques' || n === 'lower_back' || n === 'traps' || n === 'forearms' || n === 'neck') return null;
  return n;
}
const LABEL_RU: Record<string, { title: string; chip: string; acc: string }> = {
  glutes: { title: 'Ягодицы', chip: 'ягодицы', acc: 'ягодицы' },
  quads: { title: 'Квадрицепс', chip: 'квадрицепс', acc: 'квадрицепс' },
  hamstrings: { title: 'Задняя поверхность бедра', chip: 'бицепс бедра', acc: 'заднюю поверхность бедра' },
  calves: { title: 'Икры', chip: 'икры', acc: 'икры' },
  adductors: { title: 'Приводящие', chip: 'приводящие', acc: 'приводящие' },
  chest: { title: 'Грудь', chip: 'грудь', acc: 'грудь' },
  back: { title: 'Спина', chip: 'спина', acc: 'спину' },
  shoulders: { title: 'Плечи', chip: 'плечи', acc: 'плечи' },
  biceps: { title: 'Бицепс', chip: 'бицепс', acc: 'бицепс' },
  triceps: { title: 'Трицепс', chip: 'трицепс', acc: 'трицепс' },
};
const LOWER_LABELS = new Set(['glutes', 'quads', 'hamstrings', 'calves', 'adductors']);

/**
 * Название и метки дня — по тому, что в нём на самом деле: доля подходов на мышцу
 * (основная — целый подход, вспомогательная — половина). Модель называла дни
 * «Всё тело А» дважды за неделю и «Объём и растяжение» без единой растяжки, а метки
 * «Ноги · Ягодицы» стояли и под днём, где почти весь объём — жимы и тяги.
 */
export function describeDays(
  days: Array<{ exercises: Array<{ exerciseId: string; role?: string; sets: number }> }>,
  musclesOf: (id: string) => MuscleInfo | null,
): Array<{ title: string; focus: string[] }> {
  const out = days.map((d) => {
    const w = new Map<string, number>();
    // при равенстве выше та мышца, что работает основной: бицепс в тягах — помощник
    const mainW = new Map<string, number>();
    for (const e of d.exercises) {
      if (e.role === 'core') continue;
      const m = musclesOf(e.exerciseId);
      if (!m) continue;
      const prim = new Set(m.primary.map(labelMuscle).filter((x): x is string => !!x));
      for (const x of prim) { w.set(x, (w.get(x) ?? 0) + e.sets); mainW.set(x, (mainW.get(x) ?? 0) + e.sets); }
      for (const x of new Set(m.secondary.map(labelMuscle).filter((y): y is string => !!y))) if (!prim.has(x)) w.set(x, (w.get(x) ?? 0) + e.sets * 0.5);
    }
    // в названии — мышцы с прямой работой; помощники (бицепс в тягах) — только при равенстве
    const top = [...mainW.entries()].filter(([k]) => LABEL_RU[k]).sort((a, b) => b[1] - a[1] || (w.get(b[0]) ?? 0) - (w.get(a[0]) ?? 0));
    const total = top.reduce((t, [, v]) => t + v, 0);
    if (!total) return { title: 'Кор и мобильность', focus: ['кор'] };
    const lower = top.filter(([k]) => LOWER_LABELS.has(k));
    const upper = top.filter(([k]) => !LOWER_LABELS.has(k));
    const share = lower.reduce((t, [, v]) => t + v, 0) / total;
    const two = (list: Array<[string, number]>) => {
      const [a, b] = list;
      // вторая мышца — в названии, только если её заметно (≥ 40 % от первой)
      return b && b[1] >= a![1] * 0.4 ? `${LABEL_RU[a![0]]!.title} и ${LABEL_RU[b[0]]!.title.toLowerCase()}` : LABEL_RU[a![0]]!.title;
    };
    const title = share >= 0.7 ? two(lower)
      : share <= 0.3 ? `Верх: ${two(upper).toLowerCase()}`
      : `Всё тело: акцент на ${LABEL_RU[top[0]![0]]!.acc}`;
    return { title, focus: top.slice(0, 3).map(([k]) => LABEL_RU[k]!.chip) };
  });
  // одинаковые названия — с буквой: «Верх: спина и грудь (А)», «(Б)»
  const count = new Map<string, number>();
  for (const d of out) count.set(d.title, (count.get(d.title) ?? 0) + 1);
  const seen = new Map<string, number>();
  const LETTERS = 'АБВГДЕ';
  return out.map((d) => {
    if ((count.get(d.title) ?? 0) < 2) return d;
    const i = seen.get(d.title) ?? 0;
    seen.set(d.title, i + 1);
    return { ...d, title: `${d.title} (${LETTERS[i] ?? i + 1})` };
  });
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

/**
 * Изоляция на мышцу из доступных упражнений: одна главная мышца, мало помощников —
 * сначала ядро каталога и популярное. Для balanceWeeklyVolume.addFor.
 */
export function pickIsolationFor<C extends { id: string; primaryMuscles: readonly string[]; secondaryMuscles?: readonly string[]; movementType?: string | null; core?: boolean; popular?: number | null }>(
  candidates: readonly C[],
  muscle: string,
  exclude: ReadonlySet<string>,
): string | null {
  const fit = candidates.filter((c) => !exclude.has(c.id) && c.primaryMuscles.length === 1 && norm(c.primaryMuscles[0]!) === muscle && (c.secondaryMuscles?.length ?? 0) <= 2 && c.movementType !== 'core');
  fit.sort((a, b) => Number(b.movementType === 'isolation') - Number(a.movementType === 'isolation') || Number(b.core ?? false) - Number(a.core ?? false) || (a.popular ?? 999) - (b.popular ?? 999));
  return fit[0]?.id ?? null;
}
