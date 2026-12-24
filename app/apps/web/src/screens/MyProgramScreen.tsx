import { MyClientGate } from '../components/MyClientGate.js';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { ClientProgram, ProgramDay } from '@fit/shared';
import { useApp, useIsSelf } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useTransitionNav } from '../lib/transitions.js';
import { useMyClient } from '../lib/me.js';
import { programProgress, todaysProgramSession, nextProgramDay, legacyPhase, repsLabel, phaseAbout, type ProgramPhase } from '../lib/program.js';
import { Header } from '../components/Header.js';
import { Card, Button, Pill, SectionTitle, ScreenTitle, EmptyState, Skeleton, Sheet, ListCard, ListRow, LoadError } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { PHASE_RU } from '../components/PhaseChart.js';
import { ProgramWeeksTable } from '../components/ProgramOverview.js';
import { dayLetter, PHASE_PLAIN } from '../components/Momentum.js';
import { weeksWord } from './sheets/AiGeneratorSheet.js';
import { TechniqueThumb } from '../components/TechniqueThumb.js';
import { ProgramScheduleCard } from '../components/ProgramScheduleCard.js';
import { DayPreview } from '../components/DayPreview.js';
import { dayMinutes, useWorkoutPace } from '../lib/timeBox.js';
import { useCheckInGate } from '../components/CheckIn.js';
import { BotPlanCard, useBotPlan } from '../components/BotPlanCard.js';
import { MissedSessionCard } from '../components/MissedSession.js';
import { PlanHero, WeekMuscles, WorkoutHistory, dayGroups } from '../components/PlanParts.js';

/**
 * Вкладка «Программа» у клиента. Раньше программа была одной карточкой в середине
 * длинной главной, а занимающемуся самому составить её было негде вовсе.
 * Клиент тренера видит план; занимающийся сам — ещё и составляет, ставит в
 * расписание и правит (инструменты те же, что у тренера).
 */
export function MyProgramScreen() {
  return <MyClientGate what="программу">{() => <MyProgramScreenInner />}</MyClientGate>;
}

