import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { pluralRu } from '@fit/domain';
import { api } from '../api/index.js';
import type { AdminPerson, AdminStep } from '../api/types.js';
import { Header } from '../components/Header.js';
import { Board } from '../components/Board.js';
import { Icon } from '../components/Icon.js';
import { Avatar, Button, Card, Chip, ListCard, ListRow, LoadError, MoreButton, ScreenTitle, ScrollRow, Segmented, Sheet, Skeleton } from '../components/ui.js';
import { openTelegramLink } from '../platform/telegram.js';

/**
 * Статистика владельца (16.10.2026, перед роликом для тренеров): откуда пришли, на каком
 * шаге теряются, кто застрял — с кнопкой написать ему. Данные — apps/api/src/analytics.ts.
 * Табло одно — «Пришли»; воронка — полосами тушью, самый большой обрыв — тоном «устал».
 */

const PERIODS = [
  { days: 1, label: 'Сегодня' },
  { days: 7, label: '7 дней' },
  { days: 30, label: '30 дней' },
  { days: 365, label: 'Год' },
] as const;

const SCREEN_RU: Record<string, string> = {
  '/': 'Вход', '/role': 'Выбор роли', '/today': 'Сегодня', '/clients': 'Клиенты', '/clients/:id': 'Карточка клиента',
  '/clients/:id/workout': 'Тренировка', '/schedule': 'Расписание', '/profile': 'Я', '/admin': 'Статистика',
  '/me': 'Главная', '/me/program': 'План', '/me/nutrition': 'Питание', '/me/progress': 'Прогресс', '/me/profile': 'Я',
  '/group-workout': 'Совместная тренировка',
};
const PANEL_RU: Record<string, string> = {
  invite: 'Добавить клиента', billing: 'Тарифы', program: 'Программа', builder: 'Конструктор программы', schedule: 'Расписание',
  booking: 'Запись на тренировку', package: 'Пакет и абонемент', referral: 'Пригласить тренера', analytics: 'Мой бизнес',
  quickStart: 'Быстрый старт', broadcast: 'Рассылка', articles: 'Полезное', db: 'База упражнений', newProgram: 'Новая программа',
  ai: 'ИИ', coach: 'ИИ-тренер', chat: 'Переписка', import: 'Перенос тренировок', edit: 'Анкета клиента', progress: 'Прогресс',
  nutrition: 'Питание', measure: 'Замеры', photos: 'Фото', availability: 'Рабочие часы', calendar: 'Календарь',
  newWorkout: 'Новая тренировка', recipes: 'Рецепты', appearance: 'Оформление', report: 'Отчёт', tech: 'Техника',
};
/** Шаги одного человека — в единственном числе; «дальше» — что ему сделать. */
const DONE_ONE: Record<string, string> = {
  came: 'открыл бота или приложение', coach: 'выбрал «Я тренер»', self: 'выбрал «Занимаюсь сам»', client: 'добавил клиента',
  connected: 'клиент вошёл в Setly', program: 'получил программу', workout: 'была тренировка', returned: 'вернулся на другой день',
  billing: 'открыл тарифы', checkout: 'начал оплату', paid: 'оплатил',
};
const NEXT_ONE: Record<string, string> = {
  coach: 'выбрать роль', self: 'выбрать роль', client: 'добавить клиента', connected: 'позвать клиента в Setly', program: 'получить программу',
  workout: 'провести первую тренировку', returned: 'вернуться на другой день', billing: 'открыть тарифы', checkout: 'начать оплату', paid: 'оплатить',
};
const ORDER_COACH = ['came', 'coach', 'client', 'connected', 'workout', 'returned', 'billing', 'checkout', 'paid'];
const ORDER_SELF = ['came', 'self', 'program', 'workout', 'returned', 'billing', 'checkout', 'paid'];
function stepsOf(p: AdminPerson) {
  if (p.kind === 'guest') return { done: 'открыл, роль не выбрал', next: 'выбрать роль' };
  const order = p.kind === 'self' ? ORDER_SELF : ORDER_COACH;
  const done = [...order].reverse().find((k) => p.steps.includes(k)) ?? 'came';
  const next = order.find((k) => !p.steps.includes(k));
  return { done: DONE_ONE[done] ?? done, next: next ? NEXT_ONE[next] ?? next : null };
}

