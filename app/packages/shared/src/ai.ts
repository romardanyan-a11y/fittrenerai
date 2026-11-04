import { z } from 'zod';
import { MUSCLE_SLUGS } from './enums.js';

/** AI structured-output contracts (06_AI_SYSTEM_SPEC). AI proposes → coach confirms. */

/* --------------------------- Text parser --------------------------- */
export const ParsedSetSchema = z.object({
  weightKg: z.number().nullable().optional(),
  reps: z.number().nullable().optional(),
  durationSeconds: z.number().nullable().optional(),
  rpe: z.number().nullable().optional(),
  rir: z.number().nullable().optional(),
  notes: z.string().optional(),
});

export const ParsedExerciseSchema = z.object({
  exerciseNameRaw: z.string(),
  matchedExerciseId: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  sets: z.array(ParsedSetSchema),
  notes: z.string().optional(),
});

export const ParsedWorkoutSchema = z.object({
  exercises: z.array(ParsedExerciseSchema),
  warnings: z.array(z.string()),
});
export type ParsedWorkout = z.infer<typeof ParsedWorkoutSchema>;

export const ParseTextRequestSchema = z.object({
  clientId: z.string(),
  workoutId: z.string().optional(),
  text: z.string().min(1),
});
export type ParseTextRequest = z.infer<typeof ParseTextRequestSchema>;

/* --------------------------- Workout generator --------------------------- */
export const GenSetSchema = z.object({
  targetRepsMin: z.number().nullable(),
  targetRepsMax: z.number().nullable(),
  recommendedWeightKg: z.number().nullable(),
  targetRpe: z.number().nullable(),
});

export const GenExerciseSchema = z.object({
  exerciseId: z.string(),
  name: z.string(),
  muscles: z.array(z.enum(MUSCLE_SLUGS)).default([]),
  orderIndex: z.number(),
  sets: z.array(GenSetSchema),
  restSeconds: z.number().nullable(),
  reason: z.string(),
  /** flagged when a worked muscle is fatigued (<45) */
  fatiguedNote: z.string().nullable().optional(),
});

export const GeneratedWorkoutSchema = z.object({
  title: z.string(),
  goal: z.string(),
  estimatedDurationMinutes: z.number(),
  exercises: z.array(GenExerciseSchema),
  warnings: z.array(z.string()),
  coachNotes: z.string().optional(),
});
export type GeneratedWorkout = z.infer<typeof GeneratedWorkoutSchema>;

/** A day in a weekly plan. */
export const GeneratedPlanDaySchema = z.object({
  day: z.string(),
  title: z.string(),
  exercises: z.array(GenExerciseSchema),
});
export const GeneratedPlanSchema = z.object({
  title: z.string(),
  explanation: z.string(),
  days: z.array(GeneratedPlanDaySchema),
  warnings: z.array(z.string()),
});
export type GeneratedPlan = z.infer<typeof GeneratedPlanSchema>;

/* --------------------------- силовые клиента (ИИ v2) --------------------------- */
export const LIFT_KEYS = ['bench', 'squat', 'deadlift', 'ohp', 'row'] as const;
export type LiftKey = (typeof LIFT_KEYS)[number];
export const BASELINE_SOURCES = ['coach', 'note', 'history', 'derived', 'estimate'] as const;

export const StrengthBaselineSchema = z.object({
  kg: z.number().min(10).max(500),
  source: z.enum(BASELINE_SOURCES),
});
/** Ввод тренера: 1ПМ по движению, null — «не знаю, посчитай сам». */
export const BaselineInputSchema = z.object({
  bench: z.number().min(10).max(500).nullable().optional(),
  squat: z.number().min(10).max(500).nullable().optional(),
  deadlift: z.number().min(10).max(500).nullable().optional(),
  ohp: z.number().min(10).max(500).nullable().optional(),
  row: z.number().min(10).max(500).nullable().optional(),
});
export type BaselineInput = z.infer<typeof BaselineInputSchema>;

