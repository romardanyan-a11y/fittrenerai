import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { pluralRu } from '@fit/domain';
import { api } from '../api/index.js';
import type { CoachDay, ScheduledSession } from '../api/types.js';
import type { ClientProgram, ProgramDay } from '@fit/shared';
import { Icon } from './Icon.js';
import { Card, ListCard, ListRow, Button, SectionTitle } from './ui.js';
import { PhotoHero, dayPhoto } from './AirHome.js';
import { CountUpText } from '../lib/fx.js';
import { fmtTime } from '../lib/dates.js';
import { errorText } from '../lib/errors.js';
import { useTransitionNav } from '../lib/transitions.js';
import { useWorkout, workoutClock } from '../store/workout.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { ResponseBadge } from './ResponseBadge.js';
import { upcomingProgramDay } from '../lib/program.js';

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
  // по названию — сначала следующий день программы (веса этой недели, как в карточке клиента
  // и при старте), потом любой с тем же названием
  const up = upcomingProgramDay(program);
  const byTitle = byId ?? (up?.day.title === s.title ? up.day : program?.weeks.flatMap((w) => w.days).find((d) => d.title === s.title));
  return byTitle ?? ({ title: s.title, exercises: [] } as unknown as ProgramDay);
}

/**
 * Ближайшая тренировка — та же цветная карточка, что «Тренировка дня» на главной клиента
 * (BarHero): красная заливка, блины справа, крупно — кто придёт, ниже — что делаем и вес
 * первого подхода, белая таблетка «Начать тренировку». Разбор экранов тренера 08.10.2026:
 * у тренера была своя, беднее — кнопка-прямоугольник, аватар на блинах, без веса.
 * Касание по карточке — карточка клиента.
 */
export function NextSessionHero({ s, now, onStart, onOpen }: { s: ScheduledSession; now: number; onStart: () => void; onOpen: () => void }) {
  const { data: program } = useQuery({ queryKey: ['program', s.clientId], queryFn: () => api.getProgram(s.clientId), staleTime: 60_000 });
  // коротко: части строки не переносятся, и «придёт — подтверждено в боте» вылезало на 320 px
  const response = s.clientResponse === 'confirmed' ? 'придёт' : s.clientResponse === 'reschedule' ? 'просит перенести' : null;
  return (
    <div data-tour="coach-next">
      {/* облик «Воздух» (вариант Б, 19.10.2026): ближайшая тренировка — фотокарточкой */}
      <PhotoHero
        photo={dayPhoto(sessionDay(program, s))}
        ariaLabel={`Следующая тренировка: ${s.clientName}`}
        tag={`${fmtTime(s.scheduledAt)} · ${startsIn(s.scheduledAt, now)}`}
        title={s.clientName}
        sub={[s.title, response].filter(Boolean).join(' · ')}
        action={{ label: 'Начать тренировку', icon: 'play', onClick: onStart }}
        onOpen={onOpen}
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
        <div style={{ fontWeight: 800, fontSize: 15 }}>Сегодня записей нет</div>
        <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>Свободный день — можно записать клиента</div>
      </div>
      <Button variant="surface" onClick={onPlan} style={{ minHeight: 44, padding: '0 14px', fontSize: 13, flexShrink: 0 }}>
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
            <div className="num" style={{ width: 58, flexShrink: 0, fontSize: 17, fontWeight: 800 }}>{fmtTime(s.scheduledAt)}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              {/* имя переносится, а не обрезается: «Анна Сок…» — это уже не имя */}
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflowWrap: 'anywhere' }}>{s.clientName}</div>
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
  const total = day.week.reduce((a, d) => a + d.planned + d.done, 0);
  const done = day.week.reduce((a, d) => a + d.done, 0);
  const tiles = [
    { tone: 'red', icon: 'dumbbell', label: 'Сегодня', value: day.todayDone, max: day.todayTotal, spoken: `сегодня проведено ${day.todayDone} из ${day.todayTotal}` },
    { tone: 'green', icon: 'users', label: 'Занимались', value: day.activeClients, max: day.clients, spoken: `на неделе были ${day.activeClients} из ${day.clients} клиентов` },
    { tone: 'yellow', icon: 'utensils', label: 'Питание', value: day.foodTrackers, max: day.clients, spoken: `ведут питание ${day.foodTrackers} из ${day.clients}` },
  ] as const;
  return (
    <section className="hc-card hc-week" aria-label="Неделя" data-tour="coach-rings">
      <div className="hc-card-head">
        <h2 className="hc-card-title">Неделя</h2>
        <span className="hc-card-note">{/* те же записи, что в «Расписании»: «проведено 7 из 13 записей» (разбор 08.10.2026 —
            «10 из 18» спорило с «13 записей на неделе») */}
          {total ? `проведено ${done} из ${total} ${plural(total, 'записи', 'записей', 'записей')}` : 'записей нет'}</span>
      </div>
      <div className="hc-days">
        {day.week.map((d, i) => {
          const n = d.planned + d.done;
          const allDone = d.done > 0 && d.planned === 0 && d.date <= day.today;
          const today = i === todayIdx;
          const cls = allDone ? 'hc-dot done' : today ? 'hc-dot today' : n ? 'hc-dot booked' : 'hc-dot';
          const date = new Date(`${d.date}T12:00:00`);
          return (
            <button
              key={d.date}
              type="button"
              className="hc-day"
              onClick={() => { haptics.selection(); onPick(d.date); }}
              aria-label={`${WD[i]}, ${date.getDate()}: ${n ? `${plural(n, 'тренировка', 'тренировки', 'тренировок')} ${n}${allDone ? ', всё проведено' : ''}` : 'записей нет'}${today ? ', сегодня' : ''}`}
            >
              <span className={today && allDone ? `${cls} now` : cls}>
                {/* во всех кругах — число записей, и сегодня тоже: число месяца («12») среди
                    «2 · 1 · 3» читалось как 12 тренировок (разбор 12.10.2026); сегодня — цветом */}
                {allDone ? <Icon name="check" size={18} strokeWidth={3} /> : n ? n : <i />}
              </span>
              <span className={today ? 'hc-day-label today' : 'hc-day-label'}>{WD[i]}</span>
            </button>
          );
        })}
      </div>
      <button type="button" className="hc-metrics hc-metrics-btn" onClick={() => { haptics.selection(); onStats(); }} aria-label={`${tiles.map((t) => t.spoken).join(', ')}. Открыть «Мой бизнес»`}>
        {tiles.map((t) => (
          <span key={t.label} className={`hc-metric ${t.tone}`} aria-hidden>
            <span className="hc-metric-label">{t.label}</span>
            <span className="hc-metric-value">
              <span className="hc-metric-icon"><Icon name={t.icon} size={17} strokeWidth={2.3} /></span>
              <span>{t.max ? <><CountUpText value={t.value} />/{t.max}</> : '—'}</span>
            </span>
          </span>
        ))}
      </button>
    </section>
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
          <div style={{ fontWeight: 800, fontSize: 15 }}>Тренировка не завершена</div>
          <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>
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
      <button type="button" disabled={busy} onClick={() => void cancel()} style={{ display: 'block', width: '100%', minHeight: 44, marginTop: 4, border: 0, background: 'none', color: 'var(--fatigued)', fontSize: 13, fontWeight: 700 }}>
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
