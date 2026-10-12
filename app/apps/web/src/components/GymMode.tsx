import type React from 'react';
import { perHandLabel } from '../lib/perHand.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { WorkoutExercise } from '@fit/shared';
import { isTimedExercise, fmtSeconds } from '@fit/shared';
import { formatClock, rpeColor, roundToPlate, nextGymFocus } from '@fit/domain';
import { MUSCLE_GROUPS } from '@fit/shared/data';
import { useWorkout } from '../store/workout.js';
import { backButton, haptics } from '../platform/telegram.js';
import { useRisingEdge } from '../lib/motion.js';
import { useBottomStack } from '../lib/bottomStack.js';
import { rirLabel } from '../lib/program.js';
import { NumText } from './NumText.js';
import { Icon } from './Icon.js';
import { Ring, pressHandlers, Sheet, ListCard, ListRow } from './ui.js';
import { TechniqueThumb } from './TechniqueThumb.js';
import { gymHint } from '../lib/gymHint.js';
import { LatestExerciseNote } from './WorkoutExtras.js';
import { WorkoutModeSwitch } from './WorkoutModeSwitch.js';
import { ActionGrid } from './ActionGrid.js';

/**
 * Режим зала — вся тренировка по одному подходу на экран.
 *
 * Зачем: в зале телефон держат мокрой рукой на вытянутой руке, между
 * подходами. Лист с таблицей хорош, чтобы видеть всю тренировку, но чтобы
 * «сделал — отметил — отдохнул — следующий», нужно одно: крупные цифры
 * текущего подхода и одна большая кнопка. После отметки идёт отдых кольцом,
 * а потом экран сам переходит к следующему подходу (в суперсете — к
 * следующему упражнению связки).
 */

type Props = {
  onExit: () => void;
  /** кнопка в углу и «назад» Telegram — шторка выхода, как в «Упражнении» (раньше уводили в список) */
  onLeave?: () => void;
  onFinish: () => void;
  finishing: boolean;
  onEditWeight: (exId: string, setId: string, current: number) => void;
  onEditReps: (exId: string, setId: string, current: number) => void;
  onTech: (ex: WorkoutExercise) => void;
  /** комментарий к подходу, упражнению или тренировке (шторка CommentSheet) */
  onComment: (exId: string, setId: string | null) => void;
  /** у клиента — второй режим зала «по одному упражнению» */
  onFocusMode?: () => void;
  /** зал: «Зал: Новый» (не основной) — тап открывает шторку залов */
  gymLabel?: string | null;
  onGyms: () => void;
  /** тренер ведёт клиента — чья тренировка: имя в шапке (разбор 08.10.2026 — его не было нигде) */
  who?: string | null;
};

const byOrder = (a: WorkoutExercise, b: WorkoutExercise) => a.orderIndex - b.orderIndex;
const hasUndone = (ex: WorkoutExercise) => ex.sets.some((s) => !s.done);

function muscleName(slug: string): string {
  return MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
}

