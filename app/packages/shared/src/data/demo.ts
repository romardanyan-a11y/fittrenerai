import type { Client, MuscleReadiness, WorkoutSummary, BodyMeasurement, NutritionDay, ProgressSeries } from '../dto.js';
import type { MuscleSlug } from '../enums.js';
import { MUSCLE_GROUPS } from './muscles.js';

/** Raw readiness map per client (muscle slug → score 0..100). Missing = null (idle). */
export const DEMO_READINESS: Record<string, Partial<Record<MuscleSlug, number>>> = {
  cl_anna: {
    chest: 42, front_delts: 55, triceps: 60, back: 88, lats: 90, biceps: 84,
    quads: 72, hamstrings: 70, glutes: 75, shoulders: 58, side_delts: 62, rear_delts: 80,
    abs: 86, calves: 91, traps: 78, forearms: 82, lower_back: 68,
  },
  cl_mikhail: {
    chest: 80, front_delts: 76, triceps: 72, back: 38, lats: 35, biceps: 44,
    quads: 90, hamstrings: 88, glutes: 85, shoulders: 70, side_delts: 74, rear_delts: 50,
    abs: 65, calves: 80, traps: 40, forearms: 60, lower_back: 30,
  },
  cl_dmitry: {
    chest: 64, front_delts: 60, triceps: 58, back: 62, lats: 66, biceps: 70,
    quads: 48, hamstrings: 44, glutes: 50, shoulders: 72, side_delts: 75, rear_delts: 68,
    abs: 80, calves: 55, traps: 70, forearms: 74, lower_back: 52,
  },
};

export const DEMO_CLIENTS: Client[] = [
  {
    id: 'cl_anna', fullName: 'Анна Соколова', sex: 'female', heightCm: 168, currentWeightKg: 62,
    experienceLevel: 'intermediate', primaryGoal: 'Рельеф и тонус', environment: 'studio',
    notes: 'Тренируется 3 раза в неделю', status: 'active', avgReadiness: null, lastVisit: '2 дн', todayWorkouts: 1,
  },
  {
    id: 'cl_mikhail', fullName: 'Михаил Орлов', sex: 'male', heightCm: 182, currentWeightKg: 88,
    experienceLevel: 'advanced', primaryGoal: 'Набор массы', environment: 'gym',
    notes: 'Соревновательный пауэрлифтинг', status: 'active', avgReadiness: null, lastVisit: 'вчера', todayWorkouts: 0,
  },
  {
    id: 'cl_dmitry', fullName: 'Дмитрий Кузнецов', sex: 'male', heightCm: 175, currentWeightKg: 79,
    experienceLevel: 'beginner', primaryGoal: 'Похудение', environment: 'home',
    notes: 'Новичок, 2 раза в неделю', status: 'active', avgReadiness: null, lastVisit: '5 дн', todayWorkouts: 1,
  },
];

export const DEMO_CONSTRAINTS: Record<string, { type: string; description: string; bodyPart?: string }[]> = {
  cl_anna: [{ type: 'injury', description: 'Боль в правом плече при жиме над головой', bodyPart: 'shoulders' }],
  cl_mikhail: [],
  cl_dmitry: [{ type: 'note', description: 'Избегать осевой нагрузки на позвоночник', bodyPart: 'lower_back' }],
};

export const DEMO_RECENT: Record<string, WorkoutSummary[]> = {
  cl_anna: [
    { id: 'w1', title: 'Грудь + трицепс', icon: '🏋', setsCount: 12, tonnage: 5.4, daysAgo: 2 },
    { id: 'w2', title: 'Спина + бицепс', icon: '🏋', setsCount: 14, tonnage: 6.1, daysAgo: 5 },
    { id: 'w3', title: 'Ноги', icon: '🦵', setsCount: 16, tonnage: 9.2, daysAgo: 8 },
  ],
  cl_mikhail: [
    { id: 'w4', title: 'Ноги (тяжёлый)', icon: '🦵', setsCount: 18, tonnage: 14.8, daysAgo: 1 },
    { id: 'w5', title: 'Жимовой день', icon: '🏋', setsCount: 15, tonnage: 11.2, daysAgo: 4 },
  ],
  cl_dmitry: [
    { id: 'w6', title: 'Всё тело A', icon: '💪', setsCount: 10, tonnage: 3.8, daysAgo: 5 },
  ],
};

