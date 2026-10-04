import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { ClientProgram, Exercise, ProgramDay } from '@fit/shared';
import { useIsSelf } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useTransitionNav } from '../lib/transitions.js';
import { useMyClient } from '../lib/me.js';
import { programProgress, todaysProgramSession, nextProgramDay, legacyPhase, repsLabel } from '../lib/program.js';
import { Header } from '../components/Header.js';
import { Card, Button, Pill, SectionTitle, ScreenTitle, EmptyState, Skeleton } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { PHASE_RU } from '../components/PhaseChart.js';
import { ProgramWeeksTable } from '../components/ProgramOverview.js';
import { dayLetter } from '../components/Momentum.js';
import { weeksWord } from './sheets/AiGeneratorSheet.js';
import { TechniqueThumb } from '../components/TechniqueThumb.js';
import { ProgramScheduleCard } from '../components/ProgramScheduleCard.js';
import { SwapExerciseSheet, type SwapTarget } from '../components/SwapExerciseSheet.js';
import { DayPreview } from '../components/DayPreview.js';
import { useCheckInGate } from '../components/CheckIn.js';

/**
 * Вкладка «Программа» у клиента. Раньше программа была одной карточкой в середине
 * длинной главной, а занимающемуся самому составить её было негде вовсе.
 * Клиент тренера видит план; занимающийся сам — ещё и составляет, ставит в
 * расписание и правит (инструменты те же, что у тренера).
 */
