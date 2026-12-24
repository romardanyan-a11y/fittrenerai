import { z } from 'zod';
import {
  ROLES, SEX, EXPERIENCE_LEVELS, ENVIRONMENTS, CONSTRAINT_TYPES, INVOLVEMENT,
  EQUIPMENT, MOVEMENT_TYPES, WORKOUT_STATUS, PLAN_CODES, MUSCLE_SLUGS, READINESS_STATUS,
} from './enums.js';

/* ------------------------------- API envelope ------------------------------- */
export interface ApiError {
  code: string;
  message: string;
}
export interface ApiEnvelope<T> {
  data: T | null;
  error: ApiError | null;
}

/* --------------------------------- Auth ------------------------------------- */
export const SessionSchema = z.object({
  user: z.object({
    id: z.string(),
    displayName: z.string(),
    telegramUserId: z.string().nullable().optional(),
    /** своя загруженная фотка — приоритетнее telegramPhotoUrl */
    avatarFileId: z.string().nullable().optional(),
    /** photo_url из initData, готовая внешняя ссылка (не file_id) */
    telegramPhotoUrl: z.string().nullable().optional(),
  }),
  tenant: z.object({ id: z.string(), name: z.string(), type: z.string() }),
  role: z.enum(ROLES),
  sessionToken: z.string(),
  /** Открыл ссылку другого тренера: спросить. До ответа человек остаётся, где был. */
  coachSwitch: z.object({ code: z.string(), coachName: z.string(), leaving: z.string().nullable() }).optional(),
});
export type Session = z.infer<typeof SessionSchema>;

/* --------------------------------- Muscles ---------------------------------- */
export const MuscleGroupSchema = z.object({
  slug: z.enum(MUSCLE_SLUGS),
  nameRu: z.string(),
  nameEn: z.string(),
  parentSlug: z.enum(MUSCLE_SLUGS).nullable(),
});
export type MuscleGroup = z.infer<typeof MuscleGroupSchema>;

/** Per-muscle readiness used by anatomy map + grid view. */
export const MuscleReadinessSchema = z.object({
  muscle: z.enum(MUSCLE_SLUGS),
  score: z.number().min(0).max(100).nullable(),
  status: z.enum(READINESS_STATUS).nullable(),
  explanation: z.string().optional(),
  /** Персональный множитель восстановления клиента (одинаков для всех мышц) — для прогноза ETA/слайдера на фронте. */
  recoveryMultiplier: z.number().optional(),
  /** На сколько процентов привычки (сон, белок, вода, без алкоголя — сегодня или вчера) ускорили восстановление. */
  habitBoostPct: z.number().optional(),
});
export type MuscleReadiness = z.infer<typeof MuscleReadinessSchema>;

/* --------------------------------- Clients ---------------------------------- */
/**
 * Ответы анкеты, которые подстраивают приложение, — хранятся в Client.questionnaire.
 * Каждое поле что-то меняет: focus — акцент программы, avoidExerciseIds — чего в ней не
 * будет, trainTime — время в расписании, nutritionMode — напоминания о еде, pace — норма
 * калорий, diet — план питания и советы ИИ, motivation — какие напоминания включить.
 */
export const ANKETA_FOCUS = ['Грудь', 'Спина', 'Ноги', 'Ягодицы', 'Плечи', 'Руки', 'Кор'] as const;
/**
 * Как тренер работает с клиентом (отмечает тренер): офлайн — в зале вместе, онлайн — клиент
 * занимается сам по программе, тренер на связи, гибрид — то так, то так.
 */
export const TRAIN_FORMATS = ['offline', 'online', 'hybrid'] as const;
export type TrainFormat = (typeof TRAIN_FORMATS)[number];
export const AnketaSchema = z.object({
  focus: z.array(z.enum(ANKETA_FOCUS)).max(4).optional(),
  avoidExerciseIds: z.array(z.string().max(64)).max(10).optional(),
  trainTime: z.enum(['morning', 'day', 'evening', 'any']).optional(),
  nutritionMode: z.enum(['photo', 'basic', 'off']).optional(),
  pace: z.enum(['calm', 'moderate', 'fast']).optional(),
  diet: z.array(z.string().max(40)).max(6).optional(),
  motivation: z.array(z.string().max(40)).max(6).optional(),
  trainFormat: z.enum(TRAIN_FORMATS).optional(),
});
export type Anketa = z.infer<typeof AnketaSchema>;

export const ClientSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  sex: z.enum(SEX).nullable(),
  birthDate: z.string().nullable().optional(),
  heightCm: z.number().nullable().optional(),
  currentWeightKg: z.number().nullable().optional(),
  experienceLevel: z.enum(EXPERIENCE_LEVELS).nullable(),
  primaryGoal: z.string().nullable(),
  environment: z.enum(ENVIRONMENTS).nullable(),
  /** активность вне зала (анкета) — коэффициент калорий */
  activityLevel: z.enum(['sedentary', 'light', 'active', 'heavy']).nullable().optional(),
  notes: z.string().nullable().optional(),
  status: z.string().default('active'),
  /** average readiness 0..100 for list view */
  avgReadiness: z.number().nullable().optional(),
  lastVisit: z.string().nullable().optional(),
  todayWorkouts: z.number().optional(),
  /** file_id в Telegram — картинка строится через lib/media.ts photoUrl() */
  avatarFileId: z.string().nullable().optional(),
  /** ответы анкеты, подстраивающие приложение (клиенту — в /me/client, тренеру — в карточке клиента) */
  anketa: AnketaSchema.nullable().optional(),
  /** это карточка самого тренера — он проверяет на себе клиентские экраны */
  self: z.boolean().optional(),
  /** в списке клиентов: тренировки этой недели по дням, пн…вс */
  weekDays: z.array(z.number()).optional(),
  /** пауза сейчас: болеет, травма, отпуск — до какого дня (включительно) */
  pause: z.object({ reason: z.enum(['sick', 'injury', 'vacation']), until: z.string() }).nullable().optional(),
});
export type Client = z.infer<typeof ClientSchema>;

