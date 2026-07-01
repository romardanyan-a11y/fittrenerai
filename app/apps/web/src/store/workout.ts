import { create } from 'zustand';
import type { Workout, WorkoutExercise, WorkoutSet } from '@fit/shared';
import { stepWeight, stepReps, cycleRpe } from '@fit/domain';
import { haptics } from '../platform/telegram.js';

interface RestTimer {
  active: boolean;
  left: number;
  total: number;
}

interface WorkoutState {
  workout: Workout | null;
  elapsedSec: number;
  rest: RestTimer;
  attachedMedia: Record<string, boolean>; // setId -> has media

  setWorkout: (w: Workout) => void;
  clear: () => void;

  // mutations
  stepSetWeight: (exId: string, setId: string, dir: 1 | -1) => void;
  stepSetReps: (exId: string, setId: string, dir: 1 | -1) => void;
  cycleSetRpe: (exId: string, setId: string) => void;
  toggleSetDone: (exId: string, setId: string) => void;
  addSet: (exId: string) => void;
  addExercise: (ex: WorkoutExercise) => void;
  removeExercise: (exId: string) => void;
  attachMedia: (setId: string) => void;

  // timers (driven by a single 1s tick in a hook)
  tick: () => void;
  addRest: (sec: number) => void;
  skipRest: () => void;
}

const REST_DEFAULT = 120;

function mapExercise(
  w: Workout,
  exId: string,
  fn: (ex: WorkoutExercise) => WorkoutExercise,
): Workout {
  return { ...w, exercises: w.exercises.map((e) => (e.id === exId ? fn(e) : e)) };
}
function mapSet(ex: WorkoutExercise, setId: string, fn: (s: WorkoutSet) => WorkoutSet): WorkoutExercise {
  return { ...ex, sets: ex.sets.map((s) => (s.id === setId ? fn(s) : s)) };
}

export const useWorkout = create<WorkoutState>((set, get) => ({
  workout: null,
  elapsedSec: 0,
  rest: { active: false, left: 0, total: REST_DEFAULT },
  attachedMedia: {},

  setWorkout: (w) => set({ workout: w, elapsedSec: 0, rest: { active: false, left: 0, total: REST_DEFAULT } }),
  clear: () => set({ workout: null, elapsedSec: 0, rest: { active: false, left: 0, total: REST_DEFAULT }, attachedMedia: {} }),

  stepSetWeight: (exId, setId, dir) => {
    const w = get().workout;
    if (!w) return;
    set({ workout: mapExercise(w, exId, (ex) => mapSet(ex, setId, (s) => ({ ...s, weight: stepWeight(s.weight, dir) }))) });
  },
  stepSetReps: (exId, setId, dir) => {
    const w = get().workout;
    if (!w) return;
    set({ workout: mapExercise(w, exId, (ex) => mapSet(ex, setId, (s) => ({ ...s, reps: stepReps(s.reps, dir) }))) });
  },
  cycleSetRpe: (exId, setId) => {
    const w = get().workout;
    if (!w) return;
    haptics.selection();
    set({ workout: mapExercise(w, exId, (ex) => mapSet(ex, setId, (s) => ({ ...s, rpe: cycleRpe(s.rpe) }))) });
  },
  toggleSetDone: (exId, setId) => {
    const w = get().workout;
    if (!w) return;
    let nowDone = false;
    const next = mapExercise(w, exId, (ex) =>
      mapSet(ex, setId, (s) => {
        nowDone = !s.done;
        // README: marking a set without RPE assigns 8
        return { ...s, done: nowDone, rpe: nowDone && s.rpe == null ? 8 : s.rpe };
      }),
    );
    set({ workout: next });
    if (nowDone) {
      haptics.impact('medium');
      set({ rest: { active: true, left: REST_DEFAULT, total: REST_DEFAULT } });
    }
  },
  addSet: (exId) => {
    const w = get().workout;
    if (!w) return;
    set({
      workout: mapExercise(w, exId, (ex) => {
        const last = ex.sets[ex.sets.length - 1];
        return {
          ...ex,
          sets: [
            ...ex.sets,
            {
              id: `set_${Math.random().toString(36).slice(2, 8)}`,
              setIndex: ex.sets.length + 1,
              weight: last?.weight ?? 0,
              reps: last?.reps ?? 0,
              rpe: null,
              done: false,
            },
          ],
        };
      }),
    });
  },
  addExercise: (ex) => {
    const w = get().workout;
    if (!w) return;
    set({ workout: { ...w, exercises: [...w.exercises, ex] } });
  },
  removeExercise: (exId) => {
    const w = get().workout;
    if (!w) return;
    set({ workout: { ...w, exercises: w.exercises.filter((e) => e.id !== exId) } });
  },
  attachMedia: (setId) => {
    set((st) => ({ attachedMedia: { ...st.attachedMedia, [setId]: true } }));
  },

  tick: () => {
    const st = get();
    if (!st.workout) return;
    const patch: Partial<WorkoutState> = { elapsedSec: st.elapsedSec + 1 };
    if (st.rest.active) {
      const left = st.rest.left - 1;
      if (left <= 0) {
        haptics.success();
        patch.rest = { active: false, left: 0, total: st.rest.total };
      } else {
        patch.rest = { ...st.rest, left };
      }
    }
    set(patch);
  },
  addRest: (sec) => set((st) => ({ rest: { ...st.rest, active: true, left: st.rest.left + sec } })),
  skipRest: () => set((st) => ({ rest: { ...st.rest, active: false, left: 0 } })),
}));
