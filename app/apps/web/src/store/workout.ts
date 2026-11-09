import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { Workout, WorkoutExercise, WorkoutSet } from '@fit/shared';
import { isTimedExercise } from '@fit/shared';
import { stepWeight, stepReps, cycleRpe, loadStep, UNANSWERED_RPE, type TimeBoxPlan } from '@fit/domain';
import { perHandWeight } from '../lib/perHand.js';
import { haptics } from '../platform/telegram.js';
import { useApp } from './app.js';
import { api } from '../api/index.js';
import { storageGet, storageSet, storageRemove } from '../lib/storage.js';
import { playSound } from '../lib/sound.js';
import { workoutClock as domainClock, resumeAfterIdle, resumedClock as domainResumedClock } from '@fit/domain';

interface RestTimer {
  active: boolean;
  left: number;
  total: number;
}

/** Что сделало «Мало времени»: хватает, чтобы вернуть всё как было. */
export interface TimeBoxState {
  minutes: number;
  minutesAfter: number;
  fits: boolean;
  /** sets: null — упражнение снято целиком, иначе снятые подходы */
  removed: Array<{ exercise: WorkoutExercise; sets: WorkoutSet[] | null }>;
  /** отдых до сжатия */
  rest: Record<string, number | null>;
}

interface WorkoutState {
  workout: Workout | null;
  elapsedSec: number;
  /** метка старта тренировки — источник правды для секундомера */
  startedAtMs: number | null;
  /**
   * Когда в тренировке последний раз что-то делали (отметили подход, поменяли вес, добавили
   * упражнение). 30 минут тишины — тренировка на паузе: секундомер стоит на этом времени
   * (владелец 12.10.2026: «забыл завершить — в следующий раз там куча часов»).
   * null — черновик из старой версии: паузы нет, пока в нём что-нибудь не сделают.
   */
  lastActiveAtMs: number | null;
  /** секундомер стоит: давно ничего не отмечали */
  idlePaused: boolean;
  /** момент окончания отдыха — источник правды для таймера отдыха */
  restEndsAtMs: number | null;
  /** когда отдых начался — чтобы смена пресета меняла длительность, а не сбрасывала отсчёт */
  restStartedAtMs: number | null;
  /** упражнение, после подхода которого идёт отдых — смена пресета запоминается ему */
  restExId: string | null;
  rest: RestTimer;
  /**
   * Когда отдых закончился — таймер считает дальше «+0:23» (как в Alpha Progression):
   * видно, сколько реально отдыхал. Сбрасывается следующим подходом или крестиком.
   */
  restDoneAtMs: number | null;
  /**
   * «Лёгкий день» (как Go Gentler в Gentler Streak): несделанные подходы −10 %. Здесь — прежние
   * веса этих подходов, чтобы «Как в плане» вернул их; null — веса как в плане.
   */
  lightDay: Record<string, number> | null;
  /** «Мало времени»: под сколько минут сжата и что снято; null — тренировка как есть */
  timeBox: TimeBoxState | null;
  attachedMedia: Record<string, boolean>; // setId -> has media
  /** если включено — когда отдых заканчивается со свёрнутым приложением, бот шлёт сообщение в Telegram */
  restNotifyEnabled: boolean;
  /** последний отмеченный подход — для подсказки «лучше прошлого / рекорд» (не сохраняется) */
  lastDone: { exId: string; setId: string; at: number } | null;
  /**
   * Упражнение, на котором человек остановился в ленте (разбор 03.11.2026, №11): после
   * перезагрузки экран возвращается к нему, а не к первому с несделанными подходами.
   */
  focusActiveId: string | null;
  /** упражнения, о тяжести первого подхода которых уже спросили — второй раз не спрашиваем */
  askedFirst: string[];
  /**
   * Память экрана тренировки, которая должна пережить перезагрузку (как askedFirst):
   * adviceOff — упражнения, где совет веса больше не показываем: человек сам правил вес или
   * повторы или нажал «Поставить»; planReps — план повторов в заголовке, каким он был, когда
   * упражнение впервые легло на экран («4 × 8» не становится «4 × 10» после правки, №15);
   * warmShown — показывать ли разминку: решено один раз, до правки веса (№1).
   */
  adviceOff: string[];
  planReps: Record<string, number>;
  warmShown: Record<string, boolean>;

  /** clock — тренировка уже шла на другом устройстве: секундомер от её старта, а не с нуля (resumedClock) */
  setWorkout: (w: Workout, clock?: { startedAtMs: number; lastActiveAtMs: number }) => void;
  clear: () => void;
  /** «Как в плане» / «Снова легче»: веса несделанных подходов и отметка поправки — с сервера, таймеры не трогаем */
  mergeLoadAdjust: (fresh: Workout) => void;

