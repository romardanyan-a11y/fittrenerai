import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { pluralRu } from '@fit/domain';
import { api } from '../api/index.js';
import type { CoachDay, ScheduledSession } from '../api/types.js';
import type { ClientProgram, ProgramDay } from '@fit/shared';
import { Icon } from './Icon.js';
import { Card, ListCard, ListRow, Button, SectionTitle } from './ui.js';
import { Odometer } from './Odometer.js';
import { Rings, type Ring } from './AirHome.js';
import { GymCard } from './DayBoard.js';
import { firstBarKg } from './LoadedBar.js';
import { fmtTime } from '../lib/dates.js';
import { errorText } from '../lib/errors.js';
import { useTransitionNav } from '../lib/transitions.js';
import { useWorkout, workoutClock } from '../store/workout.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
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

/** Записи на сегодня и «сейчас», который тикает раз в минуту — для «через 40 мин». */
export function useTodaySessions() {
  const { data: sessions = [], isLoading } = useQuery({ queryKey: ['schedule'], queryFn: () => api.getSchedule() });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const today = new Date(now).toDateString();
  const todays = sessions.filter((s) => new Date(s.scheduledAt).toDateString() === today && s.status !== 'done');
  // ближайшая ещё не прошедшая (с запасом в час: тренировка могла начаться чуть раньше)
  const next = todays.find((s) => new Date(s.scheduledAt).getTime() > now - 60 * 60000) ?? null;
  return { isLoading, now, next, rest: todays.filter((s) => s !== next) };
}

/** День программы, который клиент делает на этой записи: по id записи в расписании программы, иначе по названию. */
function sessionDay(program: ClientProgram | null | undefined, s: ScheduledSession): ProgramDay {
  const slot = program?.upcoming?.find((u) => u.id === s.id);
  const byId = slot ? program?.weeks.find((w) => w.week === slot.week)?.days[slot.day - 1] : undefined;
  if (byId) return byId;
  // по названию — как при старте (claimAndFillPlanned): первый такой день после последнего сделанного,
  // иначе последний. Гриф на карточке — подсказка, что вешать: вес должен совпасть с тренировкой
  const last = program?.lastDone;
  const after = (x: { week: number; day: number }) => !last || x.week > last.week || (x.week === last.week && x.day > last.day);
  const same = (program?.weeks ?? [])
    .flatMap((w) => w.days.map((d, i) => ({ week: w.week, day: i + 1, d })))
    .filter((x) => x.d.title?.trim() === s.title?.trim());
  return (same.find(after) ?? same[same.length - 1])?.d ?? ({ title: s.title, exercises: [] } as unknown as ProgramDay);
}

/** Дольше кнопку старта не прячем: карточка покажется без грифа. */
const PROGRAM_WAIT_MS = 1500;

/**
 * Ближайшая тренировка — та же белая карточка, что «Тренировка дня» на главной клиента: кто придёт,
 * что делаем, заряженный гриф и чёрная кнопка. Фото ушло (решение владельца 04.11.2026): кадр
 * подбирался по тренировке, и имя Анны ложилось поверх мужчины; в расписании фото BRAND.md не велит.
 * Касание по карточке — карточка клиента.
 */
