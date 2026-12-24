import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { pluralRu } from '@fit/domain';
import type { ClientProgram } from '@fit/shared';
import { api } from '../api/index.js';
import type { BotPlan } from '../api/types.js';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { track } from '../lib/analytics.js';
import { haptics, openTelegramLink } from '../platform/telegram.js';
import { Icon } from './Icon.js';
import { PHASE_PLAIN } from './Momentum.js';

const isBotProgram = (p: ClientProgram | null | undefined) => Boolean(p?.templateKey?.startsWith('baza_'));

/** План из бота, который стоит программой: сколько открыто и что дальше. Нет такого — запроса нет вовсе. */
export function useBotPlan(program: ClientProgram | null | undefined): BotPlan | null {
  const on = isBotProgram(program);
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const { data } = useQuery({ queryKey: ['bot-plan'], queryFn: () => api.getBotPlan(), enabled: on, staleTime: 60_000 });
  // вернулся из бота после оплаты — остальные недели уже в программе
  useEffect(() => {
    if (!data?.unlockedNow) return;
    haptics.success();
    toast(`Весь план открыт: ${pluralRu(data.weeks, 'неделя', 'недели', 'недель')}`);
    qc.setQueryData<BotPlan | null>(['bot-plan'], (d) => (d ? { ...d, unlockedNow: false } : d));
    void qc.invalidateQueries({ queryKey: ['program'] });
  }, [data, qc, toast]);
  return on ? data ?? null : null;
}

/**
 * «Дальше в плане»: недели столбиками (высота — подходы недели), открытая тушью, закрытые серым, и что будет
 * на следующей. Столбики настоящие, из плана человека. Оплата — в боте, там же, где и раньше.
 * `main` — первая неделя пройдена: тогда это главное действие экрана, чёрная кнопка.
 */
export function BotPlanCard({ plan, main }: { plan: BotPlan | null; main?: boolean }) {
  const setSession = useApp((s) => s.setSession);
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (!plan || plan.paid) return null;

  async function takePaid(orderId: string) {
    setBusy(true);
    try {
      const { session } = await api.installBotPlan(orderId, false);
      setSession(session);
      void qc.invalidateQueries();
    } catch (e) {
      toast(errorText(e, 'Не получилось поставить план, попробуй ещё раз'));
    } finally {
      setBusy(false);
    }
  }
  if (plan.paidOrderId) {
    return (
      <section className="bot-plan" aria-label="Купленный план">
        <h2>Твой купленный план готов</h2>
        <p>Он собран по новым ответам в боте. Встанет вместо этой недели, сделанные тренировки останутся.</p>
        <button type="button" className="gym-btn" disabled={busy} onClick={() => void takePaid(plan.paidOrderId!)}>{busy ? 'Ставлю…' : 'Поставить купленный план'}</button>
      </section>
    );
  }
  if (!plan.locked.length) return null;

  const weekSets = plan.week.days.reduce((n, d) => n + d.exercises.reduce((m, e) => m + e.sets, 0), 0);
  const bars = [{ week: 1, sets: weekSets, open: true }, ...plan.locked.map((w) => ({ week: w.week, sets: w.sets, open: false }))];
  const top = Math.max(...bars.map((b) => b.sets), 1);
  const next = plan.locked[0]!;
  const phase = next.phase ? PHASE_PLAIN[next.phase as keyof typeof PHASE_PLAIN] : null;
  const left = plan.workouts - plan.week.days.length;
  return (
    <section className="bot-plan" aria-label="Весь план">
      <h2>{main ? 'Первая неделя пройдена' : `Дальше ещё ${pluralRu(plan.locked.length, 'неделя', 'недели', 'недель')}`}</h2>
      <p>
        {main ? `Осталось ${pluralRu(plan.locked.length, 'неделя', 'недели', 'недель')} плана, ${pluralRu(left, 'тренировка', 'тренировки', 'тренировок')}.` : `В плане «${plan.title}» всего ${pluralRu(plan.workouts, 'тренировка', 'тренировки', 'тренировок')}, веса на каждую уже посчитаны.`}
      </p>
      <div className="bot-plan-bars" role="img" aria-label={`Подходы по неделям: открыта первая из ${bars.length}`}>
        {bars.map((b) => (
          <span key={b.week} className={b.open ? 'open' : undefined}>
            <i style={{ height: `${Math.round(16 + (b.sets / top) * 40)}px` }} />
            <small>{b.week}</small>
          </span>
        ))}
      </div>
      <div className="bot-plan-next">
        <Icon name="lock" size={18} />
        <span><b>Неделя {next.week}{phase ? ` · ${phase}` : ''}</b><span>{next.days.join(', ')}</span></span>
      </div>
      {plan.payUrl ? (
        <button type="button" className={main ? 'gym-btn' : 'gym-btn quiet'} onClick={() => { haptics.selection(); track('baza_plan_buy', { goal: plan.goal, main: Boolean(main) }); openTelegramLink(plan.payUrl!); }}>
          Открыть весь план{plan.price ? ` за ${plan.price.toLocaleString('ru-RU')} ₽` : ''}
        </button>
      ) : plan.rest ? <p className="bot-plan-rest">Сегодня день отдыха. Весь план можно открыть в воскресенье.</p> : null}
    </section>
  );
}
