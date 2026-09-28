import type React from 'react';
import type { Client } from '@fit/shared';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { readinessColor, readinessTextColor, readinessStatus, birthdayInfo, yearsRu } from '@fit/domain';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { Header } from '../components/Header.js';
import { Icon } from '../components/Icon.js';
import { Avatar, Card, Chip, Ring, SearchField, ScrollRow, EmptyState, ListCard, ListRow, ScreenTitle, Button, CountUp } from '../components/ui.js';
import { photoUrl } from '../lib/media.js';
import { fmtTime } from '../lib/dates.js';
import { sessionRoute } from '../lib/startSession.js';
import { ResponseBadge } from '../components/ResponseBadge.js';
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
  const activeCount = clients.length;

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
        <ScreenTitle title="Клиенты" subtitle={`${activeCount} ${plural(activeCount, 'активный', 'активных', 'активных')}`} />

        {/* Первое, что нужно тренеру утром в зале, — кто сегодня и во сколько.
            Раньше главным на экране была кнопка «Добавить клиента», а сегодняшние
            тренировки жили на соседней вкладке. */}
        {clients.length > 0 && (
          <TodayStrip
            onStart={async (clientId, sessionId) => {
              const to = await sessionRoute(clientId, sessionId);
              if (to) go(to);
            }}
            onPlan={() => go('/schedule', 'tab')}
          />
        )}

        {/* дни рождения: сегодня — карточкой с «Поздравить», ближайшая неделя — строкой */}
        <BirthdayStrip clients={clients} onCongratulate={(c) => show('broadcast', {
          clientIds: [c.id],
          text: `${c.fullName.split(' ')[0]}, с днём рождения! 🎉 Здоровья, сил и новых рекордов — рад, что тренируемся вместе 💪`,
        })} />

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
                  <div data-vt-name={c.id} style={{ fontSize: 'var(--t-lg)', fontWeight: 700, letterSpacing: 'var(--tr-snug)', viewTransitionName: c.id === flownClientId ? vtName('name', c.id) : undefined, width: 'fit-content', maxWidth: '100%' }}>{c.fullName}</div>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 2 }}>
                    {[c.primaryGoal, c.lastVisit].filter(Boolean).join(' · ') || 'цель не задана'}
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
            {clients.length >= FEW_CLIENTS && (
              <button onClick={() => show('invite')} style={secondaryAction}>
                <Icon name="plus" size={16} />
                Добавить
              </button>
            )}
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

/** «через 40 мин» / «через 2 ч» / «идёт» — до начала записи. */
function startsIn(iso: string, now: number): string {
  const min = Math.round((new Date(iso).getTime() - now) / 60000);
  if (min <= 0) return min > -60 ? 'сейчас' : 'прошла';
  if (min < 60) return `через ${min} мин`;
  const h = Math.floor(min / 60);
  return `через ${h} ч${min % 60 >= 30 ? ' 30 мин' : ''}`;
}

/**
 * «Сегодня» на главной: записи на сегодня по времени, ответ клиента из бота
 * («придёт» / «просит перенести») и «Начать» в один тап. Ближайшая запись
 * подсвечена — к ней глаз и должен идти.
 */