export const ClientConstraintSchema = z.object({
  id: z.string(),
  type: z.enum(CONSTRAINT_TYPES),
  bodyPart: z.string().nullable().optional(),
  description: z.string(),
  severity: z.string().nullable().optional(),
  active: z.boolean().default(true),
});
export type ClientConstraint = z.infer<typeof ClientConstraintSchema>;

export const CreateClientSchema = z.object({
  fullName: z.string().min(1),
  sex: z.enum(SEX).optional(),
  experienceLevel: z.enum(EXPERIENCE_LEVELS).optional(),
  primaryGoal: z.string().optional(),
  currentWeightKg: z.number().optional(),
  environment: z.enum(ENVIRONMENTS).optional(),
  notes: z.string().optional(),
});
export type CreateClient = z.infer<typeof CreateClientSchema>;

/* -------------------------------- Exercises --------------------------------- */
export const ExerciseSchema = z.object({
  id: z.string(),
  slug: z.string(),
  nameRu: z.string(),
  nameEn: z.string(),
  movementType: z.enum(MOVEMENT_TYPES).nullable(),
  equipment: z.array(z.enum(EQUIPMENT)),
  primaryMuscles: z.array(z.enum(MUSCLE_SLUGS)),
  secondaryMuscles: z.array(z.enum(MUSCLE_SLUGS)).default([]),
  /** body part bucket for the filter chips (Грудь/Спина/...) */
  category: z.string(),
  /** technique media id reference (GIF) or null */
  mediaId: z.string().nullable().optional(),
  /** русское описание техники выполнения (из каталога) — легаси-полотно, фолбэк */
  techniqueRu: z.string().nullable().optional(),
  /** та же техника структурой: шаги, частые ошибки, совет. Есть не у всех — фолбэк на techniqueRu */
  techniqueJson: z.object({
    steps: z.array(z.string()),
    mistakes: z.array(z.string()).optional(),
    tips: z.array(z.string()).optional(),
    breathing: z.string().optional(),
  }).nullable().optional(),
});
export type Exercise = z.infer<typeof ExerciseSchema>;

/* -------------------------------- Workouts ---------------------------------- */
export const WorkoutSetSchema = z.object({
  id: z.string().optional(),
  setIndex: z.number(),
  weight: z.number(),
  reps: z.number(),
  rpe: z.number().nullable(),
  done: z.boolean().default(false),
  /** повторы по плану (из программы) — с ними подсказка «8 из 10 — вес тяжеловат» */
  plannedReps: z.number().nullable().optional(),
  /** вес по плану: телефон возвращает его с подходом после «Вернуть как было» («Мало времени») */
  plannedWeight: z.number().nullable().optional(),
  hasMedia: z.boolean().optional(),
  /** заметка к подходу: «левое плечо щёлкает», «последний в раскачку».
   *  Свободный комментарий — то, чем таблица берёт и чего не было в приложении. */
  note: z.string().max(280).nullable().optional(),
  /** разминка: в подсчётах подходов, тоннажа, усталости и рекордов не участвует */
  setType: z.string().optional(),
});
export type WorkoutSet = z.infer<typeof WorkoutSetSchema>;

export const WorkoutExerciseSchema = z.object({
  id: z.string(),
  exerciseId: z.string(),
  name: z.string(),
  muscles: z.array(z.enum(MUSCLE_SLUGS)),
  /**
   * Честная разбивка нагрузки (жим лёжа — не только грудь, ещё трицепс и
   * передняя дельта, просто меньше). `muscles` выше остаётся как есть — просто
   * список для подписи в шапке карточки; вес для карты нагрузки — здесь.
   * Опционально: у старых сохранённых тренировок его нет.
   */
  muscleLoad: z.array(z.object({ slug: z.enum(MUSCLE_SLUGS), contribution: z.number() })).optional(),
  mediaId: z.string().nullable().optional(),
  orderIndex: z.number(),
  /** метка суперсета: упражнения с одинаковой меткой выполняются связкой */
  supersetGroup: z.string().nullable().optional(),
  /** отдых после подхода, сек: из программы (по роли упражнения) или как выбрал человек в таймере */
  restSeconds: z.number().int().nullable().optional(),
  /** план из программы: целевое RPE (→ «запас 2») и темп (3-1-1-0) — для подсказок по ходу */
  targetRpe: z.number().nullable().optional(),
  tempo: z.string().nullable().optional(),
  /** диапазон повторов из программы (двойная прогрессия): с ним «На следующий раз» */
  repsMin: z.number().int().nullable().optional(),
  repsMax: z.number().int().nullable().optional(),
  /** previous-session best for delta badge */
  prev: z.object({ weight: z.number(), reps: z.number() }).nullable().optional(),
  /** комментарий к упражнению («сиденье на 4») */
  note: z.string().nullable().optional(),
  /** подсказка программы к упражнению дня: «С паузой 2 с на груди» */
  planNote: z.string().nullable().optional(),
  /** не в основном зале, тренажёр: новый ли он здесь и что было на нём в основном зале */
  gym: z.object({ newHere: z.boolean(), home: z.object({ weight: z.number(), reps: z.number() }).nullable() }).nullable().optional(),
  sets: z.array(WorkoutSetSchema),
});
export type WorkoutExercise = z.infer<typeof WorkoutExerciseSchema>;