/** Что известно о силе клиента: полный набор (с оценками) и то, что подтверждено. */
export const StrengthInfoSchema = z.object({
  baselines: z.partialRecord(z.enum(LIFT_KEYS), StrengthBaselineSchema),
  /** Лучшее по истории тренировок — подсказка рядом с полем. */
  history: z.partialRecord(z.enum(LIFT_KEYS), z.number()).default({}),
  bodyWeightKg: z.number().nullable(),
  sex: z.string().nullable(),
  level: z.string().nullable(),
  /** Параметры прошлого запуска мастера — чтобы открыть его с ними же. */
  lastRequest: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type StrengthInfo = z.infer<typeof StrengthInfoSchema>;

export const GenerateWorkoutRequestSchema = z.object({
  clientId: z.string(),
  mode: z.enum(['single', 'week']).default('single'),
  focus: z.array(z.string()).default([]),
  durationMinutes: z.number().min(30).max(180).default(60),
  daysPerWeek: z.number().min(1).max(7).default(3),
  /** @deprecated цель «сила / масса / тонус» больше не выбирается и игнорируется (prescription.ts) */
  style: z.enum(['strength', 'hypertrophy', 'endurance']).optional(),
  intensity: z.enum(['light', 'medium', 'heavy']).default('medium'),
  note: z.string().optional(),
  /** Силовые, от которых считать веса (ИИ v2). Пусто — из карточки/истории/анкеты. */
  baselines: BaselineInputSchema.optional(),
});
export type GenerateWorkoutRequest = z.infer<typeof GenerateWorkoutRequestSchema>;

/* --------------------------- месячная программа (Ф2.2) --------------------------- */
/**
 * Ответы мастера MonthWizardSheet — только то, что НЕ предзаполняется из карточки
 * клиента (цель/опыт/место уже есть в Client, травмы — в ClientConstraint).
 */
export const ProgramQuestionnaireSchema = z.object({
  daysPerWeek: z.number().min(1).max(7),
  minutesPerSession: z.number().min(20).max(150),
  equipment: z.array(z.string()).default([]),
  favoriteExerciseIds: z.array(z.string()).max(5).default([]),
  avoidExerciseIds: z.array(z.string()).max(10).default([]),
  note: z.string().max(500).optional(),
});
export type ProgramQuestionnaire = z.infer<typeof ProgramQuestionnaireSchema>;


/* --------------------------- программа на любой срок (ИИ v2) --------------------------- */
export const PROGRAM_ROLES = ['main', 'secondary', 'accessory', 'core'] as const;

export const ProgramRequestSchema = z.object({
  weeks: z.number().int().min(1).max(16),
  daysPerWeek: z.number().int().min(1).max(6),
  minutesPerSession: z.number().int().min(20).max(150).default(60),
  /** @deprecated цель «сила / масса / тонус» больше не выбирается и игнорируется (prescription.ts) */
  style: z.enum(['strength', 'hypertrophy', 'endurance']).optional(),
  focus: z.array(z.string().max(40)).max(8).default([]),
  baselines: BaselineInputSchema.default({}),
  note: z.string().max(1000).optional(),
  equipment: z.array(z.string().max(40)).max(12).default([]),
  favoriteExerciseIds: z.array(z.string()).max(5).default([]),
  avoidExerciseIds: z.array(z.string()).max(10).default([]),
  /** схема недели (splitFor в @fit/domain); «auto» — наша рекомендация по числу дней */
  split: z.enum(['auto', 'fullbody', 'upperlower', 'ppl', 'bodypart']).default('auto'),
  /** дни недели, когда удобно заниматься (0 — вс … 6 — сб): число дней и расписание */
  weekdays: z.array(z.number().int().min(0).max(6)).max(7)
    .refine((a) => new Set(a).size === a.length, 'дни недели повторяются').optional(),
  /** отдых между подходами, близость к отказу, темп и модель циклов (program-prefs.ts) */
  rest: z.enum(['short', 'standard', 'long']).default('standard'),
  effort: z.enum(['easy', 'standard', 'hard']).default('standard'),
  tempo: z.enum(['controlled', 'slow_eccentric', 'explosive']).default('controlled'),
  model: z.enum(['wave', 'blocks']).default('wave'),
});
export type ProgramRequest = z.infer<typeof ProgramRequestSchema>;
/** То, что шлёт интерфейс: поля с умолчаниями можно не указывать. */
export type ProgramRequestInput = z.input<typeof ProgramRequestSchema>;

/** Недельный шаблон от модели: только выбор упражнений, без весов — их считает код. */
export const MicroExerciseAISchema = z.object({
  exerciseId: z.string(),
  role: z.enum(PROGRAM_ROLES),
  sets: z.number().min(1).max(8),
  // повторы всё равно выставляет код (prescription.ts); у планки модель пишет секунды —
  // потолок 30 отбрасывал из-за одного «60» весь ответ модели
  reps: z.number().min(1).max(300),
  restSeconds: z.number().nullable(),
  note: z.string(),
  altExerciseId: z.string().nullable(),
});
export const MicrocycleAISchema = z.object({
  title: z.string(),
  explanation: z.string(),
  days: z.array(z.object({
    title: z.string(),
    focus: z.array(z.string()),
    exercises: z.array(MicroExerciseAISchema),
  })),
  warnings: z.array(z.string()),
});
export type MicrocycleAI = z.infer<typeof MicrocycleAISchema>;

/* ------------------- перенос тренировок из своих источников ------------------- */
// Заметки, дневник, Excel/Google Таблицы, выгрузки Strong/Hevy, фото. Разбор — на
// сервере (таблицы и простой текст — без ИИ, остальное — моделью), см. domain/import.ts.
const num = z.number().finite();
export const ImportedExerciseSchema = z.object({
  name: z.string().max(160),
  sets: num,
  repsMin: num.nullable(),
  repsMax: num.nullable(),
  weightKg: num.nullable(),
  seconds: num.nullable(),
  restSeconds: num.nullable(),
  note: z.string().max(300).nullable(),
});
export const ImportedDaySchema = z.object({
  title: z.string().max(120),
  week: z.number().int().nullable(),
  exercises: z.array(ImportedExerciseSchema).max(40),
});
export const ImportedSetSchema = z.object({ weightKg: num.nullable(), reps: num.nullable(), seconds: num.nullable() });
export const ImportedWorkoutSchema = z.object({
  date: z.string().max(10).nullable(),
  title: z.string().max(120),
  exercises: z.array(z.object({ name: z.string().max(160), sets: z.array(ImportedSetSchema).max(30) })).max(40),
});
export const ImportParsedSchema = z.object({
  kind: z.enum(['program', 'history']),
  title: z.string().max(120).nullable(),
  days: z.array(ImportedDaySchema).max(120),
  workouts: z.array(ImportedWorkoutSchema).max(600),
  warnings: z.array(z.string().max(300)).max(12),
});
export type ImportParsedDto = z.infer<typeof ImportParsedSchema>;

/** Сопоставление названия из источника с каталогом: уверенно — сразу, нет — варианты на выбор. */
export const ImportMatchSchema = z.object({
  exerciseId: z.string().nullable(),
  name: z.string().nullable(),
  mediaId: z.string().nullable(),
  confidence: z.number(),
  suggestions: z.array(z.object({ exerciseId: z.string(), name: z.string(), mediaId: z.string().nullable() })).max(5),
});
export type ImportMatch = z.infer<typeof ImportMatchSchema>;
export interface ImportParseResult {
  parsed: ImportParsedDto;
  /** по названию из источника (как есть) */
  matches: Record<string, ImportMatch>;
  /** чем разобрано: таблица без ИИ, модель или правила (ИИ недоступен) */
  via: 'table' | 'ai' | 'rules';
}

const ImportExerciseRefSchema = z.object({
  exerciseId: z.string().min(1).max(64),
  sets: z.number().int().min(1).max(12),
  repsMin: z.number().int().min(1).max(100).nullable(),
  repsMax: z.number().int().min(1).max(100).nullable(),
  weightKg: z.number().min(0).max(1000).nullable(),
  seconds: z.number().int().min(1).max(3600).nullable(),
  restSeconds: z.number().int().min(15).max(900).nullable(),
  note: z.string().max(300).nullable(),
});
export const ImportProgramRequestSchema = z.object({
  title: z.string().trim().max(60).nullable(),
  weeks: z.number().int().min(1).max(16),
  mode: z.enum(['as_is', 'progressive']),
  days: z.array(z.object({
    title: z.string().trim().min(1).max(80),
    week: z.number().int().min(1).max(52).nullable(),
    exercises: z.array(ImportExerciseRefSchema).min(1).max(30),
  })).min(1).max(60),
});
export type ImportProgramRequest = z.infer<typeof ImportProgramRequestSchema>;

export const ImportHistoryRequestSchema = z.object({
  workouts: z.array(z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    title: z.string().trim().min(1).max(80),
    /** день текущей программы — тогда «План» засчитает тренировку */
    programWeek: z.number().int().min(1).max(52).nullable().optional(),
    programDay: z.number().int().min(1).max(14).nullable().optional(),
    exercises: z.array(z.object({
      exerciseId: z.string().min(1).max(64),
      sets: z.array(z.object({
        weightKg: z.number().min(0).max(1000).nullable(),
        reps: z.number().int().min(0).max(300).nullable(),
        seconds: z.number().int().min(0).max(3600).nullable(),
      })).min(1).max(30),
    })).min(1).max(30),
  })).min(1).max(500),
});
export type ImportHistoryRequest = z.infer<typeof ImportHistoryRequestSchema>;