const NUDGE_RU: Record<string, string> = { role: 'выбрать роль', first_client: 'добавить первого клиента', connect: 'позвать клиента в Setly' };

function eventText(name: string, p: Record<string, unknown> | null): string {
  const s = (k: string) => (p && p[k] != null ? String(p[k]) : '');
  switch (name) {
    case 'bot_start': return `Нажал «Старт» в боте${s('src') ? ` · метка ${s('src')}` : ''}`;
    case 'signup': return 'Новый человек';
    case 'app_open': return 'Открыл приложение';
    case 'screen': return `Экран: ${SCREEN_RU[s('path')] ?? s('path')}`;
    case 'panel': return `Открыл: ${PANEL_RU[s('name')] ?? s('name')}`;
    case 'role_pick': return `Нажал: ${s('choice') === 'coach' ? '«Я тренер»' : s('choice') === 'self' ? '«Занимаюсь сам»' : '«Меня пригласил тренер»'}`;
    case 'role_coach': return 'Стал тренером';
    case 'role_self': return 'Занимается сам';
    case 'client_added': return `Добавил клиента${s('n') ? ` · ${s('n')}-го` : ''}`;
    case 'limit_reached': return 'Упёрся в лимит клиентов';
    case 'billing_open': return 'Открыл тарифы';
    case 'checkout_start': return `Начал оплату${s('amount') ? ` · ${s('amount')} ₽` : ''}`;
    case 'pro_waitlist': return `Хочет Pro — в листе ожидания${s('amount') ? ` · ${s('amount')} ₽` : ''}`;
    case 'upgrade_nudge': return s('action') === 'click' ? 'Нажал «Тариф» у лимита' : 'Увидел лимит и предложение Pro';
    case 'payment': return `Оплатил${s('amount') ? ` · ${s('amount')} ₽` : ''}`;
    case 'friend_joined': return 'Пришёл по ссылке друга';
    case 'friend_rewarded': return 'Друг провёл первую тренировку — обоим месяц Setly Pro';
    case 'nudge': return `Бот напомнил: ${NUDGE_RU[s('kind')] ?? s('kind')}`;
    case 'session_start': return `Зашёл · ${s('via') === 'telegram' ? 'Telegram' : 'сайт'}${s('os') ? `, ${OS_RU[s('os')] ?? s('os')}` : ''}`;
    case 'tap': return `Нажал «${s('label')}»${s('panel') ? ` · ${PANEL_RU[s('panel')] ?? s('panel')}` : ''}`;
    case 'rage_tap': return `Жал несколько раз подряд: «${s('label')}» — похоже, не сработало`;
    case 'dead_tap': return `Нажал мимо кнопки: «${s('label')}» — думал, что это кнопка`;
    case 'disabled_tap': return `Нажал на неактивную кнопку «${s('label')}»`;
    case 'toast': return `Увидел сообщение: «${s('text')}»`;
    case 'api_error': return `Сервер не ответил: ${s('route')} (${ERR_RU[s('code')] ?? s('code')})`;
    case 'slow': return `Долго грузилось: ${s('route')} — ${Math.round(Number(p?.ms ?? 0) / 1000)} с`;
    case 'js_error': return `Сбой в приложении: ${s('message')}`;
    case 'signin_unreachable': return `Не дозвался до сервера при входе — путь ${s('via') === 'mirror' ? 'запасной' : 'основной'}${s('net') ? `, сеть ${s('net')}` : ''}${p?.online === false ? ', телефон без сети' : ''}`;
    case 'app_hidden': return `Вышел из приложения на «${SCREEN_RU[s('path')] ?? s('path')}»${p?.session_ms ? ` · был ${minutes(Number(p.session_ms))}` : ''}`;
    default: return name;
  }
}

