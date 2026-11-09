import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ClientProgram, ProgramDay, WorkoutExercise } from '@fit/shared';
import { estimateMinutes, timeBoxCut, workoutPace, type TimeBoxPlanExercise, type WorkoutPace } from '@fit/domain';
import { api } from '../api/index.js';
import type { TimeBoxReport } from '../api/types.js';
import { isWarmupSet, type TimeBoxState } from '../store/workout.js';

/** Минуты на выбор; свои — полем. */
export const TIME_BOX_CHOICES = [20, 30, 45] as const;
export const TIME_BOX_MIN = 5;
export const TIME_BOX_MAX = 180;

const REST_DEFAULT = 90;

/**
 * Темп человека по истории: нужно 3 завершённые тренировки по 5 подходов и больше, иначе null,
 * и минуты берутся из программы. Тот же запрос, что история в «Плане»: второго чтения нет.
 */
export function useWorkoutPace(clientId: string | null | undefined): WorkoutPace | null {
  const { data: recent = [] } = useQuery({
    queryKey: ['recent', clientId, 30],
    queryFn: () => api.getRecentWorkouts(clientId!, 30),
    enabled: !!clientId,
  });
  return useMemo(() => workoutPace(recent.map((w) => ({ minutes: w.minutes ?? 0, sets: w.setsCount }))), [recent]);
}

/** Минуты на день программы: по своему темпу, если он есть; иначе то, что записано в программе. */
export function dayMinutes(day: ProgramDay | null | undefined, pace: WorkoutPace | null, fallback: number | null): number | null {
  if (!day || !pace || !day.exercises.length) return fallback;
  return estimateMinutes(day.exercises.map((e) => ({
    id: e.exerciseId, ...(e.role ? { role: e.role } : {}), sets: e.sets, restSeconds: e.restSeconds, reps: e.reps,
  })), pace);
}

export function dayPlanInput(day: ProgramDay): TimeBoxPlanExercise[] {
  return day.exercises.map((e, i) => ({
    // одно упражнение может стоять в дне дважды: план различает их по месту
    id: `${i}`,
    role: e.role,
    restSeconds: e.restSeconds,
    sets: Array.from({ length: e.sets }, () => ({ done: false, reps: e.reps })),
  }));
}

/** Роли упражнений — из дня программы: в самой тренировке их нет. */
export function workoutRoles(program: ClientProgram | null | undefined, week?: number | null, day?: number | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!program || week == null || day == null) return out;
  const plan = program.weeks.find((w) => w.week === week)?.days[day - 1];
  for (const e of plan?.exercises ?? []) if (e.role) out.set(e.exerciseId, e.role);
  return out;
}

export function workoutPlanInput(exercises: readonly WorkoutExercise[], roles?: ReadonlyMap<string, string>): TimeBoxPlanExercise[] {
  return [...exercises].sort((a, b) => a.orderIndex - b.orderIndex).map((e) => ({
    id: e.id,
    role: roles?.get(e.exerciseId),
    restSeconds: e.restSeconds ?? REST_DEFAULT,
    sets: e.sets.map((s) => ({ done: s.done, reps: s.reps, warmup: isWarmupSet(s) })),
  }));
}

/**
 * Что выбрал человек в превью дня: сжать надо ту тренировку, что сейчас начнётся. Живёт только
 * в памяти и пять минут: между нажатием и стартом ещё может стоять вопрос о самочувствии.
 */
const PENDING_TTL_MS = 5 * 60_000;
let pending: { minutes: number; pace: WorkoutPace | null; week: number; day: number; at: number } | null = null;

/** pace — тот, по которому считалось превью: сжаться должно ровно так, как человеку показали. */
export function setPendingTimeBox(minutes: number | null, week?: number, day?: number, pace: WorkoutPace | null = null): void {
  pending = minutes != null && week != null && day != null ? { minutes, pace, week, day, at: Date.now() } : null;
}

export function takePendingTimeBox(workout: { programWeek?: number | null; programDay?: number | null }): { minutes: number; pace: WorkoutPace | null } | null {
  const p = pending;
  pending = null;
  if (!p || Date.now() - p.at > PENDING_TTL_MS) return null;
  if (workout.programWeek != null && workout.programWeek !== p.week) return null;
  if (workout.programDay != null && workout.programDay !== p.day) return null;
  return { minutes: p.minutes, pace: p.pace };
}

/**
 * Сводка сжатия для завершения: на сервере снятых подходов уже нет, и без неё «Итог» писал бы
 * «все по плану», а «На следующий раз» — прибавку за урезанный план. Упражнение, снятое целиком,
 * хранится уже после частичного сжатия, поэтому подходы не считаются дважды. Ничего рабочего не
 * снято (только отдых) — null.
 */
export function timeBoxReport(box: TimeBoxState | null | undefined): TimeBoxReport | null {
  if (!box) return null;
  const cut = timeBoxCut(box.removed.map((r) => ({
    exerciseId: r.exercise.exerciseId,
    sets: (r.sets ?? r.exercise.sets).map((s) => ({ done: s.done, warmup: isWarmupSet(s) })),
  })));
  return cut.length ? { minutes: box.minutes, cut } : null;
}