export const WorkoutSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  title: z.string().nullable(),
  status: z.enum(WORKOUT_STATUS),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  /** веса снижены по самочувствию дня и восстановлению мышц: на сколько %, почему, стоят ли сейчас */
  loadAdjust: z.object({ pct: z.number(), reasons: z.array(z.string()), applied: z.boolean() }).nullable().optional(),
  /** комментарий к тренировке */
  note: z.string().nullable().optional(),
  /** зал (ClientGym); null — залов у клиента нет */
  gymId: z.string().nullable().optional(),
  /** очная (запись тренера) или своя: очную клиент не удаляет — «Удалить» ему не показываем */
  mode: z.enum(['inperson', 'online']).optional(),
  /** неделя программы: на разгрузке вес ниже специально */
  programWeek: z.number().int().nullable().optional(),
  /** день этой недели: по нему «Мало времени» узнаёт основные упражнения */
  programDay: z.number().int().nullable().optional(),
  exercises: z.array(WorkoutExerciseSchema),
});
export type Workout = z.infer<typeof WorkoutSchema>;

/** Отпечаток тренировки: столбик на сделанный подход, высота 0..1; разминки в нём нет. */
export const WorkoutPrintSchema = z.object({
  bars: z.array(z.object({ h: z.number(), exercise: z.number(), record: z.boolean() })),
});
export type WorkoutPrintData = z.infer<typeof WorkoutPrintSchema>;

export const WorkoutSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  icon: z.string().optional(),
  setsCount: z.number(),
  /** тонны */
  tonnage: z.number(),
  daysAgo: z.number(),
  /** дата завершения, YYYY-MM-DD (местная) */
  date: z.string().optional(),
  /** когда завершена (ISO) — по ней «обычно тренируешься в вт и чт около 19:00» */
  at: z.string().optional(),
  /** день программы, если тренировка по ней */
  program: z.object({ week: z.number(), day: z.number() }).optional(),
  /** длительность в минутах: по ней считается темп человека (нет у забытых и старых) */
  minutes: z.number().nullable().optional(),
  print: WorkoutPrintSchema.optional(),
});
export type WorkoutSummary = z.infer<typeof WorkoutSummarySchema>;

/* ------------------------------ Measurements -------------------------------- */
export const BodyMeasurementSchema = z.object({
  id: z.string(),
  measuredAt: z.string(),
  weightKg: z.number().nullable(),
  chestCm: z.number().nullable().optional(),
  waistCm: z.number().nullable().optional(),
  armCm: z.number().nullable().optional(),
  thighCm: z.number().nullable().optional(),
  /** значения нестандартных зон: { z_shoulders: 121.5 } */
  extra: z.record(z.string(), z.number()).nullable().optional(),
});
export type BodyMeasurement = z.infer<typeof BodyMeasurementSchema>;

/**
 * Зона замера. Пять стандартных (вес, грудь, талия, рука, бедро) — колонки в БД,
 * всё остальное (плечи, ягодицы, икры…) тренер заводит сам, значения идут в extra.
 */
export const MeasurementZoneSchema = z.object({
  key: z.string().min(1).max(32),
  label: z.string().min(1).max(24),
  unit: z.enum(['кг', 'см']),
  step: z.number().min(0.1).max(10),
});
export type MeasurementZone = z.infer<typeof MeasurementZoneSchema>;

/** Набор по умолчанию — то, что тренер видел до появления настройки зон. */
export const DEFAULT_MEASUREMENT_ZONES: MeasurementZone[] = [
  { key: 'weightKg', label: 'Вес', unit: 'кг', step: 1 },
  { key: 'chestCm', label: 'Грудь', unit: 'см', step: 1 },
  { key: 'waistCm', label: 'Талия', unit: 'см', step: 1 },
  { key: 'armCm', label: 'Рука', unit: 'см', step: 1 },
  { key: 'thighCm', label: 'Бедро', unit: 'см', step: 1 },
];

/** Ключи, которые лежат в собственных колонках BodyMeasurement. */
export const STANDARD_ZONE_KEYS = ['weightKg', 'chestCm', 'waistCm', 'armCm', 'thighCm'] as const;

/* --------------------------------- Nutrition (demo) ------------------------- */
export const NutritionDaySchema = z.object({
  targetKcal: z.number(),
  /** откуда нормы: coach — задал тренер, auto — посчитаны по анкете */
  targetsSource: z.enum(['coach', 'auto']).optional(),
  /** нормы по анкете (для «вернуть расчёт» в редакторе плана) */
  autoTargets: z.object({ kcal: z.number(), protein: z.number(), fat: z.number(), carbs: z.number() }).optional(),
  consumedKcal: z.number(),
  protein: z.object({ current: z.number(), target: z.number() }),
  fat: z.object({ current: z.number(), target: z.number() }),
  carbs: z.object({ current: z.number(), target: z.number() }),
  // Б/Ж/У приёма — необязательные: их вписывают не всегда, а 0 в дневнике читался бы как «ноль белка»
  meals: z.array(z.object({
    id: z.string(), name: z.string(), kcal: z.number(), time: z.string(),
    protein: z.number().optional(), fat: z.number().optional(), carbs: z.number().optional(),
    // приём пищи: у старых записей его нет — сервер берёт по времени записи
    meal: z.enum(['breakfast', 'lunch', 'snack', 'dinner']).optional(),
    grams: z.number().nullable().optional(),
    source: z.enum(['manual', 'photo', 'text', 'label', 'repeat', 'recipe']).nullable().optional(),
    /** фото тарелки, по которому распознано (id из photos) */
    photoId: z.string().nullable().optional(),
  })),
  /** фото тарелок этого дня: fileId — для /media/<fileId> */
  photos: z.array(z.object({ id: z.string(), fileId: z.string() })).optional(),
  /** комментарии тренера к приёмам пищи этого дня */
  comments: z.array(z.object({ meal: z.enum(['breakfast', 'lunch', 'snack', 'dinner']), text: z.string(), at: z.string() })).optional(),
  /** вода за день: стаканы по 250 мл и норма */
  water: z.object({ glasses: z.number(), goal: z.number() }).optional(),
  /** вечернее напоминание о еде включено — приходит только самому человеку */
  reminders: z.boolean().optional(),
  /** день дневника «YYYY-MM-DD» по часам человека */
  date: z.string().optional(),
  /** семь дней, заканчивая `date`: сколько съедено — для полоски недели */
  week: z.array(z.object({ date: z.string(), kcal: z.number() })).optional(),
});
export type NutritionDay = z.infer<typeof NutritionDaySchema>;
export type MealSlot = 'breakfast' | 'lunch' | 'snack' | 'dinner';