const OS_RU: Record<string, string> = { ios: 'iPhone', android: 'Android', mac: 'Mac', windows: 'Windows' };
const ERR_RU: Record<string, string> = { NETWORK_ERROR: 'нет связи', RATE_LIMITED: 'слишком часто', AUTH_REQUIRED: 'вход слетел', FORBIDDEN: 'нет доступа', BAD_RESPONSE: 'ответ не прочитать' };
const minutes = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} с` : `${Math.round(ms / 60_000)} мин`);
/** События «споткнулся» — красной точкой в истории и фильтром «Только проблемы». */
const PROBLEM = new Set(['signin_unreachable', 'js_error', 'api_error', 'rage_tap', 'dead_tap', 'disabled_tap', 'slow', 'toast']);
const PROBLEM_RU: Record<string, string> = {
  rage_tap: 'Жмут несколько раз — не срабатывает', dead_tap: 'Жмут мимо — думают, что это кнопка', disabled_tap: 'Жмут неактивную кнопку',
  toast: 'Видят сообщение', api_error: 'Сервер не ответил', signin_unreachable: 'Не дозвались до сервера при входе', slow: 'Долго грузится', js_error: 'Сбой в приложении',
};

const ago = (iso: string) => {
  const h = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 3_600_000));
  if (h < 1) return 'только что';
  if (h < 24) return `${h} ч назад`;
  const d = Math.round(h / 24);
  return `${pluralRu(d, 'день', 'дня', 'дней')} назад`;
};
const timeOf = (iso: string) => new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

type PeopleFilter = 'all' | 'stuck' | 'guest' | 'want' | 'paid';

export function AdminScreen() {
  const [days, setDays] = useState(7);
  const [src, setSrc] = useState<string | undefined>(undefined);
  const [kind, setKind] = useState<'coach' | 'self'>('coach');
  const [filter, setFilter] = useState<PeopleFilter>('all');
  const [more, setMore] = useState(false);
  const [person, setPerson] = useState<AdminPerson | null>(null);
  const { data: who } = useQuery({ queryKey: ['admin-whoami'], queryFn: () => api.adminWhoami() });
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['admin-stats', days, src],
    queryFn: () => api.adminStats({ days, src }),
    enabled: who?.admin === true,
  });

  const people = useMemo(() => {
    const list = data?.people ?? [];
    if (filter === 'guest') return list.filter((p) => p.kind === 'guest');
    if (filter === 'paid') return list.filter((p) => p.steps.includes('paid'));
    // лист ожидания Pro, пока оплата не подключена: кому написать первым, когда откроется
    if (filter === 'want') return list.filter((p) => p.steps.includes('want') && !p.steps.includes('paid'));
    // застрял — не оплатил и не появлялся больше суток
    if (filter === 'stuck') return list.filter((p) => !p.steps.includes('paid') && Date.now() - Date.parse(p.lastSeen) > 86_400_000);
    return list;
  }, [data, filter]);

  if (who && !who.admin) {
    return (
      <>
        <Header back title="Статистика" />
        <div className="screen"><p style={{ color: 'var(--text-dim)', fontSize: 14 }}>Эта страница — только для владельца Setly.</p></div>
      </>
    );
  }

  const steps = kind === 'coach' ? data?.coach : data?.self;
  const coaches = data?.people.filter((p) => p.kind === 'coach').length ?? 0;
  const shown = more ? people : people.slice(0, 12);

  return (
    <>
      <Header back />
      <div className="screen">
        <ScreenTitle title="Статистика" subtitle="Кто пришёл, где теряются и кто застрял" />

        <ScrollRow>
          {PERIODS.map((p) => <Chip key={p.days} label={p.label} active={days === p.days} onClick={() => setDays(p.days)} />)}
        </ScrollRow>
        {data && data.sources.length > 0 && (
          <ScrollRow style={{ marginTop: 8 }}>
            <Chip label="Все источники" active={!src} onClick={() => setSrc(undefined)} />
            {data.sources.map((s) => (
              <Chip key={s.source} label={`${s.name} · ${s.came}`} active={src === s.source} onClick={() => setSrc(s.source)} />
            ))}
          </ScrollRow>
        )}

        {isError && <LoadError what="статистику" onRetry={() => void refetch()} />}
        {(isLoading || !who) && !isError && <Skeleton height={140} radius={22} style={{ marginTop: 14 }} />}

        {data && (
          <>
            <div style={{ marginTop: 14 }}>
              <Board
                label={days === 1 ? 'Пришли сегодня' : `Пришли за ${PERIODS.find((p) => p.days === days)?.label ?? `${days} дней`}`}
                value={data.people.length}
                caption={<>из них {pluralRu(coaches, 'тренер', 'тренера', 'тренеров')}<br />оплатили — {data.people.filter((p) => p.steps.includes('paid')).length}</>}
              />
            </div>

            <DaysBars days={data.days} />

            <Card style={{ marginTop: 12, padding: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 650 }}>Воронка</h2>
              </div>
              <Segmented
                options={[{ value: 'coach', label: 'Тренеры' }, { value: 'self', label: 'Занимаются сами' }]}
                value={kind}
                onChange={setKind}
              />
              {steps && <Funnel steps={steps} />}
            </Card>

            {data.sources.length > 0 && (
              <>
                <h2 style={{ margin: '22px 0 10px', fontSize: 18, fontWeight: 650 }}>Откуда пришли</h2>
                <ListCard>
                  {data.sources.map((s, i) => (
                    <ListRow key={s.source} first={i === 0} onClick={() => setSrc(src === s.source ? undefined : s.source)}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>{s.name}</div>
                        <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2 }}>
                          тренеров {s.coaches} · сами {s.self} · с клиентом {s.client} · оплатили {s.paid}
                        </div>
                      </div>
                      <span style={{ fontWeight: 650, fontSize: 20, fontVariantNumeric: 'tabular-nums' }}>{s.came}</span>
                    </ListRow>
                  ))}
                </ListCard>
              </>
            )}

            <h2 style={{ margin: '22px 0 10px', fontSize: 18, fontWeight: 650 }}>Люди</h2>
            <ScrollRow>
              {([['all', 'Все'], ['stuck', 'Застряли'], ['guest', 'Без роли'], ['want', 'Хотят Pro'], ['paid', 'Оплатили']] as const).map(([v, l]) => (
                <Chip key={v} label={l} active={filter === v} onClick={() => { setFilter(v); setMore(false); }} />
              ))}
            </ScrollRow>
            {people.length === 0 ? (
              <p style={{ fontSize: 14, color: 'var(--text-dim)', margin: '12px 2px' }}>Пока никого.</p>
            ) : (
              <ListCard style={{ marginTop: 10 }}>
                {shown.map((p, i) => <PersonRow key={p.userId} p={p} first={i === 0} onOpen={() => setPerson(p)} />)}
              </ListCard>
            )}
            {people.length > 12 && (
              <div style={{ display: 'flex', justifyContent: 'center', marginTop: 10 }}>
                <MoreButton open={more} onClick={() => setMore(!more)}>{more ? 'Свернуть' : `Показать всех · ${people.length}`}</MoreButton>
              </div>
            )}

            <Friction days={days} />

            <HowToLinks />
          </>
        )}
      </div>
      <PersonSheet person={person} onClose={() => setPerson(null)} />
    </>
  );
}

function Funnel({ steps }: { steps: AdminStep[] }) {
  const top = Math.max(1, steps[0]?.count ?? 0);
  // самый большой обрыв — где теряем больше всего людей (по числу, а не по проценту)
  let dropAt = -1;
  let dropN = 0;
  steps.forEach((s, i) => {
    if (i === 0) return;
    const lost = (steps[i - 1]?.count ?? 0) - s.count;
    if (lost > dropN) { dropN = lost; dropAt = i; }
  });
  return (
    <div style={{ display: 'grid', gap: 12, marginTop: 14 }}>
      {steps.map((s, i) => {
        const prev = i === 0 ? null : steps[i - 1]!.count;
        const pct = prev ? Math.round((s.count / prev) * 100) : null;
        const drop = i === dropAt && dropN > 0;
        return (
          <div key={s.key}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600 }}>{s.label}</span>
              {pct != null && <span style={{ fontSize: 14, color: drop ? 'var(--c-red)' : 'var(--text-mute)', fontWeight: drop ? 700 : 500, fontVariantNumeric: 'tabular-nums' }}>{pct}%</span>}
              <span style={{ fontSize: 18, fontWeight: 650, fontVariantNumeric: 'tabular-nums', minWidth: 28, textAlign: 'right' }}>{s.count}</span>
            </div>
            <span style={{ display: 'block', height: 8, borderRadius: 4, background: 'var(--surface-2)', marginTop: 5, overflow: 'hidden' }}>
              <i style={{ display: 'block', height: '100%', width: `${Math.max(s.count ? 3 : 0, Math.round((s.count / top) * 100))}%`, background: i === steps.length - 1 && s.count ? 'var(--plate-green)' : 'var(--text)', borderRadius: 4 }} />
            </span>
            {drop && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 14, color: 'var(--c-red)', fontWeight: 600 }}>
                <span aria-hidden style={{ width: 6, height: 6, borderRadius: 3, background: 'var(--c-red)' }} />
                Здесь теряем больше всего: {dropN} из {prev}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function DaysBars({ days }: { days: Array<{ date: string; came: number; coaches: number }> }) {
  if (days.length < 2) return null;
  const max = Math.max(1, ...days.map((d) => d.came));
  const label = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
  return (
    <Card style={{ marginTop: 12, padding: '14px 16px' }} ariaLabel="Пришли по дням">
      <div style={{ fontSize: 14, fontWeight: 650, marginBottom: 10 }}>По дням</div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: days.length > 14 ? 2 : 6, height: 72 }}>
        {days.map((d) => (
          <div key={d.date} title={`${label(d.date)}: ${d.came}`} style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: '100%' }}>
            {days.length <= 14 && d.came > 0 && <span style={{ fontSize: 12, fontWeight: 600, textAlign: 'center', marginBottom: 2 }}>{d.came}</span>}
            <span style={{ display: 'block', height: `${Math.max(d.came ? 6 : 2, Math.round((d.came / max) * 56))}px`, borderRadius: 3, background: d.came ? 'var(--text)' : 'var(--line)' }} />
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-mute)', marginTop: 6 }}>
        <span>{label(days[0]!.date)}</span>
        <span>{label(days.at(-1)!.date)}</span>
      </div>
    </Card>
  );
}

const SRC_RU: Record<string, string> = { ig: 'Instagram', yt: 'YouTube', tg: 'Telegram', vk: 'VK', ref: 'приглашение', none: 'без метки' };

function PersonRow({ p, first, onOpen }: { p: AdminPerson; first: boolean; onOpen: () => void }) {
  const quiet = Date.now() - Date.parse(p.lastSeen);
  const stuck = !p.steps.includes('paid') && quiet > 86_400_000;
  const st = stepsOf(p);
  return (
    <ListRow first={first} onClick={onOpen}>
      <Avatar name={p.name} size={40} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 600, fontSize: 14, overflowWrap: 'anywhere' }}>{p.name}</div>
        <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2, overflowWrap: 'anywhere' }}>
          {p.username ? `@${p.username} · ` : ''}{SRC_RU[p.source] ?? p.source} · {ago(p.createdAt)}{p.kind === 'coach' ? ` · клиентов ${p.clients}` : ''}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 14, fontWeight: 600, color: stuck ? 'var(--c-yellow)' : 'var(--text-dim)' }}>
          <span aria-hidden style={{ width: 6, height: 6, borderRadius: 3, flexShrink: 0, background: p.steps.includes('paid') ? 'var(--c-green)' : stuck ? 'var(--c-yellow)' : 'var(--text-mute)' }} />
          <span style={{ minWidth: 0 }}>
            {p.steps.includes('paid') ? 'Оплатил' : p.steps.includes('want') ? 'Хочет Pro — в листе ожидания' : st.next ? `Дальше: ${st.next}` : st.done}
            {stuck ? ` · тишина ${ago(p.lastSeen).replace(' назад', '')}` : ''}
          </span>
        </div>
      </div>
      <Icon name="chevron" size={16} color="var(--text-mute)" />
    </ListRow>
  );
}

function PersonSheet({ person, onClose }: { person: AdminPerson | null; onClose: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ['admin-person', person?.userId],
    queryFn: () => api.adminPerson(person!.userId),
    enabled: !!person,
  });
  const [onlyProblems, setOnlyProblems] = useState(false);
  // подряд одинаковые экраны — одной строкой
  const events = useMemo(() => {
    const out: Array<{ text: string; at: string; n: number; bad: boolean }> = [];
    for (const e of data?.events ?? []) {
      if (onlyProblems && !PROBLEM.has(e.name)) continue;
      if (e.name === 'app_open' && out.at(-1)?.text === 'Открыл приложение') continue;
      if (e.name === 'screen' && (e.props as { path?: string } | null)?.path === '/') continue;
      const text = eventText(e.name, e.props);
      const last = out.at(-1);
      if (last && last.text === text) { last.n += 1; continue; }
      out.push({ text, at: e.at, n: 1, bad: PROBLEM.has(e.name) });
    }
    return out.reverse();
  }, [data, onlyProblems]);
  const problemCount = (data?.events ?? []).filter((e) => PROBLEM.has(e.name)).length;
  const link = person?.username ? `https://t.me/${person.username}` : person?.telegramUserId ? `tg://user?id=${person.telegramUserId}` : null;
  return (
    <Sheet local open={!!person} onClose={onClose} title={person?.name ?? ''}>
      {person && (
        <>
          <p style={{ margin: '0 0 12px', fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5 }}>
            {SRC_RU[person.source] ?? person.source} · с {timeOf(person.createdAt)}
            <br />Дошёл до шага: {stepsOf(person).done}
            {stepsOf(person).next ? <><br />Дальше: {stepsOf(person).next}</> : null}
          </p>
          {link && (
            <Button variant="surface" full onClick={() => (link.startsWith('https://t.me/') ? openTelegramLink(link) : window.open(link, '_blank'))} style={{ minHeight: 48, marginBottom: 14 }}>
              <Icon name="chat" size={16} />Написать в Telegram
            </Button>
          )}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
            <span style={{ fontSize: 14, fontWeight: 650 }}>Что делал</span>
            {problemCount > 0 && (
              <Chip label={onlyProblems ? 'Все действия' : `Только проблемы · ${problemCount}`} active={onlyProblems} onClick={() => setOnlyProblems(!onlyProblems)} />
            )}
          </div>
          {isLoading && <Skeleton height={120} />}
          {!isLoading && events.length === 0 && <p style={{ fontSize: 14, color: 'var(--text-mute)' }}>Действий пока нет — пришёл до того, как появилась статистика.</p>}
          <div style={{ display: 'grid', gap: 0 }}>
            {events.map((e, i) => (
              <div key={i} style={{ display: 'flex', gap: 12, padding: '8px 0', borderTop: i ? '1px solid var(--line-2)' : 'none', fontSize: 14 }}>
                <span style={{ width: 92, flexShrink: 0, color: 'var(--text-mute)', fontVariantNumeric: 'tabular-nums' }}>{timeOf(e.at)}</span>
                <span style={{ flex: 1, minWidth: 0, color: e.bad ? 'var(--fatigued)' : undefined, overflowWrap: 'anywhere' }}>
                  {e.bad && <span aria-hidden style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 999, background: 'var(--fatigued)', marginRight: 6, verticalAlign: 'middle' }} />}
                  {e.text}{e.n > 1 ? <span style={{ color: 'var(--text-mute)' }}> ×{e.n}</span> : null}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </Sheet>
  );
}

/**
 * Где спотыкаются (21.10.2026): ошибки и «не сработало», где уходят, что нажимают и сколько
 * смотрят каждый экран. Строка — что случилось, на каком экране, сколько человек и раз.
 */
function Friction({ days }: { days: number }) {
  const { data, isLoading } = useQuery({ queryKey: ['admin-friction', days], queryFn: () => api.adminFriction({ days }) });
  const [allTaps, setAllTaps] = useState(false);
  if (isLoading) return <Skeleton height={160} radius={22} style={{ marginTop: 22 }} />;
  if (!data) return null;
  const where = (path: string) => SCREEN_RU[path] ?? (path || '—');
  const ppl = (r: { users: number; n: number }) => `${pluralRu(r.users, 'человек', 'человека', 'человек')} · ${pluralRu(r.n, 'раз', 'раза', 'раз')}`;
  const taps = allTaps ? data.taps : data.taps.slice(0, 8);
  return (
    <>
      <h2 style={{ margin: '22px 0 4px', fontSize: 18, fontWeight: 650 }}>Где спотыкаются</h2>
      <p style={{ margin: '0 0 10px', fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5 }}>
        Сверху — то, на что наткнулось больше всего людей. Касание человека в списке «Люди» покажет всё, что он делал.
      </p>
      {data.problems.length === 0 ? (
        <Card style={{ fontSize: 14, color: 'var(--text-dim)' }}>За этот период никто не споткнулся — или людей пока мало.</Card>
      ) : (
        <ListCard>
          {data.problems.map((r, i) => (
            <ListRow key={`${r.name}${r.key}${r.path}`} first={i === 0}>
              <span aria-hidden style={{ width: 8, height: 8, borderRadius: 999, flexShrink: 0, background: r.name === 'toast' || r.name === 'dead_tap' ? 'var(--partial)' : 'var(--fatigued)' }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14, overflowWrap: 'anywhere' }}>{PROBLEM_RU[r.name] ?? r.name}{r.key ? `: «${r.key.replace(/[A-Z_]{5,}/g, (c) => ERR_RU[c] ?? c)}»` : ''}</div>
                <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2 }}>{where(r.path)} · {ppl(r)}</div>
              </div>
            </ListRow>
          ))}
        </ListCard>
      )}

      {data.exits.length > 0 && (
        <>
          <h2 style={{ margin: '22px 0 4px', fontSize: 18, fontWeight: 650 }}>Где выходят из приложения</h2>
          <p style={{ margin: '0 0 10px', fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5 }}>На каком экране сворачивают или закрывают. Много на одном — там непонятно или скучно.</p>
          <ListCard>
            {data.exits.map((r, i) => (
              <ListRow key={r.path} first={i === 0}>
                <div style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 14 }}>{where(r.path)}</div>
                <span style={{ fontSize: 14, color: 'var(--text-mute)' }}>{ppl(r)}</span>
              </ListRow>
            ))}
          </ListCard>
        </>
      )}

      {data.screens.length > 0 && (
        <>
          <h2 style={{ margin: '22px 0 4px', fontSize: 18, fontWeight: 650 }}>Сколько смотрят экран</h2>
          <p style={{ margin: '0 0 10px', fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5 }}>Обычное время до перехода дальше. Долго на простом экране — человек не понимает, что делать.</p>
          <ListCard>
            {data.screens.map((r, i) => (
              <ListRow key={r.path} first={i === 0}>
                <div style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 14 }}>{where(r.path)}</div>
                <span style={{ fontSize: 14, color: 'var(--text-mute)', fontVariantNumeric: 'tabular-nums' }}>{minutes(r.medianSec * 1000)} · {pluralRu(r.visits, 'заход', 'захода', 'заходов')}</span>
              </ListRow>
            ))}
          </ListCard>
        </>
      )}

      {data.taps.length > 0 && (
        <>
          <h2 style={{ margin: '22px 0 10px', fontSize: 18, fontWeight: 650 }}>Что нажимают</h2>
          <ListCard>
            {taps.map((r, i) => (
              <ListRow key={`${r.key}${r.path}`} first={i === 0}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, overflowWrap: 'anywhere' }}>«{r.key}»</div>
                  <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2 }}>{where(r.path)} · {ppl(r)}</div>
                </div>
              </ListRow>
            ))}
          </ListCard>
          {data.taps.length > 8 && (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 10 }}>
              <MoreButton open={allTaps} onClick={() => setAllTaps(!allTaps)}>{allTaps ? 'Свернуть' : `Ещё ${data.taps.length - 8}`}</MoreButton>
            </div>
          )}
        </>
      )}
    </>
  );
}

