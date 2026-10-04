import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { WorkoutExercise, WorkoutSet } from '@fit/shared';
import { isTimedExercise, fmtSeconds } from '@fit/shared';
import { formatClock, platesFor, recommendLoad, warmupLadder } from '@fit/domain';
import { EXERCISES, MUSCLE_GROUPS } from '@fit/shared/data';
import { useWorkout } from '../store/workout.js';
import { backButton, haptics } from '../platform/telegram.js';
import { playSound } from '../lib/sound.js';
import { useBottomStack } from '../lib/bottomStack.js';
import { Icon, type IconName } from './Icon.js';
import { Sheet, ListCard, ListRow, pressHandlers } from './ui.js';
import { TechniqueThumb } from './TechniqueThumb.js';
import { xdbGifUrl } from '../lib/exerciseArt.js';
import { DayAdjustBanner } from './DayAdjustBanner.js';
import { rirLabel } from '../lib/program.js';

/**
 * Тренировка клиента по одному упражнению. Раскладка — по мотивам Symmetry (выбор
 * владельца, сентябрь 2026), содержимое — наше и из «Ромы»:
 *   сверху — таймер, «Завершить» и лента кружков-упражнений;
 *   большая картинка техники, название, что работает и что было в прошлый раз;
 *   кнопки «Техника · Заменить · Заметка · Отдых»;
 *   таблица подходов «Подход / кг / повт.» с галочками, «+ Добавить подход»;
 *   ✨ — вес на сегодня по прошлому разу (двойная прогрессия, recommendLoad);
 *   блины на грифе и разминка — под таблицей, «Как прошло?» — после подходов.
 * Внизу — одна большая кнопка «Подход N из M готов», во время отдыха над ней таймер.
 *
 * Тренер ведёт тренировку листом (ему нужна вся картина сразу), а человеку в
 * зале нужно одно: что делать прямо сейчас.
 */

type Props = {
  title: string;
  onExit: () => void;
  onList: () => void;
  onAdd: () => void;
  onFinish: () => void;
  finishing: boolean;
  onTech: (ex: WorkoutExercise) => void;
  onReplace: (ex: WorkoutExercise) => void;
  onNote: (exId: string, setId: string, current: string) => void;
};

