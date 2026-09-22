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

export const GenerateWorkoutRequestSchema = z.object({
  clientId: z.string(),
  mode: z.enum(['single', 'week']).default('single'),
  focus: z.array(z.string()).default([]),
  durationMinutes: z.number().min(30).max(180).default(60),
  daysPerWeek: z.number().min(1).max(7).default(3),
  style: z.enum(['strength', 'hypertrophy', 'endurance']).default('hypertrophy'),
  intensity: z.enum(['light', 'medium', 'heavy']).default('medium'),
  note: z.string().optional(),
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
  avoidExerciseIds: z.array(z.string()).max(5).default([]),
  note: z.string().max(500).optional(),
});
export type ProgramQuestionnaire = z.infer<typeof ProgramQuestionnaireSchema>;

/**
 * То, что просим у модели: вес — %% от базового (или RPE), не кг — модель не знает
 * персональных множителей клиента, их считает personalizeBaseWeight на сервере.
 */
export const ProgramAIExerciseSchema = z.object({
  exerciseId: z.string(),
  scheme: z.enum(['strength', 'hyper', 'endurance', 'core']),
  sets: z.number().int().min(1).max(8),
  reps: z.number().int().min(1).max(30),
  percentOfBase: z.number().min(30).max(120).nullable(),
  targetRpe: z.number().min(4).max(10).nullable(),
  note: z.string(),
});
export const ProgramAIDaySchema = z.object({
  title: z.string(),
  focus: z.array(z.string()),
  exercises: z.array(ProgramAIExerciseSchema),
});
export const ProgramAIWeekSchema = z.object({
  week: z.number().int().min(1).max(4),
  label: z.string(),
  days: z.array(ProgramAIDaySchema),
});
export const ProgramPlanSchema = z.object({
  title: z.string(),
  explanation: z.string(),
  weeks: z.array(ProgramAIWeekSchema),
  warnings: z.array(z.string()),
});
export type ProgramPlanAI = z.infer<typeof ProgramPlanSchema>;