/** Еда, распознанная ИИ по фото или тексту: порция в граммах и её КБЖУ. */
export const FoodItemSchema = z.object({
  name: z.string().min(1).max(80),
  // 0 — вес неизвестен (частая еда, записанная когда-то вручную без граммов)
  grams: z.number().int().min(0).max(3000),
  kcal: z.number().int().min(0).max(5000),
  protein: z.number().int().min(0).max(500),
  fat: z.number().int().min(0).max(500),
  carbs: z.number().int().min(0).max(1000),
});
export type FoodItem = z.infer<typeof FoodItemSchema>;
export interface FoodRecognition {
  items: FoodItem[];
  /** что на фото не видно, но сильно меняет калории (масло, соус, сахар) */
  note: string | null;
  /** на фото не еда — показываем это, а не пустой список */
  notFood: boolean;
  /** сколько распознаваний осталось в этом месяце */
  left: number | null;
  /** фото сохранено в дневник (когда есть хранилище) — передать при записи */
  photoId?: string | null;
  /** этикетка упаковки: items — на 100 г, packageGrams — масса нетто, если видна */
  label?: { packageGrams: number | null };
}

/** Частая еда и вчерашние приёмы — для записи в один тап. */
export interface QuickFoods {
  frequent: Array<FoodItem & { times: number; meal: MealSlot | null }>;
  yesterday: Array<{ meal: MealSlot; kcal: number; items: FoodItem[] }>;
}

/* AI-план питания: примерный дневной рацион под цель/КБЖУ (тренер подтверждает) */
export const NutritionPlanMealSchema = z.object({
  name: z.string(),
  time: z.string(),
  kcal: z.number(),
  protein: z.number(),
  fat: z.number(),
  carbs: z.number(),
  items: z.array(z.string()).max(12),
});
export const NutritionPlanSchema = z.object({
  targetKcal: z.number(),
  protein: z.number(),
  fat: z.number(),
  carbs: z.number(),
  goal: z.string(),
  meals: z.array(NutritionPlanMealSchema).max(8),
  notes: z.string().nullable().optional(),
});
export type NutritionPlan = z.infer<typeof NutritionPlanSchema>;
/**
 * План, который тренер правит руками: те же поля, но с разумными границами — опечатка
 * «20000 ккал» не должна уехать клиенту.
 */
export const NutritionPlanInputSchema = z.object({
  targetKcal: z.number().int().min(800).max(6000),
  protein: z.number().int().min(20).max(400),
  fat: z.number().int().min(10).max(300),
  carbs: z.number().int().min(0).max(900),
  goal: z.string().max(40),
  meals: z.array(z.object({
    name: z.string().trim().min(1).max(40),
    time: z.string().max(10),
    kcal: z.number().int().min(0).max(3000),
    protein: z.number().int().min(0).max(300),
    fat: z.number().int().min(0).max(300),
    carbs: z.number().int().min(0).max(500),
    items: z.array(z.string().trim().min(1).max(120)).max(12),
  })).min(1).max(8),
  notes: z.string().max(600).nullable().optional(),
});
/** Нормы на день, которые задал тренер (поверх расчёта по анкете). */
export const NutritionTargetsInputSchema = z.object({
  kcal: z.number().int().min(800).max(6000),
  protein: z.number().int().min(20).max(400),
  fat: z.number().int().min(10).max(300),
  carbs: z.number().int().min(0).max(900),
});
export type NutritionTargetsInput = z.infer<typeof NutritionTargetsInputSchema>;
/** Последний сохранённый план клиента и когда его составили. */
export const SavedNutritionPlanSchema = z.object({ plan: NutritionPlanSchema, savedAt: z.string() });
export type SavedNutritionPlan = z.infer<typeof SavedNutritionPlanSchema>;

/* --------------------------------- Progress --------------------------------- */
export const ProgressSeriesSchema = z.object({
  metric: z.string(),
  points: z.array(z.object({ label: z.string(), value: z.number() })),
  records: z.array(z.object({ label: z.string(), value: z.string(), date: z.string() })),
});
export type ProgressSeries = z.infer<typeof ProgressSeriesSchema>;

/* --------------------------------- Billing ---------------------------------- */
export const PlanSchema = z.object({
  code: z.enum(PLAN_CODES),
  name: z.string(),
  /** тренер или занимающийся сам */
  audience: z.enum(['coach', 'self']),
  priceMonthlyRub: z.number(),
  /** за год (−20 % у тренеров); null — помесячно */
  priceYearlyRub: z.number().nullable(),
  maxClients: z.number(),
  /** в продаже; старый «Pro» — только у тех, кому подарен */
  public: z.boolean(),
  features: z.array(z.string()),
});
export type Plan = z.infer<typeof PlanSchema>;

export const SubscriptionSchema = z.object({
  planCode: z.enum(PLAN_CODES),
  /** active | trialing | past_due | canceled; grace — оплата ещё не подключена, всё открыто */
  status: z.string(),
  currentClients: z.number(),
  maxClients: z.number(),
  currentPeriodEnd: z.string(),
  /** coach | self — кому показывать какие тарифы */
  audience: z.enum(['coach', 'self']).optional(),
  /** онлайн-оплата подключена (ЮKassa) */
  billingLive: z.boolean().optional(),
  /** пробный период: до какого дня */
  trialEndsAt: z.string().nullable().optional(),
  /** скидка первых тренеров, % (навсегда), и сколько мест осталось */
  discountPct: z.number().optional(),
  foundingLeft: z.number().optional(),
  /** продлится сам или закончится в конце периода */
  cancelAtPeriodEnd: z.boolean().optional(),
  /** сохранённая карта для автопродления («Карта •• 4444»); null — карты нет */
  savedMethod: z.string().nullable().optional(),
  /** пока оплата не подключена: человек уже в листе ожидания Pro */
  waitlisted: z.boolean().optional(),
});
export type Subscription = z.infer<typeof SubscriptionSchema>;

