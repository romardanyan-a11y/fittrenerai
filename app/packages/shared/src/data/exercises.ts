import type { Exercise } from '../dto.js';
import { EK_MEDIA_MAP } from './ek-media-map.js';

/**
 * MVP exercise catalog (~40, from 08_EXERCISE_SEED_DATA). RU+EN names.
 * `mediaId` references a technique GIF id (hasaneyldrm dataset mirror) where known,
 * otherwise null — the UI shows the "нет видео" / "эталон не привязан" states and
 * the GIF pipeline gracefully falls back on broken files (README §Assets).
 */
const CURATED: Exercise[] = [
  // ── Грудь ──
  { id: 'ex_bench_press', slug: 'bench_press', nameRu: 'Жим лёжа', nameEn: 'Bench Press', movementType: 'push', equipment: ['barbell', 'bench'], primaryMuscles: ['chest'], secondaryMuscles: ['triceps', 'front_delts'], category: 'Грудь', mediaId: 'Barbell_Bench_Press_-_Medium_Grip' },
  { id: 'ex_db_bench', slug: 'dumbbell_bench_press', nameRu: 'Жим гантелей лёжа', nameEn: 'Dumbbell Bench Press', movementType: 'push', equipment: ['dumbbells', 'bench'], primaryMuscles: ['chest'], secondaryMuscles: ['triceps', 'front_delts'], category: 'Грудь', mediaId: 'Dumbbell_Bench_Press' },
  { id: 'ex_incline_press', slug: 'incline_bench_press', nameRu: 'Жим на наклонной скамье', nameEn: 'Incline Bench Press', movementType: 'push', equipment: ['barbell', 'bench'], primaryMuscles: ['chest', 'front_delts'], secondaryMuscles: ['triceps'], category: 'Грудь', mediaId: 'Barbell_Incline_Bench_Press_-_Medium_Grip' },
  { id: 'ex_cable_fly', slug: 'cable_crossover', nameRu: 'Сведение рук в кроссовере', nameEn: 'Cable Crossover', movementType: 'isolation', equipment: ['cable'], primaryMuscles: ['chest'], secondaryMuscles: ['front_delts'], category: 'Грудь', mediaId: null },
  { id: 'ex_db_fly', slug: 'dumbbell_fly', nameRu: 'Разводка гантелей', nameEn: 'Dumbbell Fly', movementType: 'isolation', equipment: ['dumbbells', 'bench'], primaryMuscles: ['chest'], secondaryMuscles: [], category: 'Грудь', mediaId: 'Dumbbell_Flyes' },
  { id: 'ex_pushup', slug: 'push_up', nameRu: 'Отжимания', nameEn: 'Push Up', movementType: 'push', equipment: ['bodyweight'], primaryMuscles: ['chest'], secondaryMuscles: ['triceps', 'front_delts', 'abs'], category: 'Грудь', mediaId: 'Pushups' },
  { id: 'ex_machine_press', slug: 'machine_chest_press', nameRu: 'Жим в тренажёре', nameEn: 'Machine Chest Press', movementType: 'push', equipment: ['machine'], primaryMuscles: ['chest'], secondaryMuscles: ['triceps'], category: 'Грудь', mediaId: 'Leverage_Chest_Press' },

  // ── Спина ──
  { id: 'ex_lat_pulldown', slug: 'lat_pulldown', nameRu: 'Тяга верхнего блока', nameEn: 'Lat Pulldown', movementType: 'pull', equipment: ['cable', 'machine'], primaryMuscles: ['lats'], secondaryMuscles: ['biceps', 'rear_delts'], category: 'Спина', mediaId: 'Wide-Grip_Lat_Pulldown' },
  { id: 'ex_pullup', slug: 'pull_up', nameRu: 'Подтягивания', nameEn: 'Pull Up', movementType: 'pull', equipment: ['pull_up_bar', 'bodyweight'], primaryMuscles: ['lats'], secondaryMuscles: ['biceps'], category: 'Спина', mediaId: 'Pullups' },
  { id: 'ex_barbell_row', slug: 'barbell_row', nameRu: 'Тяга штанги в наклоне', nameEn: 'Barbell Row', movementType: 'pull', equipment: ['barbell'], primaryMuscles: ['lats', 'traps'], secondaryMuscles: ['biceps', 'rear_delts'], category: 'Спина', mediaId: 'Bent_Over_Barbell_Row' },
  { id: 'ex_db_row', slug: 'one_arm_db_row', nameRu: 'Тяга гантели одной рукой', nameEn: 'One-Arm Dumbbell Row', movementType: 'pull', equipment: ['dumbbells', 'bench'], primaryMuscles: ['lats'], secondaryMuscles: ['biceps', 'rear_delts'], category: 'Спина', mediaId: 'Bent_Over_Two-Dumbbell_Row' },
  { id: 'ex_seated_row', slug: 'seated_cable_row', nameRu: 'Горизонтальная тяга', nameEn: 'Seated Cable Row', movementType: 'pull', equipment: ['cable', 'machine'], primaryMuscles: ['lats', 'traps'], secondaryMuscles: ['biceps'], category: 'Спина', mediaId: 'Seated_Cable_Rows' },
  { id: 'ex_tbar', slug: 't_bar_row', nameRu: 'Тяга Т-грифа', nameEn: 'T-Bar Row', movementType: 'pull', equipment: ['barbell'], primaryMuscles: ['lats', 'traps'], secondaryMuscles: ['biceps'], category: 'Спина', mediaId: 'T-Bar_Row_with_Handle' },
  { id: 'ex_deadlift', slug: 'deadlift', nameRu: 'Становая тяга', nameEn: 'Deadlift', movementType: 'hinge', equipment: ['barbell'], primaryMuscles: ['lower_back', 'glutes', 'hamstrings'], secondaryMuscles: ['traps', 'quads'], category: 'Спина', mediaId: 'Barbell_Deadlift' },

  // ── Ноги ──
  { id: 'ex_squat', slug: 'back_squat', nameRu: 'Присед', nameEn: 'Back Squat', movementType: 'squat', equipment: ['barbell'], primaryMuscles: ['quads', 'glutes'], secondaryMuscles: ['hamstrings', 'lower_back'], category: 'Ноги', mediaId: 'Barbell_Full_Squat' },
  { id: 'ex_leg_press', slug: 'leg_press', nameRu: 'Жим ногами', nameEn: 'Leg Press', movementType: 'squat', equipment: ['machine'], primaryMuscles: ['quads', 'glutes'], secondaryMuscles: ['hamstrings'], category: 'Ноги', mediaId: null },
  { id: 'ex_lunge', slug: 'lunge', nameRu: 'Выпады', nameEn: 'Lunge', movementType: 'lunge', equipment: ['dumbbells', 'bodyweight'], primaryMuscles: ['quads', 'glutes'], secondaryMuscles: ['hamstrings'], category: 'Ноги', mediaId: 'Barbell_Lunge' },
  { id: 'ex_bulgarian', slug: 'bulgarian_split_squat', nameRu: 'Болгарские выпады', nameEn: 'Bulgarian Split Squat', movementType: 'lunge', equipment: ['dumbbells'], primaryMuscles: ['quads', 'glutes'], secondaryMuscles: ['hamstrings'], category: 'Ноги', mediaId: null },
  { id: 'ex_rdl', slug: 'romanian_deadlift', nameRu: 'Румынская тяга', nameEn: 'Romanian Deadlift', movementType: 'hinge', equipment: ['barbell'], primaryMuscles: ['hamstrings', 'glutes'], secondaryMuscles: ['lower_back'], category: 'Ноги', mediaId: null },
  { id: 'ex_leg_curl', slug: 'leg_curl', nameRu: 'Сгибание ног', nameEn: 'Leg Curl', movementType: 'isolation', equipment: ['machine'], primaryMuscles: ['hamstrings'], secondaryMuscles: [], category: 'Ноги', mediaId: 'Lying_Leg_Curls' },
  { id: 'ex_leg_ext', slug: 'leg_extension', nameRu: 'Разгибание ног', nameEn: 'Leg Extension', movementType: 'isolation', equipment: ['machine'], primaryMuscles: ['quads'], secondaryMuscles: [], category: 'Ноги', mediaId: 'Leg_Extensions' },
  { id: 'ex_hip_thrust', slug: 'hip_thrust', nameRu: 'Ягодичный мост', nameEn: 'Hip Thrust', movementType: 'hinge', equipment: ['barbell', 'bench'], primaryMuscles: ['glutes'], secondaryMuscles: ['hamstrings'], category: 'Ноги', mediaId: 'Barbell_Glute_Bridge' },
  { id: 'ex_calf_raise', slug: 'calf_raise', nameRu: 'Подъём на икры', nameEn: 'Calf Raise', movementType: 'isolation', equipment: ['machine'], primaryMuscles: ['calves'], secondaryMuscles: [], category: 'Ноги', mediaId: 'Standing_Barbell_Calf_Raise' },

  // ── Плечи ──
  { id: 'ex_db_shoulder_press', slug: 'seated_db_press', nameRu: 'Жим гантелей сидя', nameEn: 'Seated Dumbbell Press', movementType: 'push', equipment: ['dumbbells', 'bench'], primaryMuscles: ['front_delts', 'side_delts'], secondaryMuscles: ['triceps'], category: 'Плечи', mediaId: null },
  { id: 'ex_ohp', slug: 'overhead_press', nameRu: 'Жим штанги стоя', nameEn: 'Overhead Press', movementType: 'push', equipment: ['barbell'], primaryMuscles: ['front_delts', 'side_delts'], secondaryMuscles: ['triceps'], category: 'Плечи', mediaId: 'Standing_Military_Press' },
  { id: 'ex_lat_raise', slug: 'lateral_raise', nameRu: 'Махи в стороны', nameEn: 'Lateral Raise', movementType: 'isolation', equipment: ['dumbbells'], primaryMuscles: ['side_delts'], secondaryMuscles: [], category: 'Плечи', mediaId: null },
  { id: 'ex_rear_fly', slug: 'rear_delt_fly', nameRu: 'Махи в наклоне', nameEn: 'Rear Delt Fly', movementType: 'isolation', equipment: ['dumbbells'], primaryMuscles: ['rear_delts'], secondaryMuscles: [], category: 'Плечи', mediaId: 'Reverse_Flyes' },
  { id: 'ex_upright_row', slug: 'upright_row', nameRu: 'Тяга к подбородку', nameEn: 'Upright Row', movementType: 'pull', equipment: ['barbell'], primaryMuscles: ['side_delts', 'traps'], secondaryMuscles: ['biceps'], category: 'Плечи', mediaId: 'Upright_Barbell_Row' },
  { id: 'ex_face_pull', slug: 'face_pull', nameRu: 'Тяга к лицу', nameEn: 'Face Pull', movementType: 'pull', equipment: ['cable'], primaryMuscles: ['rear_delts'], secondaryMuscles: ['traps'], category: 'Плечи', mediaId: null },

  // ── Руки ──
  { id: 'ex_barbell_curl', slug: 'barbell_curl', nameRu: 'Подъём штанги на бицепс', nameEn: 'Barbell Curl', movementType: 'isolation', equipment: ['barbell'], primaryMuscles: ['biceps'], secondaryMuscles: ['forearms'], category: 'Руки', mediaId: 'Barbell_Curl' },
  { id: 'ex_db_curl', slug: 'dumbbell_curl', nameRu: 'Подъём гантелей на бицепс', nameEn: 'Dumbbell Curl', movementType: 'isolation', equipment: ['dumbbells'], primaryMuscles: ['biceps'], secondaryMuscles: ['forearms'], category: 'Руки', mediaId: 'Dumbbell_Bicep_Curl' },
  { id: 'ex_hammer_curl', slug: 'hammer_curl', nameRu: 'Молотки', nameEn: 'Hammer Curl', movementType: 'isolation', equipment: ['dumbbells'], primaryMuscles: ['biceps', 'forearms'], secondaryMuscles: [], category: 'Руки', mediaId: 'Hammer_Curls' },
  { id: 'ex_tricep_pushdown', slug: 'tricep_pushdown', nameRu: 'Разгибание рук на блоке', nameEn: 'Tricep Pushdown', movementType: 'isolation', equipment: ['cable'], primaryMuscles: ['triceps'], secondaryMuscles: [], category: 'Руки', mediaId: null },
  { id: 'ex_french_press', slug: 'french_press', nameRu: 'Французский жим', nameEn: 'French Press', movementType: 'isolation', equipment: ['barbell'], primaryMuscles: ['triceps'], secondaryMuscles: [], category: 'Руки', mediaId: 'Lying_Triceps_Press' },
  { id: 'ex_dips', slug: 'dips', nameRu: 'Отжимания на брусьях', nameEn: 'Dips', movementType: 'push', equipment: ['bodyweight', 'pull_up_bar'], primaryMuscles: ['triceps', 'chest'], secondaryMuscles: ['front_delts'], category: 'Руки', mediaId: 'Dips_-_Triceps_Version' },

  // ── Кор ──
  { id: 'ex_plank', slug: 'plank', nameRu: 'Планка', nameEn: 'Plank', movementType: 'core', equipment: ['bodyweight'], primaryMuscles: ['abs'], secondaryMuscles: ['obliques', 'lower_back'], category: 'Кор', mediaId: null },
  { id: 'ex_crunch', slug: 'crunch', nameRu: 'Скручивания', nameEn: 'Crunch', movementType: 'core', equipment: ['bodyweight'], primaryMuscles: ['abs'], secondaryMuscles: [], category: 'Кор', mediaId: 'Crunches' },
  { id: 'ex_hanging_leg_raise', slug: 'hanging_leg_raise', nameRu: 'Подъём ног в висе', nameEn: 'Hanging Leg Raise', movementType: 'core', equipment: ['pull_up_bar'], primaryMuscles: ['abs'], secondaryMuscles: ['obliques'], category: 'Кор', mediaId: 'Hanging_Leg_Raise' },
  { id: 'ex_pallof', slug: 'pallof_press', nameRu: 'Жим Паллофа', nameEn: 'Pallof Press', movementType: 'core', equipment: ['cable'], primaryMuscles: ['obliques'], secondaryMuscles: ['abs'], category: 'Кор', mediaId: null },
  { id: 'ex_side_plank', slug: 'side_plank', nameRu: 'Боковая планка', nameEn: 'Side Plank', movementType: 'core', equipment: ['bodyweight'], primaryMuscles: ['obliques'], secondaryMuscles: ['abs'], category: 'Кор', mediaId: 'Side_Bridge' },
];

