import type { MuscleSlug } from '../enums.js';

/** Доля нагрузки на мышцу для одного упражнения: сумма всегда = 1. */
export type MuscleSplit = Partial<Record<MuscleSlug, number>>;

interface Pattern {
  key: string;
  /** ищем по английскому названию (ExerciseDB/куратор) — оно стабильнее RU-перевода */
  include: RegExp;
  exclude?: RegExp;
  split: MuscleSplit;
}

/**
 * Жим лёжа нагружает не только грудь — ещё трицепс и переднюю дельту, просто
 * меньше. Раньше вся нагрузка упражнения делилась поровну между «первичными»
 * мышцами, здесь — по типовым для силового тренинга пропорциям (округлено до
 * привычных цифр, не биомеханическое измерение). Порядок важен: более узкие
 * шаблоны (жим над головой, отжимания на брусьях) идут раньше общих (жим,
 * тяга), чтобы не быть перехваченными ими.
 */
const PATTERNS: Pattern[] = [
  // --- грудь / плечи / трицепс ---
  {
    key: 'overhead_press',
    include: /shoulder press|overhead press|military press|push press|arnold press/i,
    split: { front_delts: 0.55, triceps: 0.3, chest: 0.15 },
  },
  {
    key: 'dip',
    include: /\bdip\b|dips\b/i,
    exclude: /calf|ankle/i,
    split: { chest: 0.45, triceps: 0.4, front_delts: 0.15 },
  },
  {
    key: 'horizontal_press',
    include: /bench press|chest press|push[- ]?up|push-?up/i,
    split: { chest: 0.6, triceps: 0.25, front_delts: 0.15 },
  },
  {
    key: 'chest_fly',
    include: /\bfly\b|flye\b|pec deck/i,
    exclude: /reverse fly|rear delt/i,
    split: { chest: 0.8, front_delts: 0.2 },
  },
  {
    key: 'pullover',
    include: /pullover/i,
    split: { lats: 0.55, chest: 0.3, triceps: 0.15 },
  },
  {
    key: 'triceps_extension',
    include: /triceps extension|skull crusher|triceps pushdown|triceps push-down|triceps kickback|overhead extension|jm press|close.grip bench/i,
    split: { triceps: 0.9, front_delts: 0.1 },
  },
  {
    key: 'lateral_raise',
    include: /lateral raise|side raise/i,
    exclude: /rear/i,
    split: { side_delts: 0.8, traps: 0.2 },
  },
  {
    key: 'front_raise',
    include: /front raise/i,
    split: { front_delts: 0.8, side_delts: 0.2 },
  },
  {
    key: 'rear_delt',
    include: /rear delt|reverse fly|reverse flye|face pull|rear lateral/i,
    split: { rear_delts: 0.7, traps: 0.2, side_delts: 0.1 },
  },

  // --- спина ---
  {
    key: 'vertical_pull',
    include: /pulldown|pull-up|pullup|pull up|chin-up|chinup|chin up/i,
    split: { lats: 0.55, biceps: 0.25, rear_delts: 0.12, traps: 0.08 },
  },
  {
    key: 'horizontal_pull',
    include: /\brow\b|rowing/i,
    split: { lats: 0.4, traps: 0.3, biceps: 0.2, rear_delts: 0.1 },
  },
  {
    key: 'shrug',
    include: /shrug/i,
    split: { traps: 0.95, forearms: 0.05 },
  },

  // --- руки (изоляция) ---
  {
    key: 'leg_curl',
    include: /leg curl|hamstring curl|nordic/i,
    split: { hamstrings: 0.9, calves: 0.1 },
  },
  {
    key: 'biceps_curl',
    include: /\bcurl\b/i,
    exclude: /leg curl|hamstring curl|calf|nordic/i,
    split: { biceps: 0.85, forearms: 0.15 },
  },

  // --- низ тела ---
  {
    key: 'romanian_deadlift',
    include: /romanian deadlift|stiff.leg deadlift|good morning|straight.leg deadlift/i,
    split: { hamstrings: 0.5, glutes: 0.35, lower_back: 0.15 },
  },
  {
    key: 'deadlift',
    include: /deadlift/i,
    split: { hamstrings: 0.35, glutes: 0.3, lower_back: 0.25, traps: 0.1 },
  },
  {
    key: 'hip_thrust',
    include: /hip thrust|glute bridge/i,
    split: { glutes: 0.7, hamstrings: 0.25, quads: 0.05 },
  },
  {
    key: 'bulgarian_split_squat',
    include: /split squat|bulgarian/i,
    split: { quads: 0.5, glutes: 0.35, hamstrings: 0.15 },
  },
  {
    key: 'lunge',
    include: /lunge/i,
    split: { quads: 0.45, glutes: 0.4, hamstrings: 0.15 },
  },
  {
    key: 'squat',
    include: /squat/i,
    exclude: /jump|split|bulgarian|sissy/i,
    split: { quads: 0.55, glutes: 0.3, hamstrings: 0.15 },
  },
  {
    key: 'leg_press',
    include: /leg press/i,
    split: { quads: 0.6, glutes: 0.3, hamstrings: 0.1 },
  },
  {
    key: 'calf_raise',
    include: /calf raise/i,
    split: { calves: 0.95, hamstrings: 0.05 },
  },
  {
    key: 'adductor',
    include: /adductor/i,
    split: { adductors: 0.9, glutes: 0.1 },
  },
  {
    key: 'abductor',
    include: /abductor/i,
    split: { abductors: 0.9, glutes: 0.1 },
  },

  // --- кор ---
  {
    key: 'oblique_twist',
    include: /russian twist|oblique|side bend|woodchop/i,
    split: { obliques: 0.8, abs: 0.2 },
  },
  {
    key: 'core',
    include: /crunch|sit-?up|\bplank\b|leg raise|ab wheel|hollow hold/i,
    split: { abs: 0.75, obliques: 0.25 },
  },
];

