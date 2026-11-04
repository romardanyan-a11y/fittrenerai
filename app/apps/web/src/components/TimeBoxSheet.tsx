import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { pluralRu, timeBoxPlan, type TimeBoxPlan, type TimeBoxPlanExercise, type WorkoutPace } from '@fit/domain';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { isWarmupSet, useWorkout } from '../store/workout.js';
import { haptics } from '../platform/telegram.js';
import { TIME_BOX_CHOICES, TIME_BOX_MAX, TIME_BOX_MIN, useWorkoutPace, workoutPlanInput, workoutRoles } from '../lib/timeBox.js';
import { Button, Chip, Sheet, TextField } from './ui.js';
import { Icon } from './Icon.js';

const clock = (sec: number) => (sec % 60 === 0 ? `${sec / 60} мин` : sec > 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : `${sec} с`);

/**
 * «Мало времени»: человек выбирает минуты и сразу видит, что станет и что уйдёт. Ничего не
 * меняется, пока он не нажмёт кнопку; затем тренировка одна, программа прежняя, вернуть можно.
 */
export function TimeBoxSheet({ open, onClose, input, names, pace, initial, applied, onApply, onReset }: {
  open: boolean;
  onClose: () => void;
  input: readonly TimeBoxPlanExercise[];
  /** названия упражнений по id из input */
  names: Readonly<Record<string, string>>;
  pace: WorkoutPace | null;
  /** превью дня: уже выбранные минуты; input при этом ещё несжатый */
  initial?: number | null;
  /** идущая тренировка: input уже сжат, а это минуты, которые показывает плашка над ней */
  applied?: number | null;
  onApply: (minutes: number, plan: TimeBoxPlan) => void;
  /** уже сжато: вернуть как было */
  onReset?: (() => void) | undefined;
}) {
  const forClient = useApp((s) => s.viewRole === 'client');
  const [minutes, setMinutes] = useState<number | null>(initial ?? null);
  const [custom, setCustom] = useState(false);
  const [text, setText] = useState('');
  useEffect(() => {
    if (!open) return;
    setMinutes(initial ?? null);
    setCustom(false);
    setText('');
  }, [open, initial]);
  const plan = useMemo(() => (minutes ? timeBoxPlan(input, minutes, pace) : null), [input, minutes, pace]);
  const before = useMemo(() => timeBoxPlan(input, TIME_BOX_MAX, pace), [input, pace]);
  // на экране одно «сейчас»: сжатие уже стоит — говорим его минуты, те же, что в шапке за шторкой
  const squeezed = useMemo(() => {
    if (!initial) return null;
    const current = timeBoxPlan(input, initial, pace);
    return current.unchanged ? null : current.minutesAfter;
  }, [input, initial, pace]);
  const ask = forClient ? 'Сколько у тебя есть?' : 'Сколько у вас есть?';
  const baseMinutes = plan ? (squeezed != null ? plan.minutesBefore : applied ?? plan.minutesBefore) : 0;
  const afterMinutes = plan ? (plan.unchanged ? baseMinutes : plan.minutesAfter) : 0;

  const typed = (v: string) => {
    const digits = v.replace(/\D/g, '').slice(0, 3);
    setText(digits);
    const n = Number(digits);
    setMinutes(n >= TIME_BOX_MIN && n <= TIME_BOX_MAX ? n : null);
  };
  const changes = plan ? changeRows(plan, input, names) : [];

  return (
    <Sheet local open={open} onClose={onClose} title="Мало времени">
      <p style={{ margin: '0 0 12px', fontSize: 15, lineHeight: 1.4, color: 'var(--text-dim)' }}>
        {before.minutesBefore > 0
          ? squeezed != null
            ? `Сейчас это около ${squeezed} мин, без сжатия около ${before.minutesBefore}. ${ask}`
            : `Сейчас это около ${applied ?? before.minutesBefore} мин. ${ask}`
          : 'Несделанных подходов не осталось.'}
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {TIME_BOX_CHOICES.map((m) => (
          <Chip key={m} label={`${m} мин`} active={!custom && minutes === m} onClick={() => { haptics.selection(); setCustom(false); setMinutes(m); }} />
        ))}
        <Chip label="Свои" active={custom} onClick={() => { haptics.selection(); setCustom(true); setMinutes(null); setText(''); }} />
      </div>
      {custom && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12, fontSize: 15, color: 'var(--text-dim)' }}>
          <TextField
            autoFocus
            inputMode="numeric"
            value={text}
            onChange={(e) => typed(e.target.value)}
            placeholder="25"
            aria-label="Сколько минут"
            style={{ width: 96, minHeight: 44, fontSize: 16 }}
          />
          минут
        </label>
      )}

      {plan && (
        <div className="tbox-result">
          <div className="tbox-compare" aria-label={`${squeezed != null ? 'Без сжатия' : 'Было'} около ${baseMinutes} минут, станет около ${afterMinutes}`}>
            <div>
              <span>{squeezed != null ? 'Без сжатия' : 'Было'}</span>
              <b>~{baseMinutes} мин</b>
              <small>{pluralRu(plan.setsBefore, 'подход', 'подхода', 'подходов')}</small>
            </div>
            <Icon name="chevron" size={18} color="var(--text-mute)" />
            <div>
              <span>Станет</span>
              <b>~{afterMinutes} мин</b>
              <small>{pluralRu(plan.setsAfter, 'подход', 'подхода', 'подходов')}</small>
            </div>
          </div>
          {plan.alreadyFits ? (
            <p className="tbox-note">Тренировка и так укладывается: убирать нечего.</p>
          ) : plan.unchanged ? (
            // сжимать некуда: основные не режем, и это говорим прямо
            <p className="tbox-warn">За {minutes} мин не уложиться: остались основные упражнения, около {afterMinutes} мин.</p>
          ) : (
            <>
              {!plan.fits && (
                <p className="tbox-warn">За {minutes} мин не уложиться: основные упражнения займут около {afterMinutes} мин.</p>
              )}
              <ul className="tbox-changes" aria-label="Что изменится">
                {changes.map((row) => <li key={row}>{row}</li>)}
              </ul>
            </>
          )}
        </div>
      )}

      {plan && !plan.unchanged && (
        <>
          <Button full style={{ marginTop: 14, minHeight: 52 }} onClick={() => { if (minutes) { haptics.selection(); onApply(minutes, plan); onClose(); } }}>
            Сжать до ~{afterMinutes} мин
          </Button>
          <p className="tbox-note" style={{ textAlign: 'center' }}>Только эта тренировка. Программа не меняется, отмеченные подходы останутся.</p>
        </>
      )}
      {onReset && (
        <Button variant="surface" full style={{ marginTop: 10 }} onClick={() => { onReset(); onClose(); }}>
          Вернуть как было
        </Button>
      )}
    </Sheet>
  );
}