  // mutations
  stepSetWeight: (exId: string, setId: string, dir: 1 | -1) => void;
  stepSetReps: (exId: string, setId: string, dir: 1 | -1) => void;
  setSetWeight: (exId: string, setId: string, value: number) => void;
  setSetReps: (exId: string, setId: string, value: number) => void;
  /** факт подхода (секундомер планки): только этот подход, план следующих не трогаем */
  recordSetReps: (exId: string, setId: string, value: number) => void;
  cycleSetRpe: (exId: string, setId: string) => void;
  /** «Как прошло?» по упражнению: одна оценка тяжести на все сделанные подходы */
  rateExercise: (exId: string, rpe: number) => void;
  /** Тяжесть одного подхода (RPE = 10 − запас): ответ «сколько ещё мог бы» после подхода. */
  setSetRpe: (exId: string, setId: string, rpe: number) => void;
  /**
   * Новый вес оставшимся подходам упражнения — тем, у кого вес был как у следующего
   * (вручную настроенные не трогаем). Пересчёт по запасу, см. nextSetWeight.
   */
  retargetExercise: (exId: string, fromKg: number, toKg: number) => void;
  /** заметка к подходу; пустая строка стирает её */
  setSetNote: (exId: string, setId: string, note: string) => void;
  /** комментарий к упражнению и ко всей тренировке (пустой стирает) */
  setExerciseNote: (exId: string, note: string) => void;
  setWorkoutNote: (note: string) => void;
  /**
   * Сменили зал: тренировке — зал, тренажёрам — «в прошлый раз» этого зала и веса в
   * несделанных подходах (был здесь — его вес, новый тренажёр — 0: подобрать самому).
   */
  applyGym: (gymId: string, updates: Array<{ id: string; dependent: boolean; prev: { weight: number; reps: number } | null; gym: { newHere: boolean; home: { weight: number; reps: number } | null } | null }>) => void;
  toggleSetDone: (exId: string, setId: string) => void;
  addSet: (exId: string) => void;
  removeSet: (exId: string, setId: string) => void;
  addExercise: (ex: WorkoutExercise) => void;
  removeExercise: (exId: string) => void;
  /** поднять или опустить упражнение в тренировке */
  moveExercise: (exId: string, dir: -1 | 1) => void;
  /** заменить упражнение на месте — та же позиция в списке, не в конец */
  replaceExercise: (oldExId: string, newEx: WorkoutExercise) => void;
  attachMedia: (setId: string) => void;
  /** добавить разминочные подходы перед рабочими (лесенка из калькулятора блинов) */
  prependWarmup: (exId: string, sets: Array<{ weight: number; reps: number }>) => void;
  /** связать упражнение с предыдущим в суперсет (или разорвать, если уже связаны) */
  toggleSupersetWithPrev: (exId: string) => void;

  // timers (driven by a single 1s tick in a hook)
  tick: () => void;
  addRest: (sec: number) => void;
  /** выставить точную длительность отдыха (пресет) вместо накопления +N */
  setRestPreset: (sec: number) => void;
  /** отдых между подходами этого упражнения (кнопка «⏱» на экране упражнения) */
  setExerciseRest: (exId: string, sec: number) => void;
  skipRest: () => void;
  /** убрать «+0:23» после отдыха */
  dismissRestDone: () => void;
  /** «Лёгкий день»: веса несделанных подходов −10 % (до блина) */
  lightenDay: () => void;
  /** вернуть веса как в плане (только у подходов, которые ещё не делали и не правили) */
  undoLightDay: () => void;
  /** сжать эту тренировку под время: программа не меняется, отмеченные подходы остаются */
  applyTimeBox: (minutes: number, plan: TimeBoxPlan) => void;
  /** вернуть как было: снятое встаёт на место, отметки и веса, сделанные с тех пор, не теряются */
  undoTimeBox: () => void;
  /** несделанные подходы одного упражнения легче (×factor, до блина) — «вес тяжеловат»; вернёт новый вес */
  lightenExercise: (exId: string, factor: number) => number | null;
  /** «вес лёгкий» — оставшиеся подходы на шаг блина тяжелее; вернёт вес следующего */
  heavierExercise: (exId: string) => number | null;
  toggleRestNotify: () => void;
  setFocusActive: (exId: string | null) => void;
  markAskedFirst: (exId: string) => void;
  markAdviceOff: (exId: string) => void;
  /** пишет, только если плана для упражнения ещё нет */
  rememberPlan: (exId: string, reps: number) => void;
  /** пишет, только если решения для упражнения ещё нет */
  decideWarm: (exId: string, show: boolean) => void;
  /** запустить отдых заново — после случайного «Выкл» (выбор длительности в шторке отдыха) */
  startRest: (exId: string | null, sec: number) => void;
}

const REST_DEFAULT = 120;

/** Разминочный подход (кнопка «Добавить подходами» у разминки штанги). */
export function isWarmupSet(st: WorkoutSet): boolean {
  return st.setType === 'warmup';
}

function mapExercise(
  w: Workout,
  exId: string,
  fn: (ex: WorkoutExercise) => WorkoutExercise,
): Workout {
  return { ...w, exercises: w.exercises.map((e) => (e.id === exId ? fn(e) : e)) };
}
function mapSet(ex: WorkoutExercise, setId: string, fn: (s: WorkoutSet) => WorkoutSet): WorkoutExercise {
  return { ...ex, sets: ex.sets.map((s) => (s.id === setId ? fn(s) : s)) };
}

/**
 * Поставить значение подходу и протянуть его на следующие ещё не сделанные подходы,
 * у которых было такое же значение. Так рабочий вес задаётся один раз, а вручную
 * настроенные подходы (разминка, дроп-сет) не затираются.
 */
