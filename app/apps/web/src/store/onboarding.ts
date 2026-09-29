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
  set: (patch: Partial<Omit<OnboardingDraft, 'set'>>) => void;
}

export const useOnboardingDraft = create<OnboardingDraft>((set) => ({
  equipment: [],
  baselines: {},
  relapse: null,
  set: (patch) => set(patch),
}));