function TodayStrip({ onStart, onPlan }: { onStart: (clientId: string, sessionId: string) => void; onPlan: () => void }) {
  const { data: sessions = [], isLoading } = useQuery({ queryKey: ['schedule'], queryFn: () => api.getSchedule() });
  const now = Date.now();
  const today = new Date().toDateString();
  const todays = sessions.filter((s) => new Date(s.scheduledAt).toDateString() === today);
  if (isLoading) return null;

  if (todays.length === 0) {
    return (
      <button
        onClick={onPlan}
        style={{
          display: 'flex', alignItems: 'center', gap: 'var(--s-2)', width: '100%', marginBottom: 'var(--s-4)',
          padding: '12px var(--s-3)', borderRadius: 'var(--r-md)', border: '1px dashed var(--line)',
          background: 'transparent', color: 'var(--text-mute)', fontSize: 'var(--t-sm)', textAlign: 'left',
        }}
      >
        <Icon name="calendar" size={16} />
        <span style={{ flex: 1 }}>Сегодня записей нет</span>
        <span style={{ color: 'var(--volt-text)', fontWeight: 700 }}>Записать</span>
      </button>
    );
  }

  // ближайшая ещё не прошедшая (с запасом в час: тренировка могла начаться чуть раньше)
  const nextId = todays.find((s) => new Date(s.scheduledAt).getTime() > now - 60 * 60000)?.id;
  return (
    <div style={{ marginBottom: 'var(--s-4)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, margin: '0 2px 8px' }}>
        <span style={{ fontSize: 11.5, fontWeight: 800, color: 'var(--text-mute)', textTransform: 'uppercase', letterSpacing: 1.1 }}>
          Сегодня · {todays.length} {plural(todays.length, 'тренировка', 'тренировки', 'тренировок')}
        </span>
        <button onClick={onPlan} style={{ padding: 0, minHeight: 28, background: 'none', border: 'none', color: 'var(--volt-text)', fontSize: 'var(--t-xs)', fontWeight: 700 }}>
          расписание
        </button>
      </div>
      <ListCard className="stagger-in">
        {todays.map((s, i) => {
          const next = s.id === nextId;
          return (
            <ListRow key={s.id} first={i === 0} onClick={() => onStart(s.clientId, s.id)} style={next ? { background: 'var(--volt-soft)' } : undefined}>
              <div style={{ width: 60, flexShrink: 0 }}>
                <div className="num" style={{ fontSize: 17, fontWeight: 800 }}>{fmtTime(s.scheduledAt)}</div>
                {next && <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--volt-text)', marginTop: 3 }}>{startsIn(s.scheduledAt, now)}</div>}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                {/* имя переносится, а не обрезается: на 320px «Анна Соколова» не влезает
                    в одну строку рядом с кнопкой, а «Анна Сок…» — это уже не имя */}
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{s.clientName}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: 6, alignItems: 'center', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>
                  <span style={{ overflowWrap: 'anywhere' }}>{s.title}</span>
                  {s.clientResponse && <ResponseBadge response={s.clientResponse} />}
                </div>
              </div>
              <span
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0, padding: '8px 12px', borderRadius: 10,
                  background: next ? 'var(--volt-grad)' : 'var(--surface-2)', color: next ? 'var(--volt-ink)' : 'var(--text-dim)',
                  border: next ? 'none' : '1px solid var(--line)', fontWeight: 800, fontSize: 12.5,
                }}
              >
                <Icon name="play" size={12} strokeWidth={2.4} />
                Начать
              </span>
            </ListRow>
          );
        })}
      </ListCard>
    </div>
  );
}

/** Сегодняшняя дата тренера строкой YYYY-MM-DD — по его часам, не по UTC. */
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Дни рождения клиентов. Поздравление в день рождения — самое дешёвое
 * удержание, какое бывает, но про него забывают: приложение напоминает само.
 */
function BirthdayStrip({ clients, onCongratulate }: { clients: Client[]; onCongratulate: (c: Client) => void }) {
  const today = localToday();
  const list = clients
    .map((c) => ({ c, b: birthdayInfo(c.birthDate, today) }))
    .filter((x): x is { c: Client; b: NonNullable<ReturnType<typeof birthdayInfo>> } => !!x.b && x.b.daysUntil <= 7)
    .sort((a, b) => a.b.daysUntil - b.b.daysUntil);
  if (list.length === 0) return null;
  const todays = list.filter((x) => x.b.daysUntil === 0);
  const soon = list.filter((x) => x.b.daysUntil > 0);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 'var(--s-4)' }}>
      {/* одной строкой, а не крупной карточкой: раньше она сдвигала список клиентов
          за край первого экрана — а открывают экран ради списка */}
      {todays.map(({ c, b }) => (
        <Card key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px' }}>
          <span aria-hidden style={{ fontSize: 22, flexShrink: 0 }}>🎂</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            {/* переносится, а не обрезается: на 320px с кнопкой рядом имя не влезало в строку */}
            <div style={{ fontWeight: 800, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{c.fullName}</div>
            <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 1 }}>день рождения сегодня · {yearsRu(b.turns)}</div>
          </div>
          <Button variant="surface" onClick={() => onCongratulate(c)} aria-label={`Поздравить ${c.fullName} в Telegram`} style={{ minHeight: 36, padding: '0 12px', flexShrink: 0 }}>
            <Icon name="send" size={14} />
            Поздравить
          </Button>
        </Card>
      ))}
      {soon.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {soon.map(({ c, b }) => (
            <span key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--line)', fontSize: 'var(--t-xs)', color: 'var(--text-dim)' }}>
              🎂 <b style={{ color: 'var(--text)' }}>{c.fullName.split(' ')[0]}</b> {b.daysUntil === 1 ? 'завтра' : `через ${b.daysUntil} дн.`}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
