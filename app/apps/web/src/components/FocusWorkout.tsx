import type React from 'react';
import { perHandLabel, perHandWeight } from '../lib/perHand.js';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { WorkoutExercise, WorkoutSet } from '@fit/shared';
import { isTimedExercise, fmtSeconds } from '@fit/shared';
import { formatClock, platesFor, nearestAchievable, recommendLoad, loadAdviceVisible, warmupLadder, pluralRu, loadStep, loadStepLabel, e1rmFromSet } from '@fit/domain';
import { useRecordHint } from './RecordHint.js';
import { MUSCLE_GROUPS } from '@fit/shared/data';
import { useWorkout, isWarmupSet } from '../store/workout.js';
import { burstAtPointer } from '../lib/fx.js';
import { useApp, useIsSelf } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { backButton, haptics } from '../platform/telegram.js';
import { playSound } from '../lib/sound.js';
import { prefersReducedMotion } from '../lib/motion.js';
import { useBottomStack } from '../lib/bottomStack.js';
import { Icon, type IconName } from './Icon.js';
import { gymHint } from '../lib/gymHint.js';
import { Sheet, ListCard, ListRow, Switch, pressHandlers } from './ui.js';
import { TechniqueThumb } from './TechniqueThumb.js';
import { xdbGifUrl, XRAY_GROUND } from '../lib/exerciseArt.js';
import { DayAdjustBanner } from './DayAdjustBanner.js';
import { useSetFeedback, applyRirAnswer, FEEDBACK_LOOK } from './SetFeedbackToast.js';
import { ExerciseNotesButton, TechniqueInline, ExerciseDoneProgress } from './WorkoutExtras.js';
import { LoadedBar, PlateTray, isBarbellExercise } from './LoadedBar.js';
import { Odometer } from './Odometer.js';
import { TimeBoxBanner } from './TimeBoxSheet.js';
import { ActionGrid } from './ActionGrid.js';

/**
 * Тренировка лентой (облик «Монохром», владелец 02.11.2026, референс — Onlyfits): все упражнения
 * подряд одной лентой, у каждого — карточка с таблицей «Сет · кг · Повт.», сделанный подход
 * зеленеет целиком. Отмечают галочкой в строке подхода; у текущего подхода под полями — «−/+».
 * Внизу постоянно одна полоса: идёт отдых — таймер с «+15», «−15» и «Выкл», нет отдыха —
 * время тренировки и «Завершить». Над полосой — то, что важно сейчас: вопрос о первом подходе,
 * подсказка после подхода или рекорд.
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
  /** убрать упражнение из тренировки (с вопросом — он живёт на экране тренировки) */
  onRemove: (ex: WorkoutExercise) => void;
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

