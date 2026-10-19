import type React from 'react';
import { perHandLabel } from '../lib/perHand.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { WorkoutExercise, WorkoutSet } from '@fit/shared';
import { isTimedExercise, fmtSeconds } from '@fit/shared';
import { formatClock, platesFor, recommendLoad, warmupLadder, pluralRu } from '@fit/domain';
import { useRecordHint } from './RecordHint.js';
import { EXERCISES, MUSCLE_GROUPS } from '@fit/shared/data';
import { useWorkout } from '../store/workout.js';
import { burstAtPointer } from '../lib/fx.js';
import { useApp, useIsSelf } from '../store/app.js';
import { backButton, haptics } from '../platform/telegram.js';
import { playSound } from '../lib/sound.js';
import { useBottomStack } from '../lib/bottomStack.js';
import { Icon, type IconName } from './Icon.js';
import { gymHint } from '../lib/gymHint.js';
import { Sheet, ListCard, ListRow, pressHandlers } from './ui.js';
import { TechniqueThumb } from './TechniqueThumb.js';
import { xdbGifUrl, XRAY_GROUND } from '../lib/exerciseArt.js';
import { DayAdjustBanner } from './DayAdjustBanner.js';
import { useSetFeedback, applyRirAnswer, FEEDBACK_LOOK } from './SetFeedbackToast.js';
import { ExerciseNotesButton, TechniqueInline, ExerciseDoneProgress } from './WorkoutExtras.js';
import { HoldButton } from './HoldButton.js';
import { WorkoutModeSwitch } from './WorkoutModeSwitch.js';
import { ActionGrid } from './ActionGrid.js';

/**
 * Тренировка клиента по одному упражнению. Человеку в зале нужно одно: что делать прямо
 * сейчас (тренер ведёт тренировку листом — ему нужна вся картина сразу).
 *   сверху — время, «⋯» тренировки и лента кружков-упражнений;
 *   картинка техники (тап — техника целиком), название, что было в прошлый раз, «⋯» упражнения
 *   (техника, замена, заметка, отдых — за одной кнопкой, а не четырьмя таблетками);
 *   вес на сегодня по прошлому разу — одной строкой до первого подхода, если он другой;
 *   таблица подходов «Подход / кг / повт.» с галочками, «+ Добавить подход»;
 *   блины на грифе и разминка — под таблицей.
 * Внизу — один слой: над красной кнопкой «Подход N из M готов» — то, что важно сейчас:
 * вопрос о первом подходе, подсказка после подхода или таймер отдыха (тап — настроить).
 * Раньше после подхода внизу стояли тост с пятью кнопками, таймер с тремя и кнопка —
 * 21 цель разом, и строка следующего подхода пряталась (разбор Impeccable 04.10;
 * владелец: «слишком много кнопок — человек теряется»).
 */

type Props = {
  title: string;
  onExit: () => void;
  /** меню тренировки — одно на все три вида, живёт на экране тренировки */
  onMenu: () => void;
  onList: () => void;
  onAdd: () => void;
  onFinish: () => void;
  finishing: boolean;
  onTech: (ex: WorkoutExercise) => void;
  onReplace: (ex: WorkoutExercise) => void;
  /** комментарий к подходу/упражнению (шторка CommentSheet) */
  onComment: (exId: string, setId: string | null) => void;
  onWorkoutComment: () => void;
  /** второй режим зала — «по одному подходу», крупно */
  onGymMode: () => void;
  /** зал: «Зал: Новый» (не основной) — тап открывает шторку залов */
  gymLabel?: string | null;
  onGyms: () => void;
  /** тренер ведёт клиента — чья тренировка: «Анна · Верх тела» (разбор 08.10.2026 — имени не было нигде) */
  who?: string | null;
};

