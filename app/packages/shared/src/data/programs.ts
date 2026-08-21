/**
 * Библиотека готовых программ тренировок («выбрал → получил месяц»).
 * Каждая программа — паттерн дней из кураторских упражнений (ex_*: у них есть
 * BASE_WEIGHTS и медиа). Конкретные веса/подходы/прогрессию по неделям строит
 * движок @fit/domain/program-engine из данных клиента.
 */

export type SetScheme = 'strength' | 'hyper' | 'endurance' | 'core';

export interface ProgramDayTpl {
  title: string;
  /** категории для заголовка («Грудь + трицепс») */
  focus: string[];
  exercises: { id: string; scheme: SetScheme }[];
}

export interface ProgramTemplate {
  key: string;
  /** остаётся для текстов в Telegram, где эмодзи уместны */
  emoji: string;
  /** ключ иконки из набора приложения — им карточка рисуется в UI */
  icon: string;
  title: string;
  description: string;
  /** для карточки выбора */
  goal: string;
  daysPerWeek: number;
  /** где выполнима */
  environment: 'gym' | 'home' | 'any';
  days: ProgramDayTpl[];
}

export const PROGRAM_TEMPLATES: ProgramTemplate[] = [
  {
    key: 'fullbody_novice',
    emoji: '🌱',
    icon: 'sparkles',
    title: 'Фулбоди для новичка',
    description: 'Всё тело за тренировку, база движений, мягкий вход. Идеально для первых 2–3 месяцев.',
    goal: 'Общая подготовка',
    daysPerWeek: 3,
    environment: 'gym',
    days: [
      {
        title: 'Фулбоди A',
        focus: ['Ноги', 'Грудь', 'Спина'],
        exercises: [
          { id: 'ex_squat', scheme: 'hyper' },
          { id: 'ex_bench_press', scheme: 'hyper' },
          { id: 'ex_seated_row', scheme: 'hyper' },
          { id: 'ex_plank', scheme: 'core' },
        ],
      },
      {
        title: 'Фулбоди B',
        focus: ['Ноги', 'Плечи', 'Спина'],
        exercises: [
          { id: 'ex_leg_press', scheme: 'hyper' },
          { id: 'ex_db_shoulder_press', scheme: 'hyper' },
          { id: 'ex_lat_pulldown', scheme: 'hyper' },
          { id: 'ex_crunch', scheme: 'core' },
        ],
      },
      {
        title: 'Фулбоди C',
        focus: ['Ноги', 'Грудь', 'Руки'],
        exercises: [
          { id: 'ex_rdl', scheme: 'hyper' },
          { id: 'ex_machine_press', scheme: 'hyper' },
          { id: 'ex_db_curl', scheme: 'hyper' },
          { id: 'ex_side_plank', scheme: 'core' },
        ],
      },
    ],
  },
  {
    key: 'ppl',
    emoji: '🔺',
    icon: 'blocks',
    title: 'Push / Pull / Legs',
    description: 'Классический сплит: жимы, тяги, ноги. Баланс объёма и восстановления.',
    goal: 'Масса и рельеф',
    daysPerWeek: 3,
    environment: 'gym',
    days: [
      {
        title: 'Push — жимы',
        focus: ['Грудь', 'Плечи', 'Руки'],
        exercises: [
          { id: 'ex_bench_press', scheme: 'hyper' },
          { id: 'ex_ohp', scheme: 'hyper' },
          { id: 'ex_incline_press', scheme: 'hyper' },
          { id: 'ex_lat_raise', scheme: 'endurance' },
          { id: 'ex_tricep_pushdown', scheme: 'hyper' },
        ],
      },
      {
        title: 'Pull — тяги',
        focus: ['Спина', 'Руки'],
        exercises: [
          { id: 'ex_deadlift', scheme: 'strength' },
          { id: 'ex_lat_pulldown', scheme: 'hyper' },
          { id: 'ex_barbell_row', scheme: 'hyper' },
          { id: 'ex_face_pull', scheme: 'endurance' },
          { id: 'ex_barbell_curl', scheme: 'hyper' },
        ],
      },
      {
        title: 'Legs — ноги',
        focus: ['Ноги'],
        exercises: [
          { id: 'ex_squat', scheme: 'hyper' },
          { id: 'ex_rdl', scheme: 'hyper' },
          { id: 'ex_leg_press', scheme: 'hyper' },
          { id: 'ex_leg_curl', scheme: 'hyper' },
          { id: 'ex_calf_raise', scheme: 'endurance' },
        ],
      },
    ],
  },
  {
    key: 'upper_lower',
    emoji: '⬆️',
    icon: 'up',
    title: 'Верх / Низ',
    description: '4 дня: два верха, два низа. Оптимум частоты для роста после первого года.',
    goal: 'Масса',
    daysPerWeek: 4,
    environment: 'gym',
    days: [
      {
        title: 'Верх — сила',
        focus: ['Грудь', 'Спина'],
        exercises: [
          { id: 'ex_bench_press', scheme: 'strength' },
          { id: 'ex_barbell_row', scheme: 'strength' },
          { id: 'ex_ohp', scheme: 'hyper' },
          { id: 'ex_pullup', scheme: 'hyper' },
        ],
      },
      {
        title: 'Низ — сила',
        focus: ['Ноги'],
        exercises: [
          { id: 'ex_squat', scheme: 'strength' },
          { id: 'ex_rdl', scheme: 'hyper' },
          { id: 'ex_leg_press', scheme: 'hyper' },
          { id: 'ex_plank', scheme: 'core' },
        ],
      },
      {
        title: 'Верх — объём',
        focus: ['Грудь', 'Спина', 'Руки'],
        exercises: [
          { id: 'ex_incline_press', scheme: 'hyper' },
          { id: 'ex_seated_row', scheme: 'hyper' },
          { id: 'ex_lat_raise', scheme: 'endurance' },
          { id: 'ex_barbell_curl', scheme: 'hyper' },
          { id: 'ex_french_press', scheme: 'hyper' },
        ],
      },
      {
        title: 'Низ — объём',
        focus: ['Ноги'],
        exercises: [
          { id: 'ex_lunge', scheme: 'hyper' },
          { id: 'ex_hip_thrust', scheme: 'hyper' },
          { id: 'ex_leg_ext', scheme: 'endurance' },
          { id: 'ex_leg_curl', scheme: 'hyper' },
          { id: 'ex_calf_raise', scheme: 'endurance' },
        ],
      },
    ],
  },
  {
    key: 'strength_5x5',
    emoji: '🏋️',
    icon: 'dumbbell',
    title: 'Сила 5×5',
    description: 'Три базовых движения за тренировку, тяжёлые пятёрки. Рост силовых показателей.',
    goal: 'Сила',
    daysPerWeek: 3,
    environment: 'gym',
    days: [
      {
        title: 'День A',
        focus: ['Ноги', 'Грудь', 'Спина'],
        exercises: [
          { id: 'ex_squat', scheme: 'strength' },
          { id: 'ex_bench_press', scheme: 'strength' },
          { id: 'ex_barbell_row', scheme: 'strength' },
        ],
      },
      {
        title: 'День B',
        focus: ['Ноги', 'Плечи', 'Спина'],
        exercises: [
          { id: 'ex_squat', scheme: 'strength' },
          { id: 'ex_ohp', scheme: 'strength' },
          { id: 'ex_deadlift', scheme: 'strength' },
        ],
      },
      {
        title: 'День C',
        focus: ['Ноги', 'Грудь', 'Спина'],
        exercises: [
          { id: 'ex_squat', scheme: 'strength' },
          { id: 'ex_incline_press', scheme: 'strength' },
          { id: 'ex_pullup', scheme: 'hyper' },
        ],
      },
    ],
  },
  {
    key: 'mass_4d',
    emoji: '💪',
    icon: 'muscle',
    title: 'Набор массы — сплит',
    description: '4 дня по группам: грудь+трицепс, спина+бицепс, плечи, ноги. Много объёма.',
    goal: 'Масса',
    daysPerWeek: 4,
    environment: 'gym',
    days: [
      {
        title: 'Грудь + трицепс',
        focus: ['Грудь', 'Руки'],
        exercises: [
          { id: 'ex_bench_press', scheme: 'hyper' },
          { id: 'ex_incline_press', scheme: 'hyper' },
          { id: 'ex_cable_fly', scheme: 'endurance' },
          { id: 'ex_dips', scheme: 'hyper' },
          { id: 'ex_french_press', scheme: 'hyper' },
        ],
      },
      {
        title: 'Спина + бицепс',
        focus: ['Спина', 'Руки'],
        exercises: [
          { id: 'ex_deadlift', scheme: 'strength' },
          { id: 'ex_lat_pulldown', scheme: 'hyper' },
          { id: 'ex_tbar', scheme: 'hyper' },
          { id: 'ex_barbell_curl', scheme: 'hyper' },
          { id: 'ex_hammer_curl', scheme: 'endurance' },
        ],
      },
      {
        title: 'Плечи',
        focus: ['Плечи'],
        exercises: [
          { id: 'ex_ohp', scheme: 'hyper' },
          { id: 'ex_db_shoulder_press', scheme: 'hyper' },
          { id: 'ex_lat_raise', scheme: 'endurance' },
          { id: 'ex_rear_fly', scheme: 'endurance' },
          { id: 'ex_upright_row', scheme: 'hyper' },
        ],
      },
      {
        title: 'Ноги',
        focus: ['Ноги'],
        exercises: [
          { id: 'ex_squat', scheme: 'hyper' },
          { id: 'ex_leg_press', scheme: 'hyper' },
          { id: 'ex_rdl', scheme: 'hyper' },
          { id: 'ex_leg_ext', scheme: 'endurance' },
          { id: 'ex_calf_raise', scheme: 'endurance' },
        ],
      },
    ],
  },
  {
    key: 'cut_3d',
    emoji: '🔥',
    icon: 'flame',
    title: 'Похудение — сила + круги',
    description: 'Силовая база для мышц + многоповторные связки для расхода калорий.',
    goal: 'Похудение',
    daysPerWeek: 3,
    environment: 'gym',
    days: [
      {
        title: 'Всё тело + круг',
        focus: ['Ноги', 'Грудь'],
        exercises: [
          { id: 'ex_squat', scheme: 'hyper' },
          { id: 'ex_bench_press', scheme: 'hyper' },
          { id: 'ex_lunge', scheme: 'endurance' },
          { id: 'ex_pushup', scheme: 'endurance' },
          { id: 'ex_crunch', scheme: 'core' },
        ],
      },
      {
        title: 'Тяги + круг',
        focus: ['Спина', 'Ноги'],
        exercises: [
          { id: 'ex_rdl', scheme: 'hyper' },
          { id: 'ex_lat_pulldown', scheme: 'hyper' },
          { id: 'ex_seated_row', scheme: 'endurance' },
          { id: 'ex_hip_thrust', scheme: 'endurance' },
          { id: 'ex_plank', scheme: 'core' },
        ],
      },
      {
        title: 'Микс + кор',
        focus: ['Ноги', 'Плечи', 'Кор'],
        exercises: [
          { id: 'ex_leg_press', scheme: 'endurance' },
          { id: 'ex_db_shoulder_press', scheme: 'hyper' },
          { id: 'ex_lunge', scheme: 'endurance' },
          { id: 'ex_hanging_leg_raise', scheme: 'core' },
          { id: 'ex_side_plank', scheme: 'core' },
        ],
      },
    ],
  },
  {
    key: 'tone_female',
    emoji: '✨',
    icon: 'star',
    title: 'Рельеф и тонус',
    description: 'Акцент на низ и кор, умеренные веса, высокое качество движений.',
    goal: 'Рельеф',
    daysPerWeek: 3,
    environment: 'gym',
    days: [
      {
        title: 'Низ + ягодицы',
        focus: ['Ноги'],
        exercises: [
          { id: 'ex_hip_thrust', scheme: 'hyper' },
          { id: 'ex_squat', scheme: 'hyper' },
          { id: 'ex_bulgarian', scheme: 'hyper' },
          { id: 'ex_leg_curl', scheme: 'endurance' },
        ],
      },
      {
        title: 'Верх + кор',
        focus: ['Спина', 'Плечи', 'Кор'],
        exercises: [
          { id: 'ex_lat_pulldown', scheme: 'hyper' },
          { id: 'ex_db_shoulder_press', scheme: 'hyper' },
          { id: 'ex_lat_raise', scheme: 'endurance' },
          { id: 'ex_plank', scheme: 'core' },
          { id: 'ex_crunch', scheme: 'core' },
        ],
      },
      {
        title: 'Низ — объём',
        focus: ['Ноги', 'Кор'],
        exercises: [
          { id: 'ex_rdl', scheme: 'hyper' },
          { id: 'ex_lunge', scheme: 'endurance' },
          { id: 'ex_hip_thrust', scheme: 'endurance' },
          { id: 'ex_calf_raise', scheme: 'endurance' },
          { id: 'ex_side_plank', scheme: 'core' },
        ],
      },
    ],
  },
  {
    key: 'glutes_focus',
    emoji: '🍑',
    icon: 'target',
    title: 'Акцент: ягодицы',
    description: 'Специализация на ягодичные с поддерживающим объёмом на всё остальное.',
    goal: 'Форма',
    daysPerWeek: 3,
    environment: 'gym',
    days: [
      {
        title: 'Ягодицы — тяжёлый',
        focus: ['Ноги'],
        exercises: [
          { id: 'ex_hip_thrust', scheme: 'strength' },
          { id: 'ex_squat', scheme: 'hyper' },
          { id: 'ex_rdl', scheme: 'hyper' },
          { id: 'ex_calf_raise', scheme: 'endurance' },
        ],
      },
      {
        title: 'Верх — поддержка',
        focus: ['Спина', 'Грудь'],
        exercises: [
          { id: 'ex_lat_pulldown', scheme: 'hyper' },
          { id: 'ex_db_bench', scheme: 'hyper' },
          { id: 'ex_seated_row', scheme: 'hyper' },
          { id: 'ex_plank', scheme: 'core' },
        ],
      },
      {
        title: 'Ягодицы — объём',
        focus: ['Ноги'],
        exercises: [
          { id: 'ex_bulgarian', scheme: 'hyper' },
          { id: 'ex_hip_thrust', scheme: 'endurance' },
          { id: 'ex_lunge', scheme: 'endurance' },
          { id: 'ex_leg_curl', scheme: 'endurance' },
        ],
      },
    ],
  },
  {
    key: 'home_db',
    emoji: '🏠',
    icon: 'note',
    title: 'Дом: гантели',
    description: 'Полноценные тренировки дома с парой гантелей и ковриком.',
    goal: 'Форма дома',
    daysPerWeek: 3,
    environment: 'home',
    days: [
      {
        title: 'Всё тело A',
        focus: ['Ноги', 'Грудь'],
        exercises: [
          { id: 'ex_lunge', scheme: 'hyper' },
          { id: 'ex_db_bench', scheme: 'hyper' },
          { id: 'ex_db_row', scheme: 'hyper' },
          { id: 'ex_plank', scheme: 'core' },
        ],
      },
      {
        title: 'Всё тело B',
        focus: ['Ноги', 'Плечи'],
        exercises: [
          { id: 'ex_bulgarian', scheme: 'hyper' },
          { id: 'ex_db_shoulder_press', scheme: 'hyper' },
          { id: 'ex_db_curl', scheme: 'hyper' },
          { id: 'ex_crunch', scheme: 'core' },
        ],
      },
      {
        title: 'Всё тело C',
        focus: ['Ноги', 'Спина', 'Кор'],
        exercises: [
          { id: 'ex_rdl', scheme: 'hyper' },
          { id: 'ex_db_row', scheme: 'hyper' },
          { id: 'ex_lat_raise', scheme: 'endurance' },
          { id: 'ex_side_plank', scheme: 'core' },
        ],
      },
    ],
  },
  {
    key: 'home_bw',
    emoji: '🧘',
    icon: 'user',
    title: 'Дом: без оборудования',
    description: 'Только собственный вес. Для командировок, отпуска и старта с нуля.',
    goal: 'Форма дома',
    daysPerWeek: 3,
    environment: 'home',
    days: [
      {
        title: 'День A',
        focus: ['Грудь', 'Ноги', 'Кор'],
        exercises: [
          { id: 'ex_pushup', scheme: 'endurance' },
          { id: 'ex_lunge', scheme: 'endurance' },
          { id: 'ex_plank', scheme: 'core' },
          { id: 'ex_crunch', scheme: 'core' },
        ],
      },
      {
        title: 'День B',
        focus: ['Ноги', 'Кор'],
        exercises: [
          { id: 'ex_bulgarian', scheme: 'endurance' },
          { id: 'ex_hip_thrust', scheme: 'endurance' },
          { id: 'ex_side_plank', scheme: 'core' },
          { id: 'ex_hanging_leg_raise', scheme: 'core' },
        ],
      },
      {
        title: 'День C',
        focus: ['Грудь', 'Ноги', 'Кор'],
        exercises: [
          { id: 'ex_pushup', scheme: 'endurance' },
          { id: 'ex_calf_raise', scheme: 'endurance' },
          { id: 'ex_lunge', scheme: 'endurance' },
          { id: 'ex_plank', scheme: 'core' },
        ],
      },
    ],
  },
  {
    key: 'express_30',
    emoji: '⚡',
    icon: 'timer',
    title: 'Экспресс 30 минут',
    description: 'Для занятых: одно базовое + одно вспомогательное + кор. Коротко и честно.',
    goal: 'Поддержание',
    daysPerWeek: 3,
    environment: 'any',
    days: [
      {
        title: 'Экспресс A',
        focus: ['Ноги', 'Кор'],
        exercises: [
          { id: 'ex_squat', scheme: 'hyper' },
          { id: 'ex_lunge', scheme: 'endurance' },
          { id: 'ex_plank', scheme: 'core' },
        ],
      },
      {
        title: 'Экспресс B',
        focus: ['Грудь', 'Спина'],
        exercises: [
          { id: 'ex_bench_press', scheme: 'hyper' },
          { id: 'ex_seated_row', scheme: 'hyper' },
          { id: 'ex_crunch', scheme: 'core' },
        ],
      },
      {
        title: 'Экспресс C',
        focus: ['Спина', 'Плечи'],
        exercises: [
          { id: 'ex_rdl', scheme: 'hyper' },
          { id: 'ex_db_shoulder_press', scheme: 'hyper' },
          { id: 'ex_side_plank', scheme: 'core' },
        ],
      },
    ],
  },
  {
    key: 'healthy_back',
    emoji: '🪑',
    icon: 'ruler',
    title: 'Здоровая спина / офис',
    description: 'Без осевой нагрузки на позвоночник: укрепляем спину, кор и осанку.',
    goal: 'Здоровье',
    daysPerWeek: 3,
    environment: 'gym',
    days: [
      {
        title: 'Спина + осанка',
        focus: ['Спина', 'Плечи'],
        exercises: [
          { id: 'ex_lat_pulldown', scheme: 'hyper' },
          { id: 'ex_seated_row', scheme: 'hyper' },
          { id: 'ex_face_pull', scheme: 'endurance' },
          { id: 'ex_plank', scheme: 'core' },
        ],
      },
      {
        title: 'Низ без осевой',
        focus: ['Ноги', 'Кор'],
        exercises: [
          { id: 'ex_leg_press', scheme: 'hyper' },
          { id: 'ex_hip_thrust', scheme: 'hyper' },
          { id: 'ex_leg_curl', scheme: 'endurance' },
          { id: 'ex_side_plank', scheme: 'core' },
        ],
      },
      {
        title: 'Верх + кор',
        focus: ['Грудь', 'Кор'],
        exercises: [
          { id: 'ex_machine_press', scheme: 'hyper' },
          { id: 'ex_rear_fly', scheme: 'endurance' },
          { id: 'ex_pallof', scheme: 'core' },
          { id: 'ex_crunch', scheme: 'core' },
        ],
      },
    ],
  },
  {
    key: 'athletic_base',
    emoji: '🏃',
    icon: 'trophy',
    title: 'Атлетическая база',
    description: 'Сила + взрывной характер: для игровых видов и функциональной формы.',
    goal: 'Функционалка',
    daysPerWeek: 3,
    environment: 'gym',
    days: [
      {
        title: 'Сила низа',
        focus: ['Ноги', 'Кор'],
        exercises: [
          { id: 'ex_squat', scheme: 'strength' },
          { id: 'ex_rdl', scheme: 'hyper' },
          { id: 'ex_hanging_leg_raise', scheme: 'core' },
        ],
      },
      {
        title: 'Сила верха',
        focus: ['Грудь', 'Спина'],
        exercises: [
          { id: 'ex_bench_press', scheme: 'strength' },
          { id: 'ex_pullup', scheme: 'hyper' },
          { id: 'ex_ohp', scheme: 'hyper' },
          { id: 'ex_pallof', scheme: 'core' },
        ],
      },
      {
        title: 'Общий день',
        focus: ['Ноги', 'Спина'],
        exercises: [
          { id: 'ex_deadlift', scheme: 'strength' },
          { id: 'ex_lunge', scheme: 'hyper' },
          { id: 'ex_seated_row', scheme: 'hyper' },
          { id: 'ex_plank', scheme: 'core' },
        ],
      },
    ],
  },
];
