import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NutritionPlan, SavedNutritionPlan } from '@fit/shared';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { fmtDateLong } from '../../lib/dates.js';
import { useApp, useIsSelf } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Ring, ProgressBar, SectionTitle, Skeleton, EmptyState, TextField, ListCard, ListRow } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

/**
 * Питание: дневник за сегодня и сохранённый AI-план.
 *
 * Открывают трое, и говорить с ними надо по-разному (К6): тренер смотрит на
 * клиента («вы», «клиент»), клиент и тот, кто занимается сам, — на себя («ты»).
 * План составляют тренер и «сам себе»; клиент тренера видит план только для
 * чтения — его ведёт тренер, да и AI-лимит тарифа тренерский (сервер это
 * тоже не пропустит).
 */
export function NutritionPanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const forClient = useApp((s) => s.viewRole === 'client');
  const isSelf = useIsSelf();
  const canGenerate = !forClient || isSelf;
  const qc = useQueryClient();

  const { data: day, isLoading } = useQuery({
    queryKey: ['nutrition', clientId],
    queryFn: () => api.getNutrition(clientId),
  });
  // план сохраняется на сервере при составлении — панель показывает последний
  const { data: saved, isLoading: planLoading } = useQuery({
    queryKey: ['nutrition-plan', clientId],
    queryFn: () => api.getSavedNutritionPlan(clientId),
  });
  const plan = saved?.plan ?? null;

  const [genLoading, setGenLoading] = useState(false);
  const [sendingPlan, setSendingPlan] = useState(false);

  const [adding, setAdding] = useState(false);
  const [mealName, setMealName] = useState('');
  const [mealKcal, setMealKcal] = useState('');
  const [mealProtein, setMealProtein] = useState('');
  const [mealFat, setMealFat] = useState('');
  const [mealCarbs, setMealCarbs] = useState('');
  const [saving, setSaving] = useState(false);

  async function generatePlan() {
    setGenLoading(true);
    try {
      const p = await api.generateNutritionPlan(clientId);
      const next: SavedNutritionPlan = { plan: p, savedAt: new Date().toISOString() };
      qc.setQueryData(['nutrition-plan', clientId], next);
      toast(plan ? 'Новый вариант сохранён ✓' : 'План составлен и сохранён ✓');
    } catch (e) {
      toast(errorText(e, forClient ? 'Не удалось составить план' : 'Не удалось сгенерировать план'));
    } finally {
      setGenLoading(false);
    }
  }

  async function sendPlan() {
    setSendingPlan(true);
    try {
      await api.sendNutritionPlan(clientId);
      toast('План отправлен клиенту в Telegram ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось отправить план'));
    } finally {
      setSendingPlan(false);
    }
  }

  async function addMeal() {
    const kcal = Number(mealKcal.replace(',', '.'));
    if (!mealName.trim()) { toast(forClient ? 'Напиши название приёма пищи' : 'Укажите название приёма пищи'); return; }
    if (!Number.isFinite(kcal) || kcal <= 0) { toast(forClient ? 'Укажи калорийность' : 'Укажите калорийность'); return; }
    if (kcal > 5000) { toast(forClient ? 'Больше 5000 ккал за приём — проверь число' : 'Больше 5000 ккал за приём — проверьте число'); return; }
    // Б/Ж/У — по желанию: пустое поле не отправляем вовсе, а не шлём 0
    const protein = grams(mealProtein);
    const fat = grams(mealFat);
    const carbs = grams(mealCarbs);
    if ([protein, fat, carbs].some((g) => Number.isNaN(g))) { toast('Б/Ж/У — только числа, в граммах'); return; }
    if ((protein ?? 0) > 500 || (fat ?? 0) > 500 || (carbs ?? 0) > 1000) {
      toast(forClient ? 'Слишком много граммов за один приём — проверь Б/Ж/У' : 'Слишком много граммов за один приём — проверьте Б/Ж/У');
      return;
    }
    setSaving(true);
    try {
      await api.addNutritionEntry(clientId, { name: mealName.trim(), kcal: Math.round(kcal), protein, fat, carbs });
      await qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
      setMealName(''); setMealKcal(''); setMealProtein(''); setMealFat(''); setMealCarbs('');
      setAdding(false);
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
  // Б/Ж/У раньше вписать было нельзя, и полоски всегда стояли пустыми. Теперь их
  // вписывают по желанию — показываем полоски, только когда за день есть что показать
  const hasMacros = day.protein.current + day.fat.current + day.carbs.current > 0;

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

      {hasMacros && (
        <>
          <SectionTitle>Б · Ж · У</SectionTitle>
          <Card style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Macro label="Белки" cur={day.protein.current} target={day.protein.target} color="var(--volt-text)" />
            <Macro label="Жиры" cur={day.fat.current} target={day.fat.target} color="var(--partial)" />
            <Macro label="Углеводы" cur={day.carbs.current} target={day.carbs.target} color="var(--ready)" />
          </Card>
        </>
      )}

      <SectionTitle>Приёмы пищи</SectionTitle>
      {/* Дневник приёмов пищи — список, а не стопка карточек: читают его подряд
          и сравнивают калории столбиком. */}
      {day.meals.length > 0 && (
        <ListCard>
          {day.meals.map((meal, i) => (
            <ListRow key={meal.id} first={i === 0}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 'var(--t-md)', fontWeight: 700 }}>{meal.name}</div>
                <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>
                  {meal.time}{mealMacros(meal) ? ` · ${mealMacros(meal)}` : ''}
                </div>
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
        <EmptyState
          icon="apple"
          title="Записей пока нет"
          description={!forClient
            ? 'Добавьте первый приём пищи вручную или сгенерируйте план ниже.'
            : isSelf
              ? 'Запиши первый приём пищи — хватит названия и калорий. Или составь план ниже.'
              : 'Запиши первый приём пищи — хватит названия и калорий. Тренер увидит твой дневник.'}
        />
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
          {/* Б/Ж/У — по желанию: калорий хватает, но с ними оживают полоски выше */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginTop: 8 }}>
            <TextField value={mealProtein} onChange={(e) => setMealProtein(e.target.value)} placeholder="Б, г" inputMode="numeric" aria-label="Белки, г" />
            <TextField value={mealFat} onChange={(e) => setMealFat(e.target.value)} placeholder="Ж, г" inputMode="numeric" aria-label="Жиры, г" />
            <TextField value={mealCarbs} onChange={(e) => setMealCarbs(e.target.value)} placeholder="У, г" inputMode="numeric" aria-label="Углеводы, г" />
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>
            Белки, жиры и углеводы — по желанию
          </div>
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

      {/* План питания: последний сохранённый. Клиент тренера видит его только для чтения. */}
      <SectionTitle icon="sparkles">{canGenerate ? 'AI-план питания' : 'План питания от тренера'}</SectionTitle>
      {planLoading && <Skeleton height={120} radius={16} />}

      {!planLoading && !plan && canGenerate && (
        <Card style={{ background: 'var(--volt-soft)', border: '1px solid var(--volt)' }}>
          <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 10 }}>
            {forClient
              ? 'Соберу примерный рацион на день под твою цель и вес — с калориями и БЖУ. План сохранится здесь, его можно пересобрать.'
              : 'Соберу примерный рацион на день под цель и вес клиента — с калориями и БЖУ. Вы скорректируете под предпочтения. План сохранится, и клиент увидит его у себя.'}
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

      {!planLoading && !plan && !canGenerate && (
        <Card style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text-dim)' }}>
          Тренер пока не составил тебе план питания. Когда составит — он появится здесь.
        </Card>
      )}

      {plan && saved && (
        <>
          <Card>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}>
              <span style={{ fontWeight: 700, fontSize: 14 }}>Цель: {goalRu(plan.goal)}</span>
              <span className="mono display" style={{ fontSize: 18, fontWeight: 800 }}>{plan.targetKcal} ккал</span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginBottom: 8 }}>составлен {fmtDateLong(saved.savedAt)}</div>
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

          {/* тренеру главное — отдать план клиенту; до этого он жил только на экране тренера */}
          {!forClient && (
            <Button full style={{ marginTop: 12 }} disabled={sendingPlan || genLoading} onClick={() => void sendPlan()}>
              <Icon name="send" size={15} />
              {sendingPlan ? 'Отправляю…' : 'Отправить клиенту в Telegram'}
            </Button>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: forClient ? 12 : 8 }}>
            {canGenerate && (
              <Button variant="surface" full disabled={genLoading} onClick={generatePlan}>{genLoading ? '…' : (
              <>
                <Icon name="refresh" size={15} />
                Другой вариант
              </>
            )}</Button>
            )}
            <Button variant="surface" full onClick={() => { navigator.clipboard?.writeText(planToText(plan)).then(() => toast('План скопирован ✓'), () => toast('Не удалось скопировать')); }}>
              <Icon name="copy" size={15} />
              Скопировать
            </Button>
          </div>
        </>
      )}
    </Panel>
  );
}

/** Граммы из поля: пусто — undefined (не вписали), не число — NaN (ошибка ввода). */
function grams(v: string): number | undefined {
  const t = v.trim().replace(',', '.');
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : NaN;
}
/** «Б 30 · Ж 10 · У 45 г» — только если у приёма вписано хоть что-то из Б/Ж/У. */
function mealMacros(m: { protein?: number; fat?: number; carbs?: number }): string | null {
  const p = m.protein ?? 0, f = m.fat ?? 0, c = m.carbs ?? 0;
  return p + f + c > 0 ? `Б ${p} · Ж ${f} · У ${c} г` : null;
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
