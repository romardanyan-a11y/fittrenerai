import { create } from 'zustand';

/** Участник совместной тренировки. */
export interface GroupMember {
  id: string;
  name: string;
}

/** Подход общего плана: вес и повторы одни, отметка «сделал» — у каждого своя. */
export interface GroupSet {
  id: string;
  weight: number;
  reps: number;
  /** clientId → выполнил ли этот подход */
  done: Record<string, boolean>;
}

export interface GroupExercise {
  id: string;
  exerciseId: string;
  name: string;
  mediaId: string | null;
  sets: GroupSet[];
}

interface GroupState {
  members: GroupMember[];
  exercises: GroupExercise[];
  startedAt: number | null;

  start: (members: GroupMember[]) => void;
  clear: () => void;
  addExercise: (e: Omit<GroupExercise, 'id' | 'sets'> & { sets?: number; reps?: number; weight?: number }) => void;
  removeExercise: (exId: string) => void;
  addSet: (exId: string) => void;
  stepSet: (exId: string, setId: string, field: 'weight' | 'reps', dir: 1 | -1) => void;
  /** отметить подход у одного участника */
  toggleDone: (exId: string, setId: string, memberId: string) => void;
  /** отметить подход у всех сразу — ради этого группа и затевалась */
  toggleAll: (exId: string, setId: string) => void;
}

const rnd = () => Math.random().toString(36).slice(2, 8);

export const useGroup = create<GroupState>((set, get) => ({
  members: [],
  exercises: [],
  startedAt: null,

  start: (members) => set({ members, exercises: [], startedAt: Date.now() }),
  clear: () => set({ members: [], exercises: [], startedAt: null }),

  addExercise: (e) => set((st) => ({
    exercises: [...st.exercises, {
      id: `ge_${rnd()}`,
      exerciseId: e.exerciseId,
      name: e.name,
      mediaId: e.mediaId,
      sets: Array.from({ length: e.sets ?? 3 }, () => ({
        id: `gs_${rnd()}`, weight: e.weight ?? 0, reps: e.reps ?? 10, done: {},
      })),
    }],
  })),
  removeExercise: (exId) => set((st) => ({ exercises: st.exercises.filter((e) => e.id !== exId) })),
  addSet: (exId) => set((st) => ({
    exercises: st.exercises.map((e) => (e.id === exId
      ? { ...e, sets: [...e.sets, { id: `gs_${rnd()}`, weight: e.sets[e.sets.length - 1]?.weight ?? 0, reps: e.sets[e.sets.length - 1]?.reps ?? 10, done: {} }] }
      : e)),
  })),
  stepSet: (exId, setId, field, dir) => set((st) => ({
    exercises: st.exercises.map((e) => (e.id !== exId ? e : {
      ...e,
      sets: e.sets.map((s) => (s.id !== setId ? s : {
        ...s,
        [field]: field === 'weight'
          ? Math.max(0, Math.round((s.weight + dir * 2.5) * 10) / 10)
          : Math.max(1, s.reps + dir),
      })),
    })),
  })),
  toggleDone: (exId, setId, memberId) => set((st) => ({
    exercises: st.exercises.map((e) => (e.id !== exId ? e : {
      ...e,
      sets: e.sets.map((s) => (s.id !== setId ? s : { ...s, done: { ...s.done, [memberId]: !s.done[memberId] } })),
    })),
  })),
  toggleAll: (exId, setId) => {
    const { members } = get();
    set((st) => ({
      exercises: st.exercises.map((e) => (e.id !== exId ? e : {
        ...e,
        sets: e.sets.map((s) => {
          if (s.id !== setId) return s;
          const allDone = members.every((m) => s.done[m.id]);
          return { ...s, done: Object.fromEntries(members.map((m) => [m.id, !allDone])) };
        }),
      })),
    }));
  },
}));