/* ------------------------- Training packages (client) ------------------------ */
/** Пакет тренировок «N занятий за X ₽»: главный денежный объект тренера. */
export const TrainingPackageSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  /** у абонемента на срок — 0: занятия не списываются, usedSessions считает посещения */
  totalSessions: z.number().int().min(0),
  usedSessions: z.number().int().min(0),
  priceRub: z.number().min(0),
  status: z.enum(['active', 'exhausted', 'archived']),
  /** Списывать занятие само при завершении тренировки в приложении. */
  autoDeduct: z.boolean(),
  purchasedAt: z.string(),
  note: z.string().nullable().optional(),
  /** абонемент на срок (08.10.2026): месяцами или днями, действует до endsAt (YYYY-MM-DD) */
  periodMonths: z.number().int().nullable().optional(),
  periodDays: z.number().int().nullable().optional(),
  endsAt: z.string().nullable().optional(),
});
export type TrainingPackage = z.infer<typeof TrainingPackageSchema>;

export const CreatePackageSchema = z.object({
  /** занятий в пакете; у абонемента на срок — не нужно (0) */
  totalSessions: z.number().int().min(0).max(200),
  /** абонемент на срок: месяцев (1–24) или дней (1–730) — тогда занятия не считаются */
  periodMonths: z.number().int().min(1).max(24).optional(),
  periodDays: z.number().int().min(1).max(730).optional(),
  priceRub: z.number().min(0).max(1_000_000),
  /** По умолчанию списываем сами — так работало раньше и так удобнее большинству. */
  autoDeduct: z.boolean().optional(),
  note: z.string().max(200).optional(),
});
export type CreatePackage = z.infer<typeof CreatePackageSchema>;

/* ------------------------------ Program templates ---------------------------- */
export const TemplateExerciseSchema = z.object({
  exerciseId: z.string(),
  name: z.string(),
  sets: z.number().int().min(1),
  reps: z.number().int().min(1),
  weightKg: z.number().nullable(),
});
export const WorkoutTemplateSchema = z.object({
  id: z.string(),
  title: z.string(),
  exercises: z.array(TemplateExerciseSchema),
  createdAt: z.string(),
});
export type WorkoutTemplate = z.infer<typeof WorkoutTemplateSchema>;
export type TemplateExercise = z.infer<typeof TemplateExerciseSchema>;

/* ------------------------- Post-workout report (Telegram) -------------------- */
/** Отчёт клиенту после тренировки: тоннаж, PR, дельты, стрик. */
export const WorkoutReportSchema = z.object({
  workoutId: z.string(),
  clientName: z.string(),
  title: z.string(),
  doneSets: z.number(),
  totalSets: z.number(),
  tonnageKg: z.number(),
  calories: z.number().nullable(),
  durationMinutes: z.number().nullable(),
  prs: z.array(z.object({ exercise: z.string(), e1rm: z.number(), prevE1rm: z.number().nullable() })),
  streakWeeks: z.number(),
  /** первая тренировка этой недели — серия недель выросла (повод отметить веху) */
  firstOfWeek: z.boolean().optional(),
  /** 1–2 факта из настоящих цифр: «Самый большой тоннаж за месяц» */
  facts: z.array(z.string()).optional(),
  /** прогноз восстановления нагруженных мышц («грудь восстановится к четвергу») */
  recovery: z.string().nullable().optional(),
  /** готовность мышц СРАЗУ после тренировки — для карты тела в отчёте */
  muscles: z.array(MuscleReadinessSchema).optional(),
  /** отпечаток тренировки; в старых отчётах его нет */
  print: WorkoutPrintSchema.optional(),
  /** что ставить в следующий раз, по упражнениям; в старых отчётах этого нет */
  nextLoads: z.array(z.object({
    exercise: z.string(),
    weight: z.number(),
    reps: z.number(),
    why: z.string(),
    kind: z.enum(['up', 'same', 'down']),
  })).optional(),
  /** тренировку сжимали «Мало времени»: под сколько минут и сколько подходов было по полному плану */
  timeBox: z.object({ minutes: z.number(), plannedSets: z.number() }).nullable().optional(),
  sentToTelegram: z.boolean(),
  text: z.string(),
});
export type WorkoutReport = z.infer<typeof WorkoutReportSchema>;

