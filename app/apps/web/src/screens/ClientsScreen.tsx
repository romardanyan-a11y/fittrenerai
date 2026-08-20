import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/index.js';
import { readinessColor, readinessStatus } from '@fit/domain';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { Header } from '../components/Header.js';
import { Icon } from '../components/Icon.js';
import { Avatar, Card, Chip, Ring } from '../components/ui.js';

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
      <div className="screen" style={{ paddingBottom: 96 }}>
        <h1 className="display" style={{ fontSize: 30, fontWeight: 800, margin: '6px 0 3px', letterSpacing: '-0.02em' }}>
          Клиенты
        </h1>
        <p style={{ color: 'var(--text-mute)', fontSize: 13, margin: '0 0 16px' }}>
          {activeCount} активных · сегодня {todayWorkouts} {todayWorkouts === 1 ? 'тренировка' : 'тренировки'}
          <span style={{ opacity: 0.35, marginLeft: 8, fontSize: 10 }}>build 08-20</span>
        </p>

        {/* tariff banner */}
        {sub && (
          <Card
            onClick={() => show('billing')}
            className="glow-volt"
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--volt-soft)',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              marginBottom: 16,
            }}
          >
            <span
              className="display"
              style={{
                background: 'var(--volt-grad)',
                color: 'var(--volt-ink)',
                fontWeight: 800,
                fontSize: 11,
                letterSpacing: 0.6,
                padding: '5px 9px',
                borderRadius: 8,
                boxShadow: 'var(--volt-glow)',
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
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </Card>
        )}

        {/* search (каталог, расписание и аналитика переехали в нижние вкладки) */}
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: 9, marginBottom: 14,
            height: 46, borderRadius: 'var(--r-md)', padding: '0 13px',
            background: 'var(--surface)', border: '1px solid var(--line-2)', boxShadow: 'var(--card-shadow)',
          }}
        >
          <Icon name="search" size={17} color="var(--text-mute)" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск клиента"
            style={{ flex: 1, height: '100%', background: 'none', border: 'none', fontSize: 14, outline: 'none' }}
          />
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
                  <div style={{ fontWeight: 700, fontSize: 15, letterSpacing: '-0.01em' }}>{c.fullName}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-mute)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {[c.primaryGoal, c.lastVisit].filter(Boolean).join(' · ') || 'цель не задана'}
                  </div>
                </div>
                {/* готовность кольцом: цифра одна и та же, но видно «сколько до полной» */}
                <Ring
                  value={c.avgReadiness ?? 0}
                  size={46}
                  stroke={4}
                  color={readinessColor(c.avgReadiness, theme)}
                  track="var(--surface-2)"
                >
                  <span
                    className="num"
                    style={{ fontSize: 15, fontWeight: 800, color: readinessColor(c.avgReadiness, theme) }}
                  >
                    {c.avgReadiness ?? '—'}
                  </span>
                </Ring>
              </Card>
            );
          })}
          {!isLoading && clients.length === 0 && (
            <Card style={{ textAlign: 'center', padding: 28, color: 'var(--text-mute)' }}>
              <div style={{ display: 'grid', placeItems: 'center', marginBottom: 12 }}>
                <span
                  style={{
                    width: 52, height: 52, borderRadius: 16, display: 'grid', placeItems: 'center',
                    background: 'var(--surface-2)', color: 'var(--text-mute)',
                  }}
                >
                  <Icon name={search ? 'search' : 'users'} size={24} />
                </span>
              </div>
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
            marginTop: 14,
            width: '100%',
            minHeight: 50,
            borderRadius: 'var(--r-md)',
            border: '1.5px dashed var(--line)',
            background: 'transparent',
            color: 'var(--text-dim)',
            fontWeight: 700,
            fontSize: 14,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
          }}
        >
          <Icon name="plus" size={17} />
          Добавить клиента
        </button>

        {clients.length > 1 && (
          <button
            onClick={() => nav('/group-workout')}
            style={{
              marginTop: 8, width: '100%', minHeight: 46, borderRadius: 'var(--r-md)',
              border: '1px solid var(--line-2)', background: 'var(--surface)', boxShadow: 'var(--card-shadow)',
              color: 'var(--text-dim)', fontWeight: 700, fontSize: 13,
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            }}
          >
            <Icon name="users" size={16} />
            Совместная тренировка
          </button>
        )}

        {clients.length > 0 && (
          <button
            onClick={() => show('broadcast')}
            style={{
              marginTop: 8,
              width: '100%',
              minHeight: 46,
              borderRadius: 'var(--r-md)',
              border: '1px solid var(--line-2)',
              background: 'var(--surface)',
              boxShadow: 'var(--card-shadow)',
              color: 'var(--text-dim)',
              fontWeight: 700,
              fontSize: 13,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
            }}
          >
            <Icon name="megaphone" size={16} />
            Рассылка клиентам
          </button>
        )}

        {/* referral CTA — «приведи тренера → месяц Pro» */}
        <Card
          onClick={() => show('referral')}
          style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}
        >
          <span
            style={{
              width: 38, height: 38, borderRadius: 12, display: 'grid', placeItems: 'center',
              background: 'var(--volt-soft)', color: 'var(--volt)', flexShrink: 0,
            }}
          >
            <Icon name="gift" size={19} />
          </span>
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
