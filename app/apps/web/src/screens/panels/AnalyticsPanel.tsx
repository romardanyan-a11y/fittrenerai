import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, SectionTitle, Skeleton } from '../../components/ui.js';
import { Icon, type IconName } from '../../components/Icon.js';
import { rubShort } from '../../lib/money.js';

/** Аналитика тренера как бизнеса: выручка, занятия, продления, клиенты в зоне риска. */
const INSIGHT_ICONS = new Set<IconName>(['trophy', 'chart', 'refresh', 'up', 'down', 'flame']);
function insightIcon(key: string | undefined): IconName {
  return key && INSIGHT_ICONS.has(key as IconName) ? (key as IconName) : 'sparkles';
}
/** цвет значка по смыслу (08.10.2026: кубок рекорда был серым): рекорд — жёлтый блин, рост — «готов», спад — «устал» */
const INSIGHT_TONE: Partial<Record<IconName, string>> = {
  trophy: 'var(--plate-yellow-text)', up: 'var(--c-green-text)', down: 'var(--fatigued)',
};

export function AnalyticsPanel() {
  const { close, show } = useOverlay();
  const nav = useNavigate();
  const toast = useApp((s) => s.toast);
  const [nudged, setNudged] = useState<Set<string>>(new Set());

  const { data: a, isLoading } = useQuery({
    queryKey: ['coach-analytics'],
    queryFn: () => api.getCoachAnalytics(),
  });
  const { data: digest } = useQuery({
    queryKey: ['weekly-digest'],
    queryFn: () => api.getWeeklyDigest(),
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
      {/* грузится — каркас, как на остальных экранах, а не строка «Загрузка…» */}
      {isLoading && (
        <div style={{ display: 'grid', gap: 12 }} aria-busy="true">
          <div style={{ display: 'flex', gap: 8 }}>{[0, 1, 2].map((i) => <Skeleton key={i} height={74} radius={16} />)}</div>
          <Skeleton height={140} radius={16} />
          <Skeleton height={88} radius={16} />
        </div>
      )}
      {a && (
        <>
          {/* KPI row */}
          <div style={{ display: 'flex', gap: 8 }}>
            <Kpi label="выручка за месяц" value={`${rubShort(a.revenueRub)} ₽`} />
            <Kpi
              label="занятий за месяц"
              value={String(a.sessionsThisMonth)}
              sub={delta === 0 ? '= к прошлому' : `${delta > 0 ? '+' : ''}${delta} к прошлому`}
              subColor={delta >= 0 ? 'var(--ready)' : 'var(--fatigued)'}
            />
            <Kpi label="активных пакетов" value={String(a.activePackages)} />
          </div>

          {/* итоги недели — авторазбор для тренера */}
          {digest && (digest.workouts > 0 || digest.insights.length > 0) && (
            <>
              <SectionTitle icon="news">Итоги недели</SectionTitle>
              <Card style={{ padding: 12, marginBottom: 4 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginBottom: digest.insights.length ? 10 : 0 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                    {/* за 7 дней, а не «за неделю»: на «Сегодня» неделя — с понедельника */}
                    Проведено за 7 дней: <b>{digest.workouts}</b>
                    {digest.workoutsPrev > 0 && (
                      <span style={{ color: digest.workouts >= digest.workoutsPrev ? 'var(--ready)' : 'var(--fatigued)' }}>
                        {' '}({digest.workouts >= digest.workoutsPrev ? '+' : ''}{digest.workouts - digest.workoutsPrev})
                      </span>
                    )}
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                    Тоннаж: <b>{(digest.tonnageKg / 1000).toFixed(1).replace('.', ',')} т</b>
                  </span>
                  {/* подписью, как соседние числа: «кубок ×3» без слов не читался */}
                  {digest.prCount > 0 && (
                    <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                      Рекордов: <b>{digest.prCount}</b>
                    </span>
                  )}
                </div>
                {digest.insights.map((ins, i) => (
                  <div
                    key={i}
                    onClick={() => { if (ins.clientId) { close(); nav(`/clients/${ins.clientId}`); } }}
                    style={{
                      display: 'flex', gap: 8, alignItems: 'flex-start', padding: '7px 0',
                      borderTop: i === 0 ? '1px solid var(--line)' : 'none',
                      borderBottom: i < digest.insights.length - 1 ? '1px solid var(--line)' : 'none',
                      cursor: ins.clientId ? 'pointer' : 'default',
                    }}
                  >
                    {/* icon приходит с API; на старом бэкенде поля ещё нет — тогда общий значок */}
                    <Icon name={insightIcon(ins.icon)} size={15} style={{ marginTop: 2, flexShrink: 0, color: INSIGHT_TONE[insightIcon(ins.icon)] ?? 'var(--text-dim)' }} />
                    <span style={{ fontSize: 13, lineHeight: 1.45 }}>{ins.text}</span>
                  </div>
                ))}
              </Card>
            </>
          )}

          {/* expiring packages — тёплые продления */}
          <SectionTitle icon="money">Пора продлить</SectionTitle>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {a.expiringPackages.map((p) => (
              /* Рамка была акцентной — и вместе с зелёной кнопкой «Продлить» внутри
                 получалось два одинаково громких сигнала об одном и том же. Ниже,
                 в «Риске ухода», карточка нейтральная: блоки делают одно и то же и
                 должны выглядеть одинаково, а срочность показывает кнопка. */
              <Card key={p.clientId} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{p.clientName}</div>
                  <div style={{ fontSize: 12, color: (p.daysLeft != null ? p.daysLeft <= 0 : p.left === 0) ? 'var(--fatigued)' : 'var(--text-dim)' }}>
                    {p.daysLeft != null
                      ? p.daysLeft <= 0 ? 'абонемент закончился' : `абонемент: осталось ${p.daysLeft} дн.`
                      : p.left === 0 ? 'пакет закончился' : `осталось ${p.left} из ${p.total}`}
                  </div>
                </div>
                <Button
                  onClick={() => { close(); nav(`/clients/${p.clientId}`); setTimeout(() => show('package', { clientId: p.clientId }), 50); }}
                  style={{ minHeight: 44, padding: '0 14px', fontSize: 13 }}
                >
                  Продлить
                </Button>
              </Card>
            ))}
            {a.expiringPackages.length === 0 && (
              <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Все пакеты в порядке</div>
            )}
          </div>

          {/* at-risk clients */}
          <SectionTitle icon="warning">Риск ухода</SectionTitle>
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
                  style={{ minHeight: 44, padding: '0 14px', fontSize: 13 }}
                >
                  {nudged.has(c.clientId) ? 'Отправлено' : 'Напомнить'}
                </Button>
              </Card>
            ))}
            {a.atRiskClients.length === 0 && (
              <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Все клиенты тренируются регулярно</div>
            )}
          </div>

          {/* недовосстановление — мышцы не успевают восстанавливаться между сессиями */}
          {a.overtrainingRisk && a.overtrainingRisk.length > 0 && (
            <>
              <SectionTitle icon="flame">Недовосстановление</SectionTitle>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', margin: '0 2px 8px', lineHeight: 1.5 }}>
                Мышцы всё ещё утомлены спустя время после сессии — стоит добавить отдых или снизить объём.
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {a.overtrainingRisk.map((c) => (
                  <Card
                    key={c.clientId}
                    onClick={() => { close(); nav(`/clients/${c.clientId}`); }}
                    style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}
                  >
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{c.clientName}</div>
                      <div style={{ fontSize: 12, color: 'var(--fatigued)' }}>готовность самой нагруженной мышцы {c.readiness}/100</div>
                    </div>
                    <span style={{ color: 'var(--text-mute)', fontWeight: 700 }}>›</span>
                  </Card>
                ))}
              </div>
            </>
          )}

          {/* посещаемость просела к прошлому месяцу — не «пропуск» в смысле отменённой
              записи (такого статуса нет), а явное падение темпа занятий */}
          {a.attendanceDrops && a.attendanceDrops.length > 0 && (
            <>
              <SectionTitle icon="calendar">Посещаемость просела</SectionTitle>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {a.attendanceDrops.map((c) => (
                  <Card key={c.clientId} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{c.clientName}</div>
                      <div style={{ fontSize: 12, color: 'var(--fatigued)' }}>
                        {c.sessionsThisMonth} в этом месяце · было {c.sessionsPrevMonth}
                      </div>
                    </div>
                    <Button
                      variant="surface"
                      disabled={nudged.has(c.clientId)}
                      onClick={() => nudge(c.clientId, c.clientName)}
                      style={{ minHeight: 44, padding: '0 14px', fontSize: 13 }}
                    >
                      {nudged.has(c.clientId) ? 'Отправлено' : 'Напомнить'}
                    </Button>
                  </Card>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </Panel>
  );
}

function Kpi({ label, value, sub, subColor }: { label: string; value: string; sub?: string; subColor?: string }) {
  return (
    <Card style={{ flex: 1, padding: 12, textAlign: 'center' }}>
      <div className="display" style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 3 }}>{label}</div>
      {sub && <div style={{ fontSize: 'var(--t-xs)', fontWeight: 700, color: subColor ?? 'var(--text-dim)', marginTop: 2 }}>{sub}</div>}
    </Card>
  );
}