/**
 * Где есть рисунок Everkinetic — показываем его (единый стиль линий, два кадра
 * «расслабление/напряжение»), иначе остаются кадры free-exercise-db.
 */
export const EXERCISES: Exercise[] = CURATED.map((e) => (EK_MEDIA_MAP[e.id] ? { ...e, mediaId: `e:${EK_MEDIA_MAP[e.id]}` } : e));

/**
 * Исходный кадр free-exercise-db у упражнений каталога (до замены на Everkinetic) —
 * через него упражнение находит свою пару в ExerciseDB (PD_MEDIA_MAP).
 */
export const CURATED_PD_MEDIA: Record<string, string> = Object.fromEntries(
  CURATED.filter((e) => e.mediaId).map((e) => [e.id, e.mediaId as string]),
);

/** Base working weights (kg) used by the deterministic generator fallback. */
export const BASE_WEIGHTS: Record<string, number> = {
  ex_bench_press: 60, ex_db_bench: 24, ex_incline_press: 50, ex_cable_fly: 15, ex_db_fly: 14,
  ex_pushup: 0, ex_machine_press: 50, ex_lat_pulldown: 55, ex_pullup: 0, ex_barbell_row: 60,
  ex_db_row: 28, ex_seated_row: 55, ex_tbar: 45, ex_deadlift: 100, ex_squat: 90, ex_leg_press: 140,
  ex_lunge: 20, ex_bulgarian: 18, ex_rdl: 70, ex_leg_curl: 40, ex_leg_ext: 45, ex_hip_thrust: 80,
  ex_calf_raise: 60, ex_db_shoulder_press: 20, ex_ohp: 40, ex_lat_raise: 10, ex_rear_fly: 9,
  ex_upright_row: 30, ex_face_pull: 25, ex_barbell_curl: 30, ex_db_curl: 14, ex_hammer_curl: 14,
  ex_tricep_pushdown: 25, ex_french_press: 25, ex_dips: 0, ex_plank: 0, ex_crunch: 0,
  ex_hanging_leg_raise: 0, ex_pallof: 15, ex_side_plank: 0,
};