/* --------------------------- Monthly client program -------------------------- */
export const ProgramExerciseSchema = z.object({
  exerciseId: z.string(),
  name: z.string(),
  mediaId: z.string().nullable().optional(),
  scheme: z.enum(['strength', 'hyper', 'endurance', 'core']),
  sets: z.number().int(),
  /** Целевые повторы — под них посчитан вес. */
  reps: z.number().int(),
  /** Диапазон для двойной прогрессии: дошёл до верхней границы при целевом RPE — прибавляй вес. */
  repsMin: z.number().int().optional(),
  repsMax: z.number().int().optional(),
  weightKg: z.number().nullable(),
  restSeconds: z.number().int(),
  /** Целевое RPE (ИИ v2): вес посчитан под него, тренер видит, насколько тяжело. */
  targetRpe: z.number().nullable().optional(),
  role: z.enum(['main', 'secondary', 'accessory', 'core']).optional(),
  note: z.string().max(300).optional(),
  /** темп «уступающая-пауза-подъём-пауза» (секунды, X — взрывно), например 3-1-1-0 */
  tempo: z.string().max(12).optional(),
});
export const ProgramDaySchema = z.object({
  title: z.string(),
  focus: z.array(z.string()),
  exercises: z.array(ProgramExerciseSchema),
  /** «по желанию»: получится — хорошо, нет — следующая тренировка не сбивается */
  optional: z.boolean().optional(),
});
export const ProgramWeekSchema = z.object({
  week: z.number().int(),
  label: z.string(),
  /** Фаза периодизации: вход / набор / интенсив / разгрузка (ИИ v2). */
  phase: z.enum(['intro', 'build', 'peak', 'deload']).optional(),
  /** мезоцикл (блок) с нуля и его задача — у программ с разметкой циклами */
  block: z.number().int().optional(),
  emphasis: z.enum(['base', 'accumulation', 'intensification', 'realization']).optional(),
  days: z.array(ProgramDaySchema),
});
/** Параметры, с которыми составлена программа (ИИ v2). */
export const ProgramMetaSchema = z.object({
  weeks: z.number().int(),
  daysPerWeek: z.number().int(),
  /** Только у старых программ: цель больше не выбирается. */
  style: z.enum(['strength', 'hypertrophy', 'endurance']).optional(),
  minutesPerSession: z.number().int().optional(),
  /** 1ПМ по базовым движениям на момент составления и откуда они. */
  baselines: z.record(z.string(), z.object({ kg: z.number(), source: z.string() })).optional(),
  explanation: z.string().optional(),
  warnings: z.array(z.string()).optional(),
  /** ai — модель, rules — правила без ИИ, import — своя программа из заметок, таблицы или другого приложения, book — из книги «РОСТ» */
  source: z.enum(['ai', 'rules', 'import', 'copy', 'book']).optional(),
  /** copy — с какой заготовки или программы скопирована */
  copiedFrom: z.string().max(80).optional(),
  /** программу составил себе сам клиент тренера (тренер её ещё не назначал) — он может её менять */
  by: z.enum(['client']).optional(),
  /** уровень клиента, под который составлена программа */
  level: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
  /** акцент тренера («Ягодицы», «Ноги»…) и уклон раскладки по нему */
  focus: z.array(z.string().max(40)).max(8).optional(),
  bias: z.enum(['lower', 'upper']).optional(),
  /**
   * Подходы в неделю по мышцам в рабочую неделю и норма для каждой (у акцента — выше,
   * у остальных — поддержка): тренер видит, что акцент настоящий.
   */
  volume: z.object({
    week: z.number().int(),
    rows: z.array(z.object({
      muscle: z.string(),
      label: z.string(),
      sets: z.number(),
      min: z.number(),
      max: z.number(),
      focus: z.boolean(),
    })).max(20),
  }).optional(),
  /** выбранная схема недели (auto — по числу дней) */
  split: z.enum(['auto', 'fullbody', 'upperlower', 'ppl', 'bodypart']).optional(),
  /** ответы мастера: дни недели, отдых, усилие, темп, модель циклов */
  prefs: z.object({
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    rest: z.enum(['short', 'standard', 'long']).optional(),
    effort: z.enum(['easy', 'standard', 'hard']).optional(),
    tempo: z.enum(['controlled', 'slow_eccentric', 'explosive']).optional(),
    model: z.enum(['wave', 'blocks']).optional(),
  }).optional(),
  /** «Живая программа»: как веса подстраивались по факту тренировок. */
  adjustments: z.array(z.object({
    at: z.string(),
    lift: z.string(),
    fromKg: z.number(),
    toKg: z.number(),
    fromWeek: z.number().int(),
    reason: z.enum(['history', 'coach']),
  })).max(30).optional(),
  /**
   * Неделя, которая шла во время подстройки и потому осталась на прежних 1ПМ
   * (её не трогаем, пока она идёт). Когда она перестанет быть текущей — догоняем.
   */
  lagging: z.object({ week: z.number().int(), baselines: z.record(z.string(), z.object({ kg: z.number() })) }).nullable().optional(),
});
export type ProgramMeta = z.infer<typeof ProgramMetaSchema>;
/**
 * Программа в расписании: дни недели (0 — вс … 6 — сб), время «ЧЧ:ММ» по часам
 * тренера, с тренером (очно) или клиент сам. Дни программы ложатся на выбранные
 * дни по порядку, начиная со startDate.
 */
export const ProgramScheduleSchema = z.object({
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7)
    .refine((a) => new Set(a).size === a.length, 'дни недели повторяются'),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  mode: z.enum(['coach', 'self']),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((d) => { const t = new Date(`${d}T12:00:00Z`); return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d; }, 'нет такой даты'),
  /** Часовой пояс тренера (IANA): «19:00» — по его часам, а не по поясу сервера. */
  tz: z.string().max(64).optional(),
});
export type ProgramSchedule = z.infer<typeof ProgramScheduleSchema>;
/** restart — с 1-й недели; иначе продолжаем с ближайшего ещё не пройденного дня. */
export const ProgramScheduleInputSchema = ProgramScheduleSchema.extend({ restart: z.boolean().optional() });
export type ProgramScheduleInput = z.infer<typeof ProgramScheduleInputSchema>;
/** Ближайшая тренировка программы в расписании. */
export const ProgramSessionSchema = z.object({
  id: z.string(),
  week: z.number().int(),
  day: z.number().int(),
  scheduledAt: z.string(),
  mode: z.enum(['inperson', 'online']),
});
export type ProgramSession = z.infer<typeof ProgramSessionSchema>;

