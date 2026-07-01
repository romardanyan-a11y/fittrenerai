import type { MuscleGroup } from '../dto.js';

/** 20 muscle groups with hierarchy (08_EXERCISE_SEED_DATA). */
export const MUSCLE_GROUPS: MuscleGroup[] = [
  { slug: 'chest', nameRu: 'Грудь', nameEn: 'Chest', parentSlug: null },
  { slug: 'back', nameRu: 'Спина', nameEn: 'Back', parentSlug: null },
  { slug: 'lats', nameRu: 'Широчайшие', nameEn: 'Lats', parentSlug: 'back' },
  { slug: 'traps', nameRu: 'Трапеции', nameEn: 'Traps', parentSlug: 'back' },
  { slug: 'shoulders', nameRu: 'Плечи', nameEn: 'Shoulders', parentSlug: null },
  { slug: 'front_delts', nameRu: 'Передняя дельта', nameEn: 'Front Delts', parentSlug: 'shoulders' },
  { slug: 'side_delts', nameRu: 'Средняя дельта', nameEn: 'Side Delts', parentSlug: 'shoulders' },
  { slug: 'rear_delts', nameRu: 'Задняя дельта', nameEn: 'Rear Delts', parentSlug: 'shoulders' },
  { slug: 'biceps', nameRu: 'Бицепс', nameEn: 'Biceps', parentSlug: null },
  { slug: 'triceps', nameRu: 'Трицепс', nameEn: 'Triceps', parentSlug: null },
  { slug: 'forearms', nameRu: 'Предплечья', nameEn: 'Forearms', parentSlug: null },
  { slug: 'quads', nameRu: 'Квадрицепс', nameEn: 'Quads', parentSlug: null },
  { slug: 'hamstrings', nameRu: 'Бицепс бедра', nameEn: 'Hamstrings', parentSlug: null },
  { slug: 'glutes', nameRu: 'Ягодицы', nameEn: 'Glutes', parentSlug: null },
  { slug: 'calves', nameRu: 'Икры', nameEn: 'Calves', parentSlug: null },
  { slug: 'abs', nameRu: 'Пресс', nameEn: 'Abs', parentSlug: null },
  { slug: 'obliques', nameRu: 'Косые мышцы', nameEn: 'Obliques', parentSlug: 'abs' },
  { slug: 'lower_back', nameRu: 'Поясница', nameEn: 'Lower Back', parentSlug: 'back' },
  { slug: 'adductors', nameRu: 'Приводящие', nameEn: 'Adductors', parentSlug: null },
  { slug: 'abductors', nameRu: 'Отводящие', nameEn: 'Abductors', parentSlug: null },
];

/** Body-part filter buckets shown as chips in the exercise DB (README A4). */
export const CATEGORIES = ['Грудь', 'Спина', 'Ноги', 'Плечи', 'Руки', 'Кор'] as const;
export type Category = (typeof CATEGORIES)[number];
