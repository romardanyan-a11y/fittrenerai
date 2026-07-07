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
  setSetWeight: (exId: string, setId: string, value: number) => void;
  setSetReps: (exId: string, setId: string, value: number) => void;
  cycleSetRpe: (exId: string, setId: string) => void;
  toggleSetDone: (exId: string, setId: string) => void;
  addSet: (exId: string) => void;
  removeSet: (exId: string, setId: string) => void;
  addExercise: (ex: WorkoutExercise) => void;
  removeExercise: (exId: string) => void;
  attachMedia: (setId: string) => void;
  /** связать упражнение с предыдущим в суперсет (или разорвать, если уже связаны) */
  toggleSupersetWithPrev: (exId: string) => void;

  // timers (driven by a single 1s tick in a hook)
  tick: () => void;
  addRest: (sec: number) => void;
  /** выставить точную длительность отдыха (пресет) вместо накопления +N */
  setRestPreset: (sec: number) => void;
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
  setSetWeight: (exId, setId, value) => {
    const w = get().workout;
    if (!w || !Number.isFinite(value) || value < 0) return;
    haptics.selection();
    set({ workout: mapExercise(w, exId, (ex) => mapSet(ex, setId, (s) => ({ ...s, weight: Math.round(value * 10) / 10 }))) });
  },
  setSetReps: (exId, setId, value) => {
    const w = get().workout;
    if (!w || !Number.isFinite(value) || value < 0) return;
    haptics.selection();
    set({ workout: mapExercise(w, exId, (ex) => mapSet(ex, setId, (s) => ({ ...s, reps: Math.round(value) }))) });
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
      // суперсет: если у упражнения есть «пара» дальше по связке — отдыха нет,
      // тренер сразу переходит к следующему упражнению. Отдых — только после
      // последнего упражнения связки (или у обычного одиночного упражнения).
      const cur = next.exercises.find((e) => e.id === exId);
      const grp = cur?.supersetGroup ?? null;
      const hasNextInGroup = grp != null
        && next.exercises.some((e) => e.supersetGroup === grp && e.orderIndex > (cur?.orderIndex ?? 0));
      set({ rest: hasNextInGroup
        ? { active: false, left: 0, total: REST_DEFAULT }
        : { active: true, left: REST_DEFAULT, total: REST_DEFAULT } });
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
  removeSet: (exId, setId) => {
    const w = get().workout;
    if (!w) return;
    haptics.impact('light');
    set({
      workout: mapExercise(w, exId, (ex) => ({
        ...ex,
        sets: ex.sets.filter((s) => s.id !== setId).map((s, i) => ({ ...s, setIndex: i + 1 })),
      })),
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
  toggleSupersetWithPrev: (exId) => {
    const w = get().workout;
    if (!w) return;
    const exs = [...w.exercises].sort((a, b) => a.orderIndex - b.orderIndex);
    const idx = exs.findIndex((e) => e.id === exId);
    if (idx <= 0) return; // нет предыдущего — связывать не с чем
    const cur = exs[idx]!;
    const prev = exs[idx - 1]!;
    let nextExs: WorkoutExercise[];
    if (cur.supersetGroup && cur.supersetGroup === prev.supersetGroup) {
      // уже в связке с предыдущим → разрываем текущее
      const grp = cur.supersetGroup;
      nextExs = exs.map((e) => (e.id === exId ? { ...e, supersetGroup: null } : e));
      // если в группе остался единственный участник — снимаем метку и с него
      const left = nextExs.filter((e) => e.supersetGroup === grp);
      if (left.length === 1) nextExs = nextExs.map((e) => (e.supersetGroup === grp ? { ...e, supersetGroup: null } : e));
    } else {
      // связываем текущее с предыдущим (переиспользуем группу предыдущего или создаём новую)
      const grp = prev.supersetGroup ?? `ss_${Math.random().toString(36).slice(2, 7)}`;
      nextExs = exs.map((e) => (e.id === exId || e.id === prev.id ? { ...e, supersetGroup: grp } : e));
    }
    haptics.selection();
    set({ workout: { ...w, exercises: nextExs } });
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
  setRestPreset: (sec) => {
    haptics.selection();
    set({ rest: { active: true, left: sec, total: sec } });
  },
  skipRest: () => set((st) => ({ rest: { ...st.rest, active: false, left: 0 } })),
}));
