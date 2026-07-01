import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Ring, ProgressBar, SectionTitle } from '../../components/ui.js';

export function NutritionPanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const toast = useApp((s) => s.toast);

  const { data: day } = useQuery({
    queryKey: ['nutrition', clientId],
    queryFn: () => api.getNutrition(clientId),
  });

  if (!day) {
    return <Panel open onClose={close} title="Питание" subtitle="дневник" right={undefined}><div /></Panel>;
  }

  const remaining = Math.max(0, day.targetKcal - day.consumedKcal);

  return (
    <Panel open onClose={close} title="Питание" subtitle="дневник на сегодня">
      <Card style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
        <Ring value={day.consumedKcal} max={day.targetKcal} size={150} stroke={12}>
          <div>
            <div className="display" style={{ fontSize: 30, fontWeight: 800, lineHeight: 1 }}>{remaining}</div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>осталось ккал</div>
          </div>
        </Ring>
        <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
          {day.consumedKcal} / {day.targetKcal} ккал
        </div>
      </Card>

      <SectionTitle>Б · Ж · У</SectionTitle>
      <Card style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Macro label="Белки" cur={day.protein.current} target={day.protein.target} color="var(--volt)" />
        <Macro label="Жиры" cur={day.fat.current} target={day.fat.target} color="var(--partial)" />
        <Macro label="Углеводы" cur={day.carbs.current} target={day.carbs.target} color="var(--ready)" />
      </Card>

      <SectionTitle>Приёмы пищи</SectionTitle>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {day.meals.map((meal) => (
          <Card key={meal.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 700 }}>{meal.name}</div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>{meal.time}</div>
            </div>
            <span className="mono" style={{ fontSize: 14, fontWeight: 700 }}>{meal.kcal} ккал</span>
          </Card>
        ))}
        {day.meals.length === 0 && <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Записей пока нет.</div>}
      </div>

      <Button full variant="surface" style={{ marginTop: 12 }} onClick={() => toast('Демо: дневник питания')}>
        ＋ Добавить приём пищи
      </Button>

      <div style={{ fontSize: 11, color: 'var(--text-mute)', textAlign: 'center', marginTop: 10 }}>
        Демо-модуль (вне MVP-скоупа)
      </div>
    </Panel>
  );
}

function Macro({ label, cur, target, color }: { label: string; cur: number; target: number; color: string }) {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>{label}</span>
        <span className="mono" style={{ fontSize: 12, color: 'var(--text-dim)' }}>{cur} / {target} г</span>
      </div>
      <ProgressBar value={cur} max={target} color={color} />
    </div>
  );
}
