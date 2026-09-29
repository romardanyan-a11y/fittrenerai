import type { Client } from '@fit/shared';
import { useQuery } from '@tanstack/react-query';
import { birthdayInfo, yearsRu, pluralRu } from '@fit/domain';
import { api } from '../api/index.js';
import { Icon } from './Icon.js';
import { Card, ListCard, ListRow, Button } from './ui.js';
import { fmtTime } from '../lib/dates.js';
import { ResponseBadge } from './ResponseBadge.js';

/*
 * День тренера: записи на сегодня и дни рождения. Жили вверху «Клиентов», теперь —
 * на вкладке «Сегодня» (CoachTodayScreen), а «Клиенты» остались списком.
 */

const plural = (n: number, one: string, few: string, many: string) => pluralRu(n, one, few, many).replace(/^\d+ /, '');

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
export function TodayStrip({ onStart, onPlan }: { onStart: (clientId: string, sessionId: string) => void; onPlan: () => void }) {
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
          {/* «Сегодня» уже в заголовке экрана — здесь только сколько */}
          {todays.length} {plural(todays.length, 'тренировка', 'тренировки', 'тренировок')}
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
export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Дни рождения клиентов. Поздравление в день рождения — самое дешёвое
 * удержание, какое бывает, но про него забывают: приложение напоминает само.
 */
export function BirthdayStrip({ clients, onCongratulate }: { clients: Client[]; onCongratulate: (c: Client) => void }) {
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
