import { useOverlay } from '../../store/ui.js';
import type { WorkoutSummary } from '@fit/shared';
import { Sheet, Card, Pill } from '../../components/ui.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';

interface BreakdownRow {
  name: string;
  icon: string;
  scheme: string;
  weight: string;
}

/** Representative read-only breakdown — the summary doesn't carry exercise detail. */
const DEMO_ROWS: BreakdownRow[] = [
  { name: 'Жим штанги лёжа', icon: '🏋', scheme: '4 × 8', weight: '70 кг' },
  { name: 'Тяга в наклоне', icon: '💪', scheme: '4 × 10', weight: '60 кг' },
  { name: 'Жим гантелей сидя', icon: '🏋', scheme: '3 × 12', weight: '22 кг' },
  { name: 'Подъём на бицепс', icon: '💪', scheme: '3 × 12', weight: '16 кг' },
];

/** A6 — Разбор прошлой тренировки. */
export function PastWorkoutSheet() {
  const { ctx, close } = useOverlay();
  const workout = (ctx.workout ?? null) as WorkoutSummary | null;

  if (!workout) {
    return (
      <Sheet open onClose={close} title="Разбор тренировки">
        <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Тренировка не выбрана.</div>
      </Sheet>
    );
  }

  return (
    <Sheet open onClose={close} title={workout.title}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: -4, marginBottom: 14 }}>
        <Pill>{workout.setsCount} подходов</Pill>
        <Pill bg="var(--volt-soft)" color="var(--volt)">{workout.tonnage} т</Pill>
        <Pill>{workout.daysAgo} дн назад</Pill>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {DEMO_ROWS.map((r) => (
          <Card key={r.name} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
            <TechniqueThumb mediaId={null} icon={r.icon} size={42} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{r.name}</div>
              <div className="mono" style={{ fontSize: 12, color: 'var(--text-mute)' }}>{r.scheme}</div>
            </div>
            <span className="mono" style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-dim)' }}>{r.weight}</span>
          </Card>
        ))}
      </div>

      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 12, textAlign: 'center' }}>
        Разбор только для просмотра.
      </div>
    </Sheet>
  );
}