/** Ссылки для ролика — с меткой площадки, чтобы было видно, откуда пришёл человек. */
function HowToLinks() {
  const { data: bot } = useQuery({ queryKey: ['bot-public'], queryFn: () => api.getBotPublic(), staleTime: 3_600_000 });
  const name = bot?.username ?? 'FitTrenerAI_Bot';
  const rows = [['Instagram', 'ig'], ['YouTube', 'yt'], ['Telegram', 'tg'], ['VK', 'vk']] as const;
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <>
      <h2 style={{ margin: '22px 0 4px', fontSize: 18, fontWeight: 650 }}>Ссылки для ролика</h2>
      <p style={{ margin: '0 0 10px', fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5 }}>
        У каждой площадки своя ссылка — так видно, откуда пришёл тренер. Ведут в чат с ботом: он здоровается и открывает Setly.
      </p>
      <ListCard>
        {rows.map(([title, code], i) => {
          const url = `https://t.me/${name}?start=src_${code}`;
          return (
            <ListRow
              key={code}
              first={i === 0}
              onClick={() => {
                void navigator.clipboard?.writeText(url).then(() => { setCopied(code); setTimeout(() => setCopied(null), 1600); }).catch(() => undefined);
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{title}</div>
                <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2, overflowWrap: 'anywhere' }}>{url}</div>
              </div>
              <span style={{ fontSize: 14, fontWeight: 600, color: copied === code ? 'var(--c-green-text)' : 'var(--text-dim)' }}>{copied === code ? 'Скопировано' : 'Копировать'}</span>
            </ListRow>
          );
        })}
      </ListCard>
    </>
  );
}
