import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NutritionPlan } from '@fit/shared';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Ring, ProgressBar, SectionTitle, Skeleton, EmptyState, TextField, ListCard, ListRow } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

export function NutritionPanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const qc = useQueryClient();

  const { data: day, isLoading } = useQuery({
    queryKey: ['nutrition', clientId],
    queryFn: () => api.getNutrition(clientId),
  });

  const [plan, setPlan] = useState<NutritionPlan | null>(null);
  const [genLoading, setGenLoading] = useState(false);

  const [adding, setAdding] = useState(false);
  const [mealName, setMealName] = useState('');
  const [mealKcal, setMealKcal] = useState('');
  const [saving, setSaving] = useState(false);

  async function generatePlan() {
    setGenLoading(true);
    try {
      setPlan(await api.generateNutritionPlan(clientId));
    } catch (e) {
      toast(errorText(e, 'Не удалось сгенерировать план'));
    } finally {
      setGenLoading(false);
    }
  }

  async function addMeal() {
    const kcal = Number(mealKcal.replace(',', '.'));
    if (!mealName.trim()) { toast('Укажите название приёма пищи'); return; }
    if (!Number.isFinite(kcal) || kcal <= 0) { toast('Укажите калорийность'); return; }
    setSaving(true);
    try {
      await api.addNutritionEntry(clientId, { name: mealName.trim(), kcal: Math.round(kcal) });
      await qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
      setMealName(''); setMealKcal(''); setAdding(false);
      toast('Приём пищи добавлен ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось добавить'));
    } finally {
      setSaving(false);
    }
  }

  async function removeMeal(id: string) {
    const ok = await confirm({ title: 'Удалить приём пищи?' });
    if (!ok) return;
    try {
      await api.deleteNutritionEntry(id);
      await qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
    } catch (e) {
      toast(errorText(e, 'Не удалось удалить'));
    }
  }

  if (isLoading || !day) {
    return (
      <Panel open onClose={close} title="Питание" subtitle="дневник на сегодня">
        <Skeleton height={190} radius={16} style={{ marginBottom: 12 }} />
        <Skeleton height={100} radius={16} />
      </Panel>
    );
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
        <Macro label="Белки" cur={day.protein.current} target={day.protein.target} color="var(--volt-text)" />
        <Macro label="Жиры" cur={day.fat.current} target={day.fat.target} color="var(--partial)" />
        <Macro label="Углеводы" cur={day.carbs.current} target={day.carbs.target} color="var(--ready)" />
      </Card>

      <SectionTitle>Приёмы пищи</SectionTitle>
      {/* Дневник приёмов пищи — список, а не стопка карточек: читают его подряд
          и сравнивают калории столбиком. */}
      {day.meals.length > 0 && (
        <ListCard>
          {day.meals.map((meal, i) => (
            <ListRow key={meal.id} first={i === 0}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 'var(--t-md)', fontWeight: 700 }}>{meal.name}</div>
                <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>{meal.time}</div>
              </div>
              <span className="mono" style={{ fontSize: 'var(--t-md)', fontWeight: 700, flexShrink: 0 }}>{meal.kcal} ккал</span>
              <button
                onClick={() => removeMeal(meal.id)}
                title="Удалить"
                style={{ width: 28, height: 28, color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
              >
                <Icon name="close" size={15} strokeWidth={2.2} />
              </button>
            </ListRow>
          ))}
        </ListCard>
      )}
      {day.meals.length === 0 && !adding && (
        <EmptyState icon="apple" title="Записей пока нет" description="Добавьте первый приём пищи вручную или сгенерируйте план ниже." />
      )}

      {adding ? (
        <Card style={{ marginTop: 10 }}>
          <TextField value={mealName} onChange={(e) => setMealName(e.target.value)} placeholder="Например: Овсянка с бананом" autoFocus />
          <TextField
            value={mealKcal}
            onChange={(e) => setMealKcal(e.target.value)}
            placeholder="Калорийность, ккал"
            inputMode="numeric"
            style={{ marginTop: 8 }}
          />
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <Button variant="surface" full disabled={saving} onClick={() => setAdding(false)}>Отмена</Button>
            <Button full disabled={saving} onClick={addMeal}>{saving ? 'Сохраняю…' : 'Добавить'}</Button>
          </div>
        </Card>
      ) : (
        <Button full variant="surface" style={{ marginTop: 12 }} onClick={() => setAdding(true)}>
          <Icon name="plus" size={16} strokeWidth={2.2} />
          Добавить приём пищи
        </Button>
      )}

      {/* AI-план питания */}
      <SectionTitle icon="sparkles">AI-план питания</SectionTitle>
      {!plan && (
        <Card style={{ background: 'var(--volt-soft)', border: '1px solid var(--volt)' }}>
          <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 10 }}>
            Соберу примерный рацион на день под цель и вес клиента — с калориями и БЖУ. Вы скорректируете под предпочтения.
          </div>
          <Button full disabled={genLoading} onClick={generatePlan}>
            {genLoading ? 'Составляю…' : (
            <>
              <Icon name="sparkles" size={16} />
              Составить план
            </>
          )}
          </Button>
        </Card>
      )}

      {plan && (
        <>
          <Card>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
              <span style={{ fontWeight: 700, fontSize: 14 }}>Цель: {goalRu(plan.goal)}</span>
              <span className="mono display" style={{ fontSize: 18, fontWeight: 800 }}>{plan.targetKcal} ккал</span>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <MacroPill label="Б" value={plan.protein} color="var(--volt-text)" />
              <MacroPill label="Ж" value={plan.fat} color="var(--partial)" />
              <MacroPill label="У" value={plan.carbs} color="var(--ready)" />
            </div>
          </Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            {plan.meals.map((m, i) => (
              <Card key={i} style={{ padding: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <span style={{ fontWeight: 700, fontSize: 14 }}>{m.name} <span style={{ fontSize: 11, color: 'var(--text-mute)', fontWeight: 500 }}>{m.time}</span></span>
                  <span className="mono" style={{ fontSize: 13, fontWeight: 700 }}>{m.kcal} ккал</span>
                </div>
                <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 4 }}>{m.items.join(' · ')}</div>
                <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4 }}>Б {m.protein} · Ж {m.fat} · У {m.carbs} г</div>
              </Card>
            ))}
          </div>
          {plan.notes && <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 10, lineHeight: 1.5 }}>{plan.notes}</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <Button variant="surface" full disabled={genLoading} onClick={generatePlan}>{genLoading ? '…' : (
            <>
              <Icon name="refresh" size={15} />
              Другой вариант
            </>
          )}</Button>
            <Button full onClick={() => { navigator.clipboard?.writeText(planToText(plan)).then(() => toast('План скопирован ✓'), () => toast('Не удалось скопировать')); }}>
              <Icon name="copy" size={15} />
              Скопировать
            </Button>
          </div>
        </>
      )}
    </Panel>
  );
}

function MacroPill({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div style={{ flex: 1, textAlign: 'center', padding: '8px 4px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
      <div className="mono" style={{ fontSize: 15, fontWeight: 800, color }}>{value}</div>
      <div style={{ fontSize: 10, color: 'var(--text-mute)' }}>{label}, г</div>
    </div>
  );
}
function goalRu(goal: string): string {
  return goal === 'loss' ? 'снижение веса' : goal === 'gain' ? 'набор массы' : 'поддержание формы';
}
function planToText(plan: NutritionPlan): string {
  const lines = [`🍎 План питания · ${plan.targetKcal} ккал (Б${plan.protein}/Ж${plan.fat}/У${plan.carbs})`];
  for (const m of plan.meals) lines.push(`\n${m.name} ${m.time} — ${m.kcal} ккал\n${m.items.join(', ')}`);
  if (plan.notes) lines.push(`\n${plan.notes}`);
  return lines.join('\n');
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
