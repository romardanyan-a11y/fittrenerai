import type React from 'react';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { readinessColor, readinessTextColor, readinessStatus } from '@fit/domain';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { Header } from '../components/Header.js';
import { Icon } from '../components/Icon.js';
import { Avatar, Chip, Ring, SearchField, ScrollRow, EmptyState, ListCard, ListRow, Button, CountUp } from '../components/ui.js';
import { photoUrl } from '../lib/media.js';
import { useTransitionNav, vtName } from '../lib/transitions.js';
import { TRAIN_FORMAT_INFO } from '../lib/trainFormat.js';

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
  const activeCount = clients.length;
  // тот же запрос, что на «Сегодня»: «были на неделе» — в подписи под заголовком
  const { data: day } = useQuery({ queryKey: ['coach-day'], queryFn: () => api.getCoachDay(), enabled: clients.length > 0 && !search });

  /**
   * Имена для перелёта ставим только на нажатую строку, а не на все: каждое
   * имя — отдельный снимок при каждом переходе, и на слабых Android список из
   * полусотни клиентов заметно тормозил бы смену вкладок. Ставим прямо в DOM
   * перед переходом (снимок «до» делается на следующем кадре), а обратно —
   * по запомненному последнему открытому клиенту.
   */
  function openClient(clientId: string) {
    flownClientId = clientId;
    const ring = document.querySelector<HTMLElement>(`[data-vt-ring="${clientId}"]`);
    const name = document.querySelector<HTMLElement>(`[data-vt-name="${clientId}"]`);
    if (ring) ring.style.viewTransitionName = vtName('ring', clientId);
    if (name) name.style.viewTransitionName = vtName('name', clientId);
    go(`/clients/${clientId}`);
  }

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
        {/* шапка как у клиента в «Я» («Рома»): подпись сверху, крупный заголовок, справа —
            круглая кнопка главного действия */}
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, margin: '10px 0 14px' }}>
          <div style={{ minWidth: 0 }}>
            <p style={{ margin: '0 0 4px', fontSize: 13.5, color: 'var(--text-mute)', fontWeight: 500 }}>
              {isLoading && !search ? '\u00a0' : `${activeCount} ${plural(activeCount, 'активный', 'активных', 'активных')}${day ? ` · ${day.activeClients} ${plural(day.activeClients, 'был', 'были', 'были')} на неделе` : ''}`}
            </p>
            <h1 className="display" style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.1, margin: 0 }}>Клиенты</h1>
          </div>
          <button
            onClick={() => show('invite')}
            aria-label="Добавить клиента"
            style={{
              width: 46, height: 46, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center', border: 0,
              background: 'var(--text)', color: 'var(--bg)', boxShadow: 'var(--card-shadow)',
            }}
          >
            <Icon name="plus" size={22} strokeWidth={2.2} />
          </button>
        </div>

        {/* записи на сегодня и дни рождения переехали во вкладку «Сегодня» */}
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
              <ListRow key={c.id} first={i === 0} onClick={() => openClient(c.id)}>
                <Avatar name={c.fullName} src={c.avatarFileId ? photoUrl(c.avatarFileId) : null} dot={st ? STATUS_DOT[st] : 'var(--idle)'} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  {/* имя и кольцо перелетают в шапку профиля (lib/transitions.ts) */}
                  <div data-vt-name={c.id} style={{ fontSize: 'var(--t-lg)', fontWeight: 700, letterSpacing: 'var(--tr-snug)', viewTransitionName: c.id === flownClientId ? vtName('name', c.id) : undefined, width: 'fit-content', maxWidth: '100%' }}>
                    {c.fullName}
                    {c.self && (
                      <span style={{ marginLeft: 8, padding: '2px 8px', borderRadius: 999, background: 'var(--surface-2)', color: 'var(--text-mute)', fontSize: 11.5, fontWeight: 700, verticalAlign: 'middle' }}>
                        это вы
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 2 }}>
                    {[c.anketa?.trainFormat ? TRAIN_FORMAT_INFO[c.anketa.trainFormat].label.toLowerCase() : null, c.primaryGoal, c.lastVisit].filter(Boolean).join(' · ') || 'цель не задана'}
                  </div>
                </div>
                {/* готовность кольцом: цифра одна и та же, но видно «сколько до полной» */}
                <div data-vt-ring={c.id} style={{ flexShrink: 0, viewTransitionName: c.id === flownClientId ? vtName('ring', c.id) : undefined }}>
                  <Ring
                    value={c.avgReadiness ?? 0}
                    size={46}
                    stroke={4}
                    color={readinessColor(c.avgReadiness, theme)}
                    track="var(--surface-2)"
                  >
                    <span
                      className="num"
                      style={{ fontSize: 15, fontWeight: 800, color: readinessTextColor(c.avgReadiness, theme) }}
                    >
                      {c.avgReadiness != null ? <CountUp value={c.avgReadiness} /> : '—'}
                    </span>
                  </Ring>
                </div>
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

        {/* Одно главное действие и второстепенные рядом — вместо стопки из
            четырёх одинаковых кнопок, где ничего не выделено. Реферальная
            карточка уехала во вкладку «Я», там ей и место. */}
        {/* Пока клиентов мало, «Добавить» — главное действие экрана. Когда база
            набрана, каждый день жмут не его, а «Сегодня → Начать», и большая
            светящаяся кнопка только отвлекала бы — она встаёт в ряд с остальными. */}
        {clients.length < FEW_CLIENTS && (
          <Button full style={{ marginTop: 'var(--s-4)', minHeight: 52, fontSize: 'var(--t-md)' }} onClick={() => show('invite')}>
            <Icon name="plus" size={18} /> Добавить клиента
          </Button>
        )}

        {clients.length > 0 && (
          // сетка, а не ряд: кнопки делят ширину поровну, а если на узком
          // экране не влезут — переносятся вниз, а не уезжают за край
          <div
            style={{
              display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))', gap: 'var(--s-2)',
              marginTop: clients.length < FEW_CLIENTS ? 'var(--s-2)' : 'var(--s-4)',
            }}
          >
            {/* «Совместная» отсюда ушла: это способ начать тренировку, и он живёт
                там же, где остальные старты, — в шторке «+» внизу */}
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
  minWidth: 0,
  whiteSpace: 'nowrap',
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

/** Последний открытый из списка клиент — его строке нужны имена перелёта на обратном пути. */
let flownClientId: string | null = null;

/** С какого числа клиентов «Добавить» перестаёт быть главной кнопкой экрана. */
const FEW_CLIENTS = 3;

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

