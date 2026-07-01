import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, SectionTitle } from '../../components/ui.js';

/** Аналитика тренера как бизнеса: выручка, занятия, продления, клиенты в зоне риска. */
export function AnalyticsPanel() {
  const { close, show } = useOverlay();
  const nav = useNavigate();
  const toast = useApp((s) => s.toast);
  const [nudged, setNudged] = useState<Set<string>>(new Set());

  const { data: a, isLoading } = useQuery({
    queryKey: ['coach-analytics'],
    queryFn: () => api.getCoachAnalytics(),
  });

  async function nudge(clientId: string, clientName: string) {
    try {
      const r = await api.nudgeClient(clientId);
      setNudged((s) => new Set(s).add(clientId));
      toast(r.sent ? `Напоминание отправлено: ${clientName} ✓` : 'Клиент не подключил Telegram');
    } catch (e) {
      toast(e instanceof Error && e.message === 'NO_TELEGRAM' ? 'Клиент не подключил Telegram' : 'Не удалось отправить');
    }
  }

  const delta = a ? a.sessionsThisMonth - a.sessionsPrevMonth : 0;

  return (
    <Panel open onClose={close} title="Мой бизнес" subtitle="выручка · занятия · удержание">
      {isLoading && <div style={{ fontSize: 13, color: 'var(--text-mute)', padding: 8 }}>Загрузка…</div>}
      {a && (
        <>
          {/* KPI row */}
          <div style={{ display: 'flex', gap: 8 }}>
            <Kpi label="выручка за месяц" value={`${(a.revenueRub / 1000).toFixed(0)}к ₽`} />
            <Kpi
              label="занятий за месяц"
              value={String(a.sessionsThisMonth)}
              sub={delta === 0 ? '= к прошлому' : `${delta > 0 ? '+' : ''}${delta} к прошлому`}
              subColor={delta >= 0 ? 'var(--ready)' : 'var(--fatigued)'}
            />
            <Kpi label="активных пакетов" value={String(a.activePackages)} />
          </div>

          {/* expiring packages — тёплые продления */}
          <SectionTitle>💰 Пора продлить пакет</SectionTitle>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {a.expiringPackages.map((p) => (
              <Card key={p.clientId} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12, border: '1px solid var(--volt)' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{p.clientName}</div>
                  <div style={{ fontSize: 12, color: p.left === 0 ? 'var(--fatigued)' : 'var(--text-dim)' }}>
                    {p.left === 0 ? 'пакет закончился' : `осталось ${p.left} из ${p.total}`}
                  </div>
                </div>
                <Button
                  onClick={() => { close(); nav(`/clients/${p.clientId}`); setTimeout(() => show('package', { clientId: p.clientId }), 50); }}
                  style={{ minHeight: 38, padding: '0 14px', fontSize: 13 }}
                >
                  Продлить
                </Button>
              </Card>
            ))}
            {a.expiringPackages.length === 0 && (
              <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Все пакеты в порядке 👌</div>
            )}
          </div>

          {/* at-risk clients */}
          <SectionTitle>🚨 Риск ухода</SectionTitle>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {a.atRiskClients.map((c) => (
              <Card key={c.clientId} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{c.clientName}</div>
                  <div style={{ fontSize: 12, color: 'var(--fatigued)' }}>без тренировок {c.daysSinceVisit} дн</div>
                </div>
                <Button
                  variant="surface"
                  disabled={nudged.has(c.clientId)}
                  onClick={() => nudge(c.clientId, c.clientName)}
                  style={{ minHeight: 38, padding: '0 14px', fontSize: 13 }}
                >
                  {nudged.has(c.clientId) ? 'Отправлено ✓' : '👋 Напомнить'}
                </Button>
              </Card>
            ))}
            {a.atRiskClients.length === 0 && (
              <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Все клиенты тренируются регулярно 🔥</div>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}

function Kpi({ label, value, sub, subColor }: { label: string; value: string; sub?: string; subColor?: string }) {
  return (
    <Card style={{ flex: 1, padding: 12, textAlign: 'center' }}>
      <div className="display" style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 3 }}>{label}</div>
      {sub && <div style={{ fontSize: 10, fontWeight: 700, color: subColor ?? 'var(--text-dim)', marginTop: 2 }}>{sub}</div>}
    </Card>
  );
}
