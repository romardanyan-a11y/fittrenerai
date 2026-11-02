/**
 * Программы из книги «РОСТ» (Рома Марданян, 2026) — как в книге: те же упражнения, подходы,
 * повторы и отдых. Владелец 02.11.2026: у каждой программы в книге — ссылка «Открыть в Setly»
 * (`t.me/<бот>?startapp=<key>`), по ней программа встаёт человеку в один шаг.
 *
 * Нагрузка внутри блока — тоже по книге (Приложение 1, «Нагрузка внутри любого блока»):
 * недели 1–2 — освоение (подходов на 1 меньше, запас 3–4), 3–6 — набор (запас 2–3 в базовых,
 * 1–2 в изоляции), 7–11 — прогресс (1–2 и 0–1), 12 — лёгкая (половина подходов, тот же вес).
 * Недели собирает @fit/domain buildBookWeeks, веса — сервер от силовых человека.
 *
 * `id` — упражнение каталога (кураторское ex_* или ExerciseDB xdb_*); `fb` — кураторское на
 * случай, если в базе его нет. «Или …» из книги — в пометке: человек выбирает сам или меняет
 * упражнение заменой.
 */

export type BookRole = 'main' | 'secondary' | 'accessory' | 'core';

export interface BookExercise {
  id: string;
  /** кураторская замена, если `id` нет в каталоге */
  fb?: string;
  sets: number;
  repsMin: number;
  repsMax: number;
  restSeconds: number;
  role: BookRole;
  note?: string;
}

export interface BookDay {
  title: string;
  focus: string[];
  exercises: BookExercise[];
}

export interface BookProgram {
  /** он же параметр ссылки: t.me/<бот>?startapp=<key> */
  key: string;
  title: string;
  /** короткое имя для строки и ссылки в книге */
  short: string;
  /** «Глава 7» — где в книге */
  chapter: string;
  /** кому, словами книги */
  who: string;
  level: 'beginner' | 'intermediate' | 'advanced';
  daysPerWeek: number;
  weeks: number;
  /** схема нагрузки: блок по книге (12 недель с лёгкой) или ровная поддержка */
  load: 'block' | 'keep';
  /**
   * Дни недели. Если недели чередуются (блок 1: А–Б–А, затем Б–А–Б), — `weeksPattern`:
   * для нечётной и чётной недели — индексы дней из `days`.
   */
  days: BookDay[];
  weeksPattern?: [number[], number[]];
}

const e = (id: string, sets: number, reps: string, rest: number, role: BookRole, more: { fb?: string; note?: string } = {}): BookExercise => {
  const [a, b] = reps.split('–').map(Number) as [number, number | undefined];
  return { id, sets, repsMin: a, repsMax: b ?? a, restSeconds: rest, role, ...more };
};

// упражнения не из кураторских 40 — из ExerciseDB (packages/db/seed/data/exercisedb.json)
const HACK = 'xdb_0743'; // Гакк-присед
const SEATED_CURL = 'xdb_0599'; // Сгибание ног сидя в тренажёре
const OVERHEAD_TRI = 'xdb_0194'; // Разгибание на трицепс из-за головы на блоке
const INCLINE_DB = 'xdb_0314'; // Жим гантелей на наклонной скамье
const INCLINE_CURL = 'xdb_0318'; // Сгибание рук с гантелями на наклонной скамье
const CABLE_RAISE = 'xdb_0178'; // Махи в сторону на блоке
const DB_LUNGE = 'xdb_0336'; // Выпады с гантелями
const CLOSE_PULLDOWN = 'xdb_2616'; // Тяга верхнего блока с V-рукоятью
const HYPER = 'xdb_0489'; // Гиперэкстензия
const SEATED_CALF = 'xdb_0594'; // Подъём на носки сидя в тренажёре

const PAUSE = 'пауза 1–2 с внизу';

/* ---------------------------- глава 7: первый год ---------------------------- */