export const DEMO_MEASUREMENTS: Record<string, BodyMeasurement[]> = {
  cl_anna: [
    { id: 'm1', measuredAt: '2026-06-20', weightKg: 62, chestCm: 88, waistCm: 68, armCm: 28, thighCm: 56 },
    { id: 'm2', measuredAt: '2026-06-06', weightKg: 63.2, chestCm: 89, waistCm: 70, armCm: 28, thighCm: 57 },
    { id: 'm3', measuredAt: '2026-05-23', weightKg: 64, chestCm: 90, waistCm: 71, armCm: 27, thighCm: 57 },
  ],
  cl_mikhail: [
    { id: 'm4', measuredAt: '2026-06-25', weightKg: 88, chestCm: 112, waistCm: 86, armCm: 42, thighCm: 64 },
    { id: 'm5', measuredAt: '2026-06-11', weightKg: 87, chestCm: 111, waistCm: 85, armCm: 41, thighCm: 63 },
  ],
  cl_dmitry: [
    { id: 'm6', measuredAt: '2026-06-26', weightKg: 79, chestCm: 100, waistCm: 92, armCm: 33, thighCm: 58 },
    { id: 'm7', measuredAt: '2026-06-12', weightKg: 81, chestCm: 101, waistCm: 95, armCm: 33, thighCm: 59 },
  ],
};

export const DEMO_NUTRITION: Record<string, NutritionDay> = {
  cl_anna: {
    targetKcal: 1900, consumedKcal: 1240,
    protein: { current: 92, target: 130 }, fat: { current: 41, target: 60 }, carbs: { current: 120, target: 190 },
    meals: [
      { id: 'me1', name: 'Овсянка + яйца', kcal: 420, time: '08:30' },
      { id: 'me2', name: 'Курица + рис', kcal: 560, time: '13:00' },
      { id: 'me3', name: 'Творог', kcal: 260, time: '16:30' },
    ],
  },
  cl_mikhail: {
    targetKcal: 3200, consumedKcal: 2380,
    protein: { current: 180, target: 220 }, fat: { current: 70, target: 90 }, carbs: { current: 240, target: 360 },
    meals: [
      { id: 'me4', name: 'Омлет 5 яиц', kcal: 620, time: '07:30' },
      { id: 'me5', name: 'Говядина + гречка', kcal: 880, time: '13:00' },
      { id: 'me6', name: 'Гейнер', kcal: 880, time: '17:00' },
    ],
  },
  cl_dmitry: {
    targetKcal: 1700, consumedKcal: 1520,
    protein: { current: 110, target: 120 }, fat: { current: 48, target: 55 }, carbs: { current: 150, target: 160 },
    meals: [
      { id: 'me7', name: 'Тост + авокадо', kcal: 380, time: '09:00' },
      { id: 'me8', name: 'Индейка + овощи', kcal: 520, time: '14:00' },
      { id: 'me9', name: 'Рыба + салат', kcal: 620, time: '19:30' },
    ],
  },
};

export const DEMO_PROGRESS: Record<string, ProgressSeries[]> = {
  cl_anna: [
    {
      metric: 'Объём, т',
      points: [
        { label: '7 нед. назад', value: 14 }, { label: '6 нед. назад', value: 16 }, { label: '5 нед. назад', value: 15 },
        { label: '4 нед. назад', value: 18 }, { label: '3 нед. назад', value: 19 }, { label: '2 нед. назад', value: 21 },
        { label: '1 нед. назад', value: 20 }, { label: 'сейчас', value: 23 },
      ],
      records: [
        { label: 'Жим лёжа', value: '47.5 кг × 6', date: '20.06' },
        { label: 'Присед', value: '70 кг × 8', date: '12.06' },
      ],
    },
    {
      metric: 'Максимум · Жим лёжа',
      points: [
        { label: '7 нед. назад', value: 50 }, { label: '6 нед. назад', value: 51 }, { label: '5 нед. назад', value: 52 },
        { label: '4 нед. назад', value: 52 }, { label: '3 нед. назад', value: 54 }, { label: '2 нед. назад', value: 55 },
        { label: '1 нед. назад', value: 56 }, { label: 'сейчас', value: 58 },
      ],
      records: [{ label: 'Максимум на раз · жим', value: '58 кг', date: '20.06' }],
    },
    {
      metric: 'Вес тела',
      points: [
        { label: '7 нед. назад', value: 64 }, { label: '6 нед. назад', value: 64 }, { label: '5 нед. назад', value: 63.4 },
        { label: '4 нед. назад', value: 63.2 }, { label: '3 нед. назад', value: 63 }, { label: '2 нед. назад', value: 62.6 },
        { label: '1 нед. назад', value: 62.3 }, { label: 'сейчас', value: 62 },
      ],
      records: [{ label: 'Минимум', value: '62 кг', date: '20.06' }],
    },
  ],
};

/** Build the full 20-muscle readiness list for a client (nulls for unseen muscles). */
export function buildReadiness(clientId: string): MuscleReadiness[] {
  const raw = DEMO_READINESS[clientId] ?? {};
  return MUSCLE_GROUPS.map((m) => {
    const score = raw[m.slug] ?? null;
    return {
      muscle: m.slug,
      score,
      status: score == null ? null : score >= 75 ? 'ready' : score >= 40 ? 'partial' : 'fatigued',
    };
  });
}
