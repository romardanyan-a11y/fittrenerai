import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import type { Plan } from '@fit/shared';
import { errorText } from '../../lib/errors.js';
import { fmtDateLong } from '../../lib/dates.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Pill, Skeleton } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

export function BillingPanel() {
  const { close } = useOverlay();
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const [subscribing, setSubscribing] = useState<string | null>(null);

  const { data: plans = [], isLoading: plansLoading } = useQuery({ queryKey: ['plans'], queryFn: () => api.getPlans() });
  const { data: sub, isLoading: subLoading } = useQuery({ queryKey: ['subscription'], queryFn: () => api.getSubscription() });

  async function subscribe(planCode: string) {
    if (subscribing) return; // защита от двойного тапа — двойной чекаут/платёж
    setSubscribing(planCode);
    try {
      const { checkoutUrl, paymentId, provider } = await api.createCheckout(planCode);
      if (provider === 'yookassa' && checkoutUrl) {
        toast('Переход к оплате YooKassa…');
        window.location.href = checkoutUrl;
        return; // уходим со страницы — subscribing не сбрасываем
      }
      // нет реального провайдера (dev/manual) — честно пробуем тестовое подтверждение,
      // а не притворяемся, что оплата прошла
      await api.confirmStubPayment(paymentId, planCode);
      await qc.invalidateQueries({ queryKey: ['subscription'] });
      toast('Тариф подключён ✓');
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      toast(code === 'NOT_AVAILABLE'
        ? 'Онлайн-оплата пока не настроена — напишите в поддержку, подключим тариф вручную'
        : errorText(e, 'Не удалось оформить тариф'));
    } finally {
      setSubscribing(null);
    }
  }

  const currentPrice = plans.find((p) => p.code === sub?.planCode)?.priceMonthlyRub ?? null;

  return (
    <Panel open onClose={close} title="Тарифы" subtitle="оплата через YooKassa">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {plansLoading && [1, 2, 3].map((i) => <Skeleton key={i} height={150} radius={16} />)}
        {!plansLoading && plans.map((plan) => (
          <PlanCard
            key={plan.code}
            plan={plan}
            current={sub?.planCode === plan.code}
            // Тариф дешевле текущего — это понижение. Кнопка на нём остаётся,
            // но перестаёт быть залитой: иначе самым громким пятном на экране
            // оказывался призыв уйти на меньший план.
            downgrade={currentPrice != null && plan.priceMonthlyRub < currentPrice}
            busy={subscribing === plan.code}
            disabled={subscribing != null}
            onSubscribe={() => subscribe(plan.code)}
          />
        ))}
      </div>

      {!subLoading && sub && (
        <div style={{ fontSize: 11, color: 'var(--text-mute)', textAlign: 'center', marginTop: 14 }}>
          {sub.currentClients} из {sub.maxClients} клиентов · продление {sub.currentPeriodEnd === '—' ? '—' : fmtDateLong(sub.currentPeriodEnd)}
        </div>
      )}
    </Panel>
  );
}

function PlanCard({
  plan, current, downgrade, busy, disabled, onSubscribe,
}: {
  plan: Plan; current: boolean; downgrade: boolean; busy: boolean; disabled: boolean; onSubscribe: () => void;
}) {
  const free = plan.priceMonthlyRub === 0;
  return (
    <Card
      style={{
        border: current ? '1.5px solid var(--volt)' : '1px solid var(--line)',
        background: current ? 'var(--volt-soft)' : 'var(--surface)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 10 }}>
        <div>
          <div className="display" style={{ fontSize: 18, fontWeight: 800 }}>{plan.name}</div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>до {plan.maxClients} клиентов</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          {current && <Pill bg="var(--volt)" color="var(--volt-ink)">Текущий</Pill>}
          <div className="display" style={{ fontSize: 22, fontWeight: 800, marginTop: current ? 6 : 0 }}>
            {free ? 'Бесплатно' : `${plan.priceMonthlyRub.toLocaleString('ru-RU')} ₽`}
          </div>
          {!free && <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>в месяц</div>}
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: current ? 0 : 12 }}>
        {plan.features.map((f) => (
          <div key={f} style={{ fontSize: 13, color: 'var(--text-dim)', display: 'flex', gap: 8 }}>
            <Icon name="check" size={14} strokeWidth={2.4} style={{ color: 'var(--volt-text)', marginTop: 2 }} />
            <span>{f}</span>
          </div>
        ))}
      </div>

      {!current && (
        <Button full variant={downgrade ? 'surface' : undefined} onClick={onSubscribe} disabled={disabled}>
          {busy ? 'Оформляю…' : downgrade ? 'Перейти на этот' : 'Оформить'}
        </Button>
      )}
    </Card>
  );
}