export function NextSessionHero({ s, now, onStart, onOpen }: { s: ScheduledSession; now: number; onStart: () => void; onOpen: () => void }) {
  const { data: program, isPending } = useQuery({ queryKey: ['program', s.clientId], queryFn: () => api.getProgram(s.clientId), staleTime: 60_000 });
  // Гриф едет отдельным запросом. Появись он над готовой кнопкой, кнопка уехала бы из-под пальца, и касание
  // открыло бы карточку клиента вместо старта. Поэтому пока программа едет, на их месте заглушка; не успела —
  // карточка без грифа, и опоздавшая программа его уже не добавит
  const [gaveUpOn, setGaveUpOn] = useState<string | null>(null);
  useEffect(() => {
    if (!isPending) return;
    const t = window.setTimeout(() => setGaveUpOn(s.clientId), PROGRAM_WAIT_MS);
    return () => window.clearTimeout(t);
  }, [isPending, s.clientId]);
  const gaveUp = gaveUpOn === s.clientId;
  const pending = isPending && !gaveUp;
  // коротко: части строки не переносятся, и «придёт — подтверждено в боте» вылезало на 320 px
  const response = s.clientResponse === 'confirmed' ? 'придёт' : s.clientResponse === 'reschedule' ? 'просит перенести' : null;
  return (
    <div data-tour="coach-next">
      <GymCard
        ariaLabel={`Следующая тренировка: ${s.clientName}`}
        tag={`${fmtTime(s.scheduledAt)} · ${startsIn(s.scheduledAt, now)}`}
        title={s.clientName}
        sub={[s.title, response].filter(Boolean).join(' · ')}
        barKg={gaveUp ? null : firstBarKg(sessionDay(program, s))}
        pending={pending}
        action={{ label: 'Начать тренировку', icon: 'play', onClick: onStart }}
        onOpen={pending ? undefined : onOpen}
        openLabel={`Открыть карточку клиента: ${s.clientName}`}
      />
    </div>
  );
}

/** Сегодня записей нет — свободный день, «Записать» лункой (главное действие экрана — не здесь). */
export function NoSessionsCard({ onPlan }: { onPlan: () => void }) {
  return (
    <Card style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <span style={{ width: 44, height: 44, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--tint-blue)', color: 'var(--plate-blue-text)' }}>
        <Icon name="calendar" size={20} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 650, fontSize: 15 }}>Сегодня записей нет</div>
        <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>Свободный день — можно записать клиента</div>
      </div>
      <Button variant="surface" onClick={onPlan} style={{ minHeight: 44, padding: '0 14px', fontSize: 14, flexShrink: 0 }}>
        Записать
      </Button>
    </Card>
  );
}

