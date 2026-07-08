import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/index.js';
import { readinessColor, readinessStatus } from '@fit/domain';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { Header } from '../components/Header.js';
import { Avatar, Card, Chip } from '../components/ui.js';

type SortBy = 'recent' | 'name' | 'readiness';
const SORT_OPTIONS: { key: SortBy; label: string }[] = [
  { key: 'recent', label: 'Недавние' },
  { key: 'name', label: 'По имени' },
  { key: 'readiness', label: 'По готовности' },
];

const STATUS_DOT: Record<string, string> = {
  ready: 'var(--ready)',
  partial: 'var(--partial)',
  fatigued: 'var(--fatigued)',
};

export function ClientsScreen() {
  const nav = useNavigate();
  const theme = useApp((s) => s.theme);
  const show = useOverlay((s) => s.show);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortBy>('recent');

  const { data: clients = [], isLoading } = useQuery({
    queryKey: ['clients', search],
    queryFn: () => api.listClients(search),
  });
  const { data: sub } = useQuery({ queryKey: ['subscription'], queryFn: () => api.getSubscription() });

  const activeCount = clients.length;
  const todayWorkouts = clients.reduce((a, c) => a + (c.todayWorkouts ?? 0), 0);

  // сервер уже отдаёт по умолчанию «недавние» (createdAt desc) — сортируем на клиенте
  // только когда тренер явно выбрал другой порядок
  const sortedClients = useMemo(() => {
    if (sortBy === 'name') return [...clients].sort((a, b) => a.fullName.localeCompare(b.fullName, 'ru'));
    if (sortBy === 'readiness') return [...clients].sort((a, b) => (b.avgReadiness ?? -1) - (a.avgReadiness ?? -1));
    return clients;
  }, [clients, sortBy]);

  return (
    <>
      <Header />
      <div className="screen">
        <h1 className="display" style={{ fontSize: 27, fontWeight: 800, margin: '6px 0 2px' }}>
          Клиенты
        </h1>
        <p style={{ color: 'var(--text-mute)', fontSize: 13, margin: '0 0 14px' }}>
          {activeCount} активных · сегодня {todayWorkouts} {todayWorkouts === 1 ? 'тренировка' : 'тренировки'}
          <span style={{ opacity: 0.4, marginLeft: 8, fontSize: 10 }}>build 07-06·v3</span>
        </p>

        {/* tariff banner */}
        {sub && (
          <Card
            onClick={() => show('billing')}
            style={{
              background: 'var(--volt-soft)',
              border: '1px solid var(--volt)',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              marginBottom: 14,
            }}
          >
            <span
              className="display"
              style={{
                background: 'var(--volt)',
                color: 'var(--volt-ink)',
                fontWeight: 800,
                fontSize: 12,
                padding: '4px 8px',
                borderRadius: 7,
              }}
            >
              PRO
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 13 }}>
                Тариф Pro · до {sub.maxClients} клиентов
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                {sub.currentClients} из {sub.maxClients} · продление {sub.currentPeriodEnd}
              </div>
            </div>
            <span style={{ color: 'var(--volt-ink)', fontWeight: 700, fontSize: 13 }}>Управление ›</span>
          </Card>
        )}

        {/* search + DB */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск клиента"
            style={{
              flex: 1,
              height: 44,
              borderRadius: 12,
              border: '1px solid var(--line)',
              background: 'var(--surface)',
              padding: '0 14px',
              fontSize: 14,
              outline: 'none',
            }}
          />
          <button
            onClick={() => show('db', { mode: 'view' })}
            style={{
              height: 44,
              padding: '0 14px',
              borderRadius: 12,
              border: '1px solid var(--line)',
              background: 'var(--surface)',
              fontWeight: 700,
              fontSize: 14,
            }}
          >
            🏋 База
          </button>
          <button
            onClick={() => show('schedule')}
            title="Расписание"
            style={{
              height: 44,
              padding: '0 12px',
              borderRadius: 12,
              border: '1px solid var(--line)',
              background: 'var(--surface)',
              fontWeight: 700,
              fontSize: 16,
            }}
          >
            📅
          </button>
          <button
            onClick={() => show('analytics')}
            title="Мой бизнес"
            style={{
              height: 44,
              padding: '0 12px',
              borderRadius: 12,
              border: '1px solid var(--line)',
              background: 'var(--surface)',
              fontWeight: 700,
              fontSize: 16,
            }}
          >
            📊
          </button>
        </div>

        {clients.length > 1 && (
          <div style={{ display: 'flex', gap: 6, marginBottom: 12, overflowX: 'auto', paddingBottom: 2 }}>
            {SORT_OPTIONS.map((o) => (
              <Chip key={o.key} label={o.label} active={sortBy === o.key} onClick={() => setSortBy(o.key)} />
            ))}
          </div>
        )}

        {/* client cards */}
        <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {isLoading && clients.length === 0 && [1, 2, 3].map((i) => (
            <Card key={`skeleton-${i}`} style={{ display: 'flex', alignItems: 'center', gap: 12, opacity: 0.5 }}>
              <div style={{ width: 44, height: 44, borderRadius: 13, background: 'var(--surface-2)' }} />
              <div style={{ flex: 1 }}>
                <div style={{ height: 13, width: '55%', borderRadius: 6, background: 'var(--surface-2)', marginBottom: 7 }} />
                <div style={{ height: 10, width: '35%', borderRadius: 5, background: 'var(--surface-2)' }} />
              </div>
            </Card>
          ))}
          {sortedClients.map((c) => {
            const st = readinessStatus(c.avgReadiness);
            return (
              <Card
                key={c.id}
                onClick={() => nav(`/clients/${c.id}`)}
                style={{ display: 'flex', alignItems: 'center', gap: 12 }}
              >
                <Avatar name={c.fullName} dot={st ? STATUS_DOT[st] : 'var(--idle)'} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{c.fullName}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-mute)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {c.primaryGoal ?? '—'} · {c.lastVisit ?? ''}
                  </div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div
                    className="display"
                    style={{ fontSize: 22, fontWeight: 800, color: readinessColor(c.avgReadiness, theme), lineHeight: 1 }}
                  >
                    {c.avgReadiness ?? '—'}
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--text-mute)' }}>готов.</div>
                </div>
              </Card>
            );
          })}
          {!isLoading && clients.length === 0 && (
            <Card style={{ textAlign: 'center', padding: 28, color: 'var(--text-mute)' }}>
              <div style={{ fontSize: 32, marginBottom: 10 }}>{search ? '🔍' : '👋'}</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)', marginBottom: 4 }}>
                {search ? 'Никого не нашлось' : 'Пока нет клиентов'}
              </div>
              <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                {search
                  ? 'Попробуйте другой запрос или очистите поиск.'
                  : 'Добавьте первого клиента — по ссылке-приглашению или вручную. Дальше можно вести тренировки и прогресс.'}
              </div>
            </Card>
          )}
        </div>

        {/* add client */}
        <button
          onClick={() => show('invite')}
          style={{
            marginTop: 12,
            width: '100%',
            minHeight: 48,
            borderRadius: 14,
            border: '1.5px dashed var(--line)',
            background: 'transparent',
            color: 'var(--text-dim)',
            fontWeight: 700,
            fontSize: 14,
          }}
        >
          ＋ Добавить клиента
        </button>

        {clients.length > 0 && (
          <button
            onClick={() => show('broadcast')}
            style={{
              marginTop: 8,
              width: '100%',
              minHeight: 44,
              borderRadius: 14,
              border: '1px solid var(--line)',
              background: 'var(--surface)',
              color: 'var(--text-dim)',
              fontWeight: 700,
              fontSize: 13,
            }}
          >
            📣 Рассылка клиентам
          </button>
        )}

        {/* referral CTA — «приведи тренера → месяц Pro» */}
        <Card
          onClick={() => show('referral')}
          style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}
        >
          <span style={{ fontSize: 24, lineHeight: 1 }}>🎁</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, fontSize: 13 }}>Приведи тренера — получи месяц Pro</div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
              Поделитесь ссылкой с коллегой и получите бесплатный месяц
            </div>
          </div>
          <span style={{ color: 'var(--volt)', fontWeight: 700, fontSize: 13 }}>Пригласить ›</span>
        </Card>
      </div>
    </>
  );
}