// зачёт — рабочие подходы; разминка (setType 'warmup') в счёт «N из M» и рекордов не идёт
const isWarm = isWarmupSet;
const byOrder = (a: WorkoutExercise, b: WorkoutExercise) => a.orderIndex - b.orderIndex;
const fmt = (n: number) => String(n).replace('.', ',');
const muscleName = (slug: string) => MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
const restTxt = (s: number) => (s % 60 === 0 ? `${s / 60} мин` : s > 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} с`);
// четыре частых значения, а не шесть (разбор Impeccable 05.10: 9 кнопок в шторке отдыха);
// своё значение упражнения из программы (2:30, 4:00) добавляется к ним само
const REST_PRESETS = [60, 90, 120, 180];
const REST_DEFAULT = 120;

function isBarbell(ex: WorkoutExercise): boolean {
  return isBarbellExercise(ex.name, ex.exerciseId);
}

export function FocusWorkout({ title, onExit, onMenu, onList, onAdd, onFinish, finishing, onTech, onReplace, onRemove, onComment, onWorkoutComment, onGymMode, gymLabel, onGyms, who }: Props) {
  const workout = useWorkout((s) => s.workout);
  // занимается сам — тренера нет: комментарий «для себя», а не «тренер увидит»
  const isSelf = useIsSelf();
  // нижняя полоса (главная кнопка и строка над ней) — на её высоту отступает содержимое
  // (lib/bottomStack): строка текущего подхода не прячется под ней
  const ctaRef = useRef<HTMLDivElement>(null);
  useBottomStack(ctaRef);
  const toggleSetDone = useWorkout((s) => s.toggleSetDone);
  const setSetWeight = useWorkout((s) => s.setSetWeight);
  const stepSetWeight = useWorkout((s) => s.stepSetWeight);
  const addSet = useWorkout((s) => s.addSet);
  const setExerciseRest = useWorkout((s) => s.setExerciseRest);
  const lightDay = useWorkout((s) => s.lightDay);
  const undoLightDay = useWorkout((s) => s.undoLightDay);
  const removeSet = useWorkout((s) => s.removeSet);
  const prependWarmup = useWorkout((s) => s.prependWarmup);
  const startRest = useWorkout((s) => s.startRest);
  const restNotifyEnabled = useWorkout((s) => s.restNotifyEnabled);
  const toggleRestNotify = useWorkout((s) => s.toggleRestNotify);

  const exs = useMemo(() => [...(workout?.exercises ?? [])].sort(byOrder), [workout?.exercises]);
  const anyDone = exs.some((e) => e.sets.some((st) => st.done && !isWarm(st)));
  // активное упражнение — где отметили подход последним, пока в нём есть несделанные; потом — первое несделанное.
  // Живёт в сторе: после перезагрузки экран возвращается туда же (разбор 03.11.2026, №11)
  const activeId = useWorkout((s) => s.focusActiveId);
  const setActiveId = useWorkout((s) => s.setFocusActive);
  const [exMenuFor, setExMenuFor] = useState<string | null>(null);
  const [howFor, setHowFor] = useState<string | null>(null);
  const [restFor, setRestFor] = useState<string | null>(null);
  const [restSheet, setRestSheet] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const [trayUsed, setTrayUsed] = useState(() => { try { return localStorage.getItem('fit.hint.plateTray') === '1'; } catch { return false; } });
  const moveExercise = useWorkout((s) => s.moveExercise);
  const toggleSupersetWithPrev = useWorkout((s) => s.toggleSupersetWithPrev);
  // о тяжести спрашиваем один раз на упражнение — после первого подхода; ответ переживает перезагрузку
  const askedFirst = useWorkout((s) => s.askedFirst);
  const markAskedFirst = useWorkout((s) => s.markAskedFirst);
  // где человек правил вес и повторы или нажал «Поставить»: совет «лучше 42,5» там больше не
  // показываем (№1). Живёт в черновике — после перезагрузки совет не всплывает снова
  const adviceOff = useWorkout((s) => s.adviceOff);
  const touch = useWorkout((s) => s.markAdviceOff);
  // разминка показывается или нет — решается один раз, когда упражнение впервые на виду: иначе набор
  // «60» в поле веса вставлял блок и двигал поле на 69 px (№1). Решение и план в заголовке — тоже
  // в черновике: после «Поставить 62,5» и перезагрузки разминка не появляется, «4 × 8» не становится «4 × 10»
  const warmShown = useWorkout((s) => s.warmShown);
  const decideWarm = useWorkout((s) => s.decideWarm);
  const planReps = useWorkout((s) => s.planReps);
  const rememberPlan = useWorkout((s) => s.rememberPlan);
  // у сета без plannedReps план — число повторов, каким оно было, когда упражнение впервые легло на экран
  const planOf = (e: WorkoutExercise) => planReps[e.id] ?? Math.max(0, ...e.sets.filter((st) => !isWarm(st)).map((st) => st.plannedReps ?? st.reps));
  // первый подход, который ещё предстоит: разминка идёт первой, но пропущенная после начала работы не держит упражнение
  const openIdx = (e: WorkoutExercise) => {
    const workStarted = e.sets.some((st) => st.done && !isWarm(st));
    return e.sets.findIndex((st) => !st.done && !(workStarted && isWarm(st)));
  };
  // подсказка после подхода — в нижней полосе, не отдельным тостом
  const { shown: fbAny, dismiss: dismissFb } = useSetFeedback({ quiet: true });
  const hasOpen = (e: WorkoutExercise) => openIdx(e) >= 0;
  const ex = exs.find((e) => e.id === activeId && hasOpen(e)) ?? exs.find(hasOpen) ?? exs[exs.length - 1];
  const idx = ex ? exs.indexOf(ex) : 0;
  const exMenuEx = exs.find((e) => e.id === exMenuFor) ?? null;
  const restEx = exs.find((e) => e.id === restFor) ?? ex;
  // в ленте видно всё сразу — подсказка показывается, с какого бы упражнения ни пришла
  const fb = fbAny;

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

  const allSets = exs.flatMap((e) => e.sets.filter((st) => !isWarm(st)));
  const done = allSets.filter((s) => s.done).length;
  const allDone = allSets.length > 0 && done === allSets.length;
  const curIdx = ex ? openIdx(ex) : -1;
  const cur = ex && curIdx >= 0 ? ex.sets[curIdx] : undefined;
  // «до рекорда»: сколько повторов с этим весом дадут новый максимум на раз
  const recordHint = useRecordHint(workout?.clientId ?? '', ex, cur);

  // добавили упражнение — лента едет к его карточке, и оно становится активным (№4): раньше
  // карточка оставалась за экраном, а видно было только уведомление «добавлено»
  const prevCount = useRef<number | null>(null);
  // «Вернуть» после «Мало времени» — не добавление: человек остаётся на своём упражнении и на том
  // же месте ленты, даже если вернувшиеся карточки встали выше (на iOS браузер сам не удержит)
  const timeBox = useWorkout((s) => s.timeBox);
  const prevBox = useRef(timeBox);
  const shownEx = useRef<string | null>(null);
  const shownTop = useRef<number | null>(null);
  const cardOf = (exId: string) => document.querySelector<HTMLElement>(`[data-ex="${exId}"]`);
  if (prevBox.current != null && timeBox == null && shownEx.current) {
    shownTop.current = cardOf(shownEx.current)?.getBoundingClientRect().top ?? null; // ещё старая разметка
  }
  useLayoutEffect(() => {
    const undone = prevBox.current != null && timeBox == null;
    prevBox.current = timeBox;
    if (!undone) {
      if (ex) shownEx.current = ex.id;
      return;
    }
    prevCount.current = exs.length;
    if (!shownEx.current) return;
    setActiveId(shownEx.current);
    const card = cardOf(shownEx.current);
    const scroller = card?.closest('[data-focus-scroll]');
    if (card && scroller && shownTop.current != null) scroller.scrollTop += card.getBoundingClientRect().top - shownTop.current;
    shownTop.current = null;
  }, [ex?.id, timeBox, exs.length]);
  useEffect(() => {
    const was = prevCount.current;
    prevCount.current = exs.length;
    if (was == null || exs.length <= was) return;
    const added = exs[exs.length - 1];
    if (!added) return;
    setActiveId(added.id);
    const t = window.setTimeout(() => {
      document.querySelector(`[data-ex="${added.id}"]`)?.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }, 260);
    return () => window.clearTimeout(t);
  }, [exs.length]);

  // после отметки следующий подход сам встаёт над нижней полосой — не надо листать мокрым пальцем
  const curRowRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!anyDone) return;
    // после того, как нижняя полоса выросла (вопрос о подходе) и --bottom-stack пересчитан
    const t = window.setTimeout(() => curRowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 120);
    return () => window.clearTimeout(t);
  }, [ex?.id, curIdx]);

  // сводка отметки: подход в любом упражнении ленты делает его активным
  function toggleSet(e: WorkoutExercise, st: WorkoutSet) {
    if (!st.id) return;
    // ноль повторов — не подход: сначала нужно ввести число (в поле, а не галочкой «вслепую»)
    if (!st.done && !(st.reps > 0)) {
      haptics.selection();
      setActiveId(e.id);
      useApp.getState().toast(isTimedExercise(e.name) ? 'Сначала впиши секунды' : 'Сначала впиши повторы');
      return;
    }
    haptics.impact('medium');
    if (!st.done && !isWarm(st)) burstAtPointer({ count: 18, spread: 80 });
    // сняли отметку — плашка «рекорд» / «лучше прошлого» вместе с ней уходит (таймер гасит стор)
    if (st.done) dismissFb();
    setActiveId(e.id);
    toggleSetDone(e.id, st.id);
    // суперсет: после подхода в первом упражнении сразу прыгаем на пару (без отдыха),
    // после подхода в последнем — возвращаем фокус на первое для следующего круга
    if (!st.done && !isWarm(st) && e.supersetGroup != null) {
      const group = exs.filter((x) => x.supersetGroup === e.supersetGroup);
      const myPos = group.findIndex((x) => x.id === e.id);
      const nextPartner = group.slice(myPos + 1).find((x) => x.sets.some((s) => !s.done && !isWarm(s)));
      if (nextPartner) {
        setActiveId(nextPartner.id);
      } else {
        const firstPartner = group.find((x) => x.id !== e.id && x.sets.some((s) => !s.done && !isWarm(s)));
        if (firstPartner) setActiveId(firstPartner.id);
      }
    }
  }

  const workSets = ex ? ex.sets.filter((st) => !isWarm(st)) : [];
  const curWork = workSets.find((st) => !st.done);
  const doneOfEx = workSets.filter((s) => s.done).length;
  const plannedReps = curWork?.reps ?? workSets[workSets.length - 1]?.reps ?? 0;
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
  const weight = curWork?.weight ?? workSets[0]?.weight ?? 0;
  const bar = ex ? isBarbell(ex) : false;
  const plates = bar && weight > 20 ? platesFor(weight, 20) : null;
  // вес не собрать из блинов — говорим ближайший, а не молча рисуем меньший (разбор 03.11.2026)
  const nearestKg = plates?.approximate ? (() => { const n = nearestAchievable(weight, 20); return Math.abs(n.up - weight) < Math.abs(weight - n.down) ? n.up : n.down; })() : null;
  // лоток блинов: вес штанги набирают как в зале — парой блинов; касание грифа снимает внешнюю пару
  const trayOn = !!ex && bar && !!curWork?.id && !timed;
  function hangPlate(kg: number) {
    if (!ex || !curWork?.id) return;
    const base = Math.max(20, nearestKg ?? weight);
    const next = Math.round((base + kg * 2) * 100) / 100;
    // на втулку больше 10 блинов не влезает, и дальше 500 кг — уже не вес, а промах пальцем
    const onSleeve = next > 20 ? platesFor(next, 20).perSide.length : 0;
    if (next > 500 || onSleeve > 10) {
      haptics.impact('rigid');
      useApp.getState().toast('Больше на гриф не повесить — поправь вес числом');
      return;
    }
    haptics.impact('light');
    playSound('plate');
    touch(ex.id);
    setSetWeight(ex.id, curWork.id, next);
    try { localStorage.setItem('fit.hint.plateTray', '1'); } catch { /* без хранилища подсказка просто останется */ }
    setTrayUsed(true);
  }
  function takeOuterPlate() {
    if (!ex || !curWork?.id) return;
    const base = nearestKg ?? weight;
    const side = base > 20 ? platesFor(base, 20).perSide : [];
    const outer = side[side.length - 1];
    // пустой гриф: снимать нечего — палец чувствует упор, а не тишину
    if (!outer) { haptics.impact('rigid'); return; }
    haptics.impact('light');
    playSound('plate');
    touch(ex.id);
    setSetWeight(ex.id, curWork.id, Math.max(20, Math.round((base - outer * 2) * 100) / 100));
  }
  // до 60 кг лесенка выходит бессмысленной (22,5×3 к рабочим 40) — там хватает пустого грифа
  const warmNow = !!ex && bar && doneOfEx === 0 && !ex.sets.some(isWarm) && weight >= 60;
  const warmOn = ex ? (warmShown[ex.id] ?? warmNow) : false;
  // записываем в эффекте, а не в рендере (set в zustand во время рендера); до записи — то же значение на лету
  useLayoutEffect(() => {
    if (ex && !(ex.id in warmShown)) decideWarm(ex.id, warmNow);
  }, [ex?.id, warmShown, warmNow]);
  useLayoutEffect(() => {
    for (const e of exs) if (!(e.id in planReps)) rememberPlan(e.id, planOf(e));
  }, [exs, planReps]);
  const warm = ex && warmOn && doneOfEx === 0 && !ex.sets.some(isWarm) ? warmupLadder(weight, 20) : [];
  const restSec = restEx?.restSeconds ?? REST_DEFAULT;
  // комментарий упражнения и заметка текущего подхода — под названием
  const setNote = cur?.note ?? null;
  const noteTarget = cur ?? ex?.sets[ex.sets.length - 1];

  // вес на сегодня: по прошлому разу, двойная прогрессия — как «умная прогрессия» у Symmetry
  // подсказка веса — не для планки: там растут секунды, а не килограммы
  // и не для отжиманий своим весом: прошлый раз без веса — считать не от чего (вышло бы «0 кг»)
  const rec = ex?.prev && ex.prev.weight > 0 && !timed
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
  // разгрузка: вес ниже прошлого раза специально, совет «прибавь» её бы сломал
  const { data: programOfDay } = useQuery({
    queryKey: ['program', workout?.clientId], queryFn: () => api.getProgram(workout!.clientId),
    enabled: !!workout?.clientId && workout.programWeek != null,
  });
  const deloadWeek = workout?.programWeek != null && programOfDay?.weeks.find((w) => w.week === workout.programWeek)?.phase === 'deload';

  function applySuggestion() {
    if (!ex || recWeight == null) return;
    haptics.success();
    for (const s of ex.sets) if (!s.done && s.id && !isWarm(s)) setSetWeight(ex.id, s.id, recWeight);
    // решение принято: совет не всплывёт, даже если потом поправить вес
    touch(ex.id);
  }
  // вес на сегодня — строкой до первого подхода, только если он другой и не дальше 25 % от
  // поставленного: иначе это, скорее всего, другой снаряд (гантель против пары), а не прогрессия
  // веса на сегодня уже снижены (восстановление, самочувствие, «лёгкий день») — подсказку по
  // прошлому разу не показываем: она этого не знает, и выходило «легче — не восстановился»,
  // а ниже «Сегодня — 35 кг» при 32 в подходах (владелец 09.10.2026)
  const dayLighter = !!workout?.loadAdjust?.applied || lightDay;
  // правил вес или повторы сам — совет молчит: карточка выпрыгивала под палец и сбивала второе «+» (№1)
  // условие целиком — domain/load-advice.ts (с тестами)
  const showRec = !!ex && !!curWork && loadAdviceVisible({
    recWeight, curWeight: curWork.weight, prevReps: ex.prev?.reps ?? null, plannedReps, doneOfEx,
    dismissed: adviceOff.includes(ex.id), dayLighter: !!dayLighter, deload: !!deloadWeek,
  });

  // совет после подхода («вес лёгкий» / «тяжеловат») — кнопкой, если впереди есть подход с весом
  const fbEx = fb ? exs.find((e) => e.id === fb.exId) : undefined;
  const fbNext = fbEx?.sets.find((s) => !s.done && s.weight > 0);
  const fbAdjust = fb?.fb.adjust && fbNext ? { up: fb.fb.adjust === 'up', step: String(loadStep(fbNext.weight, perHandWeight(fbEx!.name))).replace('.', ',') } : null;

  // «Как первый подход?» — один раз на упражнение, когда впереди есть подход с весом
  const firstDone = workSets.find((s) => s.done);
  const askFirst = !!ex && !timed && doneOfEx === 1 && !!firstDone?.id && firstDone.weight > 0
    && !askedFirst.includes(ex.id) && workSets.some((s) => !s.done && s.weight > 0);
  const targetRir = ex?.targetRpe != null ? Math.max(0, Math.round(10 - ex.targetRpe)) : 2;
  function answerFirst(rir: number) {
    if (!ex || !firstDone?.id) return;
    haptics.selection();
    markAskedFirst(ex.id);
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
      {/* шапка: полупрозрачное матовое стекло + выход, название, добавить, порядок, меню и 3px полоса прогресса */}
      <div style={{
        position: 'sticky', top: 0, zIndex: 5,
        background: 'color-mix(in srgb, var(--bg) 86%, transparent)',
        WebkitBackdropFilter: 'blur(18px) saturate(160%)',
        backdropFilter: 'blur(18px) saturate(160%)',
        paddingTop: 'env(safe-area-inset-top, 0px)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '6px 4px' }}>
          {/* пока ни одного подхода — крестик «закрыть»: открыл случайно — одно касание, и ты на главной */}
          <button onClick={onExit} aria-label={anyDone ? 'Выйти из тренировки' : 'Закрыть тренировку'} style={iconBtn}>
            {anyDone
              ? <Icon name="chevron" size={22} strokeWidth={2} style={{ transform: 'rotate(180deg)' }} />
              : <Icon name="close" size={22} strokeWidth={2} />}
          </button>
          <div style={{ flex: 1, minWidth: 0, lineHeight: 1.15 }}>
            <b className="display" style={{ display: 'block', fontSize: 18, fontWeight: 650, overflowWrap: 'anywhere' }}>
              {title.split(' · ')[0]}
            </b>
            {who && <span style={{ display: 'block', fontSize: 14, fontWeight: 600, color: 'var(--text-mute)', marginTop: 1 }}>{who}</span>}
          </div>
          <button onClick={onAdd} aria-label="Добавить упражнение" style={iconBtn}>
            <Icon name="plus" size={22} strokeWidth={2} />
          </button>
          {exs.length > 1 && (
            <button onClick={() => { haptics.selection(); setOrderOpen(true); }} aria-label="Изменить порядок упражнений" style={iconBtn}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M8 20V5M8 5 4 9M8 5l4 4M16 4v15M16 19l-4-4M16 19l4-4" />
              </svg>
            </button>
          )}
          <button onClick={onMenu} aria-label="Действия с тренировкой" title="Лёгкий день, комментарий, зал, завершить, выйти" style={iconBtn}>
            <Icon name="more" size={22} />
          </button>
        </div>
        <div style={{ height: 3, background: 'var(--line)', margin: '0 16px 6px', borderRadius: 2, overflow: 'hidden' }}>
          <i style={{ display: 'block', height: '100%', background: 'var(--plate-green)', transformOrigin: 'left', transform: `scaleX(${allSets.length ? done / allSets.length : 0})`, transition: 'transform .6s var(--ease-out)' }} />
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 14, background: 'var(--surface)', boxShadow: 'var(--card-shadow)' }}>
            <Icon name="moon" size={17} style={{ color: 'var(--text-dim)', flexShrink: 0 }} />
            <span style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600, lineHeight: 1.3 }}>Лёгкий день: веса −10 %</span>
            <button onClick={undoLightDay} style={{ flexShrink: 0, minHeight: 44, padding: '0 14px', borderRadius: 999, border: 0, background: 'var(--surface-2)', color: 'var(--text)', fontSize: 14, fontWeight: 600 }}>Как в плане</button>
          </div>
        </div>
      )}

      <TimeBoxBanner style={{ margin: '4px 16px 8px' }} />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '4px 10px 0' }}>
        {exs.map((e) => {
          const active = e === ex;
          const isTimed = isTimedExercise(e.name);
          const eWork = e.sets.filter((st) => !isWarm(st));
          const eDone = eWork.filter((st) => st.done).length;
          // план в заголовке — наибольшее плановое число повторов: правка повторов в первом подходе
          // не переписывает «4 × 8» в «4 × 9» (разбор 03.11.2026, №15)
          const planned = Math.max(planOf(e), ...eWork.map((st) => st.plannedReps ?? 0));
          const warmN = e.sets.length - eWork.length;
          const how = isTimed ? '' : [rirPlain(e.targetRpe ?? null), tempoWords(e.tempo)].filter(Boolean).join(' · ');
          return (
            <article
              key={e.id}
              data-ex={e.id}
              // касание по карточке другого упражнения делает его активным: так и пытались
              // перейти к нему (журнал 04–09.11.2026: 15 касаний впустую у 4 человек)
              data-activate={active ? undefined : ''}
              onClick={active ? undefined : (ev) => {
                if ((ev.target as Element).closest('button, a, input, label, textarea, select')) return;
                haptics.selection();
                setActiveId(e.id);
              }}
              style={{ ...card, padding: '12px 12px 6px', cursor: active ? undefined : 'pointer' }}
            >
              {/* упражнение: техника миниатюрой, название, план; «⋯» — заменить, отдых, заметка */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button
                  onClick={() => onTech(e)}
                  aria-label={`Техника: ${e.name}`}
                  style={{
                    position: 'relative', flexShrink: 0, width: 48, height: 48, padding: 0, border: 0, borderRadius: 999, overflow: 'hidden', display: 'grid', placeItems: 'center',
                    background: xdbGifUrl(e.mediaId, e.exerciseId) ? XRAY_GROUND : 'var(--surface-2)',
                  }}
                >
                  <TechniqueThumb mediaId={e.mediaId} exerciseId={e.exerciseId} size={48} radius={0} bordered={false} animate={active} icon="dumbbell" />
                </button>
                {/* название ведёт в технику, как и картинка: сюда нажимали чаще всего впустую (логи, 45 раз за неделю) */}
                <button
                  type="button"
                  onClick={() => onTech(e)}
                  style={{ flex: 1, minWidth: 0, minHeight: 44, padding: 0, border: 0, background: 'none', color: 'inherit', font: 'inherit', textAlign: 'left' }}
                >
                  <span className="display" style={{ display: 'block', fontSize: 16, fontWeight: 650, lineHeight: 1.2, overflowWrap: 'anywhere' }}>
                    {e.supersetGroup ? 'Суперсет · ' : ''}{e.name}
                  </span>
                  <span style={{ display: 'block', margin: '2px 0 0', fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.3 }}>
                    {eWork.length} × {isTimed ? fmtSeconds(planned) : planned}
                    {e.prev && <> · в прошлый раз {isTimed ? fmtSeconds(e.prev.reps) : e.prev.weight > 0 ? `${fmt(e.prev.weight)}×${e.prev.reps}` : `${e.prev.reps} повт.`}</>}
                    {/* гантели — вес одной: так считает генератор, так пишем и мы (без этого пара против одной давала ложный рекорд) */}
                    {!isTimed && perHandLabel(e.name) ? ` · ${perHandLabel(e.name)}` : ''}
                  </span>
                </button>
                {/* заметки — значком с числом, шторка по касанию */}
                {workout && (
                  <ExerciseNotesButton
                    clientId={workout.clientId}
                    workoutId={workout.id}
                    exerciseIds={exs.map((x) => x.exerciseId)}
                    ex={e}
                    onAdd={() => onComment(e.id, null)}
                    forCoach={!!who}
                  />
                )}
                <button onClick={() => setExMenuFor(e.id)} aria-label={`${e.name}: заменить, отдых, убрать, заметка к подходу`} style={{ ...iconBtn, marginRight: -6 }}>
                  <Icon name="more" size={20} />
                </button>
              </div>

              {/* план из программы: запас и темп — словами; мышцы и зал — только у активного */}
              {active && how && <p style={{ margin: '8px 2px 0', fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.4 }}>{how}</p>}
              {active && deloadWeek && <p style={{ margin: '4px 2px 0', fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.4 }}>Лёгкая неделя: вес ниже обычного специально.</p>}
              {gymHint(e) && (
                <div className={e.gym?.newHere ? 'gym-hint new' : 'gym-hint'}><Icon name="pin" size={15} style={{ flexShrink: 0, marginTop: 2 }} /><span>{gymHint(e)}</span></div>
              )}
              {active && setNote && (
                <button
                  type="button"
                  onClick={() => onComment(e.id, noteTarget?.id ?? null)}
                  aria-label="Изменить комментарий"
                  style={{ display: 'flex', gap: 6, margin: '8px 2px 0', padding: 0, border: 0, background: 'none', textAlign: 'left', color: 'var(--text-dim)', fontSize: 14, lineHeight: 1.4, overflowWrap: 'anywhere' }}
                >
                  <Icon name="chat" size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>подход: {setNote}</span>
                </button>
              )}

              {/* разминка и блины — у активного упражнения */}
              {active && (trayOn || plates?.perSide.length || warm.length > 0 || nearestKg != null) ? (
                <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 14, background: 'var(--surface-2)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {warm.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontSize: 14, fontWeight: 600, marginRight: 2 }}>Разминка</span>
                      {warm.map((w, wi) => (
                        <span key={wi} style={{ background: 'var(--surface)', borderRadius: 999, padding: '4px 10px', fontSize: 14, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                          {fmt(w.weightKg)}×{w.reps}
                        </span>
                      ))}
                      {/* разминку можно отметить подходами — не держать в голове (разбор 03.11.2026) */}
                      <button
                        type="button"
                        onClick={() => { haptics.selection(); prependWarmup(e.id, warm.map((w) => ({ weight: w.weightKg, reps: w.reps }))); }}
                        style={{ minHeight: 44, padding: '0 14px', borderRadius: 999, border: 0, background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontWeight: 650 }}
                      >
                        Добавить подходами
                      </button>
                    </div>
                  )}
                  {trayOn ? (
                    <>
                      <LoadedBar weightKg={nearestKg ?? Math.max(20, weight)} caption={nearestKg == null} onRemoveOuter={takeOuterPlate} />
                      <PlateTray onAdd={hangPlate} />
                      {/* подсказка — пока человек ни разу не повесил блин: дальше она шум */}
                      {!trayUsed && <div className="plate-tray-hint">Касание блина — повесить пару, по грифу — снять внешнюю</div>}
                      <span className="sr-only" aria-live="polite">На штанге {fmt(Math.max(20, nearestKg ?? weight))} кг</span>
                    </>
                  ) : plates && (plates.perSide.length > 0 || nearestKg != null) && <LoadedBar weightKg={nearestKg ?? weight} caption={nearestKg == null} />}
                  {nearestKg != null && (
                    <div className="loaded-bar-cap">
                      {fmt(weight)} из блинов не собрать — ближайшее <b>{fmt(nearestKg)}</b>
                      {nearestKg > 20 ? <> ({platesFor(nearestKg, 20).perSide.map(fmt).join(' + ')} на сторону · гриф 20)</> : null}
                    </div>
                  )}
                </div>
              ) : null}

              {/* упражнение на время: «Засечь время» — его главное действие */}
              {active && timed && cur && (
                <div style={{ display: 'flex', gap: 8, margin: '10px 0 0' }}>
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
              {active && showRec && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 10, padding: '10px 10px 10px 14px', borderRadius: 14, background: 'var(--surface-2)' }}>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 14, lineHeight: 1.4, color: 'var(--text-dim)' }}>
                    {/* оба числа рядом: подсказка «62,5» над таблицей с «52,5» сбивала (владелец 03.11.2026) */}
                    <b style={{ color: 'var(--text)' }}>{recWeight! > cur!.weight ? 'Можно' : 'Лучше'} {fmt(recWeight!)} кг, а не {fmt(cur!.weight)}.</b> {recWhy}
                  </span>
                  <button onClick={applySuggestion} style={{ flexShrink: 0, minHeight: 44, padding: '0 16px', borderRadius: 999, border: 0, background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontWeight: 650 }}>
                    Поставить {fmt(recWeight!)}
                  </button>
                </div>
              )}

              {/* таблица подходов */}
              <div style={{ display: 'grid', gridTemplateColumns: TABLE_COLS, alignItems: 'center', gap: 6, margin: '12px 0 4px', fontSize: 13, fontWeight: 500, color: 'var(--text-mute)' }}>
                <span style={{ textAlign: 'center' }}>Сет</span>
                <span style={{ paddingLeft: 12 }}>кг</span>
                <span style={{ paddingLeft: 12 }}>{isTimed ? 'Секунды' : 'Повторы'}</span>
                <span />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {e.sets.map((st, si) => (
                  <SetRow
                    key={st.id ?? si}
                    rowRef={active && si === curIdx ? curRowRef : undefined}
                    index={si - (isWarm(st) ? 0 : warmN)}
                    warm={isWarm(st)}
                    set={st}
                    current={active && si === curIdx}
                    rolling={active}
                    timed={isTimed}
                    perHand={perHandWeight(e.name)}
                    prev={e.prev}
                    // касание поля делает упражнение активным: «−/+», совет и блины появляются сразу (№7)
                    onActivate={() => setActiveId(e.id)}
                    onWeight={(v) => { if (!st.id) return; touch(e.id); setSetWeight(e.id, st.id, v); }}
                    // повторы — факт этого подхода, а не новый план: раньше «сделал 2 из 10»
                    // переписывало цель следующих подходов на 2, а с «+2,5 кг» выходила двойная прибавка
                    onReps={(v) => { if (!st.id) return; touch(e.id); recordSetReps(e.id, st.id, v); }}
                    onStepWeight={(dir) => { if (!st.id) return; touch(e.id); haptics.selection(); stepSetWeight(e.id, st.id, dir); }}
                    onStepReps={(dir) => {
                      if (!st.id) return;
                      touch(e.id);
                      haptics.selection();
                      // на время — шагом 5 с (планка по секунде не прибавляется)
                      // свежее значение из стора: при удержании замыкание не обновляется
                      const now = useWorkout.getState().workout?.exercises.find((x) => x.id === e.id)?.sets.find((x) => x.id === st.id)?.reps ?? st.reps;
                      recordSetReps(e.id, st.id, isTimed ? Math.max(5, Math.round(now) + dir * 5) : Math.max(0, now + dir));
                    }}
                    onToggle={() => toggleSet(e, st)}
                  />
                ))}
              </div>
              {/* «+ Сет» и отдых упражнения — одной строкой под таблицей */}
              <div style={{ display: 'flex', alignItems: 'stretch', marginTop: 4 }}>
                {/* убрать лишний подход: нажали «+ Сет» зря — последний несделанный уходит одним касанием (№5) */}
                {(() => {
                  const last = e.sets[e.sets.length - 1];
                  const canDrop = !!last?.id && !last.done && eWork.length > 1;
                  return (
                    <>
                      <button
                        onClick={() => { if (canDrop && last?.id) { haptics.selection(); removeSet(e.id, last.id); } }}
                        disabled={!canDrop}
                        aria-label="Убрать последний подход"
                        style={{ ...rowAction, opacity: canDrop ? 1 : 0.35 }}
                      >
                        <Icon name="minus" size={16} /> Сет
                      </button>
                      <span aria-hidden style={{ width: 1, margin: '10px 0', background: 'var(--line)' }} />
                    </>
                  );
                })()}
                <button onClick={() => { haptics.selection(); addSet(e.id); }} aria-label="Добавить подход" style={rowAction}>
                  <Icon name="plus" size={16} /> Сет
                </button>
                <span aria-hidden style={{ width: 1, margin: '10px 0', background: 'var(--line)' }} />
                <button onClick={() => { haptics.selection(); setRestFor(e.id); setRestSheet(true); }} aria-label={`Отдых между подходами: ${restTxt(e.restSeconds ?? REST_DEFAULT)}`} style={rowAction}>
                  <Icon name="timer" size={16} /> {restTxt(e.restSeconds ?? REST_DEFAULT)}
                </button>
              </div>

              {/* шаги «Как выполнять» — раскрываются в карточке, без ухода с экрана */}
              {active && (
                <>
                  <button
                    type="button"
                    aria-expanded={howFor === e.id}
                    onClick={() => { haptics.selection(); setHowFor(howFor === e.id ? null : e.id); }}
                    style={{ ...rowAction, width: '100%', flex: 'none', borderTop: '1px solid var(--line)' }}
                  >
                    <Icon name="book" size={15} />
                    {howFor === e.id ? 'Скрыть' : 'Как выполнять'}
                  </button>
                  <TechniqueInline exerciseId={e.exerciseId} open={howFor === e.id} bare />
                </>
              )}

              {/* все подходы упражнения сделаны — сразу видно, как растёт (владелец 09.10.2026) */}
              {workout && eDone > 0 && eDone === e.sets.length && <div style={{ margin: '0 0 8px' }}><ExerciseDoneProgress clientId={workout.clientId} ex={e} /></div>}
            </article>
          );
        })}

        {/* сводка: сколько уже сделано и куда пошла нагрузка — видно, не завершая тренировку */}
        {done > 0 && <FeedSummary exs={exs} />}

        {/* в конце ленты: добавить и завершить */}
        <button onClick={onAdd} style={{ width: '100%', minHeight: 52, borderRadius: 999, border: 0, background: 'var(--surface-2)', color: 'var(--text)', fontSize: 15, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <Icon name="plus" size={16} /> Добавить упражнение
        </button>
        {!exs.length && (
          <p style={{ margin: 0, padding: '8px 6px', fontSize: 15, color: 'var(--text-mute)', textAlign: 'center' }}>Упражнений пока нет.</p>
        )}
      </div>

      {/* нижняя полоса — один слой: над ней то, что важно сейчас; сама она — таймер или «Завершить» */}
      <div ref={ctaRef} style={{ position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 0, width: '100%', maxWidth: 'var(--frame-w)', zIndex: 8, padding: '10px 10px calc(10px + env(safe-area-inset-bottom, 0px))', background: 'linear-gradient(to top, var(--bg) 70%, transparent)' }}>
        {(() => {
          if (askFirst) {
            // о тяжести — один раз на упражнение и тремя словами (было: после каждого подхода 0…4+)
            return (
              <div role="group" aria-label="Как прошёл первый подход" style={{ ...infoBox, flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                {/* рекорд не прячем серой подписью над вопросом: жёлтая таблетка с кубком — это
                    награда момента (разбор 12.10.2026: рекорд был мельче, чем «Отменить») */}
                {fb && (fb.fb.kind === 'record' ? (
                  <div style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px 4px 6px', borderRadius: 999, background: 'var(--plate-yellow)', color: 'var(--yellow-ink)', fontSize: 14, fontWeight: 650, lineHeight: 1.25, animation: 'badge-pop .6s var(--ease-quick)' }}>
                    <Icon name="trophy" size={15} strokeWidth={2.2} />
                    {fb.fb.title}
                  </div>
                ) : (
                  <div style={{ fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.3 }}>{fb.fb.title}</div>
                ))}
                <div style={{ display: 'flex', alignItems: 'center', gap: 2, minHeight: 32 }}>
                  <div style={{ fontSize: 14, fontWeight: 650, lineHeight: 1.3 }}>Как первый подход?</div>
                  {/* что значит «запас» — одним касанием, не выходя из тренировки */}
                  <button
                    type="button"
                    onClick={() => { haptics.selection(); useOverlay.getState().show('glossary', { term: 'reserve' }); }}
                    aria-label="Что значит запас повторов"
                    style={{ width: 44, height: 44, margin: '-6px 0', display: 'grid', placeItems: 'center', border: 0, background: 'none', color: 'var(--text-mute)' }}
                  >
                    <span aria-hidden style={{ width: 22, height: 22, borderRadius: 999, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', fontSize: 13, fontWeight: 650, lineHeight: 1 }}>?</span>
                  </button>
                </div>
                {/* «как надо» без числа непонятно (владелец 03.11.2026): говорим, сколько должно оставаться */}
                <div style={{ fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.35 }}>
                  {targetRir > 0 ? `По плану после подхода должны оставаться силы ещё на ${pluralRu(targetRir, 'повтор', 'повтора', 'повторов')}` : 'По плану — до отказа: следующий повтор уже не получится'}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {[
                    { label: 'Легко', rir: targetRir + 2, hint: `запас ${targetRir + 2}+` },
                    { label: 'Как надо', rir: targetRir, hint: targetRir > 0 ? `запас ${targetRir}` : 'больше никак' },
                    // при плане «до отказа» тяжелее некуда: тяжело значит не добрал повторы
                    { label: 'Тяжело', rir: 0, hint: targetRir > 1 ? 'запас 0–1' : targetRir === 1 ? 'больше никак' : 'повторы не вышли' },
                  ].map((o) => (
                    <button
                      key={o.label}
                      onClick={() => answerFirst(o.rir)}
                      aria-label={`${o.label}: ${o.hint}`}
                      style={{ flex: 1, minWidth: 0, minHeight: 52, padding: '6px 4px', borderRadius: 18, border: 0, background: 'var(--surface-2)', color: 'var(--text)', fontSize: 14, fontWeight: 600 }}
                    >
                      <span style={{ display: 'block', lineHeight: 1.2 }}>{o.label}</span>
                      <span style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'var(--text-mute)', lineHeight: 1.25 }}>{o.hint}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          }
          // всё отмечено — «Все подходы записаны» важнее подсказки (кроме рекорда: он короткий и праздничный)
          if (fb && !(allDone && fb.fb.kind !== 'record')) {
            // рекорд — жёлтой плашкой с хлопком прямо в момент подхода (как живой PR у Hevy;
            // жёлтый — «рекорды»): награда в момент усилия, а не потом в «Итоге»
            const pr = fb.fb.kind === 'record';
            return (
              <div style={pr ? { ...infoBox, background: 'var(--tint-yellow)', boxShadow: 'inset 0 0 0 2px var(--plate-yellow)', animation: 'badge-pop .6s var(--ease-quick)' } : infoBox}>
                <span style={{ width: 34, height: 34, borderRadius: pr ? 999 : 11, flexShrink: 0, display: 'grid', placeItems: 'center', background: pr ? 'var(--plate-yellow)' : 'var(--surface-2)', color: pr ? 'var(--yellow-ink)' : FEEDBACK_LOOK[fb.fb.kind].color }}>
                  <Icon name={FEEDBACK_LOOK[fb.fb.kind].icon} size={18} strokeWidth={2.2} />
                </span>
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
          // всё отмечено — новое состояние словами (разбор Codex 09.10.2026); снять — галочкой в таблице
          if (allDone) {
            return (
              <div role="status" style={{ ...infoBox, gap: 12 }}>
                <span style={{ width: 34, height: 34, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--hero-green)', color: '#fff' }}>
                  <Icon name="check" size={18} strokeWidth={3} />
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 650, fontSize: 'var(--t-sm)', lineHeight: 1.3 }}>Все подходы записаны · {allSets.length} из {allSets.length}</span>
                  <span style={{ display: 'block', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.35, marginTop: 1 }}>
                    {who ? 'Ошиблись — снимите галочку у подхода' : 'Ошибся — сними галочку у подхода'}
                  </span>
                </span>
              </div>
            );
          }
          // до рекорда — жёлтой строкой с кубком («рекорды»), пока идёт отдых или подход не начат
          if (recordHint) {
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
          return null;
        })()}
        {allDone ? (
          // обычным нажатием: удержание стоило человеку полуторачасовой тренировки (логи 28.10) —
          // нажал, увидел «удерживай» и закрыл. От двойного касания защищает короткая задержка
          <FinishButton onFinish={onFinish} finishing={finishing} style={cta} />
        ) : (
          <FocusRestBar done={done} total={allSets.length} finishing={finishing} onFinish={onFinish} onRestSheet={() => { haptics.selection(); setRestFor(null); setRestSheet(true); }} />
        )}
      </div>

      {/* действия упражнения — одной шторкой вместо четырёх таблеток */}
      <Sheet local open={!!exMenuEx} onClose={() => setExMenuFor(null)} title={exMenuEx?.name ?? 'Упражнение'}>
        {exMenuEx && (
          <ActionGrid
            onDone={() => setExMenuFor(null)}
            groups={[{ items: [
              // техника и заметка к упражнению — уже на экране (анимация, «Как выполнять», значок
              // заметки): здесь только то, чего на экране нет (разбор 12.10.2026)
              { icon: 'refresh', label: 'Заменить', sub: 'другое упражнение, вес пересчитаем', tone: 'ink', onClick: () => onReplace(exMenuEx) },
              { icon: 'timer', label: 'Отдых', sub: `между подходами · ${restTxt(exMenuEx.restSeconds ?? REST_DEFAULT)}`, tone: 'blue', onClick: () => { setRestFor(exMenuEx.id); setRestSheet(true); } },
              ...(() => {
                const idx = exs.findIndex((x) => x.id === exMenuEx.id);
                const prevEx = idx > 0 ? exs[idx - 1] : null;
                if (!prevEx) return [];
                const linked = exMenuEx.supersetGroup != null && prevEx.supersetGroup === exMenuEx.supersetGroup;
                return [{
                  icon: 'link' as IconName,
                  label: linked ? 'Разорвать суперсет' : 'Суперсет с предыдущим',
                  sub: linked ? `отделить от «${prevEx.name}»` : `связать с «${prevEx.name}» · отдых после пары`,
                  tone: 'yellow' as const,
                  wide: true,
                  onClick: () => {
                    haptics.selection();
                    toggleSupersetWithPrev(exMenuEx.id);
                    useApp.getState().toast(linked ? 'Суперсет разделён' : `Суперсет: ${prevEx.name} + ${exMenuEx.name}`);
                  },
                }];
              })(),
              { icon: 'note', label: 'Заметка к подходу', sub: 'к этому подходу: «последний в раскачку»', tone: 'yellow', onClick: () => onComment(exMenuEx.id, (exMenuEx.sets.find((st) => !st.done) ?? exMenuEx.sets[exMenuEx.sets.length - 1])?.id ?? null), wide: true },
              { icon: 'video', label: 'Техника целиком', sub: 'видео тренера, мышцы и прошлые подходы', tone: 'red', onClick: () => onTech(exMenuEx), wide: true },
              // перепутал или тренажёр занят надолго: убрать упражнение вместе с подходами (спросим, если есть отметки)
              { icon: 'trash', label: 'Убрать упражнение', sub: 'вместе с подходами', onClick: () => onRemove(exMenuEx), wide: true, danger: true },
            ] }]}
          />
        )}
      </Sheet>

      {/* порядок упражнений: занят тренажёр — делаем другое раньше */}
      <Sheet local open={orderOpen} onClose={() => setOrderOpen(false)} title="Порядок упражнений">
        {exs.map((e, i) => (
          <div key={e.id} className="home-edit-row">
            <span style={{ overflowWrap: 'anywhere' }}>{e.name}</span>
            <button type="button" disabled={i === 0} onClick={() => { haptics.selection(); moveExercise(e.id, -1); }} aria-label={`${e.name} выше`}>
              <Icon name="chevron" size={18} style={{ transform: 'rotate(-90deg)' }} />
            </button>
            <button type="button" disabled={i === exs.length - 1} onClick={() => { haptics.selection(); moveExercise(e.id, 1); }} aria-label={`${e.name} ниже`}>
              <Icon name="chevron" size={18} style={{ transform: 'rotate(90deg)' }} />
            </button>
          </div>
        ))}
      </Sheet>

      {/* отдых: идущий — прибавить, убавить, закончить; и между подходами этого упражнения */}
      <Sheet local open={restSheet} onClose={() => setRestSheet(false)} title="Отдых между подходами">
        <RestSheetNow onClose={() => setRestSheet(false)} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
          {(REST_PRESETS.includes(restSec) ? REST_PRESETS : [...REST_PRESETS, restSec].sort((a, b) => a - b)).map((sec) => (
            <button
              key={sec}
              onClick={() => {
                if (restEx) setExerciseRest(restEx.id, sec);
                // шторка открыта с полосы (restFor пуст) и таймер выключен — выбор времени его запускает (№12)
                if (restFor == null && !useWorkout.getState().rest.active) startRest(restEx?.id ?? null, sec);
                setRestSheet(false);
              }}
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
        {/* свёрнутое приложение вибрации не слышит: единственный способ узнать, что отдых кончился, —
            сообщение от бота; раньше переключатель был только в «Списке» (разбор 03.11.2026, №13) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, padding: '10px 14px', borderRadius: 14, background: 'var(--surface-2)' }}>
          <Icon name="bell" size={18} style={{ flexShrink: 0, color: 'var(--text-dim)' }} />
          <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 600, lineHeight: 1.3 }}>
            Написать в Telegram, если сверну
            <span style={{ display: 'block', fontSize: 14, fontWeight: 400, color: 'var(--text-mute)' }}>{restNotifyEnabled ? 'Включено' : 'Выключено'}</span>
          </span>
          <Switch on={restNotifyEnabled} onChange={() => toggleRestNotify()} label="Написать в Telegram, когда отдых кончится, если приложение свёрнуто" />
        </div>
        <p style={{ margin: '12px 2px 0', fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.45 }}>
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
function SetRow({ rowRef, index, set, warm, current, rolling, timed, perHand, prev, onActivate, onWeight, onReps, onStepWeight, onStepReps, onToggle }: {
  rowRef?: React.MutableRefObject<HTMLDivElement | null>;
  index: number; set: WorkoutSet; warm?: boolean; current: boolean; rolling?: boolean; timed?: boolean; perHand?: boolean;
  prev?: { weight: number; reps: number };
  onActivate: () => void;
  onWeight: (v: number) => void; onReps: (v: number) => void;
  onStepWeight: (dir: 1 | -1) => void; onStepReps: (dir: 1 | -1) => void; onToggle: () => void;
}) {
  const name = warm ? `Разминка ${index + 1}` : `Подход ${index + 1}`;
  /**
   * Поле числа теряло данные (разбор 03.11.2026, №2): стёр вес и ушёл — все подходы становились
   * 0×8; стёр повторы — подход «0» отмечался сделанным; 41,25 округлялось до 41,3. Теперь пустое
   * или негодное поле возвращает прежнее значение, остальное сохраняется до сотых.
   */
  const commit = (el: HTMLInputElement, shown: string, was: number, apply: (v: number) => void, int: boolean) => {
    const raw = el.value.trim().replace(',', '.');
    const v = raw === '' ? NaN : Number(raw);
    if (!Number.isFinite(v) || v < 0) { el.value = shown; return; }
    const next = int ? Math.round(v) : Math.round(v * 100) / 100;
    if (next === was) { el.value = shown; return; }
    apply(next);
  };
  // Enter — «готово»: убирает клавиатуру и применяет число
  const enter = (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') e.currentTarget.blur(); };
  const steppers = current && !set.done;
  const swipe = useSwipeDone(!set.done, onToggle);
  const weightShown = set.weight > 0 ? fmt(set.weight) : '';
  const repsShown = String(set.reps);
  // Живая дельта к прошлой тренировке (Live PR Delta): сразу видно, что подход обгоняет себя прошлого
  const prevE1rm = !warm && !timed && prev && prev.weight > 0 && prev.reps > 0 ? e1rmFromSet(prev.weight, prev.reps) : 0;
  const nowE1rm = !warm && !timed && set.weight > 0 && set.reps > 0 ? e1rmFromSet(set.weight, set.reps) : 0;
  const prDeltaKg = prevE1rm > 0 && nowE1rm > prevE1rm + 0.4 && nowE1rm <= prevE1rm * 1.35
    ? Math.round((nowE1rm - prevE1rm) * 2) / 2
    : 0;
  return (
    <div ref={rowRef ? (el) => { rowRef.current = el; } : undefined} style={{
      // прокрутка к подходу учитывает липкую шапку и нижнюю полосу
      scrollMarginTop: 90, scrollMarginBottom: 'calc(var(--bottom-stack, 120px) + 12px)',
    }}>
      <div {...swipe.handlers} style={{ position: 'relative', touchAction: 'pan-y' }}>
      {/* провёл вправо — подход готов: зелёная дорожка растёт за пальцем, у порога — галочка */}
      {(swipe.dx > 0 || swipe.back) && (
        <div aria-hidden className={swipe.back ? 'set-swipe back' : swipe.armed ? 'set-swipe armed' : 'set-swipe'} style={{ width: swipe.back ? 44 : swipe.dx + 44 }}>
          {swipe.armed && <span>Подход готов</span>}
          <Icon name="check" size={17} strokeWidth={2.8} />
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: TABLE_COLS, alignItems: 'center', gap: 6 }}>
        {/* сделан — номер, поля и галочка зелёные: строка видна издалека; разминка — «Р» вместо номера */}
        <span aria-hidden={warm ? undefined : true} aria-label={warm ? name : undefined} style={{
          justifySelf: 'center', width: 32, height: 32, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 600,
          background: set.done ? 'var(--plate-green)' : current ? 'var(--volt)' : 'var(--surface-2)',
          color: set.done ? '#fff' : current ? 'var(--volt-ink)' : 'var(--text-dim)',
        }}>
          {warm ? 'Р' : index + 1}
        </span>
        <NumberField rolling={rolling} shown={weightShown} done={set.done}>
        <input
          key={`w-${set.weight}`}
          defaultValue={weightShown}
          placeholder="—"
          inputMode="decimal"
          enterKeyHint="done"
          aria-label={`${name}: вес, кг`}
          onFocus={(e) => { e.currentTarget.select(); onActivate(); }}
          onKeyDown={enter}
          onBlur={(e) => commit(e.currentTarget, weightShown, set.weight, onWeight, false)}
          style={cell(set.done)}
        />
        </NumberField>
        <NumberField rolling={rolling} shown={repsShown} done={set.done}>
        <input
          key={`r-${set.reps}`}
          defaultValue={repsShown}
          inputMode="numeric"
          enterKeyHint="done"
          aria-label={`${name}: ${timed ? 'секунды' : 'повторы'}`}
          onFocus={(e) => { e.currentTarget.select(); onActivate(); }}
          onKeyDown={enter}
          onBlur={(e) => commit(e.currentTarget, repsShown, set.reps, onReps, true)}
          style={cell(set.done)}
        />
        </NumberField>
        <button
          onClick={() => { const marking = !set.done && set.reps > 0; onToggle(); if (marking) swipeHintOnce(); }}
          aria-pressed={set.done}
          aria-label={set.done ? `${name} сделан — снять отметку` : `Отметить ${warm ? 'разминку' : 'подход'} ${index + 1}`}
          style={{
            // отметка подхода — главный жест тренировки: цель 44 px
            justifySelf: 'center', width: 44, height: 44, padding: 0, borderRadius: 999, border: 0, display: 'grid', placeItems: 'center',
            background: set.done ? 'var(--tint-green)' : 'var(--surface-2)',
            boxShadow: set.done ? 'inset 0 0 0 1.5px var(--plate-green)' : current ? 'inset 0 0 0 1.5px var(--text)' : 'none',
            color: set.done ? 'var(--c-green-text)' : current ? 'var(--text)' : 'var(--text-mute)',
            transition: 'background .2s, transform .25s var(--ease-quick)', transform: set.done ? 'scale(1.04)' : undefined,
          }}
        >
          <Icon name="check" size={17} strokeWidth={2.8} />
        </button>
      </div>
      </div>
      {prDeltaKg > 0 && (current || set.done) && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            marginTop: 5,
            paddingLeft: 44,
            fontSize: 12,
            fontWeight: 650,
            color: 'var(--plate-yellow-text)',
            animation: 'rise-in .24s var(--ease-out) both',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '2px 8px',
              borderRadius: 999,
              background: 'var(--tint-yellow)',
            }}
          >
            ★ +{fmt(prDeltaKg)} кг к прошлому{current && !set.done ? ` · ≈ ${Math.round(nowE1rm)} кг на раз` : ''}
          </span>
        </div>
      )}
      {steppers && (
        <div style={{ display: 'grid', gridTemplateColumns: TABLE_COLS, gap: 6, padding: '6px 0 2px', animation: 'rise-in .3s var(--ease-out) both' }}>
          <span />
          {/* на время без веса (планка) — вес не прибавляют, только секунды */}
          {!timed || set.weight > 0
            ? <StepPair what={`${name}: вес`} step={loadStepLabel(loadStep(set.weight, perHand))} onStep={onStepWeight} />
            : <span />}
          <StepPair what={`${name}: ${timed ? 'секунды' : 'повторы'}`} step={timed ? '5 с' : '1'} onStep={onStepReps} />
          <span />
        </div>
      )}
    </div>
  );
}

/** Про жест говорим один раз — на второй отметке галочкой: первая и так занята вопросом о подходе. */
function swipeHintOnce() {
  try {
    const key = 'fit.hint.swipeSet';
    const n = Number(localStorage.getItem(key) ?? '0');
    if (n >= 2) return;
    localStorage.setItem(key, String(n + 1));
    if (n === 1) window.setTimeout(() => useApp.getState().toast('Можно и без галочки: проведи по строке подхода вправо'), 900);
  } catch { /* нет хранилища — без подсказки */ }
}

/**
 * Отметка подхода движением (направление «Тренировка жестами», 10.11.2026): провёл по строке вправо
 * дальше порога — подход готов, как галочкой. Вертикальный жест остаётся прокруткой: свайп начинается,
 * только когда палец ушёл вправо заметно сильнее, чем вниз. Галочка в строке остаётся — для диктора,
 * клавиатуры и тех, кому так привычнее; снять отметку — только галочкой.
 */
function useSwipeDone(enabled: boolean, onDone: () => void) {
  const start = useRef<{ id: number; x: number; y: number; on: boolean; w: number } | null>(null);
  const justSwiped = useRef(false);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const armedRef = useRef(false);
  const latest = useRef(onDone);
  latest.current = onDone;
  const threshold = (w: number) => Math.max(96, w * 0.38);
  // не дотянул до порога — полоса уезжает обратно, а не пропадает рывком
  const [back, setBack] = useState(false);
  const backTimer = useRef<number | null>(null);
  useEffect(() => () => { if (backTimer.current != null) window.clearTimeout(backTimer.current); }, []);
  const reset = (slide = false) => {
    start.current = null; armedRef.current = false; setDragging(false); setDx(0);
    if (backTimer.current != null) window.clearTimeout(backTimer.current);
    setBack(slide);
    if (slide) backTimer.current = window.setTimeout(() => setBack(false), 220);
  };
  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!enabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
      // от самого края экрана — системный жест «назад» (iOS, Telegram): ему не мешаем
      if (e.pointerType !== 'mouse' && (e.clientX < 24 || e.clientX > window.innerWidth - 24)) return;
      start.current = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, w: e.currentTarget.getBoundingClientRect().width };
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      const st = start.current;
      if (!st || st.id !== e.pointerId) return;
      const mx = e.clientX - st.x;
      const my = e.clientY - st.y;
      if (!st.on) {
        if (Math.abs(my) > 10 && Math.abs(my) >= Math.abs(mx)) { start.current = null; return; }
        if (mx < 14 || mx < Math.abs(my) * 1.6) return;
        st.on = true;
        setDragging(true);
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* нет захвата — жест всё равно дойдёт */ }
        // начали жест с поля — клавиатура не нужна
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      }
      const d = Math.max(0, mx - 14);
      const armed = d >= threshold(st.w);
      if (armed !== armedRef.current) { armedRef.current = armed; haptics.selection(); }
      setDx(Math.min(d, st.w));
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
      const st = start.current;
      if (!st || st.id !== e.pointerId) return;
      const was = st.on;
      const go = was && armedRef.current;
      reset(was && !go);
      if (was) {
        justSwiped.current = true;
        window.setTimeout(() => { justSwiped.current = false; }, 350);
      }
      if (go) latest.current();
    },
    onPointerCancel: () => reset(start.current?.on ?? false),
    // палец ушёл со строки после жеста — касание под ним не должно открыть поле или нажать галочку
    onClickCapture: (e: React.MouseEvent) => {
      if (justSwiped.current) { e.preventDefault(); e.stopPropagation(); }
    },
  };
  return { handlers, dx, back, armed: dragging && armedRef.current };
}

/**
 * «−» и «+» под полем: шаг подписан для экранного диктора, на экране — только знаки. Касание — один шаг;
 * удержание — шаги подряд с вибрацией выбора (разбор 03.11.2026: до 20 нажатий, чтобы набрать десять килограммов).
 */
function StepPair({ what, step, onStep }: { what: string; step: string; onStep: (dir: 1 | -1) => void }) {
  const latest = useRef(onStep);
  latest.current = onStep;
  const wait = useRef<number | null>(null);
  const every = useRef<number | null>(null);
  const held = useRef(false);
  const stop = () => {
    if (wait.current != null) window.clearTimeout(wait.current);
    if (every.current != null) window.clearInterval(every.current);
    wait.current = null;
    every.current = null;
  };
  useEffect(() => stop, []);
  const press = pressHandlers<HTMLButtonElement>();
  return (
    // data-repeat: «+» три раза подряд — это +3 повтора, а не «не срабатывает» в статистике
    <div data-repeat style={{ display: 'flex', gap: 4, minWidth: 0 }}>
      {([-1, 1] as const).map((dir) => (
        <button
          key={dir}
          onClick={() => {
            // после удержания шаги уже сделаны — отпускание не должно добавить ещё один
            if (held.current) { held.current = false; return; }
            onStep(dir);
          }}
          aria-label={`${what} ${dir < 0 ? '−' : '+'}${step}`}
          onPointerDown={(e) => {
            press.onPointerDown(e);
            held.current = false;
            stop();
            wait.current = window.setTimeout(() => {
              held.current = true;
              latest.current(dir);
              every.current = window.setInterval(() => latest.current(dir), 140);
            }, 420);
          }}
          onPointerUp={(e) => { press.onPointerUp(e); stop(); }}
          onPointerLeave={(e) => { press.onPointerLeave(e); stop(); }}
          onPointerCancel={(e) => { press.onPointerCancel(e); stop(); }}
          onContextMenu={(e) => e.preventDefault()}
          style={{
            // 44 px (было 36): ± веса и повторов — самые частые нажатия в зале, мокрым пальцем
            flex: 1, minWidth: 0, height: 44, borderRadius: 12, border: 0, padding: 0,
            background: 'var(--surface-2)', color: 'var(--text-dim)', display: 'grid', placeItems: 'center',
            userSelect: 'none', WebkitUserSelect: 'none', touchAction: 'manipulation',
          }}
        >
          <Icon name={dir < 0 ? 'minus' : 'plus'} size={16} strokeWidth={2.6} />
        </button>
      ))}
    </div>
  );
}

/**
 * Поле числа: само поле не меняется — вводят, стирают и читает диктор его. Пока оно не в фокусе, его
 * текст прозрачен, а значение рисует одометр поверх (касания проходят сквозь). Обёртка стоит всегда:
 * иначе смена активного упражнения пересоздала бы поле и забрала клавиатуру посреди ввода.
 */
function NumberField({ rolling, shown, done, children }: { rolling?: boolean; shown: string; done: boolean; children: React.ReactNode }) {
  const roll = !!rolling && !prefersReducedMotion();
  return (
    <span className={roll ? 'odo-field roll' : 'odo-field'} style={{ color: done ? 'var(--c-green-text)' : 'var(--text)', fontSize: 17, fontWeight: 600 }}>
      {children}
      {roll && shown && <span className="odo-field-view"><Odometer value={shown} decorative /></span>}
    </span>
  );
}

/** Сколько прошло после конца отдыха: «+0:23» живёт три минуты; тикает от секундомера тренировки. */
function useRestOvertime(): number | null {
  const active = useWorkout((s) => s.rest.active);
  const doneAt = useWorkout((s) => s.restDoneAtMs);
  // подписка ради тика: число меняется раз в секунду, только пока показываем «+0:23»
  useWorkout((s) => (!active && doneAt ? s.elapsedSec : 0));
  const sec = !active && doneAt ? Math.floor((Date.now() - doneAt) / 1000) : null;
  return sec != null && sec < 180 ? sec : null;
}

/**
 * Нижняя полоса: отдых или время тренировки. Только здесь и в сводке живут подписки на таймер:
 * вся лента упражнений раз в секунду не перерисовывается (разбор 03.11.2026, слабый телефон).
 */
function FocusRestBar({ done, total, finishing, onFinish, onRestSheet }: { done: number; total: number; finishing?: boolean; onFinish: () => void; onRestSheet: () => void }) {
  const rest = useWorkout((s) => s.rest);
  const elapsed = useWorkout((s) => (s.rest.active ? 0 : s.elapsedSec));
  const idlePaused = useWorkout((s) => s.idlePaused);
  const addRest = useWorkout((s) => s.addRest);
  const skipRest = useWorkout((s) => s.skipRest);
  const dismissRestDone = useWorkout((s) => s.dismissRestDone);
  const overtime = useRestOvertime();
  if (rest.active || overtime != null) {
    return (
      // таймер отдыха: +15, −15 и выключить — сразу под пальцем, без шторки; ниже — сколько сделано и «Завершить»
      <div className={rest.active && rest.left <= 10 ? 'rest-bar warn' : 'rest-bar'} style={{ ...barStyle, flexWrap: 'wrap' }}>
        <RestFill />
        <button
          onClick={onRestSheet}
          aria-label={overtime != null ? `Отдых закончился ${formatClock(overtime)} назад. Настроить отдых` : `Отдых ${formatClock(Math.max(0, rest.left))}. Настроить отдых`}
          style={{ flex: 1, minWidth: 0, minHeight: 52, padding: '0 4px 0 8px', border: 0, background: 'none', textAlign: 'left', color: overtime != null || rest.left <= 5 ? 'var(--fatigued)' : 'var(--text)' }}
        >
          <span style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'var(--text-mute)' }}>{overtime != null ? 'Отдых окончен' : 'Таймер отдыха'}</span>
          <span className="num" style={{ display: 'block', fontSize: 26, fontWeight: 650, lineHeight: 1.1, letterSpacing: '-0.02em' }}>
            <Odometer decorative value={overtime != null ? `+${formatClock(overtime)}` : formatClock(Math.max(0, rest.left))} />
          </span>
        </button>
        {/* «+15» нужен и после конца отдыха: не отдохнул — добавил, а не нажимай «Убрать» и запускай заново */}
        <RestBtn icon="plus" label="15 сек" aria="Прибавить 15 секунд" onClick={() => { haptics.selection(); addRest(15); }} />
        {rest.active && (
          <RestBtn icon="minus" label="15 сек" aria="Убавить 15 секунд" onClick={() => { haptics.selection(); addRest(-15); }} />
        )}
        <RestBtn
          icon="close"
          label={rest.active ? 'Выкл' : 'Убрать'}
          aria={rest.active ? 'Выключить таймер отдыха' : 'Убрать таймер'}
          danger={rest.active}
          onClick={() => { haptics.selection(); if (rest.active) skipRest(); else dismissRestDone(); }}
        />
        {/* на отдыхе всегда видно прогресс и кнопку «Завершить» — можно резко уйти в любой момент */}
        <div style={{ flexBasis: '100%', display: 'flex', alignItems: 'center', gap: 8, borderTop: '1px solid var(--line)', marginTop: 2, paddingLeft: 8 }}>
          <span className="num" style={{ flex: 1, minWidth: 0, fontSize: 14, color: 'var(--text-mute)' }}>{done} из {total}</span>
          <button onClick={onFinish} disabled={finishing} style={{ flexShrink: 0, minHeight: 44, padding: '0 14px', border: 0, background: 'none', color: 'var(--text)', fontSize: 14, fontWeight: 650 }}>
            {finishing ? 'Сохраняем…' : 'Завершить'}
          </button>
        </div>
      </div>
    );
  }
  return (
      // нет отдыха — время тренировки и сколько сделано; завершить можно с первого подхода
      <div style={barStyle}>
        <div style={{ flex: 1, minWidth: 0, padding: '0 4px 0 8px' }}>
          <span style={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'var(--text-mute)' }}>
            {idlePaused ? 'Пауза' : 'Идёт'} · {done} из {total}
          </span>
          <span className="num" style={{ display: 'block', fontSize: 26, fontWeight: 650, lineHeight: 1.1, letterSpacing: '-0.02em' }}><Odometer value={formatClock(elapsed)} /></span>
        </div>
        {/* после случайного «Выкл» таймер возвращается отсюда: выбрал время — пошёл отсчёт */}
        {done > 0 && (
          <RestBtn icon="timer" label="Отдых" aria="Запустить таймер отдыха" onClick={onRestSheet} />
        )}
        {/* «Завершить» всегда под рукой с самого старта — на случай, если нужно резко уйти */}
        <button
          onClick={onFinish}
          disabled={finishing}
          style={{
            flexShrink: 0, minHeight: 48, padding: '0 20px', borderRadius: 999,
            border: done > 0 ? 0 : '1px solid var(--line)',
            background: done > 0 ? 'var(--volt)' : 'var(--surface-2)',
            color: done > 0 ? 'var(--volt-ink)' : 'var(--text)',
            fontSize: 15, fontWeight: 650,
          }}
        >
          {finishing ? 'Сохраняем…' : 'Завершить'}
        </button>
      </div>
  );
}

function FeedClock() {
  return <>{formatClock(useWorkout((s) => s.elapsedSec))}</>;
}

/** Идущий отдых в шторке: цифры тикают здесь, а не во всей ленте. */
function RestSheetNow({ onClose }: { onClose: () => void }) {
  const active = useWorkout((s) => s.rest.active);
  const left = useWorkout((s) => s.rest.left);
  const addRest = useWorkout((s) => s.addRest);
  const skipRest = useWorkout((s) => s.skipRest);
  const dismissRestDone = useWorkout((s) => s.dismissRestDone);
  const overtime = useRestOvertime();
  return (
    <>
      {overtime != null && !active && (
        <button onClick={() => { haptics.selection(); dismissRestDone(); onClose(); }} style={{ ...restBtn, width: '100%', marginBottom: 14 }}>
          Убрать таймер
        </button>
      )}
      {active && (
        <>
          <div style={sheetLabel}>Сейчас · <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatClock(Math.max(0, left))}</span></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginBottom: 16 }}>
            <button onClick={() => { haptics.selection(); addRest(-15); }} style={restBtn}>−15 с</button>
            <button onClick={() => { haptics.selection(); addRest(30); }} style={restBtn}>+30 с</button>
            <button onClick={() => { haptics.selection(); skipRest(); onClose(); }} style={{ ...restBtn, fontWeight: 650 }}>Закончить</button>
          </div>
          <div style={sheetLabel}>Для этого упражнения</div>
        </>
      )}
    </>
  );
}

/**
 * Отдых всей полосой (разбор облика 03.11.2026, приём 5): фон полосы убывает справа налево и читается
 * боковым зрением со скамьи. Один CSS-переход на весь отдых, React в нём не участвует; источник
 * истины — restEndsAtMs, поэтому после сворачивания значение верное.
 *
 * Два слоя: внешний всегда ровно показывает оставшееся время и едет к нулю; внутренний снимает рывок.
 * «+15» мгновенно ставит внешний на новое место, а внутренний на те же кадры компенсирует разницу
 * и за 0,28 с приходит к единице, поэтому поверхность плавно дорастает и убывает дальше.
 */
function RestFill() {
  const endsAt = useWorkout((s) => s.restEndsAtMs);
  const startedAt = useWorkout((s) => s.restStartedAtMs);
  const total = useWorkout((s) => s.rest.total);
  const left = useWorkout((s) => s.rest.left);
  const doneAt = useWorkout((s) => s.restDoneAtMs);
  const outer = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const breath = useRef<HTMLSpanElement>(null);
  const span = useRef({ of: '', ms: 0 });
  const reduced = prefersReducedMotion();

  const play = (smooth: boolean) => {
    const a = outer.current;
    const b = inner.current;
    if (!a || !b) return;
    const now = Date.now();
    const remaining = endsAt ? Math.max(0, endsAt - now) : 0;
    const of = `${startedAt}:${total}`;
    if (span.current.of !== of) span.current = { of, ms: total * 1000 };
    // +15 сверх начала отдыха: полоса полная, шкала растягивается, и дальше считаем от новой длины
    span.current.ms = Math.max(span.current.ms, remaining, 1);
    const target = Math.min(1, remaining / span.current.ms);
    const visual = smooth ? scaleOf(a) * scaleOf(b) : target;
    a.style.transition = 'none';
    a.style.transform = `scaleX(${target})`;
    b.style.transition = 'none';
    b.style.transform = `scaleX(${target > 0 ? visual / target : 1})`;
    if (reduced) { b.style.transform = 'scaleX(1)'; return; }
    void a.offsetWidth;
    a.style.transition = `transform ${remaining}ms linear`;
    a.style.transform = 'scaleX(0)';
    b.style.transition = 'transform .28s var(--ease-out)';
    b.style.transform = 'scaleX(1)';
  };

  // при «меньше движения» полоса шагает раз в секунду вместе с цифрами, иначе едет сама
  useLayoutEffect(() => { play(true); }, [endsAt, total, reduced ? left : 0]);
  // свёрнутое приложение могло стоять: вернулись — на место сразу, без догоняющего движения
  useEffect(() => {
    const sync = () => { if (!document.hidden) play(false); };
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pageshow', sync);
    return () => { document.removeEventListener('visibilitychange', sync); window.removeEventListener('pageshow', sync); };
  });
  // отдых дошёл до нуля на глазах: полоса один раз «выдыхает» (вибрация — в сторе, в момент конца)
  const wasDone = useRef(doneAt);
  useEffect(() => {
    const before = wasDone.current;
    wasDone.current = doneAt;
    if (!doneAt || before || reduced || Date.now() - doneAt > 1500) return;
    try {
      breath.current?.animate([{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], { duration: 720, easing: 'ease-in-out' });
      breath.current?.parentElement?.animate(
        [{ transform: 'scale(1)' }, { transform: 'scale(1.012, 1.05)', offset: 0.3 }, { transform: 'scale(1)' }],
        { duration: 720, easing: 'ease-in-out' },
      );
    } catch { /* нет анимаций — хватит вибрации и цифр */ }
  }, [doneAt]);

  return (
    <>
      <span ref={breath} className="rest-breath" aria-hidden />
      <span ref={outer} className="rest-fill" aria-hidden style={INITIAL_FILL}>
        <span ref={inner} className="rest-fill-adjust" style={INITIAL_FILL}>
          <span className="rest-fill-warn" />
        </span>
      </span>
    </>
  );
}

const INITIAL_FILL: React.CSSProperties = { transform: 'scaleX(0)' };

function scaleOf(el: HTMLElement): number {
  try {
    return new DOMMatrixReadOnly(getComputedStyle(el).transform).a;
  } catch {
    return 1;
  }
}

/** Итог по ходу: время, поднятый вес и нагрузка по мышцам ранжированным списком. */
function FeedSummary({ exs }: { exs: WorkoutExercise[] }) {
  const byMuscle = new Map<string, number>();
  let total = 0;
  for (const e of exs) {
    const kg = e.sets.filter((st) => st.done && !isWarm(st)).reduce((n, st) => n + st.weight * st.reps, 0);
    total += kg;
    if (!kg || !e.muscles.length) continue;
    const share = kg / e.muscles.length;
    for (const m of e.muscles) byMuscle.set(m, (byMuscle.get(m) ?? 0) + share);
  }
  const rows = [...byMuscle.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const top = rows[0]?.[1] ?? 1;
  return (
    <section aria-label="Сводка тренировки" style={{ ...card, padding: 16 }}>
      <div style={{ display: 'flex', gap: 24 }}>
        <div>
          <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Длительность</div>
          <div className="num" style={{ fontSize: 22, fontWeight: 650, letterSpacing: '-0.02em' }}><FeedClock /></div>
        </div>
        <div>
          <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Поднято</div>
          <div className="num" style={{ fontSize: 22, fontWeight: 650, letterSpacing: '-0.02em' }}>{Math.round(total).toLocaleString('ru-RU')} кг</div>
        </div>
      </div>
      {rows.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr) auto', alignItems: 'center', columnGap: 12, rowGap: 8, marginTop: 12, fontSize: 14 }}>
          {rows.map(([m, kg]) => (
            <div key={m} style={{ display: 'contents' }}>
              <span>{muscleName(m)}</span>
              <span style={{ display: 'block', height: 4, borderRadius: 2, background: 'var(--ring-track)', overflow: 'hidden' }}>
                <i style={{ display: 'block', height: '100%', borderRadius: 2, background: 'var(--text)', transformOrigin: 'left', transform: `scaleX(${kg / top})` }} />
              </span>
              <span className="num" style={{ color: 'var(--text-mute)', textAlign: 'right' }}>{Math.round(kg).toLocaleString('ru-RU')} кг</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** Кнопка таймера отдыха: значок в круге и подпись — «+ 15 сек», «− 15 сек», «Выкл». */
function RestBtn({ icon, label, aria, danger, onClick }: { icon: IconName; label: string; aria: string; danger?: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label={aria} {...pressHandlers<HTMLButtonElement>()} style={{ flexShrink: 0, width: 58, minHeight: 52, padding: 0, border: 0, background: 'none', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, color: danger ? 'var(--fatigued)' : 'var(--text)', fontSize: 12, fontWeight: 500 }}>
      <span style={{ width: 28, height: 28, borderRadius: 999, display: 'grid', placeItems: 'center', boxShadow: 'inset 0 0 0 1.5px currentColor' }}>
        <Icon name={icon} size={14} strokeWidth={2.4} />
      </span>
      {label}
    </button>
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

const TABLE_COLS = '38px minmax(0, 1fr) minmax(0, 1fr) 46px';
const cell = (done: boolean): React.CSSProperties => ({
  width: '100%', minWidth: 0, height: 44, borderRadius: 14, border: 0, textAlign: 'center',
  background: done ? 'var(--tint-green)' : 'var(--surface-2)', color: done ? 'var(--c-green-text)' : 'var(--text)',
  font: 'inherit', fontSize: 17, fontWeight: 600, fontVariantNumeric: 'tabular-nums', padding: 0,
});
const iconBtn: React.CSSProperties = { width: 44, height: 44, flexShrink: 0, border: 0, background: 'transparent', borderRadius: 12, display: 'grid', placeItems: 'center', color: 'var(--text)' };
const card: React.CSSProperties = { background: 'var(--surface)', borderRadius: 22, padding: 16, boxShadow: 'var(--card-shadow)' };
const rowAction: React.CSSProperties = { flex: 1, minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, border: 0, background: 'none', color: 'var(--text)', fontSize: 14, fontWeight: 600, fontVariantNumeric: 'tabular-nums' };
// нижняя полоса: таймер отдыха или время тренировки
const barStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 2, minHeight: 64, padding: '6px 8px', borderRadius: 22, background: 'var(--surface)', boxShadow: '0 -2px 18px rgba(0,0,0,.08), var(--card-shadow)' };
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

/**
 * «Удержи, чтобы завершить» (Hold-to-Finish): 0,75 с удержания с плавной заливкой и
 * тремя нарастающими тактильными импульсами (light → medium → heavy → success).
 * Случайным касанием не сработает, а закрытие тренировки ощущается физически.
 */
function FinishButton({ onFinish, finishing, style }: { onFinish: () => void; finishing: boolean; style: React.CSSProperties }) {
  const [armedAt] = useState(() => Date.now() + 500);
  const [holding, setHolding] = useState(false);
  const [hint, setHint] = useState(false);
  const timers = useRef<number[]>([]);
  const fired = useRef(false);

  const clear = () => {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
  };
  useEffect(() => () => clear(), []);

  function startHold(e: React.PointerEvent<HTMLButtonElement>) {
    if (finishing || Date.now() < armedAt) return;
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    fired.current = false;
    setHint(false);
    setHolding(true);
    haptics.light();
    clear();
    timers.current.push(
      window.setTimeout(() => haptics.medium(), 250),
      window.setTimeout(() => haptics.heavy(), 500),
      window.setTimeout(() => {
        fired.current = true;
        setHolding(false);
        haptics.success();
        playSound('finish');
        onFinish();
      }, 750),
    );
  }

  function cancelHold() {
    clear();
    if (holding && !fired.current) {
      setHint(true);
      timers.current.push(window.setTimeout(() => setHint(false), 1600));
    }
    setHolding(false);
  }

  return (
    <button
      type="button"
      disabled={finishing}
      onPointerDown={startHold}
      onPointerUp={cancelHold}
      onPointerCancel={cancelHold}
      onPointerLeave={cancelHold}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !finishing && Date.now() >= armedAt) {
          e.preventDefault();
          haptics.success();
          playSound('finish');
          onFinish();
        }
      }}
      style={{
        ...style,
        position: 'relative',
        overflow: 'hidden',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        touchAction: 'none',
        transform: holding ? 'scale(0.985)' : undefined,
        transition: 'transform 0.16s ease',
      }}
    >
      <span
        aria-hidden
        style={{
          position: 'absolute',
          inset: 0,
          background: 'rgba(255, 255, 255, 0.22)',
          transformOrigin: 'left center',
          transform: holding ? 'scaleX(1)' : 'scaleX(0)',
          transition: holding ? 'transform 0.75s linear' : 'transform 0.18s ease-out',
          pointerEvents: 'none',
        }}
      />
      <Icon name="check" size={20} strokeWidth={2.6} />
      <span style={{ position: 'relative', zIndex: 1 }}>
        {finishing ? 'Сохраняем…' : holding ? 'Держи ещё чуть-чуть…' : hint ? 'Удерживай, чтобы завершить' : 'Удержи — завершить'}
      </span>
    </button>
  );
}
