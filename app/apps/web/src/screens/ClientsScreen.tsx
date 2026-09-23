import type React from 'react';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { readinessColor, readinessTextColor, readinessStatus } from '@fit/domain';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { Header } from '../components/Header.js';
import { Icon } from '../components/Icon.js';
import { Avatar, Card, Chip, Ring, SearchField, ScrollRow, EmptyState, ListCard, ListRow, ScreenTitle, Button, CountUp } from '../components/ui.js';
import { photoUrl } from '../lib/media.js';
import { useTransitionNav, vtName } from '../lib/transitions.js';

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
  const go = useTransitionNav();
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
        <ScreenTitle
          title="Клиенты"
          subtitle={
            <>
              {activeCount} активных · сегодня {todayWorkouts} {todayWorkouts === 1 ? 'тренировка' : 'тренировки'}
              <span style={{ opacity: 0.3, marginLeft: 8, fontSize: 'var(--t-xs)' }}>{__BUILD__}</span>
            </>
          }
        />

        {/* Тариф — служебная строка, а не светящийся баннер: акцент должен
            оставаться на клиентах и главном действии, иначе «важно» всё сразу */}
        {sub && (
          <button
            onClick={() => show('billing')}
            style={{
              display: 'flex', alignItems: 'center', gap: 'var(--s-2)', width: '100%',
              padding: '10px var(--s-3)', marginBottom: 'var(--s-4)',
              borderRadius: 'var(--r-md)', border: '1px solid var(--line-2)',
              background: 'var(--surface)', color: 'var(--text-dim)', textAlign: 'left',
            }}
          >
            <span
              style={{
                fontSize: 'var(--t-xs)', fontWeight: 800, letterSpacing: 'var(--tr-wide)',
                textTransform: 'uppercase', color: 'var(--volt-text)',
              }}
            >
              {sub.planCode}
            </span>
            <span style={{ fontSize: 'var(--t-sm)' }}>
              {sub.currentClients} из {sub.maxClients} клиентов
            </span>
            <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
              до {sub.currentPeriodEnd}
              <Icon name="chevron" size={14} />
            </span>
          </button>
        )}

        {/* search (каталог, расписание и аналитика переехали в нижние вкладки) */}
        <SearchField value={search} onChange={setSearch} placeholder="Поиск клиента" style={{ marginBottom: 14 }} />

        {clients.length > 1 && (
          <ScrollRow gap={6} style={{ marginBottom: 12 }}>
            {SORT_OPTIONS.map((o) => (
              <Chip key={o.key} label={o.label} active={sortBy === o.key} onClick={() => setSortBy(o.key)} />
            ))}
          </ScrollRow>
        )}

        {/* Единый список: одна поверхность, строки внутри — вместо стопки
            одинаковых карточек, из-за которой экран читался как набор блоков */}
        {(isLoading || sortedClients.length > 0) && (
        <ListCard className="stagger-in">
          {isLoading && clients.length === 0 && [1, 2, 3].map((i) => (
            <ListRow key={`skeleton-${i}`} first={i === 1} style={{ opacity: 0.5 }}>
              <div style={{ width: 44, height: 44, borderRadius: 13, background: 'var(--surface-2)' }} />
              <div style={{ flex: 1 }}>
                <div style={{ height: 13, width: '55%', borderRadius: 6, background: 'var(--surface-2)', marginBottom: 7 }} />
                <div style={{ height: 10, width: '35%', borderRadius: 5, background: 'var(--surface-2)' }} />
              </div>
            </ListRow>
          ))}
          {sortedClients.map((c, i) => {
            const st = readinessStatus(c.avgReadiness);
            return (
              <ListRow key={c.id} first={i === 0} onClick={() => go(`/clients/${c.id}`)}>
                <Avatar name={c.fullName} src={c.avatarFileId ? photoUrl(c.avatarFileId) : null} dot={st ? STATUS_DOT[st] : 'var(--idle)'} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  {/* имя и кольцо перелетают в шапку профиля (lib/transitions.ts) */}
                  <div style={{ fontSize: 'var(--t-lg)', fontWeight: 700, letterSpacing: 'var(--tr-snug)', viewTransitionName: vtName('name', c.id), width: 'fit-content', maxWidth: '100%' }}>{c.fullName}</div>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 2 }}>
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
                  style={{ viewTransitionName: vtName('ring', c.id) }}
                >
                  <span
                    className="num"
                    style={{ fontSize: 15, fontWeight: 800, color: readinessTextColor(c.avgReadiness, theme) }}
                  >
                    {c.avgReadiness != null ? <CountUp value={c.avgReadiness} /> : '—'}
                  </span>
                </Ring>
              </ListRow>
            );
          })}
        </ListCard>
        )}

        {!isLoading && clients.length === 0 && (
          <EmptyState
            icon={search ? 'search' : 'users'}
            title={search ? 'Никого не нашлось' : 'Пока нет клиентов'}
            description={
              search
                ? 'Попробуйте другой запрос или очистите поиск.'
                : 'Добавьте первого клиента — по ссылке-приглашению или вручную. Дальше можно вести тренировки и прогресс.'
            }
          />
        )}

        {/* Одно главное действие и два второстепенных рядом — вместо стопки из
            четырёх одинаковых кнопок, где ничего не выделено. Реферальная
            карточка уехала во вкладку «Я», там ей и место. */}
        <Button full style={{ marginTop: 'var(--s-4)', minHeight: 52, fontSize: 'var(--t-md)' }} onClick={() => show('invite')}>
          <Icon name="plus" size={18} /> Добавить клиента
        </Button>

        {clients.length > 0 && (
          <div style={{ display: 'flex', gap: 'var(--s-2)', marginTop: 'var(--s-2)' }}>
            {clients.length > 1 && (
              <button onClick={() => go('/group-workout')} style={secondaryAction}>
                <Icon name="users" size={16} />
                Совместная
              </button>
            )}
            <button onClick={() => show('broadcast')} style={secondaryAction}>
              <Icon name="megaphone" size={16} />
              Рассылка
            </button>
          </div>
        )}
      </div>
    </>
  );
}

/** Второстепенное действие: тише главной кнопки, но крупнее ссылки. */
const secondaryAction: React.CSSProperties = {
  flex: 1,
  minHeight: 46,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 'var(--s-2)',
  borderRadius: 'var(--r-md)',
  border: '1px solid var(--line-2)',
  background: 'var(--surface)',
  color: 'var(--text-dim)',
  fontSize: 'var(--t-sm)',
  fontWeight: 700,
};
