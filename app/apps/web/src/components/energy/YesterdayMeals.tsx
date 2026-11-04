import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { MealSlot } from '@fit/shared';
import { mealSlotAt } from '@fit/domain';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { haptics } from '../../platform/telegram.js';
import { useApp } from '../../store/app.js';
import { Icon } from '../Icon.js';
import { Card, LoadError, ScrollRow } from '../ui.js';
import { fmtKcal } from './insights.js';

const MEAL_RU: Record<MealSlot, string> = { breakfast: 'Завтрак', lunch: 'Обед', snack: 'Перекус', dinner: 'Ужин' };

/**
 * «Как вчера»: вчерашний приём, которого сегодня ещё нет, — одним касанием. Сервер отдаёт
 * только такие, поэтому вчерашних нет — нет и блока. Второе касание за ту же запись не
 * продублирует еду: замок снимается, когда список уже обновился и кнопка ушла.
 */
export function YesterdayMeals({ clientId, style }: { clientId: string; style?: React.CSSProperties }) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const quick = useQuery({ queryKey: ['nutrition', clientId, 'quick'], queryFn: () => api.getQuickFoods(clientId) });
  const [busy, setBusy] = useState<MealSlot | null>(null);
  const lock = useRef(false);

  if (quick.isError) {
    return (
      <Card style={{ marginTop: 12, ...style }}>
        <LoadError compact what="вчерашние приёмы" error={quick.error} onRetry={() => void quick.refetch()} />
      </Card>
    );
  }
  const meals = quick.data?.yesterday ?? [];
  if (!meals.length) return null;
  // тот приём, что идёт сейчас, — первым: за ним сюда и пришли
  const nowSlot = mealSlotAt(new Date().getHours());
  const sorted = [...meals].sort((a, b) => Number(b.meal === nowSlot) - Number(a.meal === nowSlot));

  async function repeat(y: (typeof meals)[number]) {
    if (lock.current) return;
    lock.current = true;
    setBusy(y.meal);
    try {
      await api.addNutritionItems(clientId, { items: y.items, meal: y.meal, source: 'repeat' });
      await qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
      haptics.success();
      toast(`${MEAL_RU[y.meal]}: как вчера, +${fmtKcal(y.kcal)} ккал`);
    } catch (e) {
      toast(errorText(e, 'Не удалось записать'));
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  return (
    <Card style={{ marginTop: 12, padding: '12px 14px', ...style }}>
      <div style={{ fontWeight: 650, fontSize: 15, marginBottom: 8 }}>Как вчера</div>
      <ScrollRow gap={8} fadeTo="var(--surface)">
        {sorted.map((y) => (
          <button
            key={y.meal}
            type="button"
            disabled={busy != null}
            onClick={() => void repeat(y)}
            aria-label={`Записать ${MEAL_RU[y.meal].toLowerCase()} как вчера, ${y.kcal} ккал`}
            style={{
              display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, minHeight: 44, padding: '0 14px', border: 0, borderRadius: 999,
              background: 'var(--surface-2)', color: 'var(--text)', fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', opacity: busy && busy !== y.meal ? 0.5 : 1,
            }}
          >
            <Icon name={busy === y.meal ? 'refresh' : 'plus'} size={15} strokeWidth={2.2} />
            {MEAL_RU[y.meal]}
            <span className="mono" style={{ color: 'var(--text-dim)', fontWeight: 500 }}>{fmtKcal(y.kcal)} ккал</span>
          </button>
        ))}
      </ScrollRow>
    </Card>
  );
}