const B1_A: BookDay = {
  title: 'Тренировка А',
  focus: ['Ноги', 'Грудь', 'Спина'],
  exercises: [
    e('ex_squat', 3, '6–10', 150, 'main', { note: 'или гакк-присед' }),
    e('ex_bench_press', 3, '6–10', 150, 'main'),
    e('ex_lat_pulldown', 3, '8–12', 120, 'secondary', { note: 'к груди' }),
    e(SEATED_CURL, 2, '10–15', 90, 'accessory', { fb: 'ex_leg_curl' }),
    e('ex_lat_raise', 2, '12–20', 90, 'accessory'),
    e(OVERHEAD_TRI, 2, '10–15', 90, 'accessory', { fb: 'ex_french_press' }),
  ],
};
const B1_B: BookDay = {
  title: 'Тренировка Б',
  focus: ['Ноги', 'Грудь', 'Спина'],
  exercises: [
    e('ex_rdl', 3, '6–10', 150, 'main'),
    e(INCLINE_DB, 3, '8–12', 150, 'main', { fb: 'ex_incline_press' }),
    e('ex_seated_row', 3, '8–12', 120, 'secondary'),
    e('ex_leg_press', 2, '10–15', 120, 'secondary'),
    e(INCLINE_CURL, 2, '10–15', 90, 'accessory', { fb: 'ex_db_curl' }),
    e('ex_calf_raise', 2, '10–15', 90, 'accessory', { note: `стоя, ${PAUSE}` }),
  ],
};
const allSets = (d: BookDay, sets: number): BookDay => ({ ...d, exercises: d.exercises.map((x) => ({ ...x, sets })) });

const B2_A: BookDay = {
  title: 'Тренировка А',
  focus: ['Ноги', 'Грудь', 'Спина'],
  exercises: [
    e('ex_squat', 3, '6–10', 150, 'main'),
    e('ex_bench_press', 4, '6–10', 150, 'main'),
    e('ex_lat_pulldown', 3, '8–12', 120, 'secondary', { note: 'к груди' }),
    e(SEATED_CURL, 3, '10–15', 90, 'accessory', { fb: 'ex_leg_curl' }),
    e('ex_lat_raise', 3, '12–20', 90, 'accessory'),
    e(OVERHEAD_TRI, 2, '10–15', 90, 'accessory', { fb: 'ex_french_press' }),
  ],
};
const B2_B: BookDay = {
  title: 'Тренировка Б',
  focus: ['Ноги', 'Плечи', 'Спина'],
  exercises: [
    e('ex_rdl', 4, '6–10', 150, 'main'),
    e('ex_db_shoulder_press', 3, '8–12', 120, 'secondary'),
    e('ex_seated_row', 3, '8–12', 120, 'secondary'),
    e('ex_leg_ext', 3, '10–15', 90, 'accessory'),
    e(INCLINE_CURL, 3, '10–15', 90, 'accessory', { fb: 'ex_db_curl' }),
    e('ex_calf_raise', 3, '10–15', 90, 'accessory', { note: `стоя, ${PAUSE}` }),
  ],
};
const B2_V: BookDay = {
  title: 'Тренировка В',
  focus: ['Ноги', 'Грудь', 'Спина'],
  exercises: [
    e('ex_leg_press', 3, '10–15', 120, 'main'),
    e(INCLINE_DB, 3, '8–12', 150, 'main', { fb: 'ex_incline_press' }),
    e(CLOSE_PULLDOWN, 3, '6–10', 120, 'secondary', { fb: 'ex_lat_pulldown', note: 'узким хватом или подтягивания' }),
    e(DB_LUNGE, 2, '8–12', 120, 'secondary', { fb: 'ex_lunge', note: 'на каждую ногу' }),
    e(CABLE_RAISE, 2, '12–20', 60, 'accessory', { fb: 'ex_lat_raise' }),
    e('ex_tricep_pushdown', 2, '10–15', 60, 'accessory'),
  ],
};

