/** Enums mirrored from 04_DATABASE_SCHEMA. */

// 'guest' — вошёл, но ещё не выбрал роль (холодный вход без приглашения): показываем экран выбора.
export const ROLES = ['owner', 'coach', 'client', 'admin', 'guest'] as const;
export type Role = (typeof ROLES)[number];

// 'self' — человек занимается сам: владелец своего пространства и его единственный клиент
export const TENANT_TYPES = ['solo_coach', 'studio', 'enterprise', 'self'] as const;
export type TenantType = (typeof TENANT_TYPES)[number];
export const SELF_TENANT = 'self' satisfies TenantType;

export const MEMBERSHIP_STATUS = ['active', 'invited', 'disabled'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUS)[number];

export const SEX = ['male', 'female'] as const;
export type Sex = (typeof SEX)[number];

export const EXPERIENCE_LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
export type ExperienceLevel = (typeof EXPERIENCE_LEVELS)[number];

/** Where the client trains — drives AI equipment availability (README A2). */
export const ENVIRONMENTS = ['home', 'studio', 'gym'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export const CONSTRAINT_TYPES = ['injury', 'avoid_exercise', 'preference', 'limitation', 'note'] as const;
export type ConstraintType = (typeof CONSTRAINT_TYPES)[number];

export const INVOLVEMENT = ['primary', 'secondary', 'stabilizer'] as const;
export type Involvement = (typeof INVOLVEMENT)[number];

export const EQUIPMENT = [
  'barbell', 'dumbbells', 'kettlebell', 'machine', 'cable', 'smith_machine',
  'bench', 'pull_up_bar', 'bodyweight', 'resistance_band', 'trx', 'medicine_ball', 'cardio_machine',
] as const;
export type Equipment = (typeof EQUIPMENT)[number];

export const MOVEMENT_TYPES = [
  'push', 'pull', 'squat', 'hinge', 'lunge', 'carry', 'rotation', 'isolation', 'cardio', 'mobility', 'core',
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const WORKOUT_STATUS = ['draft', 'planned', 'in_progress', 'completed', 'cancelled', 'skipped'] as const;
export type WorkoutStatus = (typeof WORKOUT_STATUS)[number];

export const WORKOUT_SOURCE = ['manual', 'ai_generated', 'template', 'copied'] as const;
export type WorkoutSource = (typeof WORKOUT_SOURCE)[number];

export const READINESS_STATUS = ['ready', 'partial', 'fatigued'] as const;
export type ReadinessStatusEnum = (typeof READINESS_STATUS)[number];

export const SET_MEDIA_SOURCE = [
  'coach_upload', 'client_upload', 'telegram_video', 'telegram_video_note', 'external_url',
] as const;
export type SetMediaSource = (typeof SET_MEDIA_SOURCE)[number];

/** self_free — занимающийся сам без Pro: тарифа в продаже нет, это «бесплатно» в ответе подписки */
export const PLAN_CODES = ['start', 'pro10', 'pro25', 'pro50', 'studio', 'pro', 'self_free', 'self_pro'] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export const AI_REQUEST_TYPES = ['parse_text', 'generate_workout', 'recommend_load', 'report'] as const;
export type AiRequestType = (typeof AI_REQUEST_TYPES)[number];

/** Muscle group slugs — 20 groups from 08_EXERCISE_SEED_DATA. */
export const MUSCLE_SLUGS = [
  'chest', 'back', 'lats', 'traps', 'shoulders', 'front_delts', 'side_delts', 'rear_delts',
  'biceps', 'triceps', 'forearms', 'quads', 'hamstrings', 'glutes', 'calves',
  'abs', 'obliques', 'lower_back', 'adductors', 'abductors',
] as const;
export type MuscleSlug = (typeof MUSCLE_SLUGS)[number];