/** Что уйдёт: строками и названиями, а не «минус шесть подходов». */
function changeRows(plan: TimeBoxPlan, input: readonly TimeBoxPlanExercise[], names: Readonly<Record<string, string>>): string[] {
  const rows: string[] = [];
  for (const ex of input) {
    const name = names[ex.id] ?? 'Упражнение';
    if (plan.removedExercises.includes(ex.id)) { rows.push(`${name}: убрано`); continue; }
    const work = ex.sets.filter((s) => !s.warmup).length;
    const cut = (plan.removedSets[ex.id] ?? []).filter((i) => !ex.sets[i]?.warmup).length;
    const rest = plan.rest[ex.id];
    const parts: string[] = [];
    const warmedUp = ex.sets.some((s) => s.warmup && s.done);
    if (cut === work && warmedUp) parts.push('подходы убраны, отмеченная разминка останется');
    else if (cut) parts.push(`${work} → ${pluralRu(work - cut, 'подход', 'подхода', 'подходов')}`);
    if (rest != null) parts.push(`отдых ${clock(ex.restSeconds)} → ${clock(rest)}`);
    if (parts.length) rows.push(`${name}: ${parts.join(', ')}`);
  }
  return rows;
}

/** Плашка в самой тренировке: что сжато и как вернуть. */
export function TimeBoxBanner({ style }: { style?: React.CSSProperties }) {
  const box = useWorkout((s) => s.timeBox);
  const undo = useWorkout((s) => s.undoTimeBox);
  if (!box) return null;
  const gone = box.removed.reduce((n, r) => n + (r.sets ?? r.exercise.sets).filter((x) => !x.done && !isWarmupSet(x)).length, 0);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 14, background: 'var(--surface)', boxShadow: 'var(--card-shadow)', ...style }}>
      <Icon name="timer" size={17} style={{ color: 'var(--text-dim)', flexShrink: 0 }} />
      <span style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600, lineHeight: 1.3 }}>
        {box.fits ? `Сжато под ${box.minutes} мин` : `Сжато до ~${box.minutesAfter} мин`}
        {gone > 0 && <span style={{ display: 'block', fontWeight: 400, color: 'var(--text-mute)' }}>убрано {pluralRu(gone, 'подход', 'подхода', 'подходов')}</span>}
      </span>
      <button onClick={undo} style={{ flexShrink: 0, minHeight: 44, padding: '0 14px', borderRadius: 999, border: 0, background: 'var(--surface-2)', color: 'var(--text)', fontSize: 14, fontWeight: 600 }}>Вернуть</button>
    </div>
  );
}

/** То же для идущей тренировки: сжимает то, что есть в сторе, и может вернуть как было. */
export function WorkoutTimeBoxSheet({ clientId, open, onClose }: { clientId: string; open: boolean; onClose: () => void }) {
  const workout = useWorkout((s) => s.workout);
  const boxed = useWorkout((s) => s.timeBox);
  const applyTimeBox = useWorkout((s) => s.applyTimeBox);
  const undoTimeBox = useWorkout((s) => s.undoTimeBox);
  const pace = useWorkoutPace(clientId);
  const { data: program } = useQuery({
    queryKey: ['program', clientId],
    queryFn: () => api.getProgram(clientId),
    enabled: open && workout?.programWeek != null,
  });
  const exercises = workout?.exercises;
  const input = useMemo(
    () => workoutPlanInput(exercises ?? [], workoutRoles(program, workout?.programWeek, workout?.programDay)),
    [exercises, program, workout?.programWeek, workout?.programDay],
  );
  const names = useMemo(() => Object.fromEntries((exercises ?? []).map((e) => [e.id, e.name])), [exercises]);
  return (
    <TimeBoxSheet
      open={open}
      onClose={onClose}
      input={input}
      names={names}
      pace={pace}
      applied={boxed?.minutesAfter ?? null}
      onApply={applyTimeBox}
      onReset={boxed ? undoTimeBox : undefined}
    />
  );
}
