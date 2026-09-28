import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { Exercise, ProgramDay } from '@fit/shared';
import { useIsSelf } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useTransitionNav } from '../lib/transitions.js';
import { useMyClient } from '../lib/me.js';
import { programProgress, todaysProgramSession, nextProgramDay, legacyPhase, repsLabel } from '../lib/program.js';
import { Header } from '../components/Header.js';
import { Card, Button, Pill, SectionTitle, ScreenTitle, EmptyState, Skeleton } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { PhaseChart, PHASE_RU } from '../components/PhaseChart.js';
import { TechniqueThumb } from '../components/TechniqueThumb.js';
import { ProgramScheduleCard } from '../components/ProgramScheduleCard.js';
import { SwapExerciseSheet, type SwapTarget } from '../components/SwapExerciseSheet.js';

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

  const { week: nowWeek, round } = programProgress(program);
  const shownWeek = picked ?? nowWeek;
  const week = program?.weeks.find((w) => w.week === shownWeek) ?? program?.weeks[0];
  const booked = todaysProgramSession(program);
  // плавающий график: подсвечиваем следующую по порядку, а не «сегодняшнюю»
  const floating = !!program && !program.schedule;
  const nextSeq = nextProgramDay(program);

  function startDay(weekNo: number, day: number) {
    go(booked && booked.week === weekNo && booked.day === day
      ? `/clients/${clientId}/workout?session=${encodeURIComponent(booked.id)}`
      : `/clients/${clientId}/workout?pw=${weekNo}&pd=${day}`);
  }

  // Обе кнопки ниже — только у занимающегося сам: у него один путь составить
  // программу, тот же короткий, что при первом входе (большая форма — внутри
  // по ссылке «Больше настроек»). Раньше отсюда открывалась тренерская форма.
  const newProgram = () => show('newProgram');

  return (
    <>
      <Header />
      <div className="screen stagger-in" style={{ paddingBottom: 96 }}>
        <ScreenTitle
          title="Программа"
          subtitle={program
            ? `${program.title} · неделя ${nowWeek} из ${program.weeks.length}${round > 1 ? ` · повтор ${round}` : ''}`
            : isSelf ? 'план тренировок по неделям' : 'план от тренера'}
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
                className="glow-volt"
                style={{
                  width: '100%', textAlign: 'left', padding: 18, borderRadius: 'var(--r-lg)',
                  border: '1.5px solid var(--volt)', background: 'var(--surface)', color: 'var(--text)',
                }}
              >
                <span style={{ width: 48, height: 48, borderRadius: 15, display: 'grid', placeItems: 'center', background: 'var(--volt)', color: 'var(--volt-ink)' }}>
                  <Icon name="sparkles" size={24} strokeWidth={2.2} />
                </span>
                <div style={{ fontWeight: 800, fontSize: 18, marginTop: 14 }}>Составить программу с ИИ</div>
                <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 6, lineHeight: 1.5 }}>
                  Два вопроса — и программа на 8 недель под твою цель и место занятий. Веса будут
                  расти от тренировки к тренировке.
                </div>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 14, fontWeight: 800, fontSize: 14, color: 'var(--volt-text)' }}>
                  Начать <Icon name="chevron" size={15} strokeWidth={2.4} />
                </div>
              </button>
              <Button variant="surface" full onClick={() => show('program', { clientId })} style={{ marginTop: 10 }}>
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
            <Card style={{ padding: '12px 12px 10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700 }}>
                  {week?.label ?? `Неделя ${shownWeek}`}
                  {week?.phase && !week.label ? <span style={{ color: 'var(--text-mute)', fontWeight: 600 }}> · {PHASE_RU[week.phase]}</span> : null}
                </div>
                {shownWeek === nowWeek && program.weeks.length > 1 && <Pill color="var(--volt-text)" bg="var(--volt-soft)">сейчас</Pill>}
                {!isSelf && <Pill color="var(--text-mute)" bg="var(--surface-2)">от тренера</Pill>}
              </div>
              {program.weeks.length > 1 && (
                <PhaseChart
                  weeks={program.weeks.map((w) => ({ week: w.week, phase: w.phase ?? legacyPhase(w.week, program.weeks.length) }))}
                  selected={shownWeek}
                  onSelect={setPicked}
                  height={40}
                />
              )}
            </Card>

            {isSelf && <div style={{ marginTop: 10 }}><ProgramScheduleCard clientId={clientId} program={program} /></div>}

            <SectionTitle>Тренировки недели</SectionTitle>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {week?.days.map((d, i) => (
                <DayCard
                  key={`${shownWeek}-${i}`}
                  day={d}
                  index={i}
                  today={booked ? booked.week === shownWeek && booked.day === i + 1 : floating && nextSeq.week === shownWeek && nextSeq.day === i + 1}
                  todayLabel={floating ? 'следующая' : 'сегодня'}
                  onStart={() => startDay(shownWeek, i + 1)}
                  onTech={(exercise) => show('tech', { exercise })}
                  onSwap={isSelf ? (ex) => setSwap({ exerciseId: ex.exerciseId, name: ex.name, week: shownWeek, day: i + 1 }) : undefined}
                />
              ))}
            </div>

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
                <div style={{ fontSize: 11.5, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.5 }}>
                  Заменить упражнение — кнопка ↻ рядом с ним. В «Настроить» — подходы и веса дня, шаблоны, удаление программы.
                </div>
              </>
            )}
          </>
        )}
      </div>
      {isSelf && clientId && <SwapExerciseSheet clientId={clientId} target={swap} onClose={() => setSwap(null)} />}
    </>
  );
}

function DayCard({ day, index, today, todayLabel, onStart, onTech, onSwap }: {
  day: ProgramDay; index: number; today: boolean; todayLabel: string; onStart: () => void; onTech: (e: Exercise) => void;
  onSwap?: (ex: ProgramDay['exercises'][number]) => void;
}) {
  const [open, setOpen] = useState(today);
  return (
    <Card style={{ padding: 12, border: today ? '1.5px solid var(--volt)' : undefined }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button
          onClick={() => setOpen(!open)}
          style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, padding: 0, background: 'none', border: 0, color: 'inherit', textAlign: 'left' }}
        >
          <span
            className="mono"
            style={{
              width: 36, height: 36, borderRadius: 11, flexShrink: 0, display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 14,
              background: today ? 'var(--volt)' : 'var(--surface-2)', color: today ? 'var(--volt-ink)' : 'var(--text-dim)',
              border: today ? 'none' : '1px solid var(--line)',
            }}
          >
            {index + 1}
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {day.title}{today ? <span style={{ color: 'var(--volt-text)', fontWeight: 800 }}> · {todayLabel}</span> : null}
            </span>
            <span style={{ display: 'block', fontSize: 11.5, color: 'var(--text-mute)', marginTop: 2 }}>
              {day.exercises.length} упр.{day.focus.length ? ` · ${day.focus.join(' · ')}` : ''}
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
            border: today ? 'none' : '1px solid var(--volt)',
            background: today ? 'var(--volt-grad)' : 'var(--volt-soft)', color: today ? 'var(--volt-ink)' : 'var(--volt-text)',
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
                <TechniqueThumb mediaId={ex.mediaId ?? null} size={38} radius={9} animate={false} />
              </button>
              <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ex.name}</div>
              <span className="mono" style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-dim)', flexShrink: 0 }}>
                {ex.sets}×{repsLabel(ex)}{ex.weightKg ? ` · ${ex.weightKg} кг` : ''}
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