const B3_U1: BookDay = {
  title: 'Верх 1 · тяжелее',
  focus: ['Грудь', 'Спина', 'Плечи', 'Руки'],
  exercises: [
    e('ex_bench_press', 4, '5–8', 180, 'main'),
    e('ex_barbell_row', 3, '6–10', 150, 'main', { note: 'или тяга в тренажёре' }),
    e('ex_db_shoulder_press', 3, '8–12', 120, 'secondary'),
    e('ex_lat_pulldown', 3, '8–12', 120, 'secondary', { note: 'к груди' }),
    e(OVERHEAD_TRI, 2, '10–15', 90, 'accessory', { fb: 'ex_french_press' }),
    e(INCLINE_CURL, 2, '10–15', 90, 'accessory', { fb: 'ex_db_curl' }),
  ],
};
const B3_L1: BookDay = {
  title: 'Низ 1 · тяжелее',
  focus: ['Ноги'],
  exercises: [
    e('ex_squat', 4, '5–8', 180, 'main'),
    e('ex_rdl', 3, '6–10', 150, 'main'),
    e('ex_leg_press', 2, '10–15', 120, 'secondary'),
    e(SEATED_CURL, 3, '10–15', 90, 'accessory', { fb: 'ex_leg_curl' }),
    e('ex_calf_raise', 3, '10–15', 90, 'accessory', { note: PAUSE }),
  ],
};
const B3_U2: BookDay = {
  title: 'Верх 2 · объёмнее',
  focus: ['Грудь', 'Спина', 'Плечи', 'Руки'],
  exercises: [
    e(INCLINE_DB, 3, '8–12', 120, 'main', { fb: 'ex_incline_press' }),
    e('ex_seated_row', 3, '8–12', 120, 'main'),
    e('ex_dips', 2, '8–12', 120, 'secondary', { note: 'или жим в тренажёре' }),
    e('ex_lat_pulldown', 3, '8–12', 120, 'secondary', { note: 'или подтягивания' }),
    e('ex_lat_raise', 3, '12–20', 90, 'accessory'),
    e('ex_tricep_pushdown', 2, '10–15', 60, 'accessory'),
    e('ex_barbell_curl', 2, '10–15', 60, 'accessory'),
  ],
};
const B3_L2: BookDay = {
  title: 'Низ 2 · объёмнее',
  focus: ['Ноги'],
  exercises: [
    e(HACK, 3, '8–12', 150, 'main', { fb: 'ex_leg_press', note: 'или жим ногами' }),
    e(HYPER, 3, '10–15', 120, 'secondary', { fb: 'ex_rdl', note: 'с весом' }),
    e(DB_LUNGE, 2, '8–12', 120, 'secondary', { fb: 'ex_lunge', note: 'на каждую ногу' }),
    e('ex_leg_ext', 3, '10–15', 90, 'accessory'),
    e(SEATED_CURL, 2, '10–15', 90, 'accessory', { fb: 'ex_leg_curl' }),
    e('ex_calf_raise', 3, '10–15', 90, 'accessory', { note: PAUSE }),
  ],
};

/* ------------------------------ глава 10: сплиты ------------------------------ */

const UL_U1: BookDay = {
  title: 'Верх 1 · сила',
  focus: ['Грудь', 'Спина', 'Плечи', 'Руки'],
  exercises: [
    e('ex_bench_press', 4, '4–6', 180, 'main'),
    e('ex_barbell_row', 4, '6–8', 150, 'main'),
    e('ex_db_shoulder_press', 3, '8–10', 120, 'secondary'),
    e('ex_pullup', 3, '6–10', 120, 'secondary', { note: 'с весом или тяга верхнего блока' }),
    e(OVERHEAD_TRI, 3, '10–15', 90, 'accessory', { fb: 'ex_french_press' }),
    e(INCLINE_CURL, 3, '10–15', 90, 'accessory', { fb: 'ex_db_curl' }),
  ],
};
const UL_L1: BookDay = {
  title: 'Низ 1 · сила',
  focus: ['Ноги', 'Кор'],
  exercises: [
    e('ex_squat', 4, '4–6', 180, 'main'),
    e('ex_rdl', 3, '6–8', 150, 'main'),
    e('ex_leg_press', 3, '10–12', 120, 'secondary'),
    e(SEATED_CURL, 3, '10–15', 90, 'accessory', { fb: 'ex_leg_curl' }),
    e('ex_calf_raise', 4, '10–15', 90, 'accessory', { note: PAUSE }),
    e('ex_hanging_leg_raise', 3, '10–15', 60, 'core'),
  ],
};
const UL_U2: BookDay = {
  title: 'Верх 2 · объём',
  focus: ['Грудь', 'Спина', 'Плечи', 'Руки'],
  exercises: [
    e(INCLINE_DB, 4, '8–12', 120, 'main', { fb: 'ex_incline_press' }),
    e('ex_seated_row', 4, '8–12', 120, 'main'),
    e('ex_dips', 3, '8–12', 120, 'secondary', { note: 'с весом' }),
    e('ex_lat_pulldown', 3, '10–12', 120, 'secondary', { note: 'к груди' }),
    e('ex_lat_raise', 4, '12–20', 60, 'accessory'),
    e('ex_tricep_pushdown', 2, '12–15', 60, 'accessory'),
    e('ex_db_curl', 2, '10–15', 60, 'accessory'),
  ],
};
const UL_L2: BookDay = {
  title: 'Низ 2 · объём',
  focus: ['Ноги'],
  exercises: [
    e(HACK, 4, '8–12', 150, 'main', { fb: 'ex_leg_press' }),
    e('ex_deadlift', 3, '5–8', 180, 'main', { note: 'или гиперэкстензия с весом' }),
    e(DB_LUNGE, 3, '8–12', 120, 'secondary', { fb: 'ex_lunge', note: 'на каждую ногу' }),
    e('ex_leg_ext', 3, '12–15', 90, 'accessory'),
    e(SEATED_CURL, 3, '10–15', 90, 'accessory', { fb: 'ex_leg_curl' }),
    e(SEATED_CALF, 3, '12–20', 60, 'accessory', { fb: 'ex_calf_raise' }),
  ],
};