function spreadFrom(ex: WorkoutExercise, setId: string, field: 'weight' | 'reps', to: number): WorkoutExercise {
  const i = ex.sets.findIndex((s) => s.id === setId);
  if (i < 0) return ex;
  const from = ex.sets[i]![field];
  return {
    ...ex,
    sets: ex.sets.map((s, si) => {
      if (si === i) return { ...s, [field]: to };
      if (si > i && !s.done && s[field] === from) return { ...s, [field]: to };
      return s;
    }),
  };
}

/**
 * Тренировка живёт только в памяти, пока не нажато «Завершить» — но плохой wifi в
 * зале роняет вкладку/webview посреди сессии, а не только запрос (Ф4.4.2). Черновик
 * персистится в localStorage (через безопасную обёртку lib/storage.ts — в некоторых
 * webview сам доступ к свойству кидает исключение) и при старте store подхватывается
 * автоматически: WorkoutScreen уже не запускает тренировку заново, если она уже есть
 * в сторе (см. `if (useWorkout.getState().workout) return;`).
 */
export const useWorkout = create<WorkoutState>()(persist((set, get) => ({
  workout: null,
  elapsedSec: 0,
  startedAtMs: null,
  lastActiveAtMs: null,
  idlePaused: false,
  restEndsAtMs: null,
  restStartedAtMs: null,
  restExId: null,
  rest: { active: false, left: 0, total: REST_DEFAULT },
  restDoneAtMs: null,
  lightDay: null,
  timeBox: null,
  attachedMedia: {},
  lastDone: null,
  focusActiveId: null,
  askedFirst: [],
  adviceOff: [],
  planReps: {},
  warmShown: {},
  restNotifyEnabled: false,

  setWorkout: (w, clock) => set({
    workout: w, elapsedSec: 0, startedAtMs: clock?.startedAtMs ?? Date.now(), lastActiveAtMs: clock?.lastActiveAtMs ?? Date.now(), idlePaused: false,
    rest: { active: false, left: 0, total: REST_DEFAULT }, restEndsAtMs: null, restStartedAtMs: null, restDoneAtMs: null, lightDay: null, timeBox: null,
    focusActiveId: null, askedFirst: [], adviceOff: [], planReps: {}, warmShown: {}, lastDone: null,
  }),
  mergeLoadAdjust: (fresh) => {
    const w = get().workout;
    if (!w || w.id !== fresh.id) return;
    const kg = new Map(fresh.exercises.flatMap((e) => e.sets.map((st) => [st.id, st.weight] as const)));
    set({
      workout: {
        ...w,
        loadAdjust: fresh.loadAdjust ?? null,
        exercises: w.exercises.map((e) => ({
          ...e,
          sets: e.sets.map((st) => (!st.done && st.id && kg.has(st.id) ? { ...st, weight: kg.get(st.id)! } : st)),
        })),
      },
    });
  },
  clear: () => set({
    workout: null, elapsedSec: 0, startedAtMs: null, lastActiveAtMs: null, idlePaused: false, restEndsAtMs: null, restStartedAtMs: null,
    rest: { active: false, left: 0, total: REST_DEFAULT }, attachedMedia: {}, restDoneAtMs: null, lightDay: null, timeBox: null,
    focusActiveId: null, askedFirst: [], adviceOff: [], planReps: {}, warmShown: {}, lastDone: null,
  }),

  /**
   * Вес подхода тянет за собой следующие: тренер выставляет рабочий вес один раз,
   * а не крутит степпер заново на каждом подходе. Меняются только ещё не сделанные
   * подходы, у которых вес такой же, как был у правленого — то есть индивидуально
   * настроенные подходы (дроп-сеты, разминка) остаются как есть.
   */
  stepSetWeight: (exId, setId, dir) => {
    const w = get().workout;
    if (!w) return;
    set({
      workout: mapExercise(w, exId, (ex) => {
        const cur = ex.sets.find((s) => s.id === setId);
        // шаг под снаряд: гантели, гири и лёгкие веса — по килограмму, остальное — 2,5 кг;
        // вниз шаг считаем от веса чуть ниже, чтобы 10 → 9, а не 7,5 (и обратно 9 → 10)
        return cur ? spreadFrom(ex, setId, 'weight', stepWeight(cur.weight, dir, loadStep(dir < 0 ? cur.weight - 0.01 : cur.weight, perHandWeight(ex.name)))) : ex;
      }),
    });
  },
  stepSetReps: (exId, setId, dir) => {
    const w = get().workout;
    if (!w) return;
    set({
      workout: mapExercise(w, exId, (ex) => {
        const cur = ex.sets.find((s) => s.id === setId);
        // упражнение на время: в reps секунды, шаг — 5 с (планка по секунде не прибавляется)
        const next = isTimedExercise(ex.name) ? Math.max(5, Math.round(cur?.reps ?? 0) + dir * 5) : stepReps(cur?.reps ?? 0, dir);
        return cur ? spreadFrom(ex, setId, 'reps', next) : ex;
      }),
    });
  },
  // прямой ввод числа ведёт себя как степпер: значение тянется на следующие
  // несделанные подходы с прежним весом/повторами (см. stepSetWeight)
  setSetWeight: (exId, setId, value) => {
    const w = get().workout;
    if (!w || !Number.isFinite(value) || value < 0) return;
    haptics.selection();
    // до сотых: 41,25 остаётся 41,25 (было до десятых — 41,3)
    const to = Math.round(value * 100) / 100;
    set({ workout: mapExercise(w, exId, (ex) => spreadFrom(ex, setId, 'weight', to)) });
  },
  setSetReps: (exId, setId, value) => {
    const w = get().workout;
    if (!w || !Number.isFinite(value) || value < 0) return;
    haptics.selection();
    set({ workout: mapExercise(w, exId, (ex) => spreadFrom(ex, setId, 'reps', Math.round(value))) });
  },
  recordSetReps: (exId, setId, value) => {
    const w = get().workout;
    if (!w || !Number.isFinite(value) || value < 0) return;
    set({ workout: mapExercise(w, exId, (ex) => mapSet(ex, setId, (st) => ({ ...st, reps: Math.round(value) }))) });
  },
  cycleSetRpe: (exId, setId) => {
    const w = get().workout;
    if (!w) return;
    haptics.selection();
    set({ workout: mapExercise(w, exId, (ex) => mapSet(ex, setId, (s) => ({ ...s, rpe: cycleRpe(s.rpe) }))) });
  },
  rateExercise: (exId, rpe) => {
    const w = get().workout;
    if (!w) return;
    haptics.selection();
    set({ workout: mapExercise(w, exId, (ex) => ({ ...ex, sets: ex.sets.map((s) => (s.done ? { ...s, rpe } : s)) })) });
  },
  setSetRpe: (exId, setId, rpe) => {
    const w = get().workout;
    if (!w || !Number.isFinite(rpe)) return;
    set({ workout: mapExercise(w, exId, (ex) => mapSet(ex, setId, (s) => ({ ...s, rpe: Math.min(10, Math.max(1, rpe)) }))) });
  },
  retargetExercise: (exId, fromKg, toKg) => {
    const w = get().workout;
    if (!w || !(toKg > 0) || fromKg === toKg) return;
    haptics.selection();
    set({
      workout: mapExercise(w, exId, (ex) => ({
        ...ex,
        sets: ex.sets.map((s) => (!s.done && s.weight === fromKg ? { ...s, weight: toKg } : s)),
      })),
    });
  },
  setSetNote: (exId, setId, note) => {
    const w = get().workout;
    if (!w) return;
    const trimmed = note.trim().slice(0, 280);
    haptics.selection();
    set({ workout: mapExercise(w, exId, (ex) => mapSet(ex, setId, (s) => ({ ...s, note: trimmed || null }))) });
  },
  setExerciseNote: (exId, note) => {
    const w = get().workout;
    if (!w) return;
    const trimmed = note.trim().slice(0, 500);
    haptics.selection();
    set({ workout: mapExercise(w, exId, (ex) => ({ ...ex, note: trimmed || null })) });
  },
  applyGym: (gymId, updates) => {
    const w = get().workout;
    if (!w) return;
    const byId = new Map(updates.map((u) => [u.id, u]));
    set({
      workout: {
        ...w,
        gymId,
        exercises: w.exercises.map((ex) => {
          const u = byId.get(ex.id);
          if (!u || !u.dependent) return ex;
          const weight = u.prev?.weight ?? 0;
          return { ...ex, prev: u.prev, gym: u.gym, sets: ex.sets.map((s) => (s.done ? s : { ...s, weight })) };
        }),
      },
    });
  },
  setWorkoutNote: (note) => {
    const w = get().workout;
    if (!w) return;
    const trimmed = note.trim().slice(0, 1000);
    haptics.selection();
    set({ workout: { ...w, note: trimmed || null } });
  },
  toggleSetDone: (exId, setId) => {
    const w = get().workout;
    if (!w) return;
    let nowDone = false;
    const next = mapExercise(w, exId, (ex) =>
      mapSet(ex, setId, (s) => {
        nowDone = !s.done;
        // без ответа — 8: так считают усталость и журнал; прибавка читает это как «ответа нет» (next-session.ts)
        return { ...s, done: nowDone, rpe: nowDone && s.rpe == null ? UNANSWERED_RPE : s.rpe };
      }),
    );
    const marked = next.exercises.find((e) => e.id === exId)?.sets.find((x) => x.id === setId);
    // разминка — не зачёт: без подсказки «рекорд», без частиц, отдых короче
    const isWarm = !!marked && isWarmupSet(marked);
    set({ workout: next, ...(nowDone && !isWarm ? { lastDone: { exId, setId, at: Date.now() } } : {}) });
    if (!nowDone) {
      // сняли отметку (случайное касание) — вместе с ней уходят её последствия: таймер отдыха
      // этого упражнения и подсказка «рекорд» / «лучше прошлого» (разбор 03.11.2026, №3)
      const st = get();
      const patch: Partial<WorkoutState> = {};
      if (st.lastDone?.setId === setId) patch.lastDone = null;
      if (st.restExId === exId && (st.rest.active || st.restDoneAtMs != null)) {
        Object.assign(patch, { rest: { active: false, left: 0, total: st.rest.total }, restEndsAtMs: null, restStartedAtMs: null, restDoneAtMs: null, restExId: null });
      }
      if (Object.keys(patch).length) set(patch);
      return;
    }
    haptics.impact('medium');
    // суперсет: если у упражнения есть «пара» дальше по связке — отдыха нет,
    // тренер сразу переходит к следующему упражнению. Отдых — только после
    // последнего упражнения связки (или у обычного одиночного упражнения).
    const cur = next.exercises.find((e) => e.id === exId);
    const grp = cur?.supersetGroup ?? null;
    const hasNextInGroup = grp != null
      && next.exercises.some((e) => e.supersetGroup === grp && e.orderIndex > (cur?.orderIndex ?? 0));
    // отдых — свой у каждого упражнения: из программы (3 мин после тяжёлой базы,
    // минута после пресса) или тот, что человек выбрал в таймере в прошлый раз.
    // Раньше всегда было 2 минуты, а назначенный программой отдых терялся.
    const dur = isWarm ? Math.min(cur?.restSeconds ?? REST_DEFAULT, 60) : (cur?.restSeconds ?? REST_DEFAULT);
    // последний подход тренировки — отдыхать уже не перед чем: таймер не запускаем
    // (он ложился поверх «Все подходы записаны» и карточки прогресса — разбор 12.10.2026);
    // неотмеченная разминка в счёт не идёт
    const allDoneNow = next.exercises.every((e) => e.sets.every((x) => x.done || isWarmupSet(x)));
    set(hasNextInGroup || allDoneNow
      ? { rest: { active: false, left: 0, total: dur }, restEndsAtMs: null, restExId: null, restDoneAtMs: null }
      : {
          rest: { active: true, left: dur, total: dur },
          restEndsAtMs: Date.now() + dur * 1000,
          restStartedAtMs: Date.now(),
          restExId: exId,
          restDoneAtMs: null,
        });
  },
  prependWarmup: (exId, warm) => {
    const w = get().workout;
    if (!w || warm.length === 0) return;
    set({
      workout: mapExercise(w, exId, (ex) => {
        const rnd = () => Math.random().toString(36).slice(2, 8);
        // разминочные помечаем setType: в тоннаж, усталость и рекорды они не идут
        const warmSets = warm.map((s, i) => ({
          id: `set_${rnd()}`, setIndex: i + 1, weight: s.weight, reps: s.reps,
          rpe: null, done: false, setType: 'warmup' as const,
        }));
        const rest = ex.sets.map((s, i) => ({ ...s, setIndex: warmSets.length + i + 1 }));
        return { ...ex, sets: [...warmSets, ...rest] };
      }),
    });
    haptics.selection();
  },
  addSet: (exId) => {
    const w = get().workout;
    if (!w) return;
    set({
      workout: mapExercise(w, exId, (ex) => {
        const last = ex.sets[ex.sets.length - 1];
        return {
          ...ex,
          sets: [
            ...ex.sets,
            {
              id: `set_${Math.random().toString(36).slice(2, 8)}`,
              setIndex: ex.sets.length + 1,
              weight: last?.weight ?? 0,
              reps: last?.reps ?? 0,
              rpe: null,
              done: false,
            },
          ],
        };
      }),
    });
  },
  removeSet: (exId, setId) => {
    const w = get().workout;
    if (!w) return;
    haptics.impact('light');
    set({
      workout: mapExercise(w, exId, (ex) => ({
        ...ex,
        sets: ex.sets.filter((s) => s.id !== setId).map((s, i) => ({ ...s, setIndex: i + 1 })),
      })),
    });
  },
  addExercise: (ex) => {
    const w = get().workout;
    if (!w) return;
    set({ workout: { ...w, exercises: [...w.exercises, ex] } });
  },
  removeExercise: (exId) => {
    const w = get().workout;
    if (!w) return;
    set({ workout: { ...w, exercises: w.exercises.filter((e) => e.id !== exId) }, ...forgetExercise(get(), exId) });
  },
  moveExercise: (exId, dir) => {
    const w = get().workout;
    if (!w) return;
    const exs = [...w.exercises].sort((a, b) => a.orderIndex - b.orderIndex);
    const i = exs.findIndex((e) => e.id === exId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= exs.length) return;
    [exs[i], exs[j]] = [exs[j]!, exs[i]!];
    // номера — подряд с единицы; из суперсета переставленное выходит: связка держится на соседстве
    set({ workout: { ...w, exercises: exs.map((e, k) => ({ ...e, orderIndex: k + 1, ...(e.id === exId ? { supersetGroup: null } : {}) })) } });
  },
  replaceExercise: (oldExId, newEx) => {
    const w = get().workout;
    if (!w) return;
    set({
      workout: {
        ...w,
        exercises: w.exercises.map((e) => (e.id === oldExId ? { ...newEx, orderIndex: e.orderIndex } : e)),
      },
      // план, разминка и совет были для прежнего упражнения — новое (даже с тем же id) решает заново
      ...forgetExercise(get(), oldExId),
    });
  },
  toggleSupersetWithPrev: (exId) => {
    const w = get().workout;
    if (!w) return;
    const exs = [...w.exercises].sort((a, b) => a.orderIndex - b.orderIndex);
    const idx = exs.findIndex((e) => e.id === exId);
    if (idx <= 0) return; // нет предыдущего — связывать не с чем
    const cur = exs[idx]!;
    const prev = exs[idx - 1]!;
    let nextExs: WorkoutExercise[];
    if (cur.supersetGroup && cur.supersetGroup === prev.supersetGroup) {
      // уже в связке с предыдущим → разрываем текущее
      const grp = cur.supersetGroup;
      nextExs = exs.map((e) => (e.id === exId ? { ...e, supersetGroup: null } : e));
      // если в группе остался единственный участник — снимаем метку и с него
      const left = nextExs.filter((e) => e.supersetGroup === grp);
      if (left.length === 1) nextExs = nextExs.map((e) => (e.supersetGroup === grp ? { ...e, supersetGroup: null } : e));
    } else {
      // связываем текущее с предыдущим (переиспользуем группу предыдущего или создаём новую)
      const grp = prev.supersetGroup ?? `ss_${Math.random().toString(36).slice(2, 7)}`;
      nextExs = exs.map((e) => (e.id === exId || e.id === prev.id ? { ...e, supersetGroup: grp } : e));
    }
    haptics.selection();
    set({ workout: { ...w, exercises: nextExs } });
  },
  attachMedia: (setId) => {
    set((st) => ({ attachedMedia: { ...st.attachedMedia, [setId]: true } }));
  },

  /**
   * Тик считает время по часам, а не «плюс секунда за вызов»: браузер тормозит
   * таймеры в фоне (свёрнутый Telegram, другая вкладка), и счётчик отставал бы
   * от реальной длительности тренировки и отдыха.
   */
  tick: () => {
    const st = get();
    if (!st.workout) return;
    const now = Date.now();
    // на паузе секундомер стоит на времени последнего подхода, а не копит часы
    const clock = workoutClock(st, now);
    const patch: Partial<WorkoutState> = {
      elapsedSec: st.startedAtMs ? clock.activeSec : st.elapsedSec + 1,
      idlePaused: clock.paused,
    };
    if (st.rest.active && st.restEndsAtMs) {
      const left = Math.ceil((st.restEndsAtMs - now) / 1000);
      if (left <= 0) {
        // Конец отдыха должен чувствоваться рукой, телефон часто лежит на скамье
        // экраном вниз: «успех» и два плотных толчка следом, плюс тост на экране.
        haptics.success();
        playSound('go');
        setTimeout(() => haptics.impact('heavy'), 220);
        setTimeout(() => haptics.impact('heavy'), 420);
        if (typeof document === 'undefined' || !document.hidden) useApp.getState().toast('Отдых окончен — следующий подход');
        patch.rest = { active: false, left: 0, total: st.rest.total };
        patch.restEndsAtMs = null;
        patch.restStartedAtMs = null;
        // от настоящего конца отдыха, а не от момента, когда приложение проснулось: свернули на минуту —
        // «Отдых окончен +1:00», а не «+0:03» (разбор 03.11.2026, №10)
        patch.restDoneAtMs = Math.min(now, st.restEndsAtMs);
        // свёрнутое приложение — вибрации и звука не видно, а push Telegram Mini
        // App не даёт: единственный способ достучаться — сообщение от бота
        if (st.restNotifyEnabled && typeof document !== 'undefined' && document.hidden) {
          api.notifyRestOver().catch(() => {});
        }
      } else if (left !== st.rest.left) {
        patch.rest = { ...st.rest, left };
        // 3-2-1: пора брать снаряд — лёгкий тик рукой и едва слышный звук
        if (left <= 3) {
          haptics.impact('light');
          playSound('tick');
        }
      }
    }
    set(patch);
  },
  addRest: (sec) => set((st) => {
    // «−15» не уводит в минус: осталось меньше — отдых просто закончен
    if (sec < 0 && st.rest.left + sec <= 0) return { rest: { ...st.rest, active: false, left: 0 }, restEndsAtMs: null, restStartedAtMs: null, restDoneAtMs: Date.now() };
    return {
      rest: { ...st.rest, active: true, left: st.rest.left + sec },
      restEndsAtMs: (st.restEndsAtMs ?? Date.now()) + sec * 1000,
      restDoneAtMs: null,
    };
  }),
  /**
   * Пресет меняет длительность текущего отдыха, а не начинает его заново:
   * раньше переключение «120с → 90с» посреди отдыха сбрасывало отсчёт, и
   * пауза выходила длиннее, чем оба варианта.
   */
  setRestPreset: (sec) => {
    haptics.selection();
    const st = get();
    const startedAt = st.restStartedAtMs ?? Date.now();
    const endsAt = startedAt + sec * 1000;
    const left = Math.ceil((endsAt - Date.now()) / 1000);
    // выбранный отдых запоминается упражнению: следующие его подходы — с ним же
    const w = st.workout;
    const workout = w && st.restExId
      ? { ...w, exercises: w.exercises.map((e) => (e.id === st.restExId ? { ...e, restSeconds: sec } : e)) }
      : w;
    if (left <= 0) {
      // новая длительность уже прошла — отдых закончен
      set({ workout, rest: { active: false, left: 0, total: sec }, restEndsAtMs: null, restStartedAtMs: null });
      return;
    }
    set({ workout, rest: { active: true, left, total: sec }, restEndsAtMs: endsAt, restStartedAtMs: startedAt });
  },
  setExerciseRest: (exId, sec) => {
    const st = get();
    // идёт отдых этого же упражнения — меняем и его, как пресет в таймере
    if (st.rest.active && st.restExId === exId) { get().setRestPreset(sec); return; }
    haptics.selection();
    set((s) => ({
      workout: s.workout
        ? { ...s.workout, exercises: s.workout.exercises.map((e) => (e.id === exId ? { ...e, restSeconds: sec } : e)) }
        : s.workout,
    }));
  },
  skipRest: () => set((st) => ({ rest: { ...st.rest, active: false, left: 0 }, restEndsAtMs: null, restStartedAtMs: null, restDoneAtMs: null })),
  dismissRestDone: () => set({ restDoneAtMs: null }),
  lightenDay: () => {
    const st = get();
    const w = st.workout;
    if (!w || st.lightDay) return;
    const original: Record<string, number> = {};
    const exercises = w.exercises.map((ex) => ({
      ...ex,
      sets: ex.sets.map((s) => {
        if (s.done || !(s.weight > 0) || !s.id) return s;
        // лёгкие веса и гантели — шагом 1 кг, штанга — 2,5 кг
        const step = loadStep(s.weight, perHandWeight(ex.name));
        const next = Math.max(step, Math.round((s.weight * 0.9) / step) * step);
        if (next >= s.weight) return s;
        original[s.id] = s.weight;
        return { ...s, weight: next };
      }),
    }));
    if (!Object.keys(original).length) return;
    haptics.success();
    set({ workout: { ...w, exercises }, lightDay: original });
  },
  heavierExercise: (exId) => {
    const w = get().workout;
    if (!w) return null;
    let first: number | null = null;
    const exercises = w.exercises.map((ex) => (ex.id !== exId ? ex : {
      ...ex,
      sets: ex.sets.map((s) => {
        if (s.done || !(s.weight > 0)) return s;
        // шаг как у кнопок «−/+»: гантели и лёгкие веса — по килограмму, остальное — по 2,5
        const next = +(s.weight + loadStep(s.weight, perHandWeight(ex.name))).toFixed(2);
        first ??= next;
        return { ...s, weight: next };
      }),
    }));
    if (first == null) return null;
    haptics.selection();
    set({ workout: { ...w, exercises } });
    return first;
  },
  lightenExercise: (exId, factor) => {
    const w = get().workout;
    if (!w) return null;
    let first: number | null = null;
    const exercises = w.exercises.map((ex) => (ex.id !== exId ? ex : {
      ...ex,
      sets: ex.sets.map((s) => {
        if (s.done || !(s.weight > 0)) return s;
        const step = loadStep(s.weight, perHandWeight(ex.name));
        const next = Math.max(step, Math.round((s.weight * factor) / step) * step);
        if (next >= s.weight) return s;
        first ??= next;
        return { ...s, weight: next };
      }),
    }));
    if (first == null) return null;
    haptics.selection();
    set({ workout: { ...w, exercises } });
    return first;
  },
  undoLightDay: () => {
    const st = get();
    const w = st.workout;
    if (!w || !st.lightDay) return;
    const was = st.lightDay;
    haptics.selection();
    set({
      workout: { ...w, exercises: w.exercises.map((ex) => ({ ...ex, sets: ex.sets.map((s) => (!s.done && s.id && was[s.id] != null ? { ...s, weight: was[s.id]! } : s)) })) },
      lightDay: null,
    });
  },
  applyTimeBox: (minutes, plan) => {
    const st = get();
    const w = st.workout;
    if (!w || plan.unchanged) return;
    // повторное сжатие считается от того, что есть сейчас, а вернуть можно к самому началу
    const was = st.timeBox;
    const removed: TimeBoxState['removed'] = was ? [...was.removed] : [];
    const restored: TimeBoxState['rest'] = was ? { ...was.rest } : {};
    const exercises: WorkoutExercise[] = [];
    for (const ex of w.exercises) {
      if (plan.removedExercises.includes(ex.id)) {
        removed.push({ exercise: ex, sets: null });
        continue;
      }
      const drop = new Set(plan.removedSets[ex.id] ?? []);
      const nextRest = plan.rest[ex.id];
      if (nextRest != null && restored[ex.id] === undefined) restored[ex.id] = ex.restSeconds ?? null;
      if (!drop.size && nextRest == null) { exercises.push(ex); continue; }
      if (drop.size) removed.push({ exercise: ex, sets: ex.sets.filter((_, i) => drop.has(i)) });
      exercises.push({
        ...ex,
        ...(nextRest != null ? { restSeconds: nextRest } : {}),
        sets: ex.sets.filter((_, i) => !drop.has(i)).map((x, i) => ({ ...x, setIndex: i + 1 })),
      });
    }
    haptics.selection();
    set({
      workout: { ...w, exercises },
      timeBox: { minutes, minutesAfter: plan.minutesAfter, fits: plan.fits, removed, rest: restored },
    });
  },
  undoTimeBox: () => {
    const st = get();
    const w = st.workout;
    const box = st.timeBox;
    if (!w || !box) return;
    let exercises = w.exercises.map((ex) => {
      const backRest = box.rest[ex.id];
      return backRest !== undefined ? { ...ex, restSeconds: backRest } : ex;
    });
    // с конца: упражнение, у которого сняли подходы, а потом убрали целиком, вернётся со всеми
    for (const item of [...box.removed].reverse()) {
      const at = exercises.findIndex((e) => e.id === item.exercise.id);
      if (!item.sets) {
        if (at >= 0) continue;
        const pos = exercises.findIndex((e) => e.orderIndex > item.exercise.orderIndex);
        const back = box.rest[item.exercise.id] !== undefined ? { ...item.exercise, restSeconds: box.rest[item.exercise.id] } : item.exercise;
        exercises = pos < 0 ? [...exercises, back] : [...exercises.slice(0, pos), back, ...exercises.slice(pos)];
        continue;
      }
      if (at < 0) continue;
      const cur = exercises[at]!;
      exercises = exercises.map((e, i) => (i === at ? { ...cur, sets: [...cur.sets, ...item.sets!].map((x, n) => ({ ...x, setIndex: n + 1 })) } : e));
    }
    haptics.selection();
    set({ workout: { ...w, exercises }, timeBox: null });
  },
  toggleRestNotify: () => { haptics.selection(); set((st) => ({ restNotifyEnabled: !st.restNotifyEnabled })); },
  setFocusActive: (exId) => { if (get().focusActiveId !== exId) set({ focusActiveId: exId }); },
  markAskedFirst: (exId) => set((st) => (st.askedFirst.includes(exId) ? st : { askedFirst: [...st.askedFirst, exId] })),
  markAdviceOff: (exId) => set((st) => (st.adviceOff.includes(exId) ? st : { adviceOff: [...st.adviceOff, exId] })),
  rememberPlan: (exId, reps) => set((st) => (exId in st.planReps ? st : { planReps: { ...st.planReps, [exId]: reps } })),
  decideWarm: (exId, show) => set((st) => (exId in st.warmShown ? st : { warmShown: { ...st.warmShown, [exId]: show } })),
  startRest: (exId, sec) => {
    const now = Date.now();
    set({ rest: { active: true, left: sec, total: sec }, restEndsAtMs: now + sec * 1000, restStartedAtMs: now, restExId: exId, restDoneAtMs: null });
  },
}), {
  name: 'fit.workout.draft',
  storage: createJSONStorage(() => ({
    getItem: storageGet,
    setItem: storageSet,
    removeItem: storageRemove,
  })),
  partialize: (st) => ({
    workout: st.workout,
    elapsedSec: st.elapsedSec,
    startedAtMs: st.startedAtMs,
    lastActiveAtMs: st.lastActiveAtMs,
    restEndsAtMs: st.restEndsAtMs,
    restStartedAtMs: st.restStartedAtMs,
    restExId: st.restExId,
    rest: st.rest,
    lightDay: st.lightDay,
    timeBox: st.timeBox,
    attachedMedia: st.attachedMedia,
    restNotifyEnabled: st.restNotifyEnabled,
    focusActiveId: st.focusActiveId,
    askedFirst: st.askedFirst,
    adviceOff: st.adviceOff,
    planReps: st.planReps,
    warmShown: st.warmShown,
  }),
}));