/** Остальные записи на сегодня — списком под карточкой: время крупно, имя, «Начать» таблеткой. */
export function RestSessions({ sessions, titled, onStart }: { sessions: ScheduledSession[]; titled: boolean; onStart: (s: ScheduledSession) => void }) {
  if (!sessions.length) return null;
  return (
    <>
      <SectionTitle>{titled ? 'Ещё сегодня' : 'Сегодня'}</SectionTitle>
      <ListCard>
        {sessions.map((s, i) => (
          <ListRow key={s.id} first={i === 0} onClick={() => onStart(s)}>
            <div className="num" style={{ width: 58, flexShrink: 0, fontSize: 17, fontWeight: 650 }}>{fmtTime(s.scheduledAt)}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              {/* имя переносится, а не обрезается: «Анна Сок…» — это уже не имя */}
              <div style={{ fontWeight: 600, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{s.clientName}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: 6, alignItems: 'center', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>
                <span style={{ overflowWrap: 'anywhere' }}>{s.title}</span>
                {s.clientResponse && <ResponseBadge response={s.clientResponse} />}
              </div>
            </div>
            {/* таблетка, как кнопки везде (было — прямоугольник 12 px); вся строка — цель касания */}
            <span className="pill-action" aria-hidden>
              <Icon name="play" size={12} strokeWidth={2.4} />
              Начать
            </span>
          </ListRow>
        ))}
      </ListCard>
    </>
  );
}

const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

/**
 * «Неделя» тренера — та же карточка, что у клиента на главной (ChalkWeek), сразу под
 * ближайшей тренировкой (разбор экранов тренера 08.10.2026; выбор владельца — «тренировки
 * сегодня и неделя»). Было: кольца и неделя тушью в самом низу «Сегодня», за двумя
 * прокрутками. День, где всё проведено, — зелёный круг с галочкой; сегодня — красный круг
 * с числом месяца; впереди — сколько записей; тап по дню — расписание на этот день.
 * Ниже — три плитки цветами блинов: тренировки сегодня (красный), клиенты, которые были на
 * неделе (зелёный — «сделано»), ведут питание (жёлтый — привычка); тап — «Мой бизнес».
 */
export function CoachWeekCard({ day, onPick, onStats }: { day: CoachDay; onPick: (date: string) => void; onStats: () => void }) {
  if (!day.week.length) return null;
  const todayIdx = day.week.findIndex((d) => d.date === day.today);
  const stats = () => { haptics.selection(); onStats(); };
  // облик «Воздух» (вариант Б, 19.10.2026): неделя кружками с числом записей, ниже — три кольца
  const rings: Ring[] = [
    { key: 'today', tone: 'red', label: 'Сегодня', value: day.todayTotal ? <><Odometer value={day.todayDone} decorative /><small>/{day.todayTotal}</small></> : '—', frac: day.todayTotal ? day.todayDone / day.todayTotal : null, aria: `Сегодня проведено ${day.todayDone} из ${day.todayTotal}. Открыть «Мой бизнес»`, onClick: stats },
    { key: 'active', tone: 'green', label: 'Занимались', value: day.clients ? <><Odometer value={day.activeClients} decorative /><small>/{day.clients}</small></> : '—', frac: day.clients ? day.activeClients / day.clients : null, aria: `На неделе были ${day.activeClients} из ${day.clients} клиентов. Открыть «Мой бизнес»`, onClick: stats },
    { key: 'food', tone: 'yellow', label: 'Питание', value: day.clients ? <><Odometer value={day.foodTrackers} decorative /><small>/{day.clients}</small></> : '—', frac: day.clients ? day.foodTrackers / day.clients : null, aria: `Ведут питание ${day.foodTrackers} из ${day.clients}. Открыть «Мой бизнес»`, onClick: stats },
  ];
  return (
    <>
      <section className="air-week" aria-label="Неделя" data-tour="coach-rings">
        {day.week.map((d, i) => {
          const n = d.planned + d.done;
          const allDone = d.done > 0 && d.planned === 0 && d.date <= day.today;
          const today = i === todayIdx;
          const date = new Date(`${d.date}T12:00:00`);
          return (
            <button
              key={d.date}
              type="button"
              className="air-day"
              onClick={() => { haptics.selection(); onPick(d.date); }}
              aria-label={`${WD[i]}, ${date.getDate()}: ${n ? `${plural(n, 'тренировка', 'тренировки', 'тренировок')} ${n}${allDone ? ', всё проведено' : ''}` : 'записей нет'}${today ? ', сегодня' : ''}`}
            >
              {/* в кругу — число записей и сегодня тоже: число месяца среди «2 · 1 · 3» читалось
                  как 12 тренировок (разбор 12.10.2026); сегодня — красным */}
              <span className={allDone ? 'air-dot done' : today ? 'air-dot today' : n ? 'air-dot booked' : 'air-dot'}>
                {allDone ? <Icon name="check" size={17} strokeWidth={3} /> : n ? n : null}
              </span>
              <span className={today ? 'air-day-label today' : 'air-day-label'}>{WD[i]!.toLowerCase()}</span>
            </button>
          );
        })}
      </section>
      <Rings items={rings} />
    </>
  );
}

/**
 * Тренировку начали и забыли закончить. Раньше таймер копил часы («617:29»), а завершённая
 * на следующий день тренировка записывалась этим днём и длиной в сутки (владелец 12.10.2026).
 * Теперь через 30 минут без подходов секундомер встаёт на паузу, а здесь — прямой вопрос:
 * завершить временем последнего подхода (в тот день и с той длительностью), продолжить или
 * отменить. Черновик из старой версии (без отметки времени) — по-старому, через 4 часа.
 */
export function StaleWorkoutBanner() {
  const workout = useWorkout((s) => s.workout);
  const startedAtMs = useWorkout((s) => s.startedAtMs);
  const lastActiveAtMs = useWorkout((s) => s.lastActiveAtMs);
  // секундомер тикает раз в секунду — карточка сама появится, когда пройдёт 30 минут тишины
  useWorkout((s) => s.elapsedSec);
  const go = useTransitionNav();
  const confirm = useApp((s) => s.confirm);
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (!workout || !startedAtMs) return null;
  const clock = workoutClock({ startedAtMs, lastActiveAtMs, elapsedSec: 0 });
  const hours = Math.floor((Date.now() - startedAtMs) / 3_600_000);
  if (!clock.paused && !(lastActiveAtMs == null && hours >= STALE_HOURS)) return null;
  const w = workout;
  const doneSets = w.exercises.flatMap((e) => e.sets).filter((x) => x.done).length;
  const mins = Math.max(1, Math.round(clock.activeSec / 60));
  const lasted = mins >= 60 ? `${Math.floor(mins / 60)} ч${mins % 60 ? ` ${mins % 60} мин` : ''}` : `${mins} мин`;

  async function cancel() {
    const ok = await confirm({
      title: 'Отменить тренировку?',
      message: 'Отметки подходов не сохранятся. Если тренировка была в расписании — она вернётся туда.',
      confirmLabel: 'Отменить тренировку',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.cancelWorkout(w.id).catch((e: unknown) => {
        // на сервере её уже нет (закрыли с другого устройства) — просто убираем у себя
        if (!(e instanceof Error && /NOT_FOUND/.test(e.message))) throw e;
      });
      useWorkout.getState().clear();
      void qc.invalidateQueries();
      toast('Тренировка отменена');
    } catch (e) {
      toast(errorText(e, 'Не удалось отменить'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <span style={{ width: 40, height: 40, borderRadius: 13, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--partial)' }}>
          <Icon name="timer" size={19} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 650, fontSize: 15 }}>Тренировка не завершена</div>
          <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>
            {w.title ? `«${w.title}» · ` : ''}
            {clock.paused
              ? `последний подход ${whenRu(clock.endMs)}, шла ${lasted}${doneSets ? ` · подходов ${doneSets}` : ''}`
              : `идёт уже ${hoursRu(hours)} — похоже, её забыли завершить`}
          </div>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginTop: 12 }}>
        {/* завершить — тем временем, когда был последний подход: в тот день и без часов простоя */}
        <Button variant="surface" disabled={busy} onClick={() => go(`/clients/${w.clientId}/workout?finish=1`)}>Завершить</Button>
        <Button variant="surface" disabled={busy} onClick={() => go(`/clients/${w.clientId}/workout`)}>Продолжить</Button>
      </div>
      <button type="button" disabled={busy} onClick={() => void cancel()} style={{ display: 'block', width: '100%', minHeight: 44, marginTop: 4, border: 0, background: 'none', color: 'var(--fatigued)', fontSize: 14, fontWeight: 600 }}>
        Отменить тренировку
      </button>
    </Card>
  );
}

/** «сегодня в 19:42» / «вчера в 19:42» / «9 окт в 19:42». */
function whenRu(ms: number): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const day0 = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day0(new Date()) - day0(d)) / 86_400_000);
  if (diff === 0) return `сегодня в ${time}`;
  if (diff === 1) return `вчера в ${time}`;
  return `${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '')} в ${time}`;
}