export function MyProgramScreen() {
  const isSelf = useIsSelf();
  const show = useOverlay((s) => s.show);
  const go = useTransitionNav();
  const { clientId } = useMyClient();
  const { data: program, isLoading } = useQuery({ queryKey: ['program', clientId], queryFn: () => api.getProgram(clientId) });
  const [picked, setPicked] = useState<number | null>(null);
  // замена упражнения — у того, кто занимается сам: программа его. Программу клиента
  // с тренером меняет тренер; клиент может заменить упражнение прямо в тренировке.
  const [swap, setSwap] = useState<SwapTarget | null>(null);
  // ▶ у дня — сначала «Тренировка дня» (упражнения, минуты, замена), из неё — старт
  const [preview, setPreview] = useState<{ week: number; day: number } | null>(null);

  const { week: nowWeek, round } = programProgress(program);
  const shownWeek = picked ?? nowWeek;
  const week = program?.weeks.find((w) => w.week === shownWeek) ?? program?.weeks[0];
  const booked = todaysProgramSession(program);
  // плавающий график: подсвечиваем следующую по порядку, а не «сегодняшнюю»
  const floating = !!program && !program.schedule;
  const nextSeq = nextProgramDay(program);
  const doneSet = new Set(program?.doneDays ?? []);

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
      <div className="screen stagger-in" style={{ paddingBottom: 96 }}>
        <ScreenTitle
          title="План"
          subtitle={program
            ? `${program.title} · неделя ${nowWeek} из ${program.weeks.length}${round > 1 ? ` · повтор ${round}` : ''}`
            : isSelf ? 'план тренировок по неделям' : 'план от тренера'}
          // база упражнений живёт здесь, а не отдельной вкладкой: её открывают, когда
          // смотрят программу — технику упражнения дня или чем его заменить
          right={(
            <button
              onClick={() => show('db')}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 36, padding: '0 12px', borderRadius: 999, border: 0, background: 'var(--surface)', color: 'var(--text)', fontSize: 13.5, fontWeight: 600, boxShadow: 'var(--card-shadow)', flexShrink: 0 }}
            >
              <Icon name="dumbbell" size={16} />
              Упражнения
            </button>
          )}
        />

        {isLoading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Skeleton height={120} radius={18} />
            <Skeleton height={64} radius={18} />
            <Skeleton height={64} radius={18} />
          </div>
        ) : !program ? (
          isSelf ? (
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
                <div style={{ fontWeight: 800, fontSize: 18, marginTop: 14 }}>Составить программу с ИИ</div>
                <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 6, lineHeight: 1.5 }}>
                  Два вопроса — и программа на 8 недель под твою цель и место занятий. Веса будут
                  расти от тренировки к тренировке.
                </div>
                {/* единственное красное на экране — само действие, таблеткой основной кнопки */}
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 14, minHeight: 44, padding: '0 18px', borderRadius: 999, background: 'var(--volt)', color: 'var(--volt-ink)', fontWeight: 800, fontSize: 14 }}>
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
              <div style={{ fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.5, marginTop: 14, textAlign: 'center' }}>
                Не хочешь программу — жми «+» внизу: соберёшь тренировку сам или попросишь ИИ.
              </div>
            </>
          ) : (
            <EmptyState
              icon="calendar"
              title="Программы пока нет"
              description="Тренер составит её для тебя — она появится здесь. А пока можно тренироваться свободно: «+» внизу."
            />
          )
        ) : (
          <>
            {/* как «План» в «Роме»: сперва — дни выбранной недели (открыть, начать),
                ниже — вся программа по фазам с буквами дней; сделанные — зелёные */}
            <p style={{ margin: '-4px 2px 14px', fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.45 }}>
              {scheduleHint(program)} Нажми на букву дня, чтобы открыть его.
            </p>

            <SectionTitle
              action={shownWeek !== nowWeek ? (
                <button onClick={() => setPicked(null)} style={{ fontSize: 12, fontWeight: 700, color: 'var(--c-blue)', background: 'none' }}>к текущей</button>
              ) : undefined}
            >
              {`Неделя ${shownWeek}`}{week?.phase ? ` · ${PHASE_RU[week.phase]}` : ''}{shownWeek === nowWeek && program.weeks.length > 1 ? ' · сейчас' : ''}
            </SectionTitle>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {week?.days.map((d, i) => (
                <DayCard
                  key={`${shownWeek}-${i}`}
                  day={d}
                  index={i}
                  done={doneSet.has(`${shownWeek}:${i + 1}`)}
                  minutes={program.meta?.minutesPerSession ?? null}
                  today={booked ? booked.week === shownWeek && booked.day === i + 1 : floating && nextSeq.week === shownWeek && nextSeq.day === i + 1}
                  todayLabel={floating ? 'следующая' : 'сегодня'}
                  onStart={() => setPreview({ week: shownWeek, day: i + 1 })}
                  onTech={(exercise) => show('tech', { exercise })}
                  onSwap={isSelf ? (ex) => setSwap({ exerciseId: ex.exerciseId, name: ex.name, week: shownWeek, day: i + 1 }) : undefined}
                />
              ))}
            </div>

            {isSelf && <div style={{ marginTop: 12 }}><ProgramScheduleCard clientId={clientId} program={program} /></div>}

            <SectionTitle>{`Вся программа · ${program.weeks.length} ${weeksWord(program.weeks.length)}`}</SectionTitle>
            <PhaseCards
              program={program}
              nowWeek={nowWeek}
              shownWeek={shownWeek}
              done={doneSet}
              onPick={(w) => { setPicked(w === nowWeek ? null : w); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
            />
            {/* занимающемуся сам — как тренеру: как растут веса и тает запас неделя за неделей */}
            {isSelf && program.weeks.length > 1 && (
              <Card style={{ padding: '12px 12px 10px', marginTop: 10 }}>
                <div style={{ fontWeight: 800, fontSize: 'var(--t-sm)' }}>Неделя за неделей</div>
                <ProgramWeeksTable program={program} selected={shownWeek} now={nowWeek} onSelect={(w) => { setPicked(w === nowWeek ? null : w); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
              </Card>
            )}

            {/* своя тренировка вне программы — раньше её открывала красная кнопка дока; теперь та
                всегда запускает тренировку дня, а «другая» — здесь, одной подписанной кнопкой */}
            <Button variant="surface" full onClick={() => show('newWorkout', { clientId })} style={{ marginTop: 16 }}>
              <Icon name="plus" size={15} />
              Другая тренировка сегодня
            </Button>

            {isSelf && (
              <>
                <SectionTitle>Изменить</SectionTitle>
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 8 }}>
                  <Button variant="surface" onClick={() => show('program', { clientId })}>
                    <Icon name="edit" size={15} />
                    Настроить
                  </Button>
                  <Button variant="surface" onClick={newProgram}>
                    <Icon name="sparkles" size={15} />
                    Новая с ИИ
                  </Button>
                </div>
                <Button variant="surface" full onClick={() => show('import', { clientId })} style={{ marginTop: 8 }}>
                  <Icon name="note" size={15} />
                  Перенести из заметок, Excel или дневника
                </Button>
                <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.5 }}>
                  Заменить упражнение — кнопка ↻ рядом с ним. В «Настроить» — подходы и веса дня, шаблоны, удаление программы.
                </div>
              </>
            )}
          </>
        )}
      </div>
      {isSelf && clientId && <SwapExerciseSheet clientId={clientId} target={swap} onClose={() => setSwap(null)} />}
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