const byOrder = (a: WorkoutExercise, b: WorkoutExercise) => a.orderIndex - b.orderIndex;
const fmt = (n: number) => String(n).replace('.', ',');
const muscleName = (slug: string) => MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
const restTxt = (s: number) => (s % 60 === 0 ? `${s / 60} мин` : s > 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} с`);
const REST_PRESETS = [60, 90, 120, 150, 180, 240];
const REST_DEFAULT = 120;

/** Цвета блинов, как на реальных: 25 — красный, 20 — синий, 15 — жёлтый, 10 — зелёный. */
// настоящие цвета соревновательных дисков (IWF): 25 — красный, 20 — синий, 15 — жёлтый,
// 10 — зелёный (те же, что в калькуляторе блинов). Это содержание (каким блином нагрузить), а не акцент интерфейса:
// служебные --c-* после «Мела и грифа» стали серыми и статусными, и блины потеряли цвет
const PLATE: Record<string, { bg: string; h: number; w?: number }> = {
  '25': { bg: '#d92827', h: 36 }, '20': { bg: '#3d7bef', h: 36 }, '15': { bg: '#f0b429', h: 31 },
  '10': { bg: '#3fa96a', h: 26 }, '5': { bg: '#d8dbe2', h: 20 }, '2.5': { bg: '#8e969d', h: 16, w: 6 }, '1.25': { bg: '#8e969d', h: 12, w: 5 },
};

function isBarbell(ex: WorkoutExercise): boolean {
  const cat = EXERCISES.find((e) => e.id === ex.exerciseId);
  if (cat) return cat.equipment.includes('barbell');
  return /штанг/i.test(ex.name);
}

const RATES: Array<{ key: string; label: string; rpe: number }> = [
  { key: 'easy', label: 'Легко', rpe: 6.5 },
  { key: 'ok', label: 'Как надо', rpe: 8 },
  { key: 'hard', label: 'Тяжело', rpe: 9.5 },
];

export function FocusWorkout({ title, onExit, onList, onAdd, onFinish, finishing, onTech, onReplace, onNote }: Props) {
  const workout = useWorkout((s) => s.workout);
  const rest = useWorkout((s) => s.rest);
  // главная кнопка и таймер отдыха внизу — опора для подсказки после подхода (lib/bottomStack),
  // и на их высоту отступает содержимое: таймер больше не ложится на ± следующего подхода
  const ctaRef = useRef<HTMLDivElement>(null);
  const restRef = useRef<HTMLDivElement>(null);
  useBottomStack(ctaRef);
  const elapsed = useWorkout((s) => s.elapsedSec);
  const toggleSetDone = useWorkout((s) => s.toggleSetDone);
  const setSetWeight = useWorkout((s) => s.setSetWeight);
  const stepSetWeight = useWorkout((s) => s.stepSetWeight);
  const addSet = useWorkout((s) => s.addSet);
  const rateExercise = useWorkout((s) => s.rateExercise);
  const setExerciseRest = useWorkout((s) => s.setExerciseRest);
  const addRest = useWorkout((s) => s.addRest);
  const skipRest = useWorkout((s) => s.skipRest);
  const restDoneAtMs = useWorkout((s) => s.restDoneAtMs);
  const lightDay = useWorkout((s) => s.lightDay);
  const lightenDay = useWorkout((s) => s.lightenDay);
  const undoLightDay = useWorkout((s) => s.undoLightDay);
  const dismissRestDone = useWorkout((s) => s.dismissRestDone);

  const exs = useMemo(() => [...(workout?.exercises ?? [])].sort(byOrder), [workout?.exercises]);
  const firstOpen = exs.findIndex((e) => e.sets.some((s) => !s.done));
  const [focus, setFocus] = useState(() => Math.max(0, firstOpen));
  const [menu, setMenu] = useState(false);
  const [restSheet, setRestSheet] = useState(false);
  const [suggest, setSuggest] = useState(false);
  const idx = Math.min(focus, Math.max(0, exs.length - 1));
  const ex = exs[idx];

  // первый отдых — 8 секунд объясняем шар прямо в таймере (тост закрывал бы сам таймер);
  // дальше там снова «что дальше», а шар говорит сам за себя
  const [breathHint, setBreathHint] = useState(false);
  useEffect(() => {
    if (!rest.active) return;
    try {
      if (localStorage.getItem('fit.breathe.hint')) return;
      localStorage.setItem('fit.breathe.hint', '1');
    } catch { return; }
    setBreathHint(true);
    const t = window.setTimeout(() => setBreathHint(false), 8000);
    return () => window.clearTimeout(t);
  }, [rest.active]);

  // «Назад» Telegram — выход с экрана тренировки, как стрелка в шапке
  useEffect(() => {
    backButton.show(onExit);
    return () => backButton.hide();
  }, [onExit]);

  // экран не гаснет между подходами (где браузер это умеет)
  useEffect(() => {
    let lock: { release?: () => Promise<void> } | null = null;
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
      nav.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => undefined);
    } catch { /* нет API — не страшно */ }
    return () => { lock?.release?.().catch(() => undefined); };
  }, []);

  const allSets = exs.flatMap((e) => e.sets);
  const done = allSets.filter((s) => s.done).length;
  const allDone = allSets.length > 0 && done === allSets.length;
  const curIdx = ex ? ex.sets.findIndex((s) => !s.done) : -1;
  const cur = ex && curIdx >= 0 ? ex.sets[curIdx] : undefined;
  const nextOpen = exs.findIndex((e, i) => i !== idx && e.sets.some((s) => !s.done));

  function markDone() {
    if (!ex || !cur?.id) return;
    haptics.impact('medium');
    toggleSetDone(ex.id, cur.id);
  }

  function goTo(i: number) {
    haptics.selection();
    setFocus(i);
    document.querySelector('[data-focus-scroll]')?.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const doneOfEx = ex ? ex.sets.filter((s) => s.done).length : 0;
  const plannedReps = cur?.reps ?? ex?.sets[ex.sets.length - 1]?.reps ?? 0;
  // упражнение на время (планка): секунды вместо повторов, вес — только если есть
  const timed = ex ? isTimedExercise(ex.name) : false;
  const recordSetReps = useWorkout((s) => s.recordSetReps);
  const [watch, setWatch] = useState<{ setId: string; startedAt: number } | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!watch) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 250);
    return () => window.clearInterval(t);
  }, [watch]);
  useEffect(() => { if (watch && watch.setId !== cur?.id) setWatch(null); }, [watch, cur?.id]);
  const watchSec = watch ? Math.floor((Date.now() - watch.startedAt) / 1000) : 0;
  // подход на время: за 3 секунды до цели — тики, на цели — сигнал (как в Peloton Strength+);
  // сам не останавливается: держать дольше — можно, запишем фактическое время
  const watchGoal = timed && plannedReps > 0 ? plannedReps : 0;
  useEffect(() => {
    if (!watch || !watchGoal) return;
    const left = watchGoal - watchSec;
    if (left >= 1 && left <= 3) { haptics.impact('light'); playSound('tick'); }
    else if (left === 0) { haptics.success(); playSound('go'); }
  }, [watch, watchSec, watchGoal]);
  /** «Засечь время»: первый тап — пошёл отсчёт, второй — записали секунды и отметили подход. */
  function toggleWatch() {
    if (!ex || !cur?.id) return;
    haptics.impact('medium');
    if (watch?.setId === cur.id) {
      recordSetReps(ex.id, cur.id, Math.max(1, watchSec));
      toggleSetDone(ex.id, cur.id);
      setWatch(null);
      return;
    }
    setWatch({ setId: cur.id, startedAt: Date.now() });
  }
  const weight = cur?.weight ?? ex?.sets[0]?.weight ?? 0;
  const bar = ex ? isBarbell(ex) : false;
  const plates = bar && weight > 20 ? platesFor(weight, 20) : null;
  // до 60 кг лесенка выходит бессмысленной (22,5×3 к рабочим 40) — там хватает пустого грифа
  const warm = bar && doneOfEx === 0 && weight >= 60 ? warmupLadder(weight, 20) : [];
  const lastRpe = ex?.sets.filter((s) => s.done).at(-1)?.rpe ?? null;
  const rated = RATES.find((r) => lastRpe != null && Math.abs(r.rpe - lastRpe) < 0.01)?.key ?? null;
  const restSec = ex?.restSeconds ?? REST_DEFAULT;
  // перерендер раз в секунду даёт секундомер тренировки (elapsed) — отсюда и «+0:23»
  const overtimeSec = !rest.active && restDoneAtMs ? Math.floor((Date.now() - restDoneAtMs) / 1000) : null;
  const overtime = overtimeSec != null && overtimeSec < 180 && elapsed >= 0 ? overtimeSec : null;
  useBottomStack(restRef, rest.active || overtime != null);
  // следующий подход для таймера отдыха: в этом упражнении, иначе — первое несделанное дальше
  const nextUp = (() => {
    const after = ex && cur ? ex : exs.find((e, i) => i > idx && e.sets.some((s) => !s.done)) ?? exs.find((e) => e.sets.some((s) => !s.done));
    const set = after?.sets.find((s) => !s.done);
    if (!after || !set) return null;
    const secs = isTimedExercise(after.name);
    const what = secs ? fmtSeconds(set.reps) : `${set.weight ? `${fmt(set.weight)}×` : ''}${set.reps}`;
    return after === ex ? what : `${after.name.split(' ')[0]} ${what}`;
  })();
  const note = ex?.sets.find((s) => s.note)?.note ?? null;
  const noteTarget = cur ?? ex?.sets[ex.sets.length - 1];

  // вес на сегодня: по прошлому разу, двойная прогрессия — как «умная прогрессия» у Symmetry
  // подсказка веса — не для планки: там растут секунды, а не килограммы
  const rec = ex?.prev && !timed
    ? recommendLoad({
      lastWeightKg: ex.prev.weight, lastReps: ex.prev.reps, lastRpe: null,
      targetReps: [plannedReps, plannedReps], daysSinceLast: null, readiness: null, level: 'intermediate',
    })
    : null;
  const recWeight = rec?.recommendedWeightKg ?? null;
  // объяснение своими словами: в recommendLoad оно для тренера («RPE ≤ 8»)
  const recWhy = !ex?.prev || recWeight == null ? ''
    : recWeight > ex.prev.weight ? `В прошлый раз ${fmt(ex.prev.weight)} × ${ex.prev.reps} — все повторы сделаны, пора прибавить.`
      : recWeight < ex.prev.weight ? `В прошлый раз ${fmt(ex.prev.weight)} × ${ex.prev.reps}. Был перерыв — начни чуть легче.`
        : `В прошлый раз ${fmt(ex.prev.weight)} × ${ex.prev.reps}. Тот же вес — добери до ${plannedReps} повторов во всех подходах.`;

  function applySuggestion() {
    if (!ex || recWeight == null) return;
    haptics.success();
    for (const s of ex.sets) if (!s.done && s.id) setSetWeight(ex.id, s.id, recWeight);
    setSuggest(false);
  }

  return (
    <div
      role="dialog"
      aria-label="Тренировка"
      data-focus-scroll
      style={{
        // ниже панелей (800): база упражнений и техника открываются поверх, а не под экраном
        position: 'fixed', inset: 0, zIndex: 790, maxWidth: 'var(--frame-w)', margin: '0 auto', overflowY: 'auto',
        background: 'var(--bg)', paddingBottom: 'calc(var(--bottom-stack, 120px) + 16px)',
      }}
    >
      {/* шапка: свернуть, время и прогресс, «Завершить», меню */}
      <div style={{ position: 'sticky', top: 0, zIndex: 5, background: 'var(--bg)', paddingTop: 'env(safe-area-inset-top, 0px)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px 6px 4px' }}>
          <button onClick={onExit} aria-label="Выйти из тренировки" style={iconBtn}>
            <Icon name="chevron" size={22} strokeWidth={2} style={{ transform: 'rotate(90deg)' }} />
          </button>
          <div style={{ flex: 1, minWidth: 0, lineHeight: 1.15 }}>
            <b className="display" style={{ display: 'block', fontSize: 21, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{formatClock(elapsed)}</b>
            <span style={{ display: 'block', fontSize: 12, color: 'var(--text-mute)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {title} · {done} из {allSets.length}
            </span>
          </div>
          <button
            onClick={onFinish}
            disabled={finishing}
            style={{ flexShrink: 0, height: 38, padding: '0 14px', borderRadius: 12, border: '1.5px solid var(--line)', background: allDone ? 'var(--text)' : 'transparent', color: allDone ? 'var(--bg)' : 'var(--text)', fontSize: 14, fontWeight: 700 }}
          >
            {finishing ? 'Сохраняем…' : 'Завершить'}
          </button>
          <button onClick={() => setMenu(true)} aria-label="Действия" style={iconBtn}>
            <Icon name="more" size={22} />
          </button>
        </div>
        <div style={{ height: 3, background: 'var(--line)', margin: '0 16px', borderRadius: 2, overflow: 'hidden' }}>
          <i style={{ display: 'block', height: '100%', background: 'var(--text)', transformOrigin: 'left', transform: `scaleX(${allSets.length ? done / allSets.length : 0})`, transition: 'transform .6s var(--ease-out)' }} />
        </div>
        {/* лента упражнений кружками: текущее — в обводке, сделанные — с галочкой */}
        <div role="tablist" aria-label="Упражнения" style={{ display: 'flex', gap: 10, overflowX: 'auto', scrollbarWidth: 'none', padding: '12px 16px 10px' }}>
          {exs.map((e, i) => {
            const eDone = e.sets.length > 0 && e.sets.every((s) => s.done);
            const act = i === idx;
            return (
              <button
                key={e.id}
                role="tab"
                aria-selected={act}
                aria-label={`${i + 1}. ${e.name}${eDone ? ' — сделано' : ''}`}
                onClick={() => goTo(i)}
                style={{
                  position: 'relative', flex: '0 0 auto', width: 64, height: 64, padding: 0, border: 0, borderRadius: 999,
                  background: 'var(--surface)', opacity: eDone && !act ? 0.55 : 1,
                  boxShadow: act ? '0 0 0 2.5px var(--bg), 0 0 0 4.5px var(--text)' : 'inset 0 0 0 1px var(--line-2)',
                  transition: 'box-shadow .25s, opacity .25s',
                }}
              >
                <TechniqueThumb mediaId={e.mediaId} exerciseId={e.exerciseId} size={64} radius={999} bordered={false} icon="dumbbell" />
                {eDone && (
                  <span aria-hidden style={{ position: 'absolute', right: -2, bottom: -2, width: 22, height: 22, borderRadius: 999, background: 'var(--text)', color: 'var(--bg)', display: 'grid', placeItems: 'center', boxShadow: '0 0 0 2.5px var(--bg)' }}>
                    <Icon name="check" size={12} strokeWidth={3} />
                  </span>
                )}
              </button>
            );
          })}
          <button onClick={onAdd} aria-label="Добавить упражнение" style={{ flex: '0 0 auto', width: 64, height: 64, borderRadius: 999, border: '1.5px dashed var(--line)', background: 'transparent', color: 'var(--text-mute)', display: 'grid', placeItems: 'center' }}>
            <Icon name="plus" size={22} />
          </button>
        </div>
      </div>

      {/* веса поправлены по самочувствию сегодня — видно и здесь, «как в плане» — одним тапом */}
      {workout?.loadAdjust && (
        <div style={{ padding: '4px 16px 8px' }}>
          <DayAdjustBanner workoutId={workout.id} adjust={workout.loadAdjust} compact />
        </div>
      )}
      {/* «Лёгкий день», поставленный вручную из меню — отменяется так же одним касанием */}
      {lightDay && (
        <div style={{ padding: '4px 16px 8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 14, background: 'color-mix(in srgb, var(--c-blue) 12%, var(--surface))', border: '1px solid color-mix(in srgb, var(--c-blue) 35%, transparent)' }}>
            <Icon name="moon" size={17} style={{ color: 'var(--c-blue)', flexShrink: 0 }} />
            <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: 700, lineHeight: 1.3 }}>Лёгкий день: веса −10 %</span>
            <button onClick={undoLightDay} style={{ flexShrink: 0, minHeight: 34, padding: '0 12px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, fontWeight: 700 }}>Как в плане</button>
          </div>
        </div>
      )}

      {!ex ? (
        <div style={{ ...card, margin: '10px 16px 0', color: 'var(--text-mute)' }}>
          Упражнений пока нет.{' '}
          <button onClick={onAdd} style={linkBtn}>Добавить упражнение</button>
        </div>
      ) : (
        <article key={ex.id} style={{ padding: '4px 16px 0', animation: 'gym-in .28s var(--ease-out)' }}>
          {/* большая картинка техники; тап — техника целиком */}
          <button
            onClick={() => onTech(ex)}
            aria-label={`Техника: ${ex.name}`}
            // фон — тот же, что у картинки техники: сливается с карточкой, без «коробки в коробке»
            // (у анимации ExerciseDB — чёрный в «рентгене», белый как есть)
            style={{
              position: 'relative', display: 'grid', placeItems: 'center', width: '100%', height: 240, padding: 0, border: 0, borderRadius: 28, overflow: 'hidden',
              background: xdbGifUrl(ex.mediaId, ex.exerciseId) ? '#000' : 'var(--raised)',
            }}
          >
            <TechniqueThumb mediaId={ex.mediaId} exerciseId={ex.exerciseId} size={240} radius={0} bordered={false} animate icon="dumbbell" label="техника" />
            <span style={{ position: 'absolute', left: 12, top: 12, padding: '4px 10px', borderRadius: 999, background: 'var(--bg)', color: 'var(--text-mute)', fontSize: 12, fontWeight: 600 }}>
              {ex.supersetGroup ? 'Суперсет · ' : ''}{idx + 1} из {exs.length}
            </span>
          </button>

          <h2 className="display" style={{ fontSize: 22, fontWeight: 600, lineHeight: 1.2, margin: '14px 0 4px', overflowWrap: 'anywhere' }}>{ex.name}</h2>
          <p style={{ margin: 0, fontSize: 14.5, color: 'var(--text-mute)', lineHeight: 1.4 }}>
            <b style={{ color: 'var(--text)' }}>{ex.sets.length} × {timed ? fmtSeconds(plannedReps) : plannedReps}</b>
            {ex.muscles.length ? ` · ${ex.muscles.map(muscleName).join(', ')}` : ''}
            {ex.prev ? ` · в прошлый раз ${timed ? fmtSeconds(ex.prev.reps) : `${fmt(ex.prev.weight)}×${ex.prev.reps}`}` : ''}
          </p>
          {/* план из программы: запас и темп — как выполнять, а не только сколько */}
          {(ex.targetRpe != null || ex.tempo) && !timed && (
            <p style={{ margin: '6px 0 0', fontSize: 13.5, color: 'var(--text-dim)', lineHeight: 1.4 }}>
              {[rirLabel(ex.targetRpe ?? null), ex.tempo ? `темп ${ex.tempo}${tempoHint(ex.tempo)}` : null].filter(Boolean).join(' · ')}
            </p>
          )}
          {note && <p style={{ margin: '6px 0 0', fontSize: 13.5, color: 'var(--text-dim)', overflowWrap: 'anywhere', display: 'flex', gap: 6 }}><Icon name="edit" size={14} style={{ flexShrink: 0, marginTop: 2 }} /><span>{note}</span></p>}

          {/* действия упражнения — таблетками, как у Symmetry */}
          <div style={{ display: 'flex', gap: 8, overflowX: 'auto', scrollbarWidth: 'none', margin: '14px -16px 0', padding: '0 16px' }}>
            {timed && cur && (
              <Pill
                icon="timer"
                label={watch?.setId === cur.id
                  ? `Стоп · ${fmtSeconds(watchSec)}${watchGoal && watchSec < watchGoal ? ` из ${fmtSeconds(watchGoal)}` : watchGoal ? ' · готово' : ''}`
                  : 'Засечь время'}
                onClick={toggleWatch}
                active={watch?.setId === cur.id}
              />
            )}
            <Pill icon="play" label="Техника" onClick={() => onTech(ex)} />
            <Pill icon="refresh" label="Заменить" onClick={() => onReplace(ex)} />
            <Pill icon="edit" label="Заметка" onClick={() => noteTarget?.id && onNote(ex.id, noteTarget.id, noteTarget.note ?? '')} />
            <Pill icon="timer" label={restTxt(restSec)} onClick={() => setRestSheet(true)} />
          </div>

          {/* таблица подходов */}
          <div style={{ display: 'grid', gridTemplateColumns: TABLE_COLS, alignItems: 'center', gap: 8, margin: '18px 0 6px', padding: '0 2px', fontSize: 12, fontWeight: 700, color: 'var(--text-mute)' }}>
            <span>Подход</span>
            <span style={{ textAlign: 'center' }}>кг</span>
            <span style={{ textAlign: 'center' }}>{timed ? 'сек' : 'повт.'}</span>
            <button
              onClick={() => setSuggest(true)}
              aria-label="Вес на сегодня"
              disabled={!rec}
              style={{ justifySelf: 'center', width: 40, height: 40, borderRadius: 999, border: 0, background: rec ? 'color-mix(in srgb, var(--c-blue) 22%, transparent)' : 'transparent', color: rec ? 'var(--c-blue)' : 'var(--text-mute)', display: 'grid', placeItems: 'center', opacity: rec ? 1 : 0.35 }}
            >
              <Icon name="sparkles" size={18} />
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {ex.sets.map((s, i) => (
              <SetRow
                key={s.id ?? i}
                index={i}
                set={s}
                current={i === curIdx}
                timed={timed}
                onWeight={(v) => s.id && setSetWeight(ex.id, s.id, v)}
                // повторы — факт этого подхода, а не новый план: раньше «сделал 2 из 10»
                // переписывало цель следующих подходов на 2, а с «+2,5 кг» выходила двойная прибавка
                onReps={(v) => s.id && recordSetReps(ex.id, s.id, v)}
                onStepWeight={(dir) => { if (!s.id) return; haptics.selection(); stepSetWeight(ex.id, s.id, dir); }}
                onStepReps={(dir) => {
                  if (!s.id) return;
                  haptics.selection();
                  // на время — шагом 5 с (планка по секунде не прибавляется)
                  recordSetReps(ex.id, s.id, timed ? Math.max(5, Math.round(s.reps) + dir * 5) : Math.max(0, s.reps + dir));
                }}
                onToggle={() => { if (!s.id) return; haptics.impact('medium'); toggleSetDone(ex.id, s.id); }}
              />
            ))}
          </div>
          <button
            onClick={() => { haptics.selection(); addSet(ex.id); }}
            style={{ width: '100%', height: 48, marginTop: 8, borderRadius: 14, border: 0, background: 'var(--surface)', color: 'var(--text)', fontSize: 15, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
          >
            <Icon name="plus" size={16} /> Добавить подход
          </button>

          {/* блины на грифе и разминка — компактно под таблицей */}
          {!allDone && (plates?.perSide.length || warm.length > 0) ? (
            <div style={{ ...card, marginTop: 12, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              {plates && plates.perSide.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div aria-hidden style={{ display: 'flex', flexDirection: 'row-reverse', alignItems: 'center', height: 38, position: 'relative', paddingRight: 8, flexShrink: 0 }}>
                    <span style={{ position: 'absolute', left: -10, right: 0, top: '50%', height: 6, marginTop: -3, background: '#8e969d', borderRadius: 3 }} />
                    {plates.perSide.map((p, i) => {
                      const st = PLATE[String(p)] ?? PLATE['1.25']!;
                      return <i key={i} style={{ position: 'relative', width: st.w ?? 8, height: st.h, borderRadius: 2, marginLeft: 2, background: st.bg, boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.14)' }} />;
                    })}
                  </div>
                  <span style={{ fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.35 }}>
                    <b style={{ color: 'var(--text)' }}>{plates.perSide.map(fmt).join(' + ')}</b> на сторону · гриф 20
                  </span>
                </div>
              )}
              {warm.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 13, color: 'var(--text-mute)', marginRight: 2 }}>Разминка</span>
                  {warm.map((w, i) => (
                    <span key={i} style={{ background: 'var(--surface-2)', borderRadius: 999, padding: '4px 10px', fontSize: 13, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                      {fmt(w.weightKg)}×{w.reps}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {doneOfEx > 0 && (
            <div role="group" aria-label="Как прошло упражнение" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 14, alignItems: 'center' }}>
              <span style={{ flex: '0 0 100%', fontSize: 13.5, color: 'var(--text-mute)', margin: '0 0 2px 2px' }}>Как прошло?</span>
              {RATES.map((r) => (
                <button
                  key={r.key}
                  aria-pressed={rated === r.key}
                  onClick={() => rateExercise(ex.id, r.rpe)}
                  style={{
                    flex: 1, border: 0, height: 44, borderRadius: 12, fontSize: 14, fontWeight: rated === r.key ? 700 : 600,
                    background: rated === r.key ? 'var(--volt-soft)' : 'var(--surface)', color: 'var(--text)',
                    boxShadow: rated === r.key ? 'inset 0 0 0 1.5px var(--text)' : undefined,
                  }}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}
        </article>
      )}

      {/* таймер отдыха — таблетка над главной кнопкой; после нуля считает дальше «+0:23»
          зелёным (как в Alpha Progression): видно, сколько реально отдыхал */}
      {(rest.active || overtime != null) && (
        <div
          ref={restRef}
          role="timer"
          style={{
            position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 'calc(88px + env(safe-area-inset-bottom, 0px))', zIndex: 9,
            display: 'flex', alignItems: 'center', gap: 8, padding: 6, borderRadius: 999, maxWidth: 'calc(100% - 24px)',
            // отдых кончился — говорят «пора» и бегущее «+0:12», а не зелёная заливка
            background: 'var(--text)', color: 'var(--bg)', boxShadow: '0 8px 30px rgba(0,0,0,.25)',
            animation: 'gym-in .3s var(--ease-quick)',
          }}
        >
          <svg width={40} height={40} viewBox="0 0 40 40" aria-hidden style={{ transform: 'rotate(-90deg)', flexShrink: 0 }}>
            <circle cx={20} cy={20} r={16} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth={4} />
            <circle cx={20} cy={20} r={16} fill="none" stroke="currentColor" strokeWidth={4} strokeLinecap="round"
              strokeDasharray={100.53} strokeDashoffset={100.53 * (1 - Math.max(0, rest.left) / Math.max(1, rest.total))}
              style={{ transition: 'stroke-dashoffset .3s linear' }} />
            {/* дыхание в такт шару: 4 с вдох, 4 с выдох (kinetics.colorion.co · «Breathing Orb») */}
            {rest.left > 0 && (
              <circle cx={20} cy={20} r={9} fill="currentColor"
                style={{ transformBox: 'fill-box', transformOrigin: 'center', animation: 'breathe 8s ease-in-out infinite' }} />
            )}
          </svg>
          <span className="display" style={{ fontSize: 19, fontWeight: 600, fontVariantNumeric: 'tabular-nums', minWidth: 58 }}>
            {overtime != null ? `+${formatClock(overtime)}` : formatClock(Math.max(0, rest.left))}
          </span>
          {/* что дальше — чтобы успеть поставить вес, не глядя в список */}
          <span className="rest-label" style={{ fontSize: 12.5, opacity: 0.8, maxWidth: 124, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', lineHeight: 1.15 }}>
            {overtime != null
              ? (nextUp ? (<>пора<br /><b>{nextUp}</b></>) : 'пора')
              : breathHint ? (<>дыши в такт<br /><b>шару слева</b></>) : nextUp ? (<>дальше<br /><b style={{ opacity: 1 }}>{nextUp}</b></>) : 'отдых'}
          </span>
          {overtime == null && (
            <>
              {/* ±: как в Hevy — отдых подгоняется на ходу, а не только продлевается */}
              <button onClick={() => { haptics.selection(); addRest(-15); }} aria-label="Отдых на 15 секунд меньше" style={pillBtn}>−15</button>
              <button onClick={() => { haptics.selection(); addRest(30); }} aria-label="Отдых на 30 секунд больше" style={pillBtn}>+30</button>
            </>
          )}
          <button onClick={overtime != null ? dismissRestDone : skipRest} aria-label={overtime != null ? 'Убрать таймер' : 'Закончить отдых'} style={pillBtn}><Icon name="close" size={16} strokeWidth={2.4} /></button>
        </div>
      )}

      {/* одна главная кнопка */}
      <div ref={ctaRef} style={{ position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 0, width: '100%', maxWidth: 'var(--frame-w)', zIndex: 8, padding: '14px 16px calc(12px + env(safe-area-inset-bottom, 0px))', background: 'linear-gradient(to top, var(--bg) 72%, transparent)' }}>
        {allDone ? (
          <button onClick={onFinish} disabled={finishing} style={cta}>
            <Icon name="check" size={20} strokeWidth={2.6} />
            {finishing ? 'Сохраняем…' : 'Завершить тренировку'}
          </button>
        ) : cur ? (
          <button onClick={markDone} style={cta}>
            <Icon name="check" size={20} strokeWidth={2.6} />
            Подход {curIdx + 1} из {ex!.sets.length} готов
          </button>
        ) : nextOpen >= 0 ? (
          <button onClick={() => goTo(nextOpen)} style={cta}>
            Дальше: {exs[nextOpen]!.name.split(' ').slice(0, 2).join(' ')}
            <Icon name="chevron" size={20} strokeWidth={2.4} />
          </button>
        ) : (
          <button onClick={onAdd} style={cta}>Добавить упражнение</button>
        )}
      </div>

      <Sheet local open={menu} onClose={() => setMenu(false)} title="Тренировка">
        <ListCard style={{ background: 'var(--surface-2)' }}>
          <ListRow first onClick={() => { setMenu(false); onAdd(); }}>
            <Icon name="plus" size={18} /> <span style={{ fontWeight: 600 }}>Добавить упражнение</span>
          </ListRow>
          <ListRow onClick={() => { setMenu(false); onList(); }}>
            <Icon name="doc" size={18} /> <span style={{ fontWeight: 600 }}>Показать списком</span>
          </ListRow>
          {/* тяжело сегодня — веса оставшихся подходов −10 % (как Go Gentler в Gentler Streak) */}
          {!lightDay && !workout?.loadAdjust?.applied && (
            <ListRow onClick={() => { setMenu(false); lightenDay(); }}>
              <Icon name="moon" size={18} />
              <span style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontWeight: 600 }}>Лёгкий день</span>
                <span style={{ fontSize: 12.5, color: 'var(--text-mute)' }}>веса оставшихся подходов −10 %</span>
              </span>
            </ListRow>
          )}
          <ListRow onClick={() => { setMenu(false); onFinish(); }}>
            <Icon name="check" size={18} /> <span style={{ fontWeight: 600 }}>{finishing ? 'Сохраняем…' : 'Завершить тренировку'}</span>
          </ListRow>
          <ListRow onClick={() => { setMenu(false); setTimeout(onExit, 180); }}>
            <Icon name="back" size={18} /> <span style={{ fontWeight: 600 }}>Выйти, не завершая</span>
          </ListRow>
        </ListCard>
      </Sheet>

      {/* отдых между подходами этого упражнения */}
      <Sheet local open={restSheet} onClose={() => setRestSheet(false)} title="Отдых между подходами">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
          {REST_PRESETS.map((sec) => (
            <button
              key={sec}
              onClick={() => { if (ex) setExerciseRest(ex.id, sec); setRestSheet(false); }}
              style={{
                height: 52, borderRadius: 14, border: 0, fontSize: 16, fontWeight: 700,
                background: restSec === sec ? 'var(--text)' : 'var(--surface-2)', color: restSec === sec ? 'var(--bg)' : 'var(--text)',
              }}
            >
              {restTxt(sec)}
            </button>
          ))}
        </div>
        <p style={{ margin: '12px 2px 0', fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.45 }}>
          Тяжёлой базе — 2–4 минуты, изоляции — минута-полторы. Таймер запускается сам после каждого подхода.
        </p>
      </Sheet>

      {/* вес на сегодня по прошлому разу */}
      <Sheet local open={suggest && !!rec} onClose={() => setSuggest(false)} title="Вес на сегодня">
        {rec && (
          <>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 10, margin: '4px 0 12px' }}>
              <Box label="кг" value={recWeight != null ? fmt(recWeight) : '—'} />
              <Box label="повторов" value={String(plannedReps)} />
            </div>
            <p style={{ margin: 0, fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5, textAlign: 'center' }}>
              {recWhy}
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 16 }}>
              <button onClick={() => setSuggest(false)} style={{ ...cta, height: 52, fontSize: 15, background: 'var(--surface-2)', color: 'var(--text)' }}>Оставить</button>
              <button onClick={applySuggestion} disabled={recWeight == null} style={{ ...cta, height: 52, fontSize: 15 }}>Поставить</button>
            </div>
          </>
        )}
      </Sheet>
    </div>
  );
}

/**
 * Строка подхода: номер, вес и повторы полями (как у Symmetry — ввод прямо в таблице), галочка.
 * У текущего подхода под полями — «−/+»: ±2,5 кг и ±1 повтор без клавиатуры (ввод без
 * системной клавиатуры, как у MacroFactor). Раньше, чтобы добавить 2,5 кг, надо было открыть
 * клавиатуру, стереть и набрать число заново — в зале, между подходами. Вес тянет за собой
 * следующие подходы с тем же весом (как в тренировке списком); повторы — только этот подход.
 */
function SetRow({ index, set, current, timed, onWeight, onReps, onStepWeight, onStepReps, onToggle }: {
  index: number; set: WorkoutSet; current: boolean; timed?: boolean;
  onWeight: (v: number) => void; onReps: (v: number) => void;
  onStepWeight: (dir: 1 | -1) => void; onStepReps: (dir: 1 | -1) => void; onToggle: () => void;
}) {
  const commit = (raw: string, apply: (v: number) => void, int: boolean) => {
    const v = Number(raw.replace(',', '.'));
    if (Number.isFinite(v) && v >= 0) apply(int ? Math.round(v) : Math.round(v * 4) / 4);
  };
  const steppers = current && !set.done;
  return (
    <div style={{
      borderRadius: 16,
      background: current ? 'var(--surface)' : 'transparent',
      boxShadow: current ? 'inset 0 0 0 1.5px var(--line)' : undefined,
    }}>
    <div style={{ display: 'grid', gridTemplateColumns: TABLE_COLS, alignItems: 'center', gap: 8, padding: '6px 2px' }}>
      <span style={{
        width: 32, height: 32, marginLeft: 4, borderRadius: 10, display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 700,
        background: 'var(--surface-2)', color: set.done ? 'var(--text)' : 'var(--text-mute)',
      }}>
        {index + 1}
      </span>
      <input
        key={`w-${set.weight}`}
        defaultValue={set.weight > 0 ? fmt(set.weight) : ''}
        placeholder="—"
        inputMode="decimal"
        aria-label={`Подход ${index + 1}: вес, кг`}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => commit(e.currentTarget.value || '0', onWeight, false)}
        style={cell(set.done)}
      />
      <input
        key={`r-${set.reps}`}
        defaultValue={String(set.reps)}
        inputMode="numeric"
        aria-label={`Подход ${index + 1}: ${timed ? 'секунды' : 'повторы'}`}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => commit(e.currentTarget.value || '0', onReps, true)}
        style={cell(set.done)}
      />
      <button
        onClick={onToggle}
        aria-pressed={set.done}
        aria-label={set.done ? `Подход ${index + 1} сделан — снять отметку` : `Отметить подход ${index + 1}`}
        style={{
          justifySelf: 'center', width: 40, height: 40, borderRadius: 999, border: 0, display: 'grid', placeItems: 'center',
          background: set.done ? 'var(--text)' : 'var(--surface-2)', color: set.done ? 'var(--bg)' : 'var(--text-mute)',
          transition: 'background .2s, transform .25s var(--ease-quick)', transform: set.done ? 'scale(1.04)' : undefined,
        }}
      >
        <Icon name="check" size={17} strokeWidth={2.8} />
      </button>
    </div>
    {steppers && (
      <div style={{ display: 'grid', gridTemplateColumns: TABLE_COLS, gap: 8, padding: '0 2px 8px', animation: 'rise-in .3s var(--ease-out) both' }}>
        <span />
        {/* на время без веса (планка) — вес не прибавляют, только секунды */}
        {!timed || set.weight > 0
          ? <StepPair what={`Подход ${index + 1}: вес`} step="2,5 кг" onStep={onStepWeight} />
          : <span />}
        <StepPair what={`Подход ${index + 1}: ${timed ? 'секунды' : 'повторы'}`} step={timed ? '5 с' : '1'} onStep={onStepReps} />
        <span />
      </div>
    )}
    </div>
  );
}

/** «−» и «+» под полем: шаг подписан для экранного диктора, на экране — только знаки. */
function StepPair({ what, step, onStep }: { what: string; step: string; onStep: (dir: 1 | -1) => void }) {
  return (
    <div style={{ display: 'flex', gap: 4, minWidth: 0 }}>
      {([-1, 1] as const).map((dir) => (
        <button
          key={dir}
          onClick={() => onStep(dir)}
          aria-label={`${what} ${dir < 0 ? '−' : '+'}${step}`}
          {...pressHandlers<HTMLButtonElement>()}
          style={{
            flex: 1, minWidth: 0, height: 36, borderRadius: 10, border: 0, padding: 0,
            background: 'var(--surface-2)', color: 'var(--text-dim)', display: 'grid', placeItems: 'center',
          }}
        >
          <Icon name={dir < 0 ? 'minus' : 'plus'} size={16} strokeWidth={2.6} />
        </button>
      ))}
    </div>
  );
}

function Pill({ icon, label, onClick, active }: { icon: IconName; label: string; onClick: () => void; active?: boolean }) {
  return (
    <button
      onClick={onClick}
      style={{
        flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', gap: 7, height: 42, padding: '0 16px', borderRadius: 999, border: 0,
        background: active ? 'var(--text)' : 'var(--surface)', color: active ? 'var(--bg)' : 'var(--text)', fontSize: 14.5, fontWeight: 600,
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      <Icon name={icon} size={16} />
      {label}
    </button>
  );
}

function Box({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ textAlign: 'center' }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-dim)', marginBottom: 4 }}>{label}</div>
      <div className="display" style={{ minWidth: 72, padding: '10px 14px', borderRadius: 14, boxShadow: 'inset 0 0 0 1.5px var(--text)', color: 'var(--text)', fontSize: 24, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
    </div>
  );
}

const TABLE_COLS = '56px minmax(0, 1fr) minmax(0, 1fr) 52px';
const cell = (done: boolean): React.CSSProperties => ({
  width: '100%', minWidth: 0, height: 44, borderRadius: 12, border: 0, textAlign: 'center',
  background: 'var(--surface-2)', color: done ? 'var(--text-mute)' : 'var(--text)',
  font: 'inherit', fontSize: 17, fontWeight: 700, fontVariantNumeric: 'tabular-nums', padding: 0,
});
const iconBtn: React.CSSProperties = { width: 44, height: 44, flexShrink: 0, border: 0, background: 'transparent', borderRadius: 12, display: 'grid', placeItems: 'center', color: 'var(--text)' };
const card: React.CSSProperties = { background: 'var(--surface)', borderRadius: 22, padding: 16, boxShadow: 'var(--card-shadow)' };
const linkBtn: React.CSSProperties = { border: 0, background: 'transparent', color: 'var(--c-blue)', fontWeight: 600, padding: 0 };
const cta: React.CSSProperties = { width: '100%', height: 58, borderRadius: 18, border: 0, background: 'var(--text)', color: 'var(--bg)', fontSize: 17, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 };
const pillBtn: React.CSSProperties = { border: 0, background: 'rgba(127,127,127,.25)', color: 'inherit', borderRadius: 999, height: 38, minWidth: 38, padding: '0 11px', fontSize: 14, fontWeight: 600 };

/** «3-1-1-0» → « (вниз 3 с, пауза 1 с)» — расшифровка темпа словами. */
function tempoHint(tempo: string): string {
  const [ecc, pause, con] = tempo.split('-');
  const parts = [ecc && ecc !== '0' ? `вниз ${ecc} с` : null, pause && pause !== '0' ? `пауза ${pause} с` : null, con === 'X' ? 'вверх взрывно' : null].filter(Boolean);
  return parts.length ? ` (${parts.join(', ')})` : '';
}