/* ------------------------------ самозапись клиентов ------------------------------ */
const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** Рабочие часы тренера: по дням недели (0 — вс … 6 — сб), длина слота, за сколько часов можно записаться. */
export const AvailabilitySchema = z.object({
  enabled: z.boolean(),
  days: z.partialRecord(z.enum(['0', '1', '2', '3', '4', '5', '6']), z.object({ from: HHMM, to: HHMM }).nullable()),
  slotMinutes: z.union([z.literal(45), z.literal(60), z.literal(90)]),
  minNoticeHours: z.number().int().min(0).max(72),
});
export type Availability = z.infer<typeof AvailabilitySchema>;
export interface BookingDay { date: string; slots: string[] }
export interface MyBooking { id: string; scheduledAt: string; title: string; selfBooked: boolean }
export interface BookingSlots {
  enabled: boolean;
  coachName: string | null;
  slotMinutes: number;
  days: BookingDay[];
  mine: MyBooking[];
}
export const ClientProgramSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  templateKey: z.string(),
  title: z.string(),
  createdAt: z.string(),
  weeks: z.array(ProgramWeekSchema),
  meta: ProgramMetaSchema.nullable().optional(),
  schedule: ProgramScheduleSchema.nullable().optional(),
  /** Ближайшие тренировки программы из расписания (с начала сегодняшнего дня). */
  upcoming: z.array(ProgramSessionSchema).optional(),
  /** Последний сделанный день программы — без расписания («плавающий график») следующий идёт за ним. */
  lastDone: z.object({ week: z.number().int(), day: z.number().int(), at: z.string() }).nullable().optional(),
  /** пройденные дни программы «неделя:день» — для отметок во вкладке «Программа» */
  doneDays: z.array(z.string()).optional(),
  /**
   * Пропущенные: день тренировки по расписанию прошёл, а она не начата (владелец 08.10.2026:
   * «отметить выполненной, пропустить или перенести»). Пока программа не начата, пропусков
   * нет — расписание ждёт первую тренировку. Старые первыми.
   */
  missed: z.array(ProgramSessionSchema).optional(),
  /**
   * Доли подхода по мышцам у упражнений программы (основная 1, помогающая 0,5) — из
   * каталога при чтении: «Объём по мышцам» считается на экране из текущих дней.
   */
  muscles: z.record(z.string(), z.record(z.string(), z.number())).optional(),
});
/** Черновик программы от генератора: ещё не сохранён клиенту. */
export const ProgramDraftSchema = z.object({
  templateKey: z.string(),
  title: z.string(),
  weeks: z.array(ProgramWeekSchema).min(1).max(16),
  meta: ProgramMetaSchema,
});
export type ProgramDraft = z.infer<typeof ProgramDraftSchema>;
export type ClientProgram = z.infer<typeof ClientProgramSchema>;
export type ProgramWeek = z.infer<typeof ProgramWeekSchema>;
export type ProgramDay = z.infer<typeof ProgramDaySchema>;
export type ProgramExercise = z.infer<typeof ProgramExerciseSchema>;