function MyProgramScreenInner() {
  const isSelf = useIsSelf();
  const viewRole = useApp((s) => s.viewRole);
  const show = useOverlay((s) => s.show);
  const go = useTransitionNav();
  const { clientId, me } = useMyClient();
  const { data: program, isLoading, isError, error, refetch } = useQuery({ queryKey: ['program', clientId], queryFn: () => api.getProgram(clientId) });
  const pace = useWorkoutPace(clientId);
  const [picked, setPicked] = useState<number | null>(null);
  // ▶ у дня — сначала «Тренировка дня» (упражнения, минуты, замена), из неё — старт
  const [preview, setPreview] = useState<{ week: number; day: number } | null>(null);
  // вся программа по фазам и таблица — по кнопке, а не стеной под днями недели
  const [allOpen, setAllOpen] = useState(false);
  // «Изменить программу» — одна строка и шторка с тремя путями, а не три кнопки
  const [editOpen, setEditOpen] = useState(false);

  const botPlan = useBotPlan(program);
  const { week: nowWeek, round } = programProgress(program);
  const shownWeek = picked ?? nowWeek;
  const week = program?.weeks.find((w) => w.week === shownWeek) ?? program?.weeks[0];
  const booked = todaysProgramSession(program);
  // плавающий график: подсвечиваем следующую по порядку, а не «сегодняшнюю»
  const floating = !!program && !program.schedule;
  const nextSeq = nextProgramDay(program);
  const doneSet = new Set(program?.doneDays ?? []);
  // следующая тренировка для карточки программы: сегодняшняя по расписанию, ближайшая
  // запись или следующая по порядку (плавающий график)
  const upcomingNext = !booked && program?.schedule ? program.upcoming?.find((u) => new Date(u.scheduledAt).getTime() > Date.now()) ?? null : null;
  const heroNext = booked ? { week: booked.week, day: booked.day } : upcomingNext ? { week: upcomingNext.week, day: upcomingNext.day } : program ? nextSeq : null;
  const heroLabel = booked ? 'сегодня' : upcomingNext
    ? new Date(upcomingNext.scheduledAt).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })
    : 'следующая';

  // «Как ты сегодня?» перед стартом — как на главной: веса на сегодня считаются при старте
  const { gate: checkInGate, sheet: checkInSheet } = useCheckInGate(clientId, isSelf);
  function startDay(weekNo: number, day: number) {
    checkInGate(() => go(booked && booked.week === weekNo && booked.day === day
      ? `/clients/${clientId}/workout?session=${encodeURIComponent(booked.id)}`
      : `/clients/${clientId}/workout?pw=${weekNo}&pd=${day}`));
  }

  // Обе кнопки ниже — только у занимающегося сам: у него один путь составить
  // программу, тот же короткий, что при первом входе (большая форма — внутри
  // по ссылке «Больше настроек»). Раньше отсюда открывалась тренерская форма.
  const newProgram = () => show('newProgram');

  return (
    <>
      <Header />
      {checkInSheet}
      <div className="screen stagger-in">
        <ScreenTitle
          title="План"
          // название программы и неделя — в карточке программы ниже; здесь только повтор
          subtitle={program
            ? round > 1 ? `повтор программы ${round}` : undefined
            : isSelf ? 'план тренировок по неделям' : 'план от тренера'}
          // база упражнений живёт здесь, а не отдельной вкладкой: её открывают, когда
          // смотрят программу — технику упражнения дня или чем его заменить
          right={(
            <button
              onClick={() => show('db')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 44, padding: '0 14px', borderRadius: 999, border: 0, background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontWeight: 600, boxShadow: 'var(--card-shadow)', flexShrink: 0 }}
            >
              <Icon name="dumbbell" size={16} />
              Упражнения
            </button>
          )}
        />

        <MissedSessionCard clientId={clientId} program={program} mineOnly={!isSelf} />

        {isLoading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Skeleton height={120} radius={18} />
            <Skeleton height={64} radius={18} />
            <Skeleton height={64} radius={18} />
          </div>
        ) : isError && program === undefined ? (
          // сервер не ответил — это не «программы нет»: иначе человек составил бы новую поверх своей
          <LoadError error={error} what="программу" onRetry={() => void refetch()} />
        ) : !program ? (
          // программы нет — составить может и клиент тренера (владелец 19.10.2026): тренер увидит
          (isSelf || viewRole === 'client') ? (
            <>
              <button
                onClick={newProgram}
                style={{
                  width: '100%', textAlign: 'left', padding: 18, borderRadius: 'var(--r-lg)',
                  border: 0, boxShadow: 'var(--card-shadow)', background: 'var(--surface)', color: 'var(--text)',
                }}
              >
                <span style={{ width: 48, height: 48, borderRadius: 15, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text)' }}>
                  <Icon name="sparkles" size={24} strokeWidth={2.2} />
                </span>
                <div style={{ fontWeight: 650, fontSize: 18, marginTop: 14 }}>Составить программу с ИИ</div>
                <div style={{ fontSize: 14, color: 'var(--text-dim)', marginTop: 6, lineHeight: 1.5 }}>
                  Два вопроса — и программа на 8 недель под твою цель и место занятий. Веса будут
                  расти от тренировки к тренировке.
                </div>
                {/* единственное красное на экране — само действие, таблеткой основной кнопки */}
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 14, minHeight: 44, padding: '0 18px', borderRadius: 999, background: 'var(--volt)', color: 'var(--volt-ink)', fontWeight: 650, fontSize: 14 }}>
                  Начать <Icon name="chevron" size={15} strokeWidth={2.4} />
                </div>
              </button>
              {/* уже есть своя — в заметках, Excel или другом приложении: перенести, а не набирать заново */}
              <Button variant="surface" full onClick={() => show('import', { clientId })} style={{ marginTop: 10 }}>
                <Icon name="note" size={15} />
                Перенести свою — из заметок, Excel, фото
              </Button>
              <Button variant="surface" full onClick={() => show('program', { clientId })} style={{ marginTop: 8 }}>
                <Icon name="blocks" size={15} />
                Готовые шаблоны на 4 недели
              </Button>
              <div style={{ fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.5, marginTop: 14, textAlign: 'center' }}>
                Не хочешь программу — жми «+» внизу: соберёшь тренировку сам или попросишь ИИ.
              </div>
              <WorkoutHistory clientId={clientId} />
            </>
          ) : (
            <>
              <EmptyState
                icon="calendar"
                title="Программы пока нет"
                description="Тренер составит её для тебя — она появится здесь. А пока можно тренироваться свободно: «+» внизу."
              />
              <WorkoutHistory clientId={clientId} />
            </>
          )
        ) : (
          <>
            {/* сперва — дни выбранной недели, ниже — вся программа по фазам. Начать — у ближайшей
                тренировки; любой день открывается касанием (владелец 04.10: «слишком много кнопок») */}
            <PlanHero
              program={program}
              nowWeek={nowWeek}
              done={doneSet}
              next={heroNext}
              nextLabel={heroLabel}
              minutes={dayMinutes(heroNext ? program.weeks.find((w) => w.week === heroNext.week)?.days[heroNext.day - 1] : null, pace, program.meta?.minutesPerSession ?? null)}
              onStart={() => { if (heroNext) startDay(heroNext.week, heroNext.day); }}
            />
            <p style={{ margin: '10px 2px 0', fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.45 }}>
              {scheduleHint(program)}
            </p>

            <SectionTitle
              action={shownWeek !== nowWeek ? (
                <button onClick={() => setPicked(null)} style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-blue)', background: 'none' }}>к текущей</button>
              ) : undefined}
            >
              {/* фаза словами пользы («веса растут»), а не «набор» — как на грифе главной */}
              {`Неделя ${shownWeek}`}{week?.phase ? ` · ${PHASE_PLAIN[week.phase] ?? PHASE_RU[week.phase]}` : ''}{shownWeek === nowWeek && program.weeks.length > 1 ? ' · сейчас' : ''}
            </SectionTitle>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {week?.days.map((d, i) => (
                <DayCard
                  key={`${shownWeek}-${i}`}
                  day={d}
                  index={i}
                  done={doneSet.has(`${shownWeek}:${i + 1}`)}
                  minutes={dayMinutes(d, pace, program.meta?.minutesPerSession ?? null)}
                  today={booked ? booked.week === shownWeek && booked.day === i + 1 : floating && nextSeq.week === shownWeek && nextSeq.day === i + 1}
                  todayLabel={floating ? 'следующая' : 'сегодня'}
                  onStart={() => setPreview({ week: shownWeek, day: i + 1 })}
                />
              ))}
            </div>

            {botPlan && <div style={{ marginTop: 12 }}><BotPlanCard plan={botPlan} main={doneSet.size >= botPlan.week.days.length} /></div>}

            <WeekMuscles program={program} week={shownWeek} sex={me?.sex ?? null} />

            {/* история тренировок — тут же, под планом (владелец 06.10.2026) */}
            <WorkoutHistory clientId={clientId} />

            {isSelf && <div style={{ marginTop: 12 }}><ProgramScheduleCard clientId={clientId} program={program} /></div>}

            {/* Вся программа (фазы, недели, веса) — свёрнута в одну строку: под днями недели стояли
                три блока подряд, и «План» был стеной (разбор Impeccable 05.10, «меньше кнопок») */}
            <button
              onClick={() => setAllOpen((v) => !v)}
              aria-expanded={allOpen}
              style={{
                display: 'flex', alignItems: 'center', gap: 12, width: '100%', minHeight: 56, marginTop: 16, padding: '10px 14px',
                borderRadius: 'var(--r-lg)', border: 0, background: 'var(--surface)', boxShadow: 'var(--card-shadow)', color: 'var(--text)', textAlign: 'left',
              }}
            >
              <span style={{ width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
                <Icon name="chart" size={17} />
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontWeight: 600, fontSize: 'var(--t-md)' }}>{`Вся программа · ${program.weeks.length} ${weeksWord(program.weeks.length)}`}</span>
                <span style={{ display: 'block', fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>{isSelf ? 'этапы, недели и как растут веса' : 'этапы и недели'}</span>
              </span>
              <span style={{ color: 'var(--text-mute)', display: 'grid', transform: allOpen ? 'rotate(-90deg)' : 'rotate(90deg)', transition: 'transform .18s ease' }}>
                <Icon name="chevron" size={14} strokeWidth={2.2} />
              </span>
            </button>
            {allOpen && (
              <div style={{ marginTop: 10 }}>
                <PhaseCards
                  program={program}
                  nowWeek={nowWeek}
                  shownWeek={shownWeek}
                  done={doneSet}
                  onPick={(w) => { setPicked(w === nowWeek ? null : w); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                  onOpenDay={(week, day) => setPreview({ week, day })}
                />
                {/* занимающемуся сам — как тренеру: как растут веса и тает запас неделя за неделей */}
                {isSelf && program.weeks.length > 1 && (
                  <Card style={{ padding: '12px 12px 10px', marginTop: 10 }}>
                    <div style={{ fontWeight: 650, fontSize: 'var(--t-sm)' }}>Неделя за неделей</div>
                    <ProgramWeeksTable program={program} selected={shownWeek} now={nowWeek} onSelect={(w) => { setPicked(w === nowWeek ? null : w); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
                  </Card>
                )}
              </div>
            )}
            {/* «Другая тренировка» — в красной кнопке «добавить» внизу; отдельная кнопка здесь ушла */}

            {isSelf && (
              <Button variant="surface" full onClick={() => setEditOpen(true)} style={{ marginTop: 10 }}>
                <Icon name="edit" size={15} />
                Изменить программу
              </Button>
            )}
            {/* клиент тренера составил себе сам — может составить заново; назначенную тренером не трогает */}
            {!isSelf && program.meta?.by === 'client' && (
              <Button variant="surface" full onClick={newProgram} style={{ marginTop: 10 }}>
                <Icon name="sparkles" size={15} />
                Составить заново
              </Button>
            )}
          </>
        )}
      </div>
      {isSelf && program && (
        <Sheet local open={editOpen} onClose={() => setEditOpen(false)} title="Изменить программу">
          <ListCard style={{ background: 'var(--surface-2)' }}>
            <ListRow first onClick={() => { setEditOpen(false); show('adapt-program', { clientId }); }}>
              <EditIcon name="calendar" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Подстроить</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>новые дни, «по желанию», веса по факту</div>
              </div>
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </ListRow>
            <ListRow onClick={() => { setEditOpen(false); show('program', { clientId }); }}>
              <EditIcon name="edit" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Настроить эту</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>подходы и веса дня, шаблоны, удалить</div>
              </div>
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </ListRow>
            <ListRow onClick={() => { setEditOpen(false); newProgram(); }}>
              <EditIcon name="sparkles" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Новая с ИИ</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>два вопроса — и программа заменит эту</div>
              </div>
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </ListRow>
            <ListRow onClick={() => { setEditOpen(false); show('import', { clientId }); }}>
              <EditIcon name="note" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Перенести свою</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>из заметок, Excel или дневника</div>
              </div>
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </ListRow>
          </ListCard>
          <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 10, lineHeight: 1.5 }}>
            Заменить одно упражнение — в открытом дне или прямо в тренировке.
          </div>
        </Sheet>
      )}
      {preview && program && (() => {
        const pw = program.weeks[preview.week - 1];
        const pd = pw?.days[preview.day - 1];
        return pd && clientId ? (
          <DayPreview
            day={pd}
            week={preview.week}
            dayNumber={preview.day}
            phase={pw?.phase ?? null}
            minutes={program.meta?.minutesPerSession ?? null}
            clientId={clientId}
            canSwap={isSelf}
            onStart={() => { const t = preview; setPreview(null); void startDay(t.week, t.day); }}
            onClose={() => setPreview(null)}
          />
        ) : null;
      })()}
    </>
  );
}

