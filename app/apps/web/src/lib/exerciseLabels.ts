import type { Equipment, MuscleSlug } from '@fit/shared';
import { MUSCLE_GROUPS } from '@fit/shared/data';

/** Оборудование и мышцы по-русски — одни подписи в базе упражнений и в замене упражнения. */
export const EQUIPMENT_RU: Record<Equipment, string> = {
  barbell: 'штанга',
  dumbbells: 'гантели',
  kettlebell: 'гиря',
  machine: 'тренажёр',
  cable: 'блок',
  smith_machine: 'Смит',
  bench: 'скамья',
  pull_up_bar: 'турник',
  bodyweight: 'свой вес',
  resistance_band: 'резина',
  trx: 'TRX',
  medicine_ball: 'мяч',
  cardio_machine: 'кардио',
};

export function muscleRu(slug: MuscleSlug | string | undefined): string {
  if (!slug) return '—';
  return MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
}

export function equipmentRu(eq: readonly (Equipment | string)[]): string {
  if (eq.length === 0) return 'свой вес';
  return EQUIPMENT_RU[eq[0] as Equipment] ?? eq[0]!;
}
