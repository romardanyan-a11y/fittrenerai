import { create } from 'zustand';
import type { WorkoutTemplate } from '@fit/shared';

/** Упражнение в конструкторе: план, а не факт (факт пишется во время тренировки). */
export interface BuilderExercise {
  exerciseId: string;
  name: string;
  mediaId: string | null;
  sets: number;
  reps: number;
  weightKg: number | null;
}

interface BuilderState {
  /** id редактируемого шаблона; null — собираем новый */
  templateId: string | null;
  title: string;
  exercises: BuilderExercise[];
  /** если конструктор открыт из карточки клиента — с ним же и запускаем тренировку */
  clientId: string | null;

  start: (o?: { clientId?: string | null }) => void;
  loadTemplate: (t: WorkoutTemplate, clientId?: string | null) => void;
  setTitle: (title: string) => void;
  addExercise: (e: BuilderExercise) => void;
  removeExercise: (index: number) => void;
  moveExercise: (index: number, dir: -1 | 1) => void;
  patchExercise: (index: number, patch: Partial<BuilderExercise>) => void;
}

export const useBuilder = create<BuilderState>((set) => ({
  templateId: null,
  title: '',
  exercises: [],
  clientId: null,

  start: (o) => set({ templateId: null, title: '', exercises: [], clientId: o?.clientId ?? null }),
  loadTemplate: (t, clientId) => set({
    templateId: t.id,
    title: t.title,
    clientId: clientId ?? null,
    exercises: t.exercises.map((e) => ({
      exerciseId: e.exerciseId, name: e.name, mediaId: null,
      sets: e.sets, reps: e.reps, weightKg: e.weightKg,
    })),
  }),
  setTitle: (title) => set({ title }),
  addExercise: (e) => set((st) => ({ exercises: [...st.exercises, e] })),
  removeExercise: (index) => set((st) => ({ exercises: st.exercises.filter((_, i) => i !== index) })),
  moveExercise: (index, dir) => set((st) => {
    const to = index + dir;
    if (to < 0 || to >= st.exercises.length) return st;
    const next = [...st.exercises];
    const [moved] = next.splice(index, 1);
    next.splice(to, 0, moved!);
    return { exercises: next };
  }),
  patchExercise: (index, patch) => set((st) => ({
    exercises: st.exercises.map((e, i) => (i === index ? { ...e, ...patch } : e)),
  })),
}));