export function GymMode({ onExit, onLeave, onFinish, finishing, onEditWeight, onEditReps, onTech, onComment, onFocusMode, gymLabel, onGyms, who }: Props) {
  const [menu, setMenu] = useState(false);
  const workout = useWorkout((s) => s.workout);
  const lightDayOn = useWorkout((s) => s.lightDay);
  const idlePaused = useWorkout((s) => s.idlePaused);
  const dayLighter = !!workout?.loadAdjust?.applied || lightDayOn;
  const rest = useWorkout((s) => s.rest);
  // нижний ряд — опора для подсказки после подхода: она встаёт ровно над ним
  const bottomRow = useRef<HTMLDivElement>(null);
  useBottomStack(bottomRow);
  const elapsed = useWorkout((s) => s.elapsedSec);
  const toggleSetDone = useWorkout((s) => s.toggleSetDone);
  const stepSetWeight = useWorkout((s) => s.stepSetWeight);
  const stepSetReps = useWorkout((s) => s.stepSetReps);
  const cycleSetRpe = useWorkout((s) => s.cycleSetRpe);
  const recordSetReps = useWorkout((s) => s.recordSetReps);
  const addRest = useWorkout((s) => s.addRest);
  const skipRest = useWorkout((s) => s.skipRest);

  const exs = useMemo(() => [...(workout?.exercises ?? [])].sort(byOrder), [workout?.exercises]);
  const [focusId, setFocusId] = useState<string | null>(() => exs.find(hasUndone)?.id ?? exs[0]?.id ?? null);
  const [lastDone, setLastDone] = useState<{ exId: string; setId: string } | null>(null);
  const ex = exs.find((e) => e.id === focusId) ?? exs[0];

  // Нативная «назад» Telegram — та же шторка выхода, что у кнопки в углу (как в «Упражнении»)
  useEffect(() => {
    backButton.show(onLeave ?? onExit);
    return () => backButton.hide();
  }, [onExit, onLeave]);

  // Экран не гаснет между подходами (где браузер это умеет)
  useEffect(() => {
    let lock: { release?: () => Promise<void> } | null = null;
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
      nav.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => undefined);
    } catch { /* нет API — не страшно */ }
    return () => { lock?.release?.().catch(() => undefined); };
  }, []);

  const allSets = exs.flatMap((e) => e.sets);
  const doneCount = allSets.filter((s) => s.done).length;
  const allDone = allSets.length > 0 && doneCount === allSets.length;
  const finishedEdge = useRisingEdge(allDone);
  const exIndex = ex ? exs.findIndex((e) => e.id === ex.id) : -1;
  const setIdx = ex ? ex.sets.findIndex((s) => !s.done) : -1;
  const set = ex && setIdx >= 0 ? ex.sets[setIdx] : undefined;
  // Упражнение на время (планка): записываем секунды, а не вес и повторы. Секундомер
  // засекает подход сам — держать в голове «сколько я простоял» в планке неудобно.
  const timed = ex ? isTimedExercise(ex.name) : false;
  const [watch, setWatch] = useState<{ setId: string; startedAt: number } | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!watch) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 250);
    return () => window.clearInterval(t);
  }, [watch]);
  // ушли на другой подход или упражнение — секундомер не тянем за собой
  useEffect(() => {
    if (watch && watch.setId !== set?.id) setWatch(null);
  }, [watch, set?.id]);
  const watchSec = watch ? Math.floor((Date.now() - watch.startedAt) / 1000) : 0;
  const reachedEdge = useRisingEdge(!!watch && !!set && watchSec >= set.reps);
  useEffect(() => { if (reachedEdge) haptics.success(); }, [reachedEdge]);

  // двойной тап по «Подход выполнен» не должен сразу пропускать отдых: «Пропустить»
  // встаёт на то же место — первые 0,7 с после отметки он не срабатывает
  const doneAt = useRef(0);
  function markDone() {
    if (!ex || !set?.id) return;
    doneAt.current = Date.now();
    // шёл секундомер — записываем, сколько простояли
    if (watch && watch.setId === set.id) {
      recordSetReps(ex.id, set.id, Math.max(1, watchSec));
      setWatch(null);
    }
    toggleSetDone(ex.id, set.id);
    setLastDone({ exId: ex.id, setId: set.id });
    const fresh = useWorkout.getState().workout;
    const next = fresh ? nextGymFocus(fresh.exercises, ex.id) : null;
    if (next) setFocusId(next);
  }

  function undoLast() {
    if (!lastDone) return;
    toggleSetDone(lastDone.exId, lastDone.setId);
    skipRest();
    setFocusId(lastDone.exId);
    setLastDone(null);
  }

  function go(delta: 1 | -1) {
    if (exIndex < 0 || exs.length < 2) return;
    haptics.selection();
    const n = (exIndex + delta + exs.length) % exs.length;
    setFocusId(exs[n]!.id);
  }

  const resting = rest.active && !allDone;

  return (
    <div
      role="dialog"
      aria-label="Режим зала"
      style={{
        position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, zIndex: 850, maxWidth: 'var(--frame-w)', margin: '0 auto',
        background: 'var(--bg-grad), var(--bg)', display: 'flex', flexDirection: 'column',
        // на низком экране (320×568) содержимое выше окна — прокручивается, а нижний ряд прилипает
        overflowY: 'auto',
        padding: 'calc(10px + env(safe-area-inset-top, 0px)) 16px calc(16px + env(safe-area-inset-bottom, 0px))',
        animation: 'gym-open .34s var(--ease-out)',
      }}
    >
      {/* шапка: выход, время, общий прогресс */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {/* тот же значок, что в «Упражнении»: тренировка сворачивается вниз, а не закрывается крестом */}
        <button onClick={onLeave ?? onExit} aria-label="Выйти из тренировки" style={roundBtn(44)}>
          <Icon name="chevron" size={20} strokeWidth={2.2} style={{ transform: 'rotate(90deg)' }} />
        </button>
        <div style={{ flex: 1, minWidth: 0, textAlign: 'center' }}>
          {who && <div style={{ fontSize: 'var(--t-sm)', fontWeight: 800, overflowWrap: 'anywhere', marginBottom: 1 }}>{who}</div>}
          <div className="num" style={{ fontSize: 22, fontWeight: 800 }}>
            {formatClock(elapsed)}
            {idlePaused && <span style={{ marginLeft: 8, fontSize: 12.5, fontWeight: 700, color: 'var(--text-mute)', fontFamily: 'var(--font-ui)' }}>пауза</span>}
          </div>
          <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 3 }}>
            подходов {doneCount} из {allSets.length}{exs.length > 1 && exIndex >= 0 ? ` · упражнение ${exIndex + 1} из ${exs.length}` : ''}
          </div>
        </div>
        {/* меню: комментарий к тренировке, другой вид — вместо счётчика (он ушёл в подпись) */}
        <button onClick={() => { haptics.selection(); setMenu(true); }} aria-label="Меню тренировки" style={roundBtn(44)}>
          <Icon name="more" size={20} />
        </button>
      </div>
      {/* вид тренировки — одним касанием (владелец 09.10.2026) */}
      <div style={{ marginTop: 10 }}>
        <WorkoutModeSwitch value="gym" onChange={(v) => (v === 'list' ? onExit() : v === 'focus' ? onFocusMode?.() : undefined)} />
      </div>
      {gymLabel && (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 8 }}>
          <button type="button" className="gym-chip" onClick={onGyms}><Icon name="pin" size={14} />Зал: {gymLabel}</button>
        </div>
      )}
      <div style={{ height: 4, borderRadius: 2, background: 'var(--surface-2)', margin: '12px 0 4px', overflow: 'hidden' }}>
        <div
          style={{
            // масштаб, а не ширина: без пересчёта раскладки на каждый подход (края режет контейнер)
            // сделано за тренировку — зелёным блином, как полоса привычек
            height: '100%', background: 'var(--plate-green)', transformOrigin: 'left',
            transform: `scaleX(${allSets.length ? doneCount / allSets.length : 0})`, transition: 'transform .5s var(--ease-out)',
          }}
        />
      </div>

      {!ex ? (
        <div style={{ flex: 1, display: 'grid', placeItems: 'center', textAlign: 'center', color: 'var(--text-mute)' }}>
          Добавьте упражнения — и возвращайтесь в режим зала.
        </div>
      ) : allDone ? (
        <div key={`done-${finishedEdge}`} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 14, animation: 'gym-in .4s var(--ease-out)' }}>
          <div style={{ width: 96, height: 96, borderRadius: 999, display: 'grid', placeItems: 'center', background: 'var(--plate-green)', color: '#fff', animation: 'badge-pop .6s var(--ease-quick)' }}>
            <Icon name="trophy" size={44} strokeWidth={2} />
          </div>
          <div className="display" style={{ fontSize: 26, fontWeight: 800 }}>Все подходы сделаны</div>
          <div style={{ color: 'var(--text-mute)', fontSize: 'var(--t-md)' }}>{formatClock(elapsed)} · {allSets.length} подходов</div>
          <button onClick={onFinish} disabled={finishing} className="btn-volt" style={{ ...bigBtn, marginTop: 10 }} {...pressHandlers<HTMLButtonElement>(0.97)}>
            {finishing ? 'Сохраняем…' : 'Завершить тренировку'}
          </button>
          <button onClick={onExit} style={{ background: 'none', border: 'none', color: 'var(--text-mute)', fontSize: 'var(--t-sm)', fontWeight: 700, minHeight: 40 }}>
            Вернуться к списку
          </button>
        </div>
      ) : (
        <>
          {/* упражнение: название и навигация — меняется с въездом сбоку */}
          <div key={ex.id} style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, animation: 'gym-in .34s var(--ease-out)' }}>
            <button onClick={() => onTech(ex)} aria-label="Техника" style={{ padding: 0, background: 'none', border: 'none', flexShrink: 0 }}>
              <TechniqueThumb mediaId={ex.mediaId} exerciseId={ex.exerciseId} size={56} />
            </button>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="display" style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.15, overflowWrap: 'anywhere' }}>{ex.name}</div>
              <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 4 }}>
                {ex.supersetGroup ? 'суперсет · ' : ''}{ex.muscles.map(muscleName).join(' · ') || ' '}
              </div>
              {gymHint(ex) && (
                <div className={ex.gym?.newHere ? 'gym-hint new' : 'gym-hint'}><Icon name="pin" size={14} style={{ flexShrink: 0, marginTop: 2 }} /><span>{gymHint(ex)}</span></div>
              )}
              {/* комментарий к упражнению — «сиденье на 4»: тап — изменить */}
              {ex.note && (
                <button type="button" onClick={() => onComment(ex.id, null)} aria-label="Изменить комментарий к упражнению"
                  style={{ display: 'flex', gap: 5, marginTop: 5, padding: 0, border: 0, background: 'none', textAlign: 'left', color: 'var(--text-dim)', fontSize: 13, lineHeight: 1.35, overflowWrap: 'anywhere' }}>
                  <Icon name="chat" size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{ex.note}</span>
                </button>
              )}
            </div>
          </div>

          {/* подходы упражнения точками: сделанные — зелёным («сделано»), текущий — красной обводкой (активное) */}
          <div style={{ display: 'flex', gap: 6, justifyContent: 'center', margin: '16px 0 4px' }} aria-hidden>
            {ex.sets.map((s, i) => (
              <span
                key={s.id ?? i}
                style={{
                  width: i === setIdx ? 22 : 10, height: 10, borderRadius: 999,
                  background: s.done ? 'var(--plate-green)' : i === setIdx ? 'transparent' : 'var(--surface-2)',
                  border: i === setIdx ? '2px solid var(--plate-red)' : s.done ? '1px solid transparent' : '1px solid var(--line)',
                  // ширина меняется скачком: анимация width перестраивает раскладку на каждом кадре
                  transition: 'background .2s ease, border-color .2s ease',
                }}
              />
            ))}
          </div>

          {resting ? (
            <RestView
              left={rest.left}
              total={rest.total}
              nextLabel={set ? `${ex.name} · подход ${setIdx + 1} · ${timed ? fmtSeconds(set.reps) : `${String(set.weight).replace('.', ',')}×${set.reps}`}` : ex.name}
              onUndo={lastDone ? undoLast : undefined}
            />
          ) : set ? (
            <div key={`${ex.id}-${set.id}`} style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 14, animation: 'gym-in .3s var(--ease-out)' }}>
              <div style={{ textAlign: 'center', fontSize: 'var(--t-sm)', color: 'var(--text-mute)', fontWeight: 700 }}>
                Подход {setIdx + 1} из {ex.sets.length}{(set as { setType?: string }).setType === 'warmup' ? ' · разминка' : ''}
                {ex.prev && (
                  <div style={{ fontWeight: 500, marginTop: 4 }}>
                    в прошлый раз {timed ? fmtSeconds(ex.prev.reps) : `${String(ex.prev.weight).replace('.', ',')}×${ex.prev.reps}`}
                    {/* веса сегодня снижены по восстановлению — «попробуй больше» не предлагаем */}
                    {!timed && !dayLighter && roundToPlate(ex.prev.weight * 1.025) > ex.prev.weight ? ` · попробуй ${String(roundToPlate(ex.prev.weight * 1.025)).replace('.', ',')} кг` : ''}
                    {!timed && perHandLabel(ex.name) ? ` · ${perHandLabel(ex.name)}` : ''}
                  </div>
                )}
                {/* последняя заметка к упражнению из прошлых тренировок («с зелёной резинкой») */}
                {workout && <LatestExerciseNote clientId={workout.clientId} workoutId={workout.id} exerciseIds={exs.map((e) => e.exerciseId)} exerciseId={ex.exerciseId} />}
              </div>
              {/* планке вес не нужен — показываем, только если он есть (планка с блином) */}
              {(!timed || set.weight > 0) && (
                <BigStepper
                  label={timed ? 'доп. вес, кг' : 'вес, кг'}
                  value={set.weight}
                  onMinus={() => stepSetWeight(ex.id, set.id!, -1)}
                  onPlus={() => stepSetWeight(ex.id, set.id!, 1)}
                  onTap={() => onEditWeight(ex.id, set.id!, set.weight)}
                />
              )}
              {timed && watch?.setId === set.id ? (
                <StopwatchView sec={watchSec} target={set.reps} />
              ) : (
                <BigStepper
                  label={timed ? 'время подхода' : 'повторы'}
                  value={set.reps}
                  shown={timed ? fmtSeconds(set.reps) : undefined}
                  onMinus={() => stepSetReps(ex.id, set.id!, -1)}
                  onPlus={() => stepSetReps(ex.id, set.id!, 1)}
                  onTap={() => onEditReps(ex.id, set.id!, set.reps)}
                />
              )}
              {timed && (
                <button
                  onClick={() => {
                    haptics.impact('medium');
                    if (watch?.setId === set.id) { setWatch(null); return; }
                    setWatch({ setId: set.id!, startedAt: Date.now() });
                  }}
                  style={{
                    alignSelf: 'center', minHeight: 48, padding: '0 22px', borderRadius: 999, display: 'inline-flex', alignItems: 'center', gap: 8,
                    border: '1px solid var(--line)', background: watch?.setId === set.id ? 'var(--surface-2)' : 'var(--text)',
                    color: watch?.setId === set.id ? 'var(--text-dim)' : 'var(--bg)', fontSize: 15, fontWeight: 800,
                  }}
                >
                  <Icon name={watch?.setId === set.id ? 'close' : 'timer'} size={17} strokeWidth={2.2} />
                  {watch?.setId === set.id ? 'Сбросить' : 'Засечь время'}
                </button>
              )}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
                {/* словами, а не шкалой RPE: «запас 2» — сколько повторов ещё мог (как «Как подход?» в фокусе) */}
                <button
                  onClick={() => cycleSetRpe(ex.id, set.id!)}
                  aria-label={`Насколько тяжело: ${set.rpe != null ? rirLabel(set.rpe) : 'не отмечено'} — нажмите, чтобы изменить`}
                  style={{ minHeight: 44, padding: '0 16px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text-dim)', fontSize: 'var(--t-sm)', fontWeight: 700 }}
                >
                  тяжесть: <span style={{ color: rpeColor(set.rpe) }}>{set.rpe != null ? rirLabel(set.rpe) : '—'}</span>
                </button>
                {/* комментарий к подходу или упражнению — «последний в раскачку», «сиденье на 4» */}
                <button
                  onClick={() => { haptics.selection(); onComment(ex.id, set.id ?? null); }}
                  aria-label={set.note ? 'Изменить комментарий к подходу' : 'Комментарий'}
                  style={{ minHeight: 44, padding: '0 16px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text-dim)', fontSize: 'var(--t-sm)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <Icon name="chat" size={16} />
                  комментарий
                </button>
              </div>
              {set.note && (
                <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-dim)', overflowWrap: 'anywhere', lineHeight: 1.35 }}>«{set.note}»</div>
              )}
            </div>
          ) : (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, color: 'var(--text-mute)' }}>
              <Icon name="check" size={28} color="var(--plate-green-text)" strokeWidth={2.4} />
              Упражнение выполнено
            </div>
          )}

          {/* низ: предыдущее / главная кнопка / следующее. В отдых на месте главной кнопки —
              «+15 с» и «Пропустить»: под большим пальцем, а не посреди экрана (разбор Impeccable) */}
          <div
            ref={bottomRow}
            style={{
              display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0,
              // главная кнопка всегда под пальцем: на 320×568 она уезжала под край экрана
              position: 'sticky', bottom: 'calc(env(safe-area-inset-bottom, 0px))', zIndex: 2,
              paddingTop: 8, background: 'var(--bg)', boxShadow: '0 28px 0 var(--bg)',
            }}
          >
            <button onClick={() => go(-1)} aria-label="Предыдущее упражнение" disabled={exs.length < 2} style={roundBtn(52)}>
              <Icon name="back" size={20} strokeWidth={2} />
            </button>
            {resting ? (
              <div style={{ flex: 1, display: 'flex', gap: 8 }}>
                <button onClick={() => { haptics.selection(); addRest(15); }} style={{ ...bigBtn, flex: 1, padding: '0 10px', background: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--line)' }}>
                  +15 с
                </button>
                {/* второстепенная: главное в отдых — отдыхать (раньше была красной, как «Подход выполнен»);
                    на 320 px — короче, иначе ряд уезжал за край */}
                <button
                  onClick={() => { if (Date.now() - doneAt.current < 700) return; haptics.selection(); skipRest(); }}
                  aria-label="Пропустить отдых"
                  style={{ ...bigBtn, flex: 1.4, padding: '0 10px', background: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--line)' }}
                >
                  <span className="hide-narrow">Пропустить отдых</span>
                  <span className="show-narrow">Пропустить</span>
                </button>
              </div>
            ) : set ? (
              <button onClick={markDone} className="btn-volt" style={{ ...bigBtn, flex: 1 }} {...pressHandlers<HTMLButtonElement>(0.96)}>
                <Icon name="check" size={24} strokeWidth={2.8} />
                {/* на 320px «Подход выполнен» переносится на две строки — там короче */}
                {watch?.setId === set.id ? (
                  <span>Стоп · {fmtSeconds(watchSec)}</span>
                ) : (
                  <>
                    {/* та же подпись, что в «Упражнении» (было «Подход выполнен» — разбор 12.10.2026) */}
                    <span className="hide-narrow">Подход {setIdx + 1} из {ex.sets.length} готов</span>
                    <span className="show-narrow">Готово</span>
                  </>
                )}
              </button>
            ) : (
              <button onClick={() => go(1)} style={{ ...bigBtn, flex: 1, background: 'var(--surface-2)', color: 'var(--text)', boxShadow: 'none', border: '1px solid var(--line)' }}>
                Дальше
              </button>
            )}
            <button onClick={() => go(1)} aria-label="Следующее упражнение" disabled={exs.length < 2} style={roundBtn(52)}>
              <Icon name="chevron" size={20} strokeWidth={2} />
            </button>
          </div>
        </>
      )}

      <Sheet local open={menu} onClose={() => setMenu(false)} title="Тренировка">
        {/* плитками по смыслу; вид тренировки — переключателем вверху (владелец 09.10.2026) */}
        <ActionGrid
          onDone={() => setMenu(false)}
          groups={[{ items: [
            { icon: 'book', label: 'Техника', sub: 'как выполнять и прошлые подходы', tone: 'red', onClick: () => { if (ex) onTech(ex); }, hidden: !ex },
            { icon: 'note', label: 'Заметка', sub: 'к подходу или упражнению — останется на будущее', tone: 'yellow', onClick: () => { if (ex) onComment(ex.id, set?.id ?? null); } },
            { icon: 'pin', label: gymLabel ? `Зал: ${gymLabel}` : 'Другой зал', sub: 'у тренажёров в каждом зале свои веса', tone: 'ink', onClick: onGyms, wide: true },
          ] }, { title: 'Закончить', items: [
            // «Завершить» есть и в этом виде: раньше из «Подхода» завершить было нельзя, пока не сделано всё
            { icon: 'check', label: finishing ? 'Сохраняем…' : 'Завершить тренировку', sub: 'итог, рекорды и серия — про несделанное спросим', tone: 'green', onClick: onFinish, wide: true },
          ] }]}
        />
      </Sheet>
    </div>
  );
}