/* ------------------------------ Coach notes (timeline) ----------------------- */
/* ------------------------- отчёт клиента за неделю ------------------------- */
const scale = z.number().int().min(1).max(5);
export const WeeklyReportAnswersSchema = z.object({
  energy: scale,
  sleep: scale,
  mood: scale,
  nutrition: scale,
  weightKg: z.number().min(25).max(350).nullable(),
  wins: z.string().max(500).nullable(),
  struggles: z.string().max(500).nullable(),
  question: z.string().max(500).nullable(),
});
export type WeeklyReportAnswersDto = z.infer<typeof WeeklyReportAnswersSchema>;
export const WeeklyReportSchema = z.object({
  id: z.string(),
  clientId: z.string(),
  /** в списке тренера — имя клиента */
  clientName: z.string().optional(),
  /** понедельник недели, ГГГГ-ММ-ДД */
  weekStart: z.string(),
  answers: WeeklyReportAnswersSchema,
  coachReply: z.string().nullable(),
  repliedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type WeeklyReportDto = z.infer<typeof WeeklyReportSchema>;
export const WeeklyReportSubmitSchema = z.object({
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  answers: WeeklyReportAnswersSchema,
});
/** Неделя отчёта для тренера: тренировки, план, рекорды — чтобы ответ опирался на дело. */
export const WeeklyReportStatsSchema = z.object({
  workoutsDone: z.number(),
  workoutsPlanned: z.number().nullable(),
  records: z.number(),
});
export type WeeklyReportStatsDto = z.infer<typeof WeeklyReportStatsSchema>;
/** Ответ модели: черновик ответа тренера на отчёт. */
export const WeeklyReplyDraftSchema = z.object({ draft: z.string().min(10).max(1500) });

export const ClientNoteSchema = z.object({
  id: z.string(),
  text: z.string(),
  /** «Сообщение клиенту» — видно клиенту и ушло ему в Telegram; иначе личная заметка тренера */
  toClient: z.boolean().optional(),
  /** только в ответе на создание: дошло ли сообщение в Telegram */
  delivered: z.boolean().optional(),
  createdAt: z.string(),
});
export type ClientNote = z.infer<typeof ClientNoteSchema>;

/* ------------------------------ Achievements (client) ------------------------ */
export const AchievementSchema = z.object({
  key: z.string(),
  title: z.string(),
  description: z.string(),
  unlocked: z.boolean(),
  /** прогресс к следующей ступени, если ещё не открыто */
  progress: z.object({ current: z.number(), target: z.number() }).nullable().optional(),
});
export type Achievement = z.infer<typeof AchievementSchema>;

/* --------------------------- Weekly coach digest ----------------------------- */
export const WeeklyDigestSchema = z.object({
  periodLabel: z.string(),
  workouts: z.number(),
  workoutsPrev: z.number(),
  tonnageKg: z.number(),
  tonnagePrevKg: z.number(),
  prCount: z.number(),
  /** готовые инсайты для тренера, по убыванию важности */
  insights: z.array(z.object({
    /** эмодзи остаётся ради совместимости со старым фронтом; UI рисует icon */
    emoji: z.string(),
    /** ключ иконки из набора приложения */
    icon: z.string().optional(),
    text: z.string(),
    clientId: z.string().nullable().optional(),
  })),
});
export type WeeklyDigest = z.infer<typeof WeeklyDigestSchema>;

/* ------------------------------ Coach analytics ------------------------------ */
export const CoachAnalyticsSchema = z.object({
  periodLabel: z.string(),
  revenueRub: z.number(),
  activePackages: z.number(),
  sessionsThisMonth: z.number(),
  sessionsPrevMonth: z.number(),
  /** клиенты с заканчивающимся пакетом (осталось ≤2) — тёплый повод продлить */
  expiringPackages: z.array(z.object({
    clientId: z.string(), clientName: z.string(), left: z.number(), total: z.number(),
    /** абонемент на срок: дней до конца (≤5; 0 и меньше — закончился) — тогда left/total не про занятия */
    daysLeft: z.number().nullable().optional(),
  })),
  /** клиенты без тренировок ≥14 дней — риск ухода */
  atRiskClients: z.array(z.object({
    clientId: z.string(), clientName: z.string(), daysSinceVisit: z.number(),
  })),
  /** недовосстановление: самая нагруженная мышца всё ещё утомлена спустя время (текущая готовность <40) */
  overtrainingRisk: z.array(z.object({
    clientId: z.string(), clientName: z.string(), readiness: z.number(),
  })).optional(),
  /** посещаемость просела минимум на 2 занятия к прошлому месяцу (первые 2 недели месяца — пусто, сравнение ещё нечестное) */
  attendanceDrops: z.array(z.object({
    clientId: z.string(), clientName: z.string(), sessionsThisMonth: z.number(), sessionsPrevMonth: z.number(),
  })).optional(),
  /** программа кончается: осталось ≤ 3 тренировок (0 — пройдена) — пора готовить следующую */
  endingPrograms: z.array(z.object({ clientId: z.string(), clientName: z.string(), left: z.number() })).optional(),
});
export type CoachAnalytics = z.infer<typeof CoachAnalyticsSchema>;

/* ------------------------------ Геймификация -------------------------------- */
/** Опыт, уровень, серия недель и мини-лига клиентов тренера. */
export const GamificationSchema = z.object({
  xp: z.number(),
  level: z.number(),
  title: z.string(),
  xpInLevel: z.number(),
  xpForLevel: z.number().nullable(),
  xpToNext: z.number().nullable(),
  streakWeeks: z.number(),
  /** серия активных дней, как в Duolingo (domain/daily-streak.ts) */
  daily: z.object({
    current: z.number(),
    todayDone: z.boolean(),
    freezes: z.number(),
    best: z.number(),
    nextMilestone: z.number().nullable(),
    week: z.array(z.object({ date: z.string(), state: z.enum(['active', 'frozen', 'paused', 'missed', 'today']) })),
  }).optional(),
  workouts: z.number(),
  tonnage: z.number(),
  prs: z.number(),
  league: z.array(z.object({
    clientId: z.string(),
    /** клиенту чужие имена не отдаём (null): в лиге видно место и тоннаж, но не кто ещё ходит к тренеру */
    name: z.string().nullable(),
    tonnage: z.number(),
    place: z.number(),
    isMe: z.boolean(),
  })),
  myPlace: z.number().nullable(),
  /** клиент сам включил «Показывать меня в лиге» — тогда его имя видят другие клиенты тренера */
  meVisible: z.boolean().optional(),
});
export type Gamification = z.infer<typeof GamificationSchema>;

/* --------------------------- Назначенная тренировка -------------------------- */
/** Тренировка, назначенная тренером клиенту: клиент ведёт её сам («дистанционка»). */
export const AssignedWorkoutSchema = z.object({
  id: z.string(),
  title: z.string(),
  mode: z.enum(['inperson', 'online']),
  scheduledAt: z.string().nullable(),
  exercisesCount: z.number(),
  setsCount: z.number(),
  /** «Добить: …» — недоделанное с прошлой тренировки */
  carryOver: z.boolean().optional(),
});
export type AssignedWorkout = z.infer<typeof AssignedWorkoutSchema>;

/* ------------------------------ Разбор тренировки ---------------------------- */
/**
 * Разбор тренировки: то, ради чего таблицу копировали в чат с ИИ.
 *
 * `source` обязателен и показывается в интерфейсе: тренер должен знать, читает
 * он ответ модели или вывод встроенных правил. Правила работают всегда — без
 * ключа, без интернета в подвальном зале; модель добавляется поверх них.
 */
export const WorkoutAnalysisSchema = z.object({
  headline: z.string().max(300),
  progress: z.array(z.object({
    exercise: z.string().max(120),
    trend: z.enum(['up', 'flat', 'down', 'new']),
    comment: z.string().max(300),
  })).max(30),
  observations: z.array(z.string().max(400)).max(8),
  nextSession: z.array(z.string().max(400)).max(8),
  watch: z.array(z.string().max(400)).max(10),
  source: z.enum(['ai', 'rules']),
});
export type WorkoutAnalysis = z.infer<typeof WorkoutAnalysisSchema>;

/** Снимок тренировки для разбора: экран отдаёт то, что видит тренер сейчас. */
export const AnalyzeWorkoutRequestSchema = z.object({
  title: z.string().max(200).nullable().optional(),
  exercises: z.array(z.object({
    exerciseId: z.string().max(64),
    name: z.string().max(120),
    sets: z.array(z.object({
      weight: z.number().min(0).max(1000),
      reps: z.number().int().min(0).max(200),
      rpe: z.number().min(1).max(10).nullable().optional(),
      done: z.boolean().default(false),
      note: z.string().max(280).nullable().optional(),
    })).max(20),
  })).max(30),
});
export type AnalyzeWorkoutRequest = z.infer<typeof AnalyzeWorkoutRequestSchema>;