const D5: BookDay[] = [
  {
    title: 'День 1 · Верх',
    focus: ['Грудь', 'Спина', 'Плечи', 'Руки'],
    exercises: [
      e('ex_bench_press', 4, '4–6', 180, 'main'),
      e('ex_barbell_row', 4, '6–8', 150, 'main'),
      e('ex_db_shoulder_press', 3, '8–10', 120, 'secondary'),
      e('ex_lat_pulldown', 3, '8–12', 120, 'secondary'),
      e(OVERHEAD_TRI, 2, '10–15', 90, 'accessory', { fb: 'ex_french_press' }),
      e(INCLINE_CURL, 2, '10–15', 90, 'accessory', { fb: 'ex_db_curl' }),
    ],
  },
  {
    title: 'День 2 · Низ',
    focus: ['Ноги'],
    exercises: [
      e('ex_squat', 4, '4–6', 180, 'main'),
      e('ex_rdl', 3, '6–8', 150, 'main'),
      e(SEATED_CURL, 3, '10–15', 90, 'accessory', { fb: 'ex_leg_curl' }),
      e('ex_calf_raise', 4, '10–15', 90, 'accessory', { note: PAUSE }),
    ],
  },
  {
    title: 'День 3 · Толкай',
    focus: ['Грудь', 'Плечи', 'Руки'],
    exercises: [
      e(INCLINE_DB, 4, '8–12', 120, 'main', { fb: 'ex_incline_press' }),
      e('ex_machine_press', 3, '8–12', 120, 'secondary', { note: 'или брусья' }),
      e('ex_lat_raise', 4, '12–20', 60, 'accessory'),
      e(CABLE_RAISE, 2, '15–20', 60, 'accessory', { fb: 'ex_lat_raise' }),
      e('ex_tricep_pushdown', 3, '10–15', 60, 'accessory'),
    ],
  },
  {
    title: 'День 4 · Тяни',
    focus: ['Спина', 'Руки'],
    exercises: [
      e('ex_pullup', 4, '6–10', 120, 'main', { note: 'или тяга верхнего блока' }),
      e('ex_seated_row', 4, '8–12', 120, 'main'),
      e('ex_db_row', 3, '8–12', 90, 'secondary'),
      e('ex_rear_fly', 3, '12–20', 60, 'accessory', { note: 'задняя дельта' }),
      e('ex_barbell_curl', 3, '8–12', 90, 'accessory'),
      e('ex_hammer_curl', 2, '10–15', 60, 'accessory'),
    ],
  },
  {
    title: 'День 5 · Ноги',
    focus: ['Ноги'],
    exercises: [
      e(HACK, 4, '8–12', 150, 'main', { fb: 'ex_leg_press', note: 'или жим ногами' }),
      e(DB_LUNGE, 3, '8–12', 120, 'secondary', { fb: 'ex_lunge' }),
      e('ex_leg_ext', 3, '12–15', 90, 'accessory'),
      e(SEATED_CURL, 3, '10–15', 90, 'accessory', { fb: 'ex_leg_curl' }),
      e(HYPER, 3, '10–15', 90, 'secondary', { fb: 'ex_rdl' }),
      e(SEATED_CALF, 3, '12–20', 60, 'accessory', { fb: 'ex_calf_raise' }),
    ],
  },
];

/* ------------------------- глава 15 и 23: мало времени ------------------------- */

const KEEP: BookDay = {
  title: 'Поддержка · всё тело',
  focus: ['Ноги', 'Грудь', 'Спина', 'Плечи'],
  exercises: [
    e('ex_squat', 2, '6–10', 150, 'main', { note: 'или жим ногами, выпады' }),
    e('ex_bench_press', 2, '6–10', 150, 'main', { note: 'или жим гантелей, брусья' }),
    e('ex_lat_pulldown', 2, '6–10', 120, 'secondary', { note: 'или подтягивания' }),
    e('ex_rdl', 1, '8–12', 120, 'secondary', { note: 'или гиперэкстензия' }),
    e('ex_db_shoulder_press', 1, '8–12', 120, 'secondary'),
  ],
};

