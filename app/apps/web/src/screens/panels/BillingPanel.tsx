import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import type { Plan } from '@fit/shared';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Pill } from '../../components/ui.js';

export function BillingPanel() {
  const { close } = useOverlay();
  const toast = useApp((s) => s.toast);

  const { data: plans = [] } = useQuery({ queryKey: ['plans'], queryFn: () => api.getPlans() });
  const { data: sub } = useQuery({ queryKey: ['subscription'], queryFn: () => api.getSubscription() });

  return (
    <Panel open onClose={close} title="Тарифы" subtitle="оплата через YooKassa">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {plans.map((plan) => (
          <PlanCard
            key={plan.code}
            plan={plan}
            current={sub?.planCode === plan.code}
            onSubscribe={async () => {
              try {
                const { checkoutUrl, provider } = await api.createCheckout(plan.code);
                if (provider === 'yookassa' && checkoutUrl) {
                  toast('Переход к оплате YooKassa…');
                  window.location.href = checkoutUrl;
                } else {
                  toast('Демо: платёж YooKassa (тестовый режим) ✓');
                }
              } catch {
                toast('Не удалось создать платёж');
              }
            }}
          />
        ))}
      </div>

      {sub && (
        <div style={{ fontSize: 11, color: 'var(--text-mute)', textAlign: 'center', marginTop: 14 }}>
          {sub.currentClients} из {sub.maxClients} клиентов · продление {sub.currentPeriodEnd}
        </div>
      )}
    </Panel>
  );
}

function PlanCard({ plan, current, onSubscribe }: { plan: Plan; current: boolean; onSubscribe: () => void }) {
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
            <span style={{ color: 'var(--volt)' }}>✓</span>
            <span>{f}</span>
          </div>
        ))}
      </div>

      {!current && (
        <Button full onClick={onSubscribe}>
          Оформить
        </Button>
      )}
    </Card>
  );
}
