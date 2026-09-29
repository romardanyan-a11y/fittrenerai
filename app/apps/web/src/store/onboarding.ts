import { create } from 'zustand';
import type { BaselineInput } from '@fit/shared';

/**
 * Ответы анкеты, которые нужны не карточке клиента, а составлению первой программы
 * (FirstProgramScreen): оборудование, рабочие веса, «бросал раньше». Карточка их не
 * хранит — живут до составления программы, в памяти.
 */
interface OnboardingDraft {
  equipment: string[];
  baselines: BaselineInput;
  /** узнал себя в «раньше бросал через пару недель» — советуем меньше дней */
  relapse: boolean | null;
  /** что подтянуть в первую очередь — акцент программы */
  focus: string[];
  /** чего не хочет делать — в программу не попадёт */
  avoidExerciseIds: string[];
  /** удобное время — первое время в расписании */
  trainTime: 'morning' | 'day' | 'evening' | 'any' | null;
  set: (patch: Partial<Omit<OnboardingDraft, 'set'>>) => void;
}

export const useOnboardingDraft = create<OnboardingDraft>((set) => ({
  equipment: [],
  baselines: {},
  relapse: null,
  focus: [],
  avoidExerciseIds: [],
  trainTime: null,
  set: (patch) => set(patch),
}));
