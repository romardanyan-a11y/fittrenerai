import { create } from 'zustand';

/** Участник совместной тренировки. */
export interface GroupMember {
  id: string;
  name: string;
}

/**
 * Подход общего плана: раньше вес и повторы были одни на всех — участник послабее
 * вынужден был либо перегружаться, либо тянуть напарника вниз. Теперь вес, повторы
 * и отметка «сделал» — у каждого свои (clientId → значение).
 */
export interface GroupSet {
  id: string;
  weight: Record<string, number>;
  reps: Record<string, number>;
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
  stepSet: (exId: string, setId: string, memberId: string, field: 'weight' | 'reps', dir: 1 | -1) => void;
  /** отметить подход у одного участника */
  toggleDone: (exId: string, setId: string, memberId: string) => void;
  /** отметить подход у всех сразу — ради этого группа и затевалась */
  toggleAll: (exId: string, setId: string) => void;
  /** скопировать вес/повторы одного участника остальным — частый случай: общая разминка */
  copyToAll: (exId: string, setId: string, fromMemberId: string) => void;
}

const rnd = () => Math.random().toString(36).slice(2, 8);

export const useGroup = create<GroupState>((set, get) => ({
  members: [],
  exercises: [],
  startedAt: null,

  start: (members) => set({ members, exercises: [], startedAt: Date.now() }),
  clear: () => set({ members: [], exercises: [], startedAt: null }),

  addExercise: (e) => {
    const { members } = get();
    const startWeight = e.weight ?? 0;
    const startReps = e.reps ?? 10;
    set((st) => ({
      exercises: [...st.exercises, {
        id: `ge_${rnd()}`,
        exerciseId: e.exerciseId,
        name: e.name,
        mediaId: e.mediaId,
        sets: Array.from({ length: e.sets ?? 3 }, () => ({
          id: `gs_${rnd()}`,
          weight: Object.fromEntries(members.map((m) => [m.id, startWeight])),
          reps: Object.fromEntries(members.map((m) => [m.id, startReps])),
          done: {},
        })),
      }],
    }));
  },
  removeExercise: (exId) => set((st) => ({ exercises: st.exercises.filter((e) => e.id !== exId) })),
  addSet: (exId) => {
    const { members } = get();
    set((st) => ({
      exercises: st.exercises.map((e) => {
        if (e.id !== exId) return e;
        const last = e.sets[e.sets.length - 1];
        return {
          ...e,
          sets: [...e.sets, {
            id: `gs_${rnd()}`,
            weight: Object.fromEntries(members.map((m) => [m.id, last?.weight[m.id] ?? 0])),
            reps: Object.fromEntries(members.map((m) => [m.id, last?.reps[m.id] ?? 10])),
            done: {},
          }],
        };
      }),
    }));
  },
  stepSet: (exId, setId, memberId, field, dir) => set((st) => ({
    exercises: st.exercises.map((e) => (e.id !== exId ? e : {
      ...e,
      sets: e.sets.map((s) => {
        if (s.id !== setId) return s;
        const current = s[field][memberId] ?? (field === 'weight' ? 0 : 10);
        const next = field === 'weight'
          ? Math.max(0, Math.round((current + dir * 2.5) * 10) / 10)
          : Math.max(1, current + dir);
        return { ...s, [field]: { ...s[field], [memberId]: next } };
      }),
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
  copyToAll: (exId, setId, fromMemberId) => {
    const { members } = get();
    set((st) => ({
      exercises: st.exercises.map((e) => (e.id !== exId ? e : {
        ...e,
        sets: e.sets.map((s) => {
          if (s.id !== setId) return s;
          const w = s.weight[fromMemberId] ?? 0;
          const r = s.reps[fromMemberId] ?? 10;
          return {
            ...s,
            weight: Object.fromEntries(members.map((m) => [m.id, w])),
            reps: Object.fromEntries(members.map((m) => [m.id, r])),
          };
        }),
      })),
    }));
  },
}));