/** Отдых: большое кольцо обратного отсчёта и что будет дальше. */
function RestView({ left, total, nextLabel, onUndo }: {
  left: number; total: number; nextLabel: string; onUndo?: () => void;
}) {
  const hurry = left <= 5;
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, animation: 'gym-in .3s var(--ease-out)' }}>
      <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', fontWeight: 700 }}>Отдых</div>
      {/* отдых — синим блином («сон и отдых»); последние секунды — тоном «устал» */}
      <Ring value={left} max={Math.max(total, left)} size={184} stroke={12} color={hurry ? 'var(--fatigued)' : 'var(--plate-blue)'}>
        <div className="num" style={{ fontSize: 46, fontWeight: 800, animation: hurry && left > 0 ? 'ring-pulse 1s ease infinite' : undefined }}>
          {formatClock(left)}
        </div>
      </Ring>
      <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', textAlign: 'center', lineHeight: 1.45, maxWidth: 300 }}>
        Дальше: <b style={{ color: 'var(--text)' }}>{nextLabel}</b>
      </div>
      {onUndo && (
        <button onClick={onUndo} style={{ background: 'none', border: 'none', color: 'var(--text-mute)', fontSize: 'var(--t-xs)', fontWeight: 700, minHeight: 36 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Icon name="refresh" size={12} /> отменить отметку
          </span>
        </button>
      )}
    </div>
  );
}