const byOrder = (a: WorkoutExercise, b: WorkoutExercise) => a.orderIndex - b.orderIndex;
const fmt = (n: number) => String(n).replace('.', ',');
const muscleName = (slug: string) => MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
const restTxt = (s: number) => (s % 60 === 0 ? `${s / 60} мин` : s > 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} с`);
// четыре частых значения, а не шесть (разбор Impeccable 05.10: 9 кнопок в шторке отдыха);
// своё значение упражнения из программы (2:30, 4:00) добавляется к ним само
const REST_PRESETS = [60, 90, 120, 180];
const REST_DEFAULT = 120;

/** Цвета блинов, как на реальных: 25 — красный, 20 — синий, 15 — жёлтый, 10 — зелёный. */
// настоящие цвета соревновательных дисков (IWF): 25 — красный, 20 — синий, 15 — жёлтый,
// 10 — зелёный (те же, что в калькуляторе блинов). Это содержание (каким блином нагрузить), а не акцент интерфейса:
// служебные --c-* после «Мела и грифа» стали серыми и статусными, и блины потеряли цвет
const PLATE: Record<string, { bg: string; h: number; w?: number }> = {
  '25': { bg: '#d92827', h: 36 }, '20': { bg: '#3d7bef', h: 36 }, '15': { bg: '#f0b429', h: 31 },
  '10': { bg: '#3fa96a', h: 26 }, '5': { bg: '#d8dbe2', h: 20 }, '2.5': { bg: '#9aa1ae', h: 16, w: 6 }, '1.25': { bg: '#6b7180', h: 12, w: 5 },
};

function isBarbell(ex: WorkoutExercise): boolean {
  const cat = EXERCISES.find((e) => e.id === ex.exerciseId);
  if (cat) return cat.equipment.includes('barbell');
  return /штанг/i.test(ex.name);
}

export function FocusWorkout({ title, onExit, onMenu, onList, onAdd, onFinish, finishing, onTech, onReplace, onComment, onWorkoutComment, onGymMode, gymLabel, onGyms, who }: Props) {
  const workout = useWorkout((s) => s.workout);
  const rest = useWorkout((s) => s.rest);
  // занимается сам — тренера нет: комментарий «для себя», а не «тренер увидит»
  const isSelf = useIsSelf();
  // нижняя полоса (главная кнопка и строка над ней) — на её высоту отступает содержимое
  // (lib/bottomStack): строка текущего подхода не прячется под ней
  const ctaRef = useRef<HTMLDivElement>(null);
  useBottomStack(ctaRef);
  const elapsed = useWorkout((s) => s.elapsedSec);
  const idlePaused = useWorkout((s) => s.idlePaused);
  const toggleSetDone = useWorkout((s) => s.toggleSetDone);
  const setSetWeight = useWorkout((s) => s.setSetWeight);
  const stepSetWeight = useWorkout((s) => s.stepSetWeight);
  const addSet = useWorkout((s) => s.addSet);
  const setExerciseRest = useWorkout((s) => s.setExerciseRest);
  const addRest = useWorkout((s) => s.addRest);
  const skipRest = useWorkout((s) => s.skipRest);
  const restDoneAtMs = useWorkout((s) => s.restDoneAtMs);
  const lightDay = useWorkout((s) => s.lightDay);
  const undoLightDay = useWorkout((s) => s.undoLightDay);
  const dismissRestDone = useWorkout((s) => s.dismissRestDone);

  const exs = useMemo(() => [...(workout?.exercises ?? [])].sort(byOrder), [workout?.exercises]);
  const anyDone = exs.some((e) => e.sets.some((st) => st.done));
  const firstOpen = exs.findIndex((e) => e.sets.some((s) => !s.done));
  const [focus, setFocus] = useState(() => Math.max(0, firstOpen));
  const [exMenu, setExMenu] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const [restSheet, setRestSheet] = useState(false);
  // о тяжести спрашиваем один раз на упражнение — после первого подхода
  const [asked, setAsked] = useState<ReadonlySet<string>>(() => new Set());
  // подсказка после подхода — в нижней полосе, не отдельным тостом
  const { shown: fbAny, dismiss: dismissFb } = useSetFeedback({ quiet: true });
  const idx = Math.min(focus, Math.max(0, exs.length - 1));
  const ex = exs[idx];
  // подсказка после подхода — только на своём упражнении: раньше «Лучше прошлого раза» с тяги
  // висела на экране планки (разбор Impeccable 05.10)
  const fb = fbAny && fbAny.exId === ex?.id ? fbAny : null;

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
  // «до рекорда»: сколько повторов с этим весом дадут новый максимум на раз
  const recordHint = useRecordHint(workout?.clientId ?? '', ex, cur);
  const nextOpen = exs.findIndex((e, i) => i !== idx && e.sets.some((s) => !s.done));

  // после отметки следующий подход сам встаёт над нижней полосой — не надо листать мокрым пальцем
  const curRowRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (curIdx <= 0) return;
    // после того, как нижняя полоса выросла (вопрос о подходе) и --bottom-stack пересчитан
    const t = window.setTimeout(() => curRowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 120);
    return () => window.clearTimeout(t);
  }, [ex?.id, curIdx]);

  // лента упражнений докручивается к текущему: шестое упражнение пряталось за краем,
  // а красное кольцо оставалось где-то слева (разбор 12.10.2026)
  const stripRef = useRef<HTMLDivElement | null>(null);
  // шаги техники — про это упражнение: перешёл к следующему — свёрнуты
  useEffect(() => { setHowOpen(false); }, [idx]);
  useEffect(() => {
    stripRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [idx]);

  // двойной тап по «Подход N из M готов» отмечал два подхода: кнопка тут же становится «N+1»
  // на том же месте, а лишний подход уходил в историю и сдвигал подбор весов. Как в режиме
  // зала — второе касание в течение 0,8 с не считаем (разбор Impeccable 05.10)
  const lastMarkAt = useRef(0);
  function markDone() {
    if (!ex || !cur?.id) return;
    const now = Date.now();
    if (now - lastMarkAt.current < 800) return;
    lastMarkAt.current = now;
    haptics.impact('medium');
    burstAtPointer({ count: 18, spread: 80 });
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
  const restSec = ex?.restSeconds ?? REST_DEFAULT;
  // перерендер раз в секунду даёт секундомер тренировки (elapsed) — отсюда и «+0:23»
  const overtimeSec = !rest.active && restDoneAtMs ? Math.floor((Date.now() - restDoneAtMs) / 1000) : null;
  const overtime = overtimeSec != null && overtimeSec < 180 && elapsed >= 0 ? overtimeSec : null;
  // следующий подход для таймера отдыха: в этом упражнении, иначе — первое несделанное дальше
  const nextUp = (() => {
    const after = ex && cur ? ex : exs.find((e, i) => i > idx && e.sets.some((s) => !s.done)) ?? exs.find((e) => e.sets.some((s) => !s.done));
    const set = after?.sets.find((s) => !s.done);
    if (!after || !set) return null;
    const secs = isTimedExercise(after.name);
    const what = secs ? fmtSeconds(set.reps) : `${set.weight ? `${fmt(set.weight)}×` : ''}${set.reps}`;
    return after === ex ? what : `${after.name.split(' ')[0]} ${what}`;
  })();
  // комментарий упражнения и заметка текущего подхода — под названием
  const note = ex?.note ?? null;
  const setNote = cur?.note ?? null;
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
  }
  // вес на сегодня — строкой до первого подхода, только если он другой и не дальше 25 % от
  // поставленного: иначе это, скорее всего, другой снаряд (гантель против пары), а не прогрессия
  // веса на сегодня уже снижены (восстановление, самочувствие, «лёгкий день») — подсказку по
  // прошлому разу не показываем: она этого не знает, и выходило «легче — не восстановился»,
  // а ниже «Сегодня — 35 кг» при 32 в подходах (владелец 09.10.2026)
  const dayLighter = !!workout?.loadAdjust?.applied || lightDay;
  const showRec = !!ex && !!cur && !dayLighter && doneOfEx === 0 && recWeight != null && cur.weight > 0
    && recWeight !== cur.weight && Math.abs(recWeight - cur.weight) / cur.weight <= 0.25;

  // совет после подхода («вес лёгкий» / «тяжеловат») — кнопкой, если впереди есть подход с весом
  const fbEx = fb ? exs.find((e) => e.id === fb.exId) : undefined;
  const fbNext = fbEx?.sets.find((s) => !s.done && s.weight > 0);
  const fbAdjust = fb?.fb.adjust && fbNext ? { up: fb.fb.adjust === 'up', step: fbNext.weight < 10 ? '1' : '2,5' } : null;

  // «Как первый подход?» — один раз на упражнение, когда впереди есть подход с весом
  const firstDone = ex?.sets.find((s) => s.done);
  const askFirst = !!ex && !timed && doneOfEx === 1 && !!firstDone?.id && firstDone.weight > 0
    && !asked.has(ex.id) && ex.sets.some((s) => !s.done && s.weight > 0);
  const targetRir = ex?.targetRpe != null ? Math.max(0, Math.round(10 - ex.targetRpe)) : 2;
  function answerFirst(rir: number) {
    if (!ex || !firstDone?.id) return;
    haptics.selection();
    setAsked((prev) => new Set(prev).add(ex.id));
    dismissFb();
    applyRirAnswer(ex.id, firstDone.id, rir);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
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
          {/* пока ни одного подхода — крестик «закрыть»: открыл случайно — одно касание, и ты на главной */}
          <button onClick={onExit} aria-label={anyDone ? 'Выйти из тренировки' : 'Закрыть тренировку'} style={iconBtn}>
            {anyDone
              ? <Icon name="chevron" size={22} strokeWidth={2} style={{ transform: 'rotate(90deg)' }} />
              : <Icon name="close" size={22} strokeWidth={2} />}
          </button>
          <div style={{ flex: 1, minWidth: 0, lineHeight: 1.15 }}>
            <b className="display" style={{ display: 'block', fontSize: 20, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
              {formatClock(elapsed)}
              {/* 30 минут без подходов — секундомер стоит: отметишь подход, пойдёт дальше */}
              {idlePaused && <span style={{ marginLeft: 8, fontSize: 13.5, fontWeight: 600, color: 'var(--text-mute)', fontFamily: 'var(--font-ui)' }}>пауза</span>}
            </b>
            <span style={{ overflowWrap: 'break-word', display: 'block', fontSize: 13.5, color: 'var(--text-mute)' }}>
              {who ? <b style={{ color: 'var(--text)' }}>{who} · </b> : null}{title} · {done} из {allSets.length}
            </span>
          </div>
          {/* «Завершить» на виду, как только сделан хоть один подход: в «⋯» его искали седьмым
              пунктом из восьми и бросали тренировку незавершённой — без итога, серии и рекордов
              (разбор глазами клиента 08.10.2026). Всё сделано — завершает главная кнопка внизу,
              здесь её нет. Раньше времени — спросит «Сделано 6 из 11» (requestFinish). */}
          {done > 0 && !allDone && (
            <button onClick={onFinish} disabled={finishing} style={finishPill}>
              <span style={{ display: 'grid', placeItems: 'center', height: 34, padding: '0 14px', borderRadius: 999, background: 'var(--surface-2)', boxShadow: 'inset 0 0 0 1px var(--line)' }}>{finishing ? 'Сохраняем…' : 'Завершить'}</span>
            </button>
          )}
          <button onClick={onMenu} aria-label="Действия с тренировкой" title="Добавить упражнение, лёгкий день, завершить, выйти" style={iconBtn}>
            <Icon name="more" size={22} />
          </button>
        </div>
        <div style={{ height: 3, background: 'var(--line)', margin: '0 16px', borderRadius: 2, overflow: 'hidden' }}>
          <i style={{ display: 'block', height: '100%', background: 'var(--plate-green)', transformOrigin: 'left', transform: `scaleX(${allSets.length ? done / allSets.length : 0})`, transition: 'transform .6s var(--ease-out)' }} />
        </div>
        {/* вид тренировки — одним касанием, всегда на виду (владелец 09.10.2026) */}
        <div style={{ padding: '10px 16px 0' }}>
          <WorkoutModeSwitch value="focus" onChange={(v) => (v === 'gym' ? onGymMode() : v === 'list' ? onList() : undefined)} />
        </div>
        {/* лента упражнений кружками: текущее — в обводке, сделанные — с галочкой */}
        <div ref={stripRef} role="tablist" aria-label="Упражнения" style={{ display: 'flex', gap: 10, overflowX: 'auto', scrollbarWidth: 'none', padding: '10px 16px 8px' }}>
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
                  position: 'relative', flex: '0 0 auto', width: 52, height: 52, padding: 0, border: 0, borderRadius: 999,
                  background: 'var(--surface)', opacity: eDone && !act ? 0.55 : 1,
                  // текущее упражнение — красным кольцом (активное), сделанное — зелёным значком
                  boxShadow: act ? '0 0 0 2.5px var(--bg), 0 0 0 4.5px var(--plate-red)' : 'inset 0 0 0 1px var(--line-2)',
                  transition: 'box-shadow .25s, opacity .25s',
                }}
              >
                <TechniqueThumb mediaId={e.mediaId} exerciseId={e.exerciseId} size={52} radius={999} bordered={false} icon="dumbbell" />
                {eDone && (
                  <span aria-hidden style={{ position: 'absolute', right: -2, bottom: -2, width: 22, height: 22, borderRadius: 999, background: 'var(--plate-green)', color: '#fff', display: 'grid', placeItems: 'center', boxShadow: '0 0 0 2.5px var(--bg)' }}>
                    <Icon name="check" size={12} strokeWidth={3} />
                  </span>
                )}
              </button>
            );
          })}
          {/* добавить упражнение — кружком с плюсом в конце ленты (владелец 09.10.2026) */}
          <button
            type="button"
            onClick={() => { haptics.selection(); onAdd(); }}
            aria-label="Добавить упражнение"
            className="fw-add-ex"
          >
            <Icon name="plus" size={24} strokeWidth={2.4} />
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
            <span style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600, lineHeight: 1.3 }}>Лёгкий день: веса −10 %</span>
            <button onClick={undoLightDay} style={{ flexShrink: 0, minHeight: 44, padding: '0 14px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontWeight: 600 }}>Как в плане</button>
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
          {/* большая картинка техники; тап — техника целиком. «Как выполнять» — таблеткой на
              самой анимации (было отдельной строкой 48 px под названием: первый подход уезжал
              за край экрана — разбор 12.10.2026, «минимализм») */}
          <div style={{ position: 'relative' }}>
          <button
            onClick={() => onTech(ex)}
            aria-label={`Техника: ${ex.name}`}
            // фон — тот же, что у картинки техники: сливается с карточкой, без «коробки в коробке».
            // «Негатив» ExerciseDB — на грифеле мира, а не в чёрной коробке (lib/exerciseArt.ts)
            // без анимации — низкая полоса со значком, а не пустая плашка на 200 px (разбор Impeccable 05.10)
            style={{
              position: 'relative', display: 'grid', placeItems: 'center', width: '100%', height: xdbGifUrl(ex.mediaId, ex.exerciseId) ? 248 : 88, padding: 0, border: 0, borderRadius: 16, overflow: 'hidden',
              background: xdbGifUrl(ex.mediaId, ex.exerciseId) ? XRAY_GROUND : 'var(--raised)',
            }}
          >
            <TechniqueThumb mediaId={ex.mediaId} exerciseId={ex.exerciseId} size={xdbGifUrl(ex.mediaId, ex.exerciseId) ? 248 : 64} radius={0} bordered={false} animate icon="dumbbell" label="техника" />
            <span style={{ position: 'absolute', left: 12, top: 12, padding: '4px 10px', borderRadius: 999, background: 'var(--bg)', color: 'var(--text-mute)', fontSize: 13.5, fontWeight: 600 }}>
              {ex.supersetGroup ? 'Суперсет · ' : ''}{idx + 1} из {exs.length}
            </span>
          </button>
          <button
            type="button"
            className="fw-how"
            aria-expanded={howOpen}
            onClick={() => { haptics.selection(); setHowOpen(!howOpen); }}
          >
            <Icon name="book" size={14} />
            {howOpen ? 'Скрыть' : 'Как выполнять'}
          </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 4, margin: '12px 0 4px' }}>
            <h2 className="display" style={{ flex: 1, minWidth: 0, fontSize: 22, fontWeight: 600, lineHeight: 1.2, margin: '8px 0 0', overflowWrap: 'anywhere' }}>{ex.name}</h2>
            {/* заметки — значком с числом, шторка по касанию (владелец 09.10.2026) */}
            {workout && (
              <ExerciseNotesButton
                clientId={workout.clientId}
                workoutId={workout.id}
                exerciseIds={exs.map((e) => e.exerciseId)}
                ex={ex}
                onAdd={() => onComment(ex.id, null)}
                forCoach={!!who}
              />
            )}
            <button onClick={() => setExMenu(true)} aria-label={`${ex.name}: заменить, отдых, заметка к подходу`} style={{ ...iconBtn, marginRight: -10 }}>
              <Icon name="more" size={22} />
            </button>
          </div>
          <p style={{ margin: 0, fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.4 }}>
            <b style={{ color: 'var(--text)' }}>{ex.sets.length} × {timed ? fmtSeconds(plannedReps) : plannedReps}</b>
            {ex.muscles.length ? ` · ${ex.muscles.map(muscleName).join(', ')}` : ''}
            {ex.prev && <> · в прошлый раз {timed ? fmtSeconds(ex.prev.reps) : `${fmt(ex.prev.weight)}×${ex.prev.reps}`}</>}
            {/* гантели — вес одной: так считает генератор, так пишем и мы (без этого пара против одной давала ложный рекорд) */}
            {!timed && perHandLabel(ex.name) ? ` · ${perHandLabel(ex.name)}` : ''}
          </p>
          {/* план из программы: запас и темп — как выполнять, а не только сколько */}
          {/* темп — словами («вниз за 3 с, пауза 1 с»), без кода «3-1-1-0»: в зале его не расшифровывают */}
          {(() => {
            const how = timed ? '' : [rirPlain(ex.targetRpe ?? null), tempoWords(ex.tempo)].filter(Boolean).join(' · ');
            return how ? <p style={{ margin: '6px 0 0', fontSize: 14.5, color: 'var(--text-dim)', lineHeight: 1.4 }}>{how}</p> : null;
          })()}
          {gymHint(ex) && (
            <div className={ex.gym?.newHere ? 'gym-hint new' : 'gym-hint'}><Icon name="pin" size={15} style={{ flexShrink: 0, marginTop: 2 }} /><span>{gymHint(ex)}</span></div>
          )}
          {/* заметка к упражнению — в значке у названия; здесь — только заметка подхода */}
          {setNote && (
            <button
              type="button"
              onClick={() => ex && onComment(ex.id, noteTarget?.id ?? null)}
              aria-label="Изменить комментарий"
              style={{ display: 'flex', gap: 6, margin: '6px 0 0', padding: 0, border: 0, background: 'none', textAlign: 'left', color: 'var(--text-dim)', fontSize: 14.5, lineHeight: 1.4, overflowWrap: 'anywhere' }}
            >
              <Icon name="chat" size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>подход: {setNote}</span>
            </button>
          )}
          {/* шаги «Как выполнять» — раскрываются под названием, без ухода с экрана */}
          <TechniqueInline exerciseId={ex.exerciseId} open={howOpen} bare />

          {/* упражнение на время: «Засечь время» — его главное действие; остальное — в «⋯» */}
          {timed && cur && (
          <div style={{ display: 'flex', gap: 8, margin: '14px 0 0' }}>
              <Pill
                icon="timer"
                label={watch?.setId === cur.id
                  ? `Стоп · ${fmtSeconds(watchSec)}${watchGoal && watchSec < watchGoal ? ` из ${fmtSeconds(watchGoal)}` : watchGoal ? ' · готово' : ''}`
                  : 'Засечь время'}
                onClick={toggleWatch}
                active={watch?.setId === cur.id}
              />
          </div>
          )}

          {/* вес на сегодня по прошлому разу — одной строкой, пока подходы не начаты */}
          {showRec && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, padding: '10px 10px 10px 14px', borderRadius: 16, background: 'var(--surface-2)' }}>
              <span style={{ flex: 1, minWidth: 0, fontSize: 14.5, lineHeight: 1.4, color: 'var(--text-dim)' }}>
                <b style={{ color: 'var(--text)' }}>Сегодня — {fmt(recWeight!)} кг.</b> {recWhy}
              </span>
              <button onClick={applySuggestion} style={{ flexShrink: 0, minHeight: 44, padding: '0 16px', borderRadius: 999, border: 0, background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontWeight: 650 }}>
                Поставить
              </button>
            </div>
          )}

          {/* таблица подходов */}
          <div style={{ display: 'grid', gridTemplateColumns: TABLE_COLS, alignItems: 'center', gap: 8, margin: '18px 0 6px', padding: '0 2px', fontSize: 13.5, fontWeight: 600, color: 'var(--text-mute)' }}>
            <span>Подход</span>
            <span style={{ textAlign: 'center' }}>кг</span>
            <span style={{ textAlign: 'center' }}>{timed ? 'сек' : 'повт.'}</span>
            <span />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {ex.sets.map((s, i) => (
              <SetRow
                key={s.id ?? i}
                rowRef={i === curIdx ? curRowRef : undefined}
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
                onToggle={() => { if (!s.id) return; haptics.impact('medium'); if (!s.done) burstAtPointer({ count: 18, spread: 80 }); toggleSetDone(ex.id, s.id); }}
              />
            ))}
          </div>
          <button
            onClick={() => { haptics.selection(); addSet(ex.id); }}
            style={{ width: '100%', height: 48, marginTop: 8, borderRadius: 14, border: 0, background: 'var(--surface)', color: 'var(--text)', fontSize: 15, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
          >
            <Icon name="plus" size={16} /> Добавить подход
          </button>

          {/* все подходы упражнения сделаны — сразу видно, как растёт (владелец 09.10.2026) */}
          {workout && doneOfEx > 0 && doneOfEx === ex.sets.length && <ExerciseDoneProgress clientId={workout.clientId} ex={ex} />}

          {/* блины на грифе и разминка — компактно под таблицей */}
          {!allDone && (plates?.perSide.length || warm.length > 0) ? (
            <div style={{ ...card, marginTop: 12, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              {plates && plates.perSide.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div aria-hidden style={{ display: 'flex', flexDirection: 'row-reverse', alignItems: 'center', height: 38, position: 'relative', paddingRight: 8, flexShrink: 0 }}>
                    {/* гриф — тем же тоном, что в калькуляторе блинов */}
                    <span style={{ position: 'absolute', left: -10, right: 0, top: '50%', height: 6, marginTop: -3, background: 'var(--text-mute)', borderRadius: 3 }} />
                    {plates.perSide.map((p, i) => {
                      const st = PLATE[String(p)] ?? PLATE['1.25']!;
                      return <i key={i} style={{ position: 'relative', width: st.w ?? 8, height: st.h, borderRadius: 2, marginLeft: 2, background: st.bg, boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.14)' }} />;
                    })}
                  </div>
                  <span style={{ fontSize: 14.5, color: 'var(--text-mute)', lineHeight: 1.35 }}>
                    <b style={{ color: 'var(--text)' }}>{plates.perSide.map(fmt).join(' + ')}</b> на сторону · гриф 20
                  </span>
                </div>
              )}
              {warm.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 14, color: 'var(--text-mute)', marginRight: 2 }}>Разминка</span>
                  {warm.map((w, i) => (
                    <span key={i} style={{ background: 'var(--surface-2)', borderRadius: 999, padding: '4px 10px', fontSize: 14, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                      {fmt(w.weightKg)}×{w.reps}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ) : null}

        </article>
      )}

      {/* нижняя полоса — один слой: над главной кнопкой то, что важно сейчас */}
      <div ref={ctaRef} style={{ position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 0, width: '100%', maxWidth: 'var(--frame-w)', zIndex: 8, padding: '12px 16px calc(12px + env(safe-area-inset-bottom, 0px))', background: 'linear-gradient(to top, var(--bg) 78%, transparent)' }}>
        {(() => {
          const resting = rest.active || overtime != null;
          const restLabel = overtime != null
            ? `Отдых закончился ${formatClock(overtime)} назад${nextUp ? `, дальше ${nextUp}` : ''}. Настроить отдых`
            : `Отдых ${formatClock(Math.max(0, rest.left))}${nextUp ? `, дальше ${nextUp}` : ''}. Настроить отдых`;
          // кольцо и цифры отдыха — Alumni Sans 28 px: со скамьи на вытянутой руке 20 px не читались
          const clock = (
            <>
              {/* отдых — синим («сон и отдых», Set Check в DESIGN.md), последние секунды и перебор —
                  тоном «устал»; было тушью (разбор глазами клиента 08.10.2026) */}
              <svg width={36} height={36} viewBox="0 0 40 40" aria-hidden style={{ transform: 'rotate(-90deg)', flexShrink: 0, color: overtime != null || rest.left <= 5 ? 'var(--fatigued)' : 'var(--plate-blue)' }}>
                <circle cx={20} cy={20} r={16} fill="none" stroke="currentColor" strokeOpacity={0.15} strokeWidth={4} />
                <circle cx={20} cy={20} r={16} fill="none" stroke="currentColor" strokeWidth={4} strokeLinecap="round"
                  strokeDasharray={100.53} strokeDashoffset={100.53 * (1 - Math.max(0, rest.left) / Math.max(1, rest.total))}
                  style={{ transition: 'stroke-dashoffset .3s linear' }} />
                {/* дыхание в такт шару: 4 с вдох, 4 с выдох (kinetics.colorion.co · «Breathing Orb») */}
                {rest.left > 0 && (
                  <circle cx={20} cy={20} r={9} fill="currentColor"
                    style={{ transformBox: 'fill-box', transformOrigin: 'center', animation: 'breathe 8s ease-in-out infinite' }} />
                )}
              </svg>
              <span className="num" style={{ fontSize: 28, fontWeight: 650, minWidth: 64, textAlign: 'left' }}>
                {overtime != null ? `+${formatClock(overtime)}` : formatClock(Math.max(0, rest.left))}
              </span>
            </>
          );
          // таймер — отдельной кнопкой, когда рядом вопрос или подсказка (кнопка в кнопке нельзя)
          const timerBtn = resting ? (
            <button
              onClick={() => { haptics.selection(); setRestSheet(true); }}
              aria-label={restLabel}
              style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, minHeight: 44, padding: 0, border: 0, background: 'none', color: 'var(--text)' }}
            >
              {clock}
            </button>
          ) : null;

          // Таймер отдыха — всегда на виду: вопрос о первом подходе и подсказка после подхода
          // встают В ТУ ЖЕ карточку, а не вместо неё (разбор Impeccable 05.10: через 125 с после
          // первого подхода таймера на экране не было — только вопрос)
          if (askFirst) {
            // о тяжести — один раз на упражнение и тремя словами (было: после каждого подхода 0…4+)
            return (
              <div role="group" aria-label="Как прошёл первый подход" style={{ ...infoBox, flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {timerBtn}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {/* рекорд не прячем серой подписью над вопросом: жёлтая таблетка с кубком — это
                        награда момента (разбор 12.10.2026: рекорд был мельче, чем «Отменить») */}
                    {fb && (fb.fb.kind === 'record' ? (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px 4px 6px', borderRadius: 999, background: 'var(--plate-yellow)', color: 'var(--yellow-ink)', fontSize: 14, fontWeight: 650, lineHeight: 1.25, marginBottom: 4, animation: 'badge-pop .6s var(--ease-quick)' }}>
                        <Icon name="trophy" size={15} strokeWidth={2.2} />
                        {fb.fb.title}
                      </div>
                    ) : (
                      <div style={{ fontSize: 13.5, color: 'var(--text-mute)', lineHeight: 1.3, marginBottom: 2 }}>{fb.fb.title}</div>
                    ))}
                    <div style={{ fontSize: 14, fontWeight: 650, lineHeight: 1.3 }}>Как первый подход?</div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {[
                    { label: 'Легко', rir: 3, hint: 'Мог бы ещё 3 и больше' },
                    { label: 'Как надо', rir: targetRir, hint: 'Запас как по плану' },
                    { label: 'Тяжело', rir: 0, hint: 'Больше ни одного' },
                  ].map((o) => (
                    <button
                      key={o.label}
                      onClick={() => answerFirst(o.rir)}
                      aria-label={`${o.label}: ${o.hint.toLowerCase()}`}
                      style={{ flex: 1, minWidth: 0, minHeight: 44, borderRadius: 999, border: 0, background: 'var(--surface-2)', color: 'var(--text)', fontSize: 14, fontWeight: 600 }}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          }
          if (fb) {
            // рекорд — жёлтой плашкой с хлопком прямо в момент подхода (как живой PR у Hevy;
            // жёлтый — «рекорды»): награда в момент усилия, а не потом в «Итоге»
            const pr = fb.fb.kind === 'record';
            return (
              <div style={pr ? { ...infoBox, background: 'var(--tint-yellow)', boxShadow: 'inset 0 0 0 2px var(--plate-yellow)', animation: 'badge-pop .6s var(--ease-quick)' } : infoBox}>
                {timerBtn ?? (
                  <span style={{ width: 34, height: 34, borderRadius: pr ? 999 : 11, flexShrink: 0, display: 'grid', placeItems: 'center', background: pr ? 'var(--plate-yellow)' : 'var(--surface-2)', color: pr ? 'var(--yellow-ink)' : FEEDBACK_LOOK[fb.fb.kind].color }}>
                    <Icon name={FEEDBACK_LOOK[fb.fb.kind].icon} size={18} strokeWidth={2.2} />
                  </span>
                )}
                <span role="status" aria-live="polite" onClick={dismissFb} style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 650, fontSize: 'var(--t-sm)', lineHeight: 1.3 }}>{fb.fb.title}</span>
                  {fb.fb.hint && <span style={{ display: 'block', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.35, marginTop: 1 }}>{fb.fb.hint}</span>}
                </span>
                {/* совет одним касанием — только когда он есть: «+2,5 кг» к лёгкому, «−5 %» к тяжёлому */}
                {fbAdjust && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      const st = useWorkout.getState();
                      const kg = fbAdjust.up ? st.heavierExercise(fb.exId) : st.lightenExercise(fb.exId, 0.95);
                      dismissFb();
                      if (kg != null) useApp.getState().toast(`Следующие подходы — ${fmt(kg)} кг`);
                    }}
                    aria-label={fbAdjust.up ? 'Следующие подходы тяжелее' : 'Следующие подходы на 5 % легче'}
                    style={{ flexShrink: 0, minHeight: 44, padding: '0 14px', borderRadius: 999, border: 0, background: 'var(--surface-2)', color: 'var(--text)', fontSize: 14, fontWeight: 650 }}
                  >
                    {fbAdjust.up ? `+${fbAdjust.step} кг` : '−5 %'}
                  </button>
                )}
              </div>
            );
          }
          // всё отмечено — новое состояние словами, а не только сменившаяся кнопка (разбор Codex
          // 09.10.2026); снять отметку — галочкой у подхода в таблице
          if (allDone) {
            const total = exs.reduce((n, e) => n + e.sets.length, 0);
            return (
              <div role="status" style={{ ...infoBox, gap: 12 }}>
                <span style={{ width: 34, height: 34, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--hero-green)', color: '#fff' }}>
                  <Icon name="check" size={18} strokeWidth={3} />
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 650, fontSize: 'var(--t-sm)', lineHeight: 1.3 }}>Все подходы записаны · {total} из {total}</span>
                  <span style={{ display: 'block', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.35, marginTop: 1 }}>
                    {who ? 'Ошиблись — снимите галочку у подхода' : 'Ошибся — сними галочку у подхода'}
                  </span>
                </span>
              </div>
            );
          }
          if (!resting) {
            // до рекорда — жёлтой строкой с кубком («рекорды»), пока не начат подход
            if (!recordHint) return null;
            return (
              <div role="status" style={{ ...infoBox, background: 'var(--tint-yellow)' }}>
                <span style={{ width: 34, height: 34, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--plate-yellow)', color: 'var(--yellow-ink)' }}>
                  <Icon name="trophy" size={18} strokeWidth={2.2} />
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 650, fontSize: 'var(--t-sm)', lineHeight: 1.3 }}>До рекорда — один подход</span>
                  <span style={{ display: 'block', fontSize: 'var(--t-xs)', color: 'var(--text-dim)', lineHeight: 1.35, marginTop: 1 }}>{recordHint}</span>
                </span>
              </div>
            );
          }
          // только отдых — вся строка одна кнопка: тап — прибавить, убавить или закончить отдых
          return (
            <button
              onClick={() => { haptics.selection(); setRestSheet(true); }}
              aria-label={restLabel}
              style={{ ...infoBox, width: '100%', border: 0, textAlign: 'left', color: 'var(--text)' }}
            >
              {clock}
              {/* «дальше 42,5×8» — без «отдых ·» (таймер и так про отдых) и в две строки:
                  на 320 px строка обрезалась на «дальше 4…» (разбор Impeccable 05.10) */}
              <span style={{ flex: 1, minWidth: 0, fontSize: 14.5, color: 'var(--text-mute)', lineHeight: 1.25, overflowWrap: 'break-word' }}>
                {overtime != null
                  ? <>пора{nextUp ? <> · <b style={{ color: 'var(--text)' }}>{nextUp}</b></> : null}</>
                  : breathHint ? 'дыши в такт шару слева'
                    : nextUp ? <>дальше <b style={{ color: 'var(--text)' }}>{nextUp}</b>{recordHint ? <> · <b style={{ color: 'var(--plate-yellow-text)' }}>{recordHint}</b></> : null}</> : 'отдых'}
              </span>
              <Icon name="chevron" size={16} style={{ color: 'var(--text-mute)', flexShrink: 0, transform: 'rotate(-90deg)' }} />
            </button>
          );
        })()}
        {allDone ? (
          // удержанием: «Подход 4 из 4 готов» под тем же пальцем становится «Завершить» —
          // двойное касание больше не завершает тренировку случайно
          <HoldButton onConfirm={onFinish} disabled={finishing} style={cta} hint={who ? 'Удерживайте кнопку' : 'Удерживай кнопку'}>
            <Icon name="check" size={20} strokeWidth={2.6} />
            {finishing ? 'Сохраняем…' : (
              <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', lineHeight: 1.1 }}>
                Завершить тренировку
                <small style={{ fontSize: 13.5, fontWeight: 600 }}>{who ? 'удерживайте' : 'удерживай'}</small>
              </span>
            )}
          </HoldButton>
        ) : cur ? (
          <button onClick={markDone} style={cta}>
            <Icon name="check" size={20} strokeWidth={2.6} />
            Подход {curIdx + 1} из {ex!.sets.length} готов
          </button>
        ) : nextOpen >= 0 ? (
          <button onClick={() => goTo(nextOpen)} style={cta}>
            {/* название целиком (было «Тяга верхнего» — два первых слова); длинное — второй строкой */}
            <span style={{ overflowWrap: 'break-word', minWidth: 0 }}>Дальше: {exs[nextOpen]!.name}</span>
            <Icon name="chevron" size={20} strokeWidth={2.4} style={{ flexShrink: 0 }} />
          </button>
        ) : (
          <button onClick={onAdd} style={cta}>Добавить упражнение</button>
        )}
      </div>

      {/* действия упражнения — одной шторкой вместо четырёх таблеток */}
      <Sheet local open={exMenu && !!ex} onClose={() => setExMenu(false)} title={ex?.name ?? 'Упражнение'}>
        {ex && (
          <ActionGrid
            onDone={() => setExMenu(false)}
            groups={[{ items: [
              // техника и заметка к упражнению — уже на экране (анимация, «Как выполнять», значок
              // заметки): здесь только то, чего на экране нет (разбор 12.10.2026)
              { icon: 'refresh', label: 'Заменить', sub: 'другое упражнение, подходы сохранятся', tone: 'ink', onClick: () => onReplace(ex) },
              { icon: 'timer', label: 'Отдых', sub: `между подходами · ${restTxt(restSec)}`, tone: 'blue', onClick: () => setRestSheet(true) },
              { icon: 'note', label: setNote ? 'Изменить заметку подхода' : 'Заметка к подходу', sub: 'к этому подходу: «последний в раскачку»', tone: 'yellow', onClick: () => onComment(ex.id, noteTarget?.id ?? null), wide: true },
              { icon: 'video', label: 'Техника целиком', sub: 'видео тренера, мышцы и прошлые подходы', tone: 'red', onClick: () => onTech(ex), wide: true },
            ] }]}
          />
        )}
      </Sheet>

      {/* отдых: идущий — прибавить, убавить, закончить; и между подходами этого упражнения */}
      <Sheet local open={restSheet} onClose={() => setRestSheet(false)} title="Отдых между подходами">
        {overtime != null && !rest.active && (
          <button onClick={() => { haptics.selection(); dismissRestDone(); setRestSheet(false); }} style={{ ...restBtn, width: '100%', marginBottom: 14 }}>
            Убрать таймер
          </button>
        )}
        {rest.active && (
          <>
            <div style={sheetLabel}>Сейчас · <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatClock(Math.max(0, rest.left))}</span></div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginBottom: 16 }}>
              <button onClick={() => { haptics.selection(); addRest(-15); }} style={restBtn}>−15 с</button>
              <button onClick={() => { haptics.selection(); addRest(30); }} style={restBtn}>+30 с</button>
              <button onClick={() => { haptics.selection(); skipRest(); setRestSheet(false); }} style={{ ...restBtn, fontWeight: 650 }}>Закончить</button>
            </div>
            <div style={sheetLabel}>Для этого упражнения</div>
          </>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
          {(REST_PRESETS.includes(restSec) ? REST_PRESETS : [...REST_PRESETS, restSec].sort((a, b) => a - b)).map((sec) => (
            <button
              key={sec}
              onClick={() => { if (ex) setExerciseRest(ex.id, sec); setRestSheet(false); }}
              aria-pressed={restSec === sec}
              style={{
                // выбранное значение — чип, красным блина (DESIGN.md: Chips)
                height: 52, borderRadius: 999, border: 0, fontSize: 16, fontWeight: 600,
                background: restSec === sec ? 'var(--volt)' : 'var(--surface-2)', color: restSec === sec ? 'var(--volt-ink)' : 'var(--text)',
              }}
            >
              {restTxt(sec)}
            </button>
          ))}
        </div>
        <p style={{ margin: '12px 2px 0', fontSize: 14.5, color: 'var(--text-mute)', lineHeight: 1.45 }}>
          Тяжёлой базе — 2–4 минуты, изоляции — минута-полторы. Таймер запускается сам после каждого подхода.
        </p>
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
function SetRow({ rowRef, index, set, current, timed, onWeight, onReps, onStepWeight, onStepReps, onToggle }: {
  rowRef?: React.MutableRefObject<HTMLDivElement | null>;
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
    <div ref={rowRef ? (el) => { rowRef.current = el; } : undefined} style={{
      borderRadius: 16,
      // прокрутка к подходу учитывает липкую шапку и нижнюю полосу
      scrollMarginTop: 170, scrollMarginBottom: 'calc(var(--bottom-stack, 120px) + 12px)',
      background: current ? 'var(--surface)' : 'transparent',
      boxShadow: current ? 'inset 0 0 0 1.5px var(--line)' : undefined,
    }}>
    <div style={{ display: 'grid', gridTemplateColumns: TABLE_COLS, alignItems: 'center', gap: 8, padding: '6px 2px' }}>
      <span style={{
        width: 32, height: 32, marginLeft: 4, borderRadius: 10, display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 600,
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
          // отметка подхода — главный жест тренировки: 44 px (было 40), колонка 52 px вмещает
          justifySelf: 'center', width: 44, height: 44, borderRadius: 999, border: 0, display: 'grid', placeItems: 'center',
          // сделано — зелёным блином с белой галочкой (Plate Meaning, как отмеченная привычка)
          background: set.done ? 'var(--plate-green)' : 'var(--surface-2)', color: set.done ? '#fff' : 'var(--text-mute)',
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
            // 44 px (было 36): ± веса и повторов — самые частые нажатия в зале, мокрым пальцем
            flex: 1, minWidth: 0, height: 44, borderRadius: 12, border: 0, padding: 0,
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
        flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', gap: 7, height: 44, padding: '0 16px', borderRadius: 999, border: 0,
        background: active ? 'var(--text)' : 'var(--surface)', color: active ? 'var(--bg)' : 'var(--text)', fontSize: 14, fontWeight: 600,
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      <Icon name={icon} size={16} />
      {label}
    </button>
  );
}

const TABLE_COLS = '56px minmax(0, 1fr) minmax(0, 1fr) 52px';
const cell = (done: boolean): React.CSSProperties => ({
  width: '100%', minWidth: 0, height: 44, borderRadius: 12, border: 0, textAlign: 'center',
  background: 'var(--surface-2)', color: done ? 'var(--text-mute)' : 'var(--text)',
  font: 'inherit', fontSize: 17, fontWeight: 600, fontVariantNumeric: 'tabular-nums', padding: 0,
});
/** Видимая таблетка 34 px лункой внутри цели 44 px — второстепенное действие шапки. */
const finishPill: React.CSSProperties = {
  minHeight: 44, flexShrink: 0, padding: 0, border: 0, background: 'transparent', display: 'grid', placeItems: 'center',
  color: 'var(--text)', fontSize: 14, fontWeight: 650,
};
const iconBtn: React.CSSProperties = { width: 44, height: 44, flexShrink: 0, border: 0, background: 'transparent', borderRadius: 12, display: 'grid', placeItems: 'center', color: 'var(--text)' };
const card: React.CSSProperties = { background: 'var(--surface)', borderRadius: 22, padding: 16, boxShadow: 'var(--card-shadow)' };
const linkBtn: React.CSSProperties = { border: 0, background: 'transparent', color: 'var(--c-blue)', fontWeight: 600, padding: 0 };
const cta: React.CSSProperties = { width: '100%', minHeight: 58, padding: '6px 18px', lineHeight: 1.2, textAlign: 'center', borderRadius: 999, border: 0, background: 'var(--volt)', color: 'var(--volt-ink)', fontSize: 17, fontWeight: 650, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 };
// то, что важно сейчас, — строкой над главной кнопкой: белая карточка, без отдельного слоя
const infoBox: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', marginBottom: 8, borderRadius: 18, background: 'var(--surface)', boxShadow: 'var(--card-shadow)', animation: 'gym-in .25s var(--ease-out)' };
const sheetLabel: React.CSSProperties = { fontSize: 14, fontWeight: 600, color: 'var(--text-mute)', margin: '0 2px 8px' };
const restBtn: React.CSSProperties = { height: 52, borderRadius: 999, border: 0, background: 'var(--surface-2)', color: 'var(--text)', fontSize: 16, fontWeight: 600 };

/** «3-1-1-0» → «опускай медленно, на счёт 3, внизу задержись на 1 с»: темп словами действия. */
function tempoWords(tempo: string | null | undefined): string | null {
  if (!tempo) return null;
  const [ecc, pause, con, top] = tempo.split('-');
  const secs = (v: string | undefined) => (v && /^\d+$/.test(v) && v !== '0' ? Number(v) : 0);
  const parts = [
    secs(ecc) > 1 ? `опускай медленно, на счёт ${secs(ecc)}` : null,
    secs(pause) ? `внизу задержись на ${secs(pause)} с` : null,
    con === 'X' || con === 'x' ? 'поднимай мощно' : secs(con) > 1 ? `поднимай на счёт ${secs(con)}` : null,
    secs(top) ? `наверху задержись на ${secs(top)} с` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

/** Запас повторов словами действия: «закончи, когда сможешь ещё 2 раза» вместо «запас 2»
 *  (разбор Impeccable 05.10: «запас 3» на первом подходе новичка не расшифровывался). */
function rirPlain(rpe: number | null): string | null {
  if (rpe == null) return null;
  const rir = Math.max(0, Math.round(10 - rpe));
  return rir === 0 ? 'последний повтор — на пределе, но чисто' : `закончи, когда сможешь ещё ${pluralRu(rir, 'раз', 'раза', 'раз')}`;
}