const MIN_A: BookDay = {
  title: 'Минимум А',
  focus: ['Ноги', 'Грудь', 'Спина', 'Руки'],
  exercises: [
    e('ex_squat', 2, '6–10', 120, 'main', { note: 'или жим ногами' }),
    e('ex_bench_press', 2, '6–10', 120, 'main'),
    e('ex_lat_pulldown', 2, '8–12', 90, 'secondary'),
    e('ex_lat_raise', 2, '12–15', 60, 'accessory', { note: 'суперсет с трицепсом' }),
    e(OVERHEAD_TRI, 2, '10–15', 60, 'accessory', { fb: 'ex_french_press' }),
  ],
};
const MIN_B: BookDay = {
  title: 'Минимум Б',
  focus: ['Ноги', 'Грудь', 'Спина', 'Руки'],
  exercises: [
    e('ex_rdl', 2, '6–10', 120, 'main'),
    e(INCLINE_DB, 2, '8–12', 120, 'main', { fb: 'ex_incline_press' }),
    e('ex_seated_row', 2, '8–12', 90, 'secondary'),
    e(SEATED_CURL, 2, '10–15', 60, 'accessory', { fb: 'ex_leg_curl', note: 'суперсет с бицепсом' }),
    e(INCLINE_CURL, 2, '10–15', 60, 'accessory', { fb: 'ex_db_curl' }),
  ],
};

export const BOOK_NAME = 'РОСТ';

export const BOOK_PROGRAMS: BookProgram[] = [
  {
    key: 'rost_b1', title: 'РОСТ · Блок 1 · всё тело А/Б', short: 'Блок 1 · всё тело А/Б', chapter: 'Глава 7',
    who: 'новичку, с нуля', level: 'beginner', daysPerWeek: 3, weeks: 12, load: 'block',
    days: [B1_A, B1_B], weeksPattern: [[0, 1, 0], [1, 0, 1]],
  },
  {
    key: 'rost_b1_2d', title: 'РОСТ · Блок 1 · 2 раза в неделю', short: 'Блок 1 · 2 раза в неделю', chapter: 'Глава 7',
    who: 'новичку, мало времени', level: 'beginner', daysPerWeek: 2, weeks: 12, load: 'block',
    days: [allSets(B1_A, 3), allSets(B1_B, 3)],
  },
  {
    key: 'rost_b2', title: 'РОСТ · Блок 2 · всё тело А/Б/В', short: 'Блок 2 · всё тело А/Б/В', chapter: 'Глава 7',
    who: 'недели 13–24', level: 'beginner', daysPerWeek: 3, weeks: 12, load: 'block',
    days: [B2_A, B2_B, B2_V],
  },
  {
    key: 'rost_b3', title: 'РОСТ · Блок 3 · верх/низ', short: 'Блок 3 · верх/низ', chapter: 'Глава 7',
    who: 'недели 25–36', level: 'beginner', daysPerWeek: 4, weeks: 12, load: 'block',
    days: [B3_U1, B3_L1, B3_U2, B3_L2],
  },
  {
    key: 'rost_ul', title: 'РОСТ · Верх/низ на 4 дня', short: 'Верх/низ на 4 дня', chapter: 'Глава 10',
    who: 'средний уровень', level: 'intermediate', daysPerWeek: 4, weeks: 12, load: 'block',
    days: [UL_U1, UL_L1, UL_U2, UL_L2],
  },
  {
    key: 'rost_5d', title: 'РОСТ · Пятидневка', short: 'Пятидневка', chapter: 'Глава 10',
    who: 'средний и опытный', level: 'advanced', daysPerWeek: 5, weeks: 12, load: 'block',
    days: D5,
  },
  {
    key: 'rost_keep', title: 'РОСТ · Поддержка на перерыв', short: 'Поддержка на перерыв', chapter: 'Глава 15',
    who: 'перерыв, отпуск, сессия', level: 'intermediate', daysPerWeek: 1, weeks: 4, load: 'keep',
    days: [KEEP],
  },
  {
    key: 'rost_min', title: 'РОСТ · Минимум А/Б', short: 'Минимум А/Б', chapter: 'Глава 23',
    who: 'нет времени: 45 минут', level: 'intermediate', daysPerWeek: 2, weeks: 12, load: 'block',
    days: [MIN_A, MIN_B],
  },
];

export function bookProgram(key: string | null | undefined): BookProgram | null {
  return BOOK_PROGRAMS.find((p) => p.key === key) ?? null;
}