/** Идёт подход на время: сколько простоял и сколько по плану — кольцом. */
function StopwatchView({ sec, target }: { sec: number; target: number }) {
  const done = sec >= target;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
      {/* подход идёт — красным (тренировка); план выполнен — зелёным */}
      <Ring value={Math.min(sec, target)} max={Math.max(1, target)} size={170} stroke={11} color={done ? 'var(--plate-green)' : 'var(--plate-red)'}>
        <div style={{ textAlign: 'center' }}>
          <div className="num" style={{ fontSize: 44, fontWeight: 800 }}>{formatClock(sec)}</div>
          <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>{done ? 'план выполнен' : `план ${fmtSeconds(target)}`}</div>
        </div>
      </Ring>
    </div>
  );
}

/** Огромное число с круглыми ± по бокам: жмётся мокрым пальцем с вытянутой руки. */
function BigStepper({ label, value, shown, onMinus, onPlus, onTap }: {
  label: string; value: number; shown?: string; onMinus: () => void; onPlus: () => void; onTap: () => void;
}) {
  // «57,5», а не «57.5»: в русском дробь пишется через запятую
  const text = shown ?? String(value).replace('.', ',');
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <button onClick={onMinus} aria-label={`Меньше: ${label}`} style={roundBtn(64)} {...pressHandlers<HTMLButtonElement>(0.9)}>
        <Icon name="minus" size={26} strokeWidth={2.4} />
      </button>
      <button onClick={onTap} aria-label={`Ввести ${label}`} style={{ flex: 1, minWidth: 0, padding: 0, background: 'none', border: 'none', textAlign: 'center' }}>
        {/* на 320 px «57,5» в 64 px не влезало между кнопками ± (check-layout): размер — по длине
            числа и ширине экрана, не больше 64. 184 = поля + две кнопки по 64 + зазоры */}
        <div
          key={value}
          className="num"
          style={{
            fontSize: `min(64px, calc((100vw - 184px) / ${(text.length * 0.7).toFixed(2)}))`,
            fontWeight: 800, lineHeight: 1.1, whiteSpace: 'nowrap', animation: 'count-pop .25s ease',
          }}
        >
          <NumText value={text} />
        </div>
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 6 }}>{label}</div>
      </button>
      <button onClick={onPlus} aria-label={`Больше: ${label}`} style={roundBtn(64)} {...pressHandlers<HTMLButtonElement>(0.9)}>
        <Icon name="plus" size={26} strokeWidth={2.4} />
      </button>
    </div>
  );
}

const roundBtn = (size: number): React.CSSProperties => ({
  width: size, height: size, flexShrink: 0, borderRadius: 999, padding: 0,
  display: 'grid', placeItems: 'center',
  background: 'var(--surface)', border: '1px solid var(--line)', color: 'var(--text)',
  transition: 'transform .08s ease',
});

const bigBtn: React.CSSProperties = {
  minHeight: 64, borderRadius: 20, padding: '0 18px',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 10,
  background: 'var(--volt-grad)', color: 'var(--volt-ink)', boxShadow: 'var(--volt-glow)',
  fontSize: 17, fontWeight: 800, border: 'none', minWidth: 0,
};