/**
 * Слаги «ядра» каталога — упражнений, отобранных руками (список выше).
 * Нужны для порядка выдачи: см. sortForCatalog в @fit/domain. Сверяем по slug,
 * а не по id: slug стабилен между этим файлом и базой.
 */
export const CORE_EXERCISE_SLUGS: ReadonlySet<string> = new Set(EXERCISES.map((e) => e.slug));

/** Готовая проверка «это ядро?» — чтобы места вызова не собирали Set каждый раз. */
export const isCoreExercise = (slug: string): boolean => CORE_EXERCISE_SLUGS.has(slug);

/**
 * Самые ходовые упражнения зала — в порядке популярности: в поиске, замене и добавлении
 * они идут первыми, а редкие варианты из большой базы («жим лёжа с цепями», «сгибание
 * руки через фитбол») — после них (просьба владельца 05.10.2026: «популярные в начале,
 * редкие в конце»). Ядро каталога плюс популярные упражнения из ExerciseDB (xdb_ — по id
 * ExerciseDB, стабильны между базами).
 */
export const POPULAR_EXERCISE_SLUGS: readonly string[] = [
  'bench_press', 'back_squat', 'deadlift', 'lat_pulldown', 'pull_up', 'dumbbell_bench_press', 'leg_press',
  'overhead_press', 'barbell_row', 'seated_cable_row', 'romanian_deadlift', 'lateral_raise', 'dumbbell_curl',
  'tricep_pushdown', 'incline_bench_press', 'xdb_0314', 'seated_db_press', 'hip_thrust', 'lunge', 'leg_extension',
  'leg_curl', 'xdb_0599', 'one_arm_db_row', 'push_up', 'dips', 'xdb_0743', 'barbell_curl', 'hammer_curl',
  'xdb_0200', 'cable_crossover', 'xdb_0596', 'machine_chest_press', 'xdb_0577', 'bulgarian_split_squat',
  'xdb_1760', 'xdb_1459', 'xdb_0336', 'calf_raise', 'face_pull', 'rear_delt_fly', 'xdb_0178', 'french_press',
  'xdb_0060', 'xdb_0372', 'xdb_1326', 'xdb_0017', 'dumbbell_fly', 'xdb_0227', 't_bar_row', 'xdb_0238',
  'xdb_0042', 'xdb_0117', 'upright_row', 'xdb_0406', 'xdb_0095', 'xdb_0431', 'xdb_0549',
  'plank', 'crunch', 'hanging_leg_raise', 'side_plank', 'pallof_press',
];
const POPULAR_INDEX = new Map(POPULAR_EXERCISE_SLUGS.map((s, i) => [s, i]));

/** Место в списке популярных (0 — самое ходовое) или undefined. */
export const popularRank = (slug: string): number | undefined => POPULAR_INDEX.get(slug);

/** Ходовое упражнение — из популярных или из ядра; остальное — «реже используют». */
export const isCommonExercise = (slug: string): boolean => POPULAR_INDEX.has(slug) || CORE_EXERCISE_SLUGS.has(slug);