/** Упражнение убрали или заменили: память экрана о нём (план, разминка, совет) больше не нужна. */
function forgetExercise(st: Pick<WorkoutState, 'adviceOff' | 'planReps' | 'warmShown'>, exId: string) {
  const { [exId]: _plan, ...planReps } = st.planReps;
  const { [exId]: _warm, ...warmShown } = st.warmShown;
  return { adviceOff: st.adviceOff.filter((id) => id !== exId), planReps, warmShown };
}

/** Часы тренировки — расчёт в @fit/domain (workout-clock.ts, с тестами). */
export function workoutClock(st: Pick<WorkoutState, 'startedAtMs' | 'lastActiveAtMs' | 'elapsedSec'>, now = Date.now()) {
  return domainClock(st, now);
}

/** Тренировку продолжают на другом устройстве: секундомер от её старта на сервере (domain/workout-clock.ts). */
export function resumedClock(w: { startedAt: string | null; lastActiveAt?: string | null }, now = Date.now()) {
  return domainResumedClock(w, now);
}

/** Что считаем действием: число упражнений и подходов, отметки и цифры сделанных подходов. */
function activitySig(w: Workout): string {
  return `${w.exercises.length}|${w.exercises.map((e) => `${e.sets.length}:${e.sets.map((x) => (x.done ? `${x.weight}x${x.reps}` : '-')).join(',')}`).join('|')}`;
}

// Любое действие в той же тренировке — отметка времени. После паузы секундомер идёт дальше
// с того же места: простой вычитается сдвигом начала. Загрузка черновика из памяти телефона
// и новая тренировка сюда не попадают (до них тренировки в хранилище не было).
useWorkout.subscribe((st, prev) => {
  if (!st.workout || !prev.workout || st.workout === prev.workout || st.workout.id !== prev.workout.id) return;
  if (activitySig(st.workout) === activitySig(prev.workout)) return;
  useWorkout.setState({ ...resumeAfterIdle({ startedAtMs: st.startedAtMs, lastActiveAtMs: prev.lastActiveAtMs, elapsedSec: st.elapsedSec }, Date.now()), idlePaused: false });
});