function DayCard({ day, index, done, minutes, today, todayLabel, onStart, onTech, onSwap }: {
  day: ProgramDay; index: number; done: boolean; minutes: number | null; today: boolean; todayLabel: string;
  onStart: () => void; onTech: (e: Exercise) => void;
  onSwap?: (ex: ProgramDay['exercises'][number]) => void;
}) {
  const [open, setOpen] = useState(today);
  return (
    <Card style={{ padding: 12, border: today ? '1.5px solid var(--text)' : undefined }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button
          onClick={() => setOpen(!open)}
          style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, padding: 0, background: 'none', border: 0, color: 'inherit', textAlign: 'left' }}
        >
          {/* буква дня, как в «Роме»: сделан — зелёная, следующий/сегодня — в зелёной обводке */}
          <span
            className="display"
            style={{
              width: 42, height: 42, borderRadius: 13, flexShrink: 0, display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: 17,
              background: done ? 'var(--text)' : today ? 'transparent' : 'var(--surface-2)',
              color: done ? 'var(--bg)' : 'var(--text)',
              // сегодня — обводкой тушью, сделанный день — заливкой тушью (как неделя на главной)
              boxShadow: today && !done ? 'inset 0 0 0 2.5px var(--text)' : undefined,
            }}
          >
            {dayLetter(index + 1)}
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {day.title}{today ? <span style={{ color: 'var(--text)', fontWeight: 800 }}> · {todayLabel}</span> : null}
            </span>
            <span style={{ display: 'block', fontSize: 12.5, color: 'var(--text-mute)', marginTop: 2 }}>
              {done ? 'сделана · ' : ''}{day.exercises.length} упр.{minutes ? ` · около ${minutes} мин` : ''}
            </span>
          </span>
          <span style={{ color: 'var(--text-mute)', display: 'grid', transform: open ? 'rotate(-90deg)' : 'rotate(90deg)', transition: 'transform .18s ease' }}>
            <Icon name="chevron" size={14} strokeWidth={2.2} />
          </span>
        </button>
        <button
          onClick={onStart}
          aria-label={`Начать «${day.title}»`}
          style={{
            width: 40, height: 40, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center',
            border: today ? 'none' : '1px solid var(--line)',
            background: today ? 'var(--text)' : 'var(--surface-2)', color: today ? 'var(--bg)' : 'var(--text)',
          }}
        >
          <Icon name="play" size={16} strokeWidth={2.4} />
        </button>
      </div>
      {open && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
          {day.exercises.map((ex, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 8px', borderRadius: 11, background: 'var(--surface-2)' }}>
              <button
                onClick={() => onTech({
                  id: ex.exerciseId, slug: ex.exerciseId, nameRu: ex.name, nameEn: ex.name, movementType: null,
                  equipment: [], primaryMuscles: [], secondaryMuscles: [], category: '', mediaId: ex.mediaId ?? null,
                })}
                aria-label={`Техника: ${ex.name}`}
                style={{ padding: 0, background: 'none', border: 0, lineHeight: 0 }}
              >
                <TechniqueThumb mediaId={ex.mediaId ?? null} exerciseId={ex.exerciseId} size={38} radius={9} animate={false} />
              </button>
              <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ex.name}</div>
              <span className="mono" style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-dim)', flexShrink: 0 }}>
                {ex.sets}×{repsLabel(ex)}{ex.weightKg ? ` · ${String(ex.weightKg).replace('.', ',')} кг` : ''}
              </span>
              {/* нет стойки, болит плечо, не нравится — те же мышцы, вес пересчитан */}
              {onSwap && (
                <button
                  onClick={() => onSwap(ex)}
                  aria-label={`Заменить «${ex.name}»`}
                  style={{ width: 32, height: 32, flexShrink: 0, borderRadius: 9, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text-dim)', display: 'grid', placeItems: 'center' }}
                >
                  <Icon name="refresh" size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/* ------------------------------- вся программа по фазам ------------------------------- */

// тяжелее неделя — гуще тушь, разгрузка — тоном «готов»; как в таблице «Неделя за неделей»
const PHASE_COLOR: Record<string, string> = {
  intro: 'var(--text-mute)', build: 'var(--text-dim)', peak: 'var(--text)', deload: 'var(--ready)',
};
const PHASE_ABOUT: Record<string, string> = {
  intro: 'Веса умеренные, запас 3 повтора — втягиваемся и отлаживаем технику.',
  build: 'Основная работа: запас повторов уменьшается от недели к неделе.',
  peak: 'Самая тяжёлая неделя блока: запас 1 повтор.',
  deload: 'Объём −40 %, лёгкие веса — тело восстанавливается и растёт.',
};
const WEEKDAY_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

function scheduleHint(program: ClientProgram): string {
  const sc = program.schedule;
  if (!sc) return 'Плавающий график: тренируйся, когда удобно — дни идут по порядку.';
  const days = [...sc.weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAY_SHORT[d]).join(', ');
  return `По расписанию: ${days} в ${sc.time}.`;
}

function fmtRange(start: Date, days: number): string {
  const end = new Date(start.getTime() + days * 86_400_000);
  const f = (d: Date) => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`;
  return `${f(start)}–${f(end)}`;
}

/**
 * Фазы карточками с цветной полосой, внутри — недели и буквы дней, как в «Роме».
 * Буква: сделан — залита зелёным; тап — показать эту неделю наверху.
 */
function PhaseCards({ program, nowWeek, shownWeek, done, onPick }: {
  program: ClientProgram; nowWeek: number; shownWeek: number; done: Set<string>; onPick: (week: number) => void;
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
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {groups.map((g, gi) => (
        <section key={gi} style={{ background: 'var(--surface)', borderRadius: 22, overflow: 'hidden', boxShadow: 'var(--card-shadow)' }}>
          <div style={{ position: 'relative', padding: '15px 16px 10px' }}>
            {/* фаза — точкой смыслового тона у заголовка, а не цветной полосой сбоку (DESIGN.md) */}
            <h3 style={{ margin: 0, fontSize: 16.5, textTransform: 'capitalize', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span aria-hidden style={{ width: 8, height: 8, borderRadius: 999, flexShrink: 0, background: PHASE_COLOR[g.phase] ?? 'var(--text-dim)' }} />
              {PHASE_RU[g.phase as keyof typeof PHASE_RU] ?? g.phase}
            </h3>
            <p style={{ margin: '4px 0 0', fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.4 }}>{PHASE_ABOUT[g.phase] ?? ''}</p>
          </div>
          {g.weeks.map((w) => {
            const now = w.week === nowWeek;
            const shown = w.week === shownWeek;
            return (
              <div key={w.week} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', borderTop: '1px solid var(--line)', background: shown && !now ? 'var(--surface-2)' : undefined }}>
                <span style={{ flex: 1, minWidth: 0, fontSize: 14.5, lineHeight: 1.25, fontWeight: now ? 700 : 500 }}>
                  Неделя {w.week}
                  <small style={{ display: 'block', color: 'var(--text-mute)', fontSize: 12.5, fontWeight: 500 }}>
                    {start ? fmtRange(new Date(start.getTime() + (w.week - 1) * 7 * 86_400_000), 6) : ''}{now ? (start ? ', сейчас' : 'сейчас') : ''}
                  </small>
                </span>
                <span style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                  {w.days.map((_, di) => {
                    const isDone = done.has(`${w.week}:${di + 1}`);
                    return (
                      <button
                        key={di}
                        onClick={() => onPick(w.week)}
                        aria-label={`Неделя ${w.week}, день ${dayLetter(di + 1)}${isDone ? ', сделан' : ''}`}
                        style={{
                          width: 34, height: 34, borderRadius: 10, border: 0, fontSize: 13, fontWeight: 700,
                          background: isDone ? 'var(--text)' : 'var(--surface-2)', color: isDone ? 'var(--bg)' : 'var(--text-mute)',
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