/** Первичные .70 (поровну), вторичные .30 (поровну) — когда шаблон не подошёл. */
function fallbackSplit(primary: string[], secondary: string[]): Record<string, number> {
  const raw: Record<string, number> = {};
  if (primary.length > 0) {
    const each = 0.7 / primary.length;
    for (const m of primary) raw[m] = (raw[m] ?? 0) + each;
  }
  if (secondary.length > 0) {
    const each = 0.3 / secondary.length;
    for (const m of secondary) raw[m] = (raw[m] ?? 0) + each;
  }
  return raw;
}

/** Гарантирует сумму = 1 математически, а не только «на глаз» в таблице выше. */
function normalize(raw: Record<string, number>): MuscleSplit {
  const sum = Object.values(raw).reduce((a, b) => a + b, 0);
  if (sum <= 0) return {};
  const out: MuscleSplit = {};
  for (const [slug, v] of Object.entries(raw)) {
    out[slug as MuscleSlug] = Math.round((v / sum) * 1000) / 1000;
  }
  return out;
}

/**
 * Взвешенная разбивка нагрузки упражнения по мышцам. Ищет по паттерну движения
 * в английском названии; не нашла — делит между первичными/вторичными мышцами
 * из каталога (.70/.30). Пустой список мышц → пустой результат (кардио и т.п.).
 */
export function resolveMuscleSplit(nameEn: string, primary: string[], secondary: string[]): MuscleSplit {
  const pattern = PATTERNS.find((p) => p.include.test(nameEn) && !(p.exclude?.test(nameEn)));
  const raw = pattern ? { ...pattern.split } as Record<string, number> : fallbackSplit(primary, secondary);
  return normalize(raw);
}

/** Для отчётов/скриптов: был ли найден именной паттерн или сработал фолбэк. */
export function matchedPatternKey(nameEn: string): string | null {
  return PATTERNS.find((p) => p.include.test(nameEn) && !(p.exclude?.test(nameEn)))?.key ?? null;
}