const STALE_HOURS = 4;
function hoursRu(h: number): string {
  if (h >= 48) { const d = Math.floor(h / 24); return `${d} ${plural(d, 'день', 'дня', 'дней')}`; }
  return `${h} ${plural(h, 'час', 'часа', 'часов')}`;
}

/** Сегодняшняя дата тренера строкой YYYY-MM-DD — по его часам, не по UTC. */
export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Срочное — одной строкой между ближайшей тренировкой и «Неделей» (разбор Codex 09.10.2026,
 * выбор владельца «срочное одной строкой выше»): жалоба на самочувствие, день рождения
 * сегодня, пропал, отчёт ждёт ответа. Остальное — в «Нужно внимание» ниже, как было.
 */
export function UrgentLine({ name, text, tone, more, onClick }: { name: string; text: string; tone: 'red' | 'yellow' | 'blue'; more: number; onClick: () => void }) {
  const color = tone === 'red' ? 'var(--fatigued)' : tone === 'yellow' ? 'var(--plate-yellow)' : 'var(--plate-blue)';
  return (
    <button type="button" className="urgent-line" onClick={() => { haptics.selection(); onClick(); }}>
      <span className="urgent-dot" style={{ background: color }} aria-hidden />
      <span className="urgent-text">
        <b>{name.split(' ')[0]}</b> · {text}
        {more > 0 && <span className="urgent-more"> · срочных ещё {more}</span>}
      </span>
      <Icon name="chevron" size={16} color="var(--text-mute)" />
    </button>
  );
}