/** Значок строки в шторке — белая плашка на лунке (DESIGN.md, Lists). */
function EditIcon({ name }: { name: 'edit' | 'sparkles' | 'note' | 'calendar' }) {
  return (
    <span style={{ width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface)', border: '1px solid var(--line)', color: 'var(--text-dim)' }}>
      <Icon name={name} size={17} />
    </span>
  );
}

function DayCard({ day, index, done, minutes, today, todayLabel, onStart }: {
  day: ProgramDay; index: number; done: boolean; minutes: number | null; today: boolean; todayLabel: string;
  onStart: () => void;
}) {
  const [open, setOpen] = useState(today);
  return (
    <Card style={{ padding: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          style={{ flex: 1, minWidth: 0, minHeight: 44, display: 'flex', alignItems: 'center', gap: 12, padding: 0, background: 'none', border: 0, color: 'inherit', textAlign: 'left' }}
        >
          {/* буква дня цветом блина, как неделя на главной: сделан — зелёным с галочкой,
              ближайший — красным (06.10.2026; до этого — тушью) */}
          <span
            className="display"
            style={{
              position: 'relative', width: 46, height: 46, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center', fontWeight: 650, fontSize: 17,
              // белая буква на зелёном блине — 3,4:1; заливка «Сегодня сделано» держит 4,5:1
              background: done ? 'var(--hero-green)' : today ? 'var(--plate-red)' : 'var(--surface-2)',
              color: done || today ? '#fff' : 'var(--text)',
            }}
          >
            {dayLetter(index + 1)}
            {done && (
              <span aria-hidden style={{ position: 'absolute', right: 1, bottom: 1, width: 16, height: 16, borderRadius: 999, display: 'grid', placeItems: 'center', background: 'var(--hero-green)', color: '#fff', boxShadow: '0 0 0 2px var(--surface)' }}>
                <Icon name="check" size={9} strokeWidth={3.4} />
              </span>
            )}
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            {/* в две строки, а не многоточием: на 320 px «Верх тела · следующая» обрезалось */}
            <span style={{ display: 'block', overflowWrap: 'break-word', fontWeight: 600, fontSize: 14, lineHeight: 1.3 }}>
              {day.title}{today ? <span style={{ color: 'var(--plate-red-text)', fontWeight: 650 }}> · {todayLabel}</span> : null}
            </span>
            <span style={{ display: 'block', fontSize: 14, color: 'var(--text-mute)', marginTop: 2, overflowWrap: 'break-word' }}>
              {done ? <span style={{ color: 'var(--plate-green-text)', fontWeight: 600 }}>сделана · </span> : null}
              {dayGroups(day)} · {day.exercises.length} упр.{minutes ? ` · ~${minutes} мин` : ''}
            </span>
          </span>
          <span style={{ color: 'var(--text-mute)', display: 'grid', transform: open ? 'rotate(-90deg)' : 'rotate(90deg)', transition: 'transform .18s ease' }}>
            <Icon name="chevron" size={14} strokeWidth={2.2} />
          </span>
        </button>
        {/* «Начать» — в карточке программы наверху; у дня — только раскрыть и «Открыть день» */}
      </div>
      {open && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
          {/* список — для чтения; техника, замена и старт — в открытом дне, одной кнопкой ниже */}
          {day.exercises.map((ex, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 8px', borderRadius: 11, background: 'var(--surface-2)' }}>
              <TechniqueThumb mediaId={ex.mediaId ?? null} exerciseId={ex.exerciseId} size={38} radius={9} animate={false} />
              <div style={{ overflowWrap: 'break-word', flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600 }}>{ex.name}</div>
              <span className="mono" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-dim)', flexShrink: 0 }}>
                {ex.sets}×{repsLabel(ex)}{ex.weightKg ? ` · ${String(ex.weightKg).replace('.', ',')} кг` : ''}
              </span>
            </div>
          ))}
          <button
            onClick={onStart}
            style={{ minHeight: 44, marginTop: 2, borderRadius: 999, border: 0, background: 'var(--surface-2)', color: 'var(--text)', fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
          >
            Открыть день — техника, замена, начать
            <Icon name="chevron" size={14} strokeWidth={2.4} />
          </button>
        </div>
      )}
    </Card>
  );
}

/* ------------------------------- вся программа по фазам ------------------------------- */

// тяжелее неделя — гуще тушь, разгрузка — тоном «готов»; как в таблице «Неделя за неделей»
/** Заголовки фаз в «Плане» — словами пользы; что внутри, объясняет строка под заголовком. */
const PHASE_TITLE: Record<string, string> = { intro: 'Втягиваемся', build: 'Веса растут', peak: 'Тяжёлые недели', deload: 'Лёгкая неделя' };
const PHASE_COLOR: Record<string, string> = {
  intro: 'var(--text-mute)', build: 'var(--text-dim)', peak: 'var(--text)', deload: 'var(--ready)',
};
const WEEKDAY_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

function scheduleHint(program: ClientProgram): string {
  const sc = program.schedule;
  if (!sc) return 'Без расписания: тренируйся, когда удобно, дни идут по порядку.';
  const days = [...sc.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAY_SHORT[d]).join(', ');
  return `По расписанию: ${days} в ${sc.time}.`;
}

function fmtRange(start: Date, days: number): string {
  const end = new Date(start.getTime() + days * 86_400_000);
  const f = (d: Date) => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`;
  return `${f(start)}–${f(end)}`;
}

/**
 * Фазы карточками с точкой тона у названия, внутри — недели с буквами дней (сделанный — тушью).
 * Тап по строке недели — показать её дни наверху; буквы — отметки, а не отдельные кнопки.
 */
function PhaseCards({ program, nowWeek, shownWeek, done, onPick, onOpenDay }: {
  program: ClientProgram; nowWeek: number; shownWeek: number; done: Set<string>; onPick: (week: number) => void;
  /** буква дня — открыть эту тренировку (любую неделю, как в «Роме» владельца) */
  onOpenDay: (week: number, day: number) => void;
}) {
  const weeks = program.weeks;
  const groups: { phase: string; weeks: typeof weeks }[] = [];
  for (const w of weeks) {
    const ph = w.phase ?? legacyPhase(w.week, weeks.length);
    const g = groups[groups.length - 1];
    if (g && g.phase === ph) g.weeks.push(w);
    else groups.push({ phase: ph, weeks: [w] });
  }
  const m = program.createdAt.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const start = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  // что значит фаза — из самой программы: цифры совпадают с таблицей «Неделя за неделей»
  const about = phaseAbout(program);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {groups.map((g, gi) => (
        <section key={gi} style={{ background: 'var(--surface)', borderRadius: 22, overflow: 'hidden', boxShadow: 'var(--card-shadow)' }}>
          <div style={{ position: 'relative', padding: '15px 16px 10px' }}>
            {/* фаза — точкой смыслового тона у заголовка, а не цветной полосой сбоку (DESIGN.md) */}
            <h3 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
              <span aria-hidden style={{ width: 8, height: 8, borderRadius: 999, flexShrink: 0, background: PHASE_COLOR[g.phase] ?? 'var(--text-dim)' }} />
              {PHASE_TITLE[g.phase] ?? g.phase}
            </h3>
            <p style={{ margin: '4px 0 0', fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.4 }}>{about[g.phase as ProgramPhase] ?? ''}</p>
          </div>
          {g.weeks.map((w) => {
            const now = w.week === nowWeek;
            const shown = w.week === shownWeek;
            return (
              <div
                key={w.week}
                style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 56, padding: '6px 12px 6px 16px', borderTop: '1px solid var(--line)', background: shown && !now ? 'var(--surface-2)' : 'transparent' }}
              >
                <button
                  onClick={() => onPick(w.week)}
                  aria-label={`Неделя ${w.week}${now ? ', сейчас' : ''}: показать дни`}
                  style={{ flex: 1, minWidth: 0, minHeight: 44, padding: 0, border: 0, background: 'none', color: 'var(--text)', textAlign: 'left', fontSize: 14, lineHeight: 1.25, fontWeight: now ? 700 : 500 }}
                >
                  Неделя {w.week}
                  <small style={{ display: 'block', color: 'var(--text-mute)', fontSize: 14, fontWeight: 500 }}>
                    {start ? fmtRange(new Date(start.getTime() + (w.week - 1) * 7 * 86_400_000), 6) : ''}{now ? (start ? ', сейчас' : 'сейчас') : ''}
                  </small>
                </button>
                {/* буквы дней — кнопки: открыть любую тренировку любой недели (как в «Роме»);
                    сделанная — зелёным блином */}
                <span style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                  {w.days.map((d, di) => {
                    const isDone = done.has(`${w.week}:${di + 1}`);
                    return (
                      <button
                        key={di}
                        onClick={() => onOpenDay(w.week, di + 1)}
                        aria-label={`Неделя ${w.week}, ${d.title}${isDone ? ' — сделана' : ''}: открыть`}
                        style={{
                          width: 36, height: 44, padding: 0, border: 0, borderRadius: 10, display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 650,
                          background: isDone ? 'var(--hero-green)' : 'var(--surface-2)', color: isDone ? '#fff' : 'var(--text-dim)',
                        }}
                      >
                        {dayLetter(di + 1)}
                      </button>
                    );
                  })}
                </span>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
