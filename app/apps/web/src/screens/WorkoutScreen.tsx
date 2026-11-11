import { flushWorkoutSync, resumeWorkoutSync, settleWorkoutSync, timeBoxFor, touchedFor } from '../lib/workoutSync.js';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { perHandLabel } from '../lib/perHand.js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/index.js';
import { computeDelta, caloriesBurned, formatClock, rpeColor, rpeWord, workoutToTsv, workoutTotals, roundToPlate, pluralRu, duelScore, timeBoxPlan } from '@fit/domain';
import { MUSCLE_GROUPS, EXERCISES } from '@fit/shared/data';
import type { MuscleSlug } from '@fit/shared';
import type { ClientProgram, ParsedWorkout, Workout, WorkoutExercise, WorkoutSet } from '@fit/shared';
import type { StartedWorkout } from '../api/types.js';
import { isTimedExercise, fmtSeconds } from '@fit/shared';
import { withTransition } from '../lib/transitions.js';
import { useApp, useIsSelf } from '../store/app.js';
import { burstAtPointer } from '../lib/fx.js';
import { useOverlay } from '../store/ui.js';
import { useWorkout, workoutClock, isWarmupSet } from '../store/workout.js';
import { takeStartedWorkout } from '../lib/startedWorkout.js';
import { haptics, setClosingConfirmation, setVerticalSwipesEnabled } from '../platform/telegram.js';
import { copyText } from '../lib/clipboard.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { Header } from '../components/Header.js';
import { errorText, inClientVoice, isNetworkError } from '../lib/errors.js';
import { reportError } from '../lib/errorReport.js';
import { useBottomStack } from '../lib/bottomStack.js';
import { LoadHeatmap } from '../components/LoadHeatmap.js';
import { WorkoutSheet } from '../components/WorkoutSheet.js';
import { Icon, type IconName } from '../components/Icon.js';
import { Card, Button, Pill, Stepper, Ring, Skeleton, EmptyState, ProgressBar, Segmented, Sheet, ListCard, ListRow, MoreButton } from '../components/ui.js';
import { TechniqueThumb } from '../components/TechniqueThumb.js';
import { SwipeToDelete } from '../components/SwipeToDelete.js';
import { GymMode } from '../components/GymMode.js';
import { FocusWorkout } from '../components/FocusWorkout.js';
import { WorkoutModeSwitch } from '../components/WorkoutModeSwitch.js';
import { exerciseDuel } from '../components/WorkoutExtras.js';
import { ActionGrid, type ActionGroup } from '../components/ActionGrid.js';
import { TimeBoxBanner, WorkoutTimeBoxSheet } from '../components/TimeBoxSheet.js';
import { setPendingTimeBox, takePendingTimeBox, timeBoxReport, workoutPlanInput, workoutRoles } from '../lib/timeBox.js';
import { CommentSheet, type CommentTarget } from '../components/CommentSheet.js';
import { GymSheet } from '../components/GymSheet.js';
import { WorkoutSwapSheet } from '../components/WorkoutSwapSheet.js';
import { useRisingEdge } from '../lib/motion.js';
import { DayAdjustBanner } from '../components/DayAdjustBanner.js';
import { SetFeedbackToast } from '../components/SetFeedbackToast.js';
import { playSound } from '../lib/sound.js';
import { rain } from '../lib/confetti.js';

const DEFAULT_BODY_KG = 80;
const REST_PRESETS = [60, 90, 120, 180];

function randId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
}

/** «60×8» — или «45 с» у упражнения на время (с весом — «10 кг · 45 с»), без веса — «12 повт.». */
export function setLabel(name: string, weight: number, reps: number): string {
  // «57,5×8», а не «57.5×8»: дробный вес по-русски — с запятой
  const kg = String(weight).replace('.', ',');
  if (!isTimedExercise(name)) return weight > 0 ? `${kg}×${reps}` : `${reps} повт.`;
  return weight > 0 ? `${kg} кг · ${fmtSeconds(reps)}` : fmtSeconds(reps);
}

function muscleName(slug: MuscleSlug | string): string {
  return MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
}

export function WorkoutScreen() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const templateId = params.get('tpl') ?? undefined;
  const programWeek = params.get('pw') ? Number(params.get('pw')) : undefined;
  const programDay = params.get('pd') ? Number(params.get('pd')) : undefined;
  const repeatWorkoutId = params.get('repeat') ?? undefined;
  const editWorkoutId = params.get('edit') ?? undefined; // правка уже завершённой тренировки
  // запись из расписания: тренировка начинается из неё самой (planned → in_progress),
  // и запись уходит из «Сегодня» и календаря, а не висит там весь день
  const sessionId = params.get('session') ?? undefined;
  const qc = useQueryClient();
  const show = useOverlay((s) => s.show);
  const toast = useApp((s) => s.toast);
  const prompt = useApp((s) => s.prompt);
  const confirm = useApp((s) => s.confirm);
  const viewRole = useApp((s) => s.viewRole);
  const [completing, setCompleting] = useState(false);
  // Тренировка и так вся локальная до «Завершить» (см. store/workout.ts) — отметки
  // подходов уже не боятся обрыва связи. Единственный момент, где связь реально
  // нужна, — сама отправка на сервер. Раньше неудача там означала «нажми ещё раз
  // сам, когда вспомнишь»: тост пропадал через пару секунд, а связь в зале может
  // вернуться не сразу. Теперь неудачную отправку помним и повторяем сами по
  // событию 'online' — без повторного нажатия.
  // null — всё хорошо; network — нет связи (повторим сами); server — сервер отказал
  // (показываем причину); lost — такой тренировки на сервере нет и сохранить её некуда
  // (например, начата в демо «Глазами клиента»). Раньше всё это было «Нет связи».
  const [sendFailed, setSendFailed] = useState<null | { kind: 'network' | 'server' | 'lost'; text: string }>(null);
  // Экран клиента `/clients/:id` не входит в таб-роуты (нет ID вкладки) — нижняя
  // навигация после completeWorkout молча исчезала бы, и вернуться на список
  // можно было только кнопкой «назад», которая вела обратно в завершённую
  // тренировку (жалоба: «после тренировки не получается сразу выйти на главный
  // экран»). Идём сразу на список/домой, а не на карточку клиента.
  const homeRoute = viewRole === 'client' ? '/me' : '/clients';
  const clientView = viewRole === 'client';
  const isSelf = useIsSelf();
  const coachedClient = viewRole === 'client' && !isSelf;
  const { data: weekLoad } = useQuery({
    queryKey: ['muscle-week', id],
    queryFn: () => api.getMuscleWeek(id),
  });
  // док сам сворачивается через несколько секунд: время видно, но подходы не закрыты
  // Во время тренировки на экране только подходы. Всё, что нужно раз за сессию
  // (вид, разбор, копия таблицей, шаблон, заметки, карта нагрузки), — в «Ещё».
  const [sheet, setSheet] = useState<'more' | 'text' | 'heat' | 'exit' | 'finish' | null>(null);
  const [rareOpen, setRareOpen] = useState(false);
  // что сделать перед завершением из шторки «Завершить?» (режим зала закрывается только тогда);
  // хук — здесь, наверху: ниже есть ранний выход, и хук после него ломал порядок хуков React
  const beforeFinish = useRef<(() => void) | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  // замена упражнения — своей шторкой поверх тренировки (база открывалась под экраном)
  const [swapEx, setSwapEx] = useState<WorkoutExercise | null>(null);
  const [cancelling, setCancelling] = useState(false);
  // Тренировка всегда начинается в режиме зала (владелец 06.10.2026: «чтобы ведение было
  // сразу как режим зала»). Раньше «Показать списком» запоминался навсегда, и следующая
  // тренировка открывалась мелким листом. Теперь запоминается только КАКОЙ режим зала —
  // «по одному упражнению» (focus) или «по одному подходу» (gym), а список — на эту
  // тренировку. С 08.10.2026 (свежий разбор) у тренера и клиента один экран по умолчанию —
  // «по одному упражнению», с теми же подписями; «по одному подходу» — по выбору у обоих.
  const [zoneMode, setZoneModeState] = useState<'focus' | 'gym'>(() => {
    const v = storageGet('fit.workout.mode');
    return v === 'focus' || v === 'gym' ? v : 'focus';
  });
  const setZoneMode = useCallback((m: 'focus' | 'gym') => {
    setZoneModeState(m);
    storageSet('fit.workout.mode', m);
    setListForState(null);
    storageSet('fit.workout.listFor', '');
  }, []);
  // для какой тренировки выбран список (id) — у следующей снова режим зала
  const [listFor, setListForState] = useState<string | null>(() => storageGet('fit.workout.listFor') || null);
  const showList = useCallback((workoutId: string) => {
    setListForState(workoutId);
    storageSet('fit.workout.listFor', workoutId);
  }, []);
  const backToZone = useCallback(() => {
    setListForState(null);
    storageSet('fit.workout.listFor', '');
  }, []);
  // после «Завершить» в режиме зала он закрывается на экране (итог и баннер «нет связи» — под ним)
  const [zoneClosed, setZoneClosed] = useState(false);
  // комментарий: к подходу, упражнению или тренировке — одной шторкой
  const [comment, setComment] = useState<CommentTarget | null>(null);
  // залы: у тренажёров в каждом зале свои веса
  const [gymsOpen, setGymsOpen] = useState(false);
  // Вид тренировки: «лист» (таблица) по умолчанию — ради него всё и затевалось,
  // карточки остаются для тех, кому важнее крупные кнопки и фото техники.
  // через lib/storage, а не localStorage напрямую: в Telegram Web (чужой iframe)
  // бросает само обращение к localStorage — экран тренировки падал бы целиком
  // Вид списка — один, «лист». «Карточки» были четвёртым видом тренировки, спрятанным в
  // «Ещё» (разбор 12.10.2026): видов три — «Упражнение · Подход · Список», и хватит.
  const view = 'sheet' as 'sheet' | 'cards';

  const workout = useWorkout((s) => s.workout);
  // «Завершить» с карточки забытой тренировки на главной (?finish=1): сразу спрашиваем про
  // завершение — недоделанное покажет шторку «Сделано 6 из 11», сделанное завершится само
  const wantFinish = params.get('finish') === '1';
  const askedFinish = useRef(false);
  useEffect(() => {
    if (!wantFinish || !workout || askedFinish.current || editWorkoutId) return;
    askedFinish.current = true;
    requestFinish();
    // requestFinish — функция этого рендера; запускаем один раз, когда тренировка в хранилище
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantFinish, workout?.id]);
  const inZone = Boolean(workout) && !editWorkoutId && !zoneClosed && listFor !== workout?.id;
  const { data: gymsState } = useQuery({ queryKey: ['gyms', id], queryFn: () => api.getGyms(id), enabled: !!id, staleTime: 60_000 });
  // «Зал: …» показываем, только когда тренировка не в основном зале: у кого один зал — тишина
  const gymNow = gymsState?.gyms.find((g) => g.id === (workout?.gymId ?? gymsState.currentGymId));
  const gymLabel = gymNow && !gymNow.home ? gymNow.name : null;
  const showFocus = inZone && zoneMode === 'focus';
  const showGym = inZone && (workout?.exercises.length ?? 0) > 0 && zoneMode === 'gym';
  // Секундомер и отдых тикают раз в секунду, а экран со всеми упражнениями дорог: здесь только
  // «идёт отдых или нет», сами числа читают ElapsedStat, KcalStat и RestDock
  const restActive = useWorkout((s) => s.rest.active);
  const setWorkout = useWorkout((s) => s.setWorkout);
  const lightDay = useWorkout((s) => s.lightDay);
  const timeBoxOn = useWorkout((s) => s.timeBox);
  const [timeBoxOpen, setTimeBoxOpen] = useState(false);
  const lightenDay = useWorkout((s) => s.lightenDay);
  const stepSetWeight = useWorkout((s) => s.stepSetWeight);
  const stepSetReps = useWorkout((s) => s.stepSetReps);
  const setSetWeight = useWorkout((s) => s.setSetWeight);
  const setSetReps = useWorkout((s) => s.setSetReps);
  const cycleSetRpe = useWorkout((s) => s.cycleSetRpe);
  const setSetNote = useWorkout((s) => s.setSetNote);
  const toggleSetDone = useWorkout((s) => s.toggleSetDone);
  const addSet = useWorkout((s) => s.addSet);
  const removeSet = useWorkout((s) => s.removeSet);
  const addExercise = useWorkout((s) => s.addExercise);
  const removeExercise = useWorkout((s) => s.removeExercise);
  const toggleSupersetWithPrev = useWorkout((s) => s.toggleSupersetWithPrev);

  const { data: client } = useQuery({ queryKey: ['client', id], queryFn: () => api.getClient(id) });

  // On mount: start a workout if none is active (из шаблона / дня программы / повтора),
  // ЛИБО загрузить уже завершённую для правки (?edit=<id>) — без пересоздания.
  useEffect(() => {
    const active = useWorkout.getState().workout;
    // правка прошлой при идущей другой: не подменяем идущую (её бы сохранило и стёрло) — назад
    if (editWorkoutId && active && active.id !== editWorkoutId) {
      toast(inClientVoice('Сначала завершите текущую тренировку'));
      nav(-1);
      return;
    }
    if (active) {
      // уже идёт другая: выбор минут в превью дня к ней не относится
      setPendingTimeBox(null);
      return;
    }
    let cancelled = false;
    // выбрал минуты в превью дня: сжимаем только что начатую, программа остаётся как есть
    const applyPendingTimeBox = (w: Workout) => {
      const box = takePendingTimeBox(w);
      if (!box) return;
      const program = qc.getQueryData<ClientProgram>(['program', id]);
      const plan = timeBoxPlan(workoutPlanInput(w.exercises, workoutRoles(program, w.programWeek, w.programDay)), box.minutes, box.pace);
      useWorkout.getState().applyTimeBox(box.minutes, plan);
    };
    // resume: тренировка уже идёт на другом устройстве (черновик лежит только там) — сервер отдаёт
    // её, а не заводит вторую пустую рядом
    const load: Promise<StartedWorkout> = editWorkoutId
      ? api.getWorkout(editWorkoutId)
      : sessionId
        ? api.startAssignedWorkout(sessionId)
        : api.startWorkout(id, { templateId, programWeek, programDay, repeatWorkoutId, resume: true });
    void load.then((w) => {
      if (!cancelled) {
        // продолжение идущей: секундомер от настоящего старта (иначе завершение отсюда обрезало бы
        // длительность), а выбор минут в превью был для другого дня — к идущей не относится
        if (takeStartedWorkout(w)) setPendingTimeBox(null);
        else applyPendingTimeBox(w);
      }
      if (sessionId) void qc.invalidateQueries({ queryKey: ['schedule'] });
    }).catch(() => toast(editWorkoutId ? 'Не удалось открыть тренировку' : 'Не удалось начать тренировку — проверьте соединение'));
    return () => {
      cancelled = true;
    };
  }, [id, templateId, programWeek, programDay, repeatWorkoutId, editWorkoutId, sessionId, toast, qc]);

  // Прогресс тренировки хранится только локально (стор) до «Завершить» — случайный
  // свайп вниз или закрытие мини-аппа посреди тренировки унёс бы всё без следа.
  useEffect(() => {
    setClosingConfirmation(true);
    setVerticalSwipesEnabled(false);
    return () => {
      setClosingConfirmation(false);
      setVerticalSwipesEnabled(true);
    };
  }, []);

  // не состояние: повтор по «сеть вернулась» живёт в старом замыкании и completing там не видит,
  // а два завершения разом списали бы занятие и создали подходы дважды
  const finishRunning = useRef(false);
  async function finishOrSave(opts?: { carryOver?: boolean }) {
    const started = useWorkout.getState().workout;
    if (!started || finishRunning.current) return;
    finishRunning.current = true;
    setCompleting(true);
    try {
      await settleWorkoutSync();
      // пока ждали фоновую отправку, тренировку могли закрыть с другого устройства или поправить
      const current = useWorkout.getState().workout;
      if (!current || current.id !== started.id) return;
      if (editWorkoutId) {
        // режим правки завершённой тренировки: только сохраняем изменения,
        // НЕ запускаем complete повторно (не жжём занятие пакета, не шлём отчёт заново)
        await api.saveWorkout(current);
        setSendFailed(null);
        useWorkout.getState().clear();
        void qc.invalidateQueries();
        nav(homeRoute, { replace: true });
        toast('Изменения сохранены ✓');
        return;
      }
      let workoutId = current.id;
      try {
        // persist current set state first — the workout store is local-only. Только своё (touched):
        // идущую мог вести второй телефон, и снимок отсюда не должен снимать его отметки.
        // «Мало времени» — по тому же правилу, что фоновая отправка: «Вернуть как было» за секунды до
        // «Завершить» иначе не дошло бы, и отчёт взял бы старое сжатие с сервера. В /complete явный
        // null не шлём — он стёр бы сжатие, сделанное на другом устройстве
        const touched = touchedFor(current);
        const box = timeBoxFor(current, timeBoxReport(useWorkout.getState().timeBox));
        await api.saveWorkout(current, touched || box !== undefined ? { ...(touched ? { touched } : {}), ...(box !== undefined ? { timeBox: box } : {}) } : undefined);
      } catch (e) {
        // На сервере такой тренировки нет (её удалили, или её начали в демо «Глазами
        // клиента», а заканчивают уже в рабочем режиме). Подходы при этом сделаны —
        // заводим тренировку заново с тем же временем начала и пишем их туда.
        if (!(e instanceof Error && e.message === 'WORKOUT_NOT_FOUND')) throw e;
        const startedAt = useWorkout.getState().startedAtMs;
        let fresh;
        try {
          // startedAt всегда: пересохранение идёт мимо проверки «уже идёт другая» — подходам больше некуда лечь
          fresh = await api.startWorkout(current.clientId, { startedAt: new Date(startedAt ?? Date.now()).toISOString() });
        } catch (e2) {
          const code = e2 instanceof Error ? e2.message : '';
          if (code === 'CLIENT_NOT_FOUND' || code === 'FORBIDDEN') {
            setSendFailed({ kind: 'lost', text: 'Эта тренировка не из рабочей базы — скорее всего, её начали в режиме «Глазами клиента» (там демо-данные). Сохранить её некуда.' });
            return;
          }
          throw e2;
        }
        workoutId = fresh.id;
        await api.saveWorkout({ ...current, id: fresh.id });
      }
      // забытая тренировка: завершаем временем последнего подхода и без часов простоя
      const clock = workoutClock(useWorkout.getState());
      const timing = useWorkout.getState().startedAtMs ? { endedAt: new Date(clock.endMs).toISOString(), activeSec: clock.activeSec } : {};
      // счёт забега с Пунктиром («ты в прошлый раз») — пока тренировка ещё в памяти
      const live = useWorkout.getState().workout;
      const duel = live && !editWorkoutId
        ? duelScore(live.exercises.map((e) => exerciseDuel(e)?.verdict).filter((v): v is NonNullable<typeof v> => v != null))
        : null;
      // «Мало времени»: снятых подходов на сервере уже нет — говорим, что план был больше
      const timeBox = timeBoxReport(useWorkout.getState().timeBox);
      const res = await api.completeWorkout(workoutId, { ...opts, ...timing, ...(timeBox ? { timeBox } : {}) });
      setSendFailed(null);
      useWorkout.getState().clear();
      // тренировка сделана — праздник: аккорд и конфетти
      playSound('finish');
      rain(90);
      // После тренировки меняется почти всё: готовность, уровень, достижения, рекорды,
      // следующий день программы. Кэш «свежий» 30 с — без сброса главная показывала
      // старое ровно в тот момент, когда человек смотрит на результат.
      void qc.invalidateQueries();
      nav(homeRoute, { replace: true });
      if (res.report) {
        show('report', { report: res.report, duel });
      } else {
        toast('Тренировка сохранена');
      }
      if (res.carryOverId) toast(`Остальное ждёт в «Добить» — ${clientView ? 'начнёшь' : 'начнёте'}, когда будет удобно`);
    } catch (e) {
      if (isNetworkError(e) || (e instanceof Error && e.message === 'BAD_RESPONSE')) {
        setSendFailed({ kind: 'network', text: 'Нет связи — тренировка у вас на экране, ничего не потеряно. Отправим сами, как только сеть вернётся.' });
        toast('Нет связи — повторим сами');
      } else {
        // сервер ответил отказом — называем причину и сообщаем о сбое, а не «нет связи»
        const code = e instanceof Error ? e.message : String(e);
        reportError('error', new Error(`workout finish failed: ${code}`));
        setSendFailed({ kind: 'server', text: `Сервер не принял тренировку: ${errorText(e, `ошибка ${code || 'без кода'}`).replace(/\.$/, '')}. Отметки подходов сохранены на экране — попробуйте ещё раз.` });
        toast('Не удалось сохранить — причина внизу');
      }
    } finally {
      finishRunning.current = false;
      setCompleting(false);
      resumeWorkoutSync();
    }
  }

  /** Тренировку сохранить некуда (демо) — закрываем её, чтобы не висела. */
  function discardLost() {
    useWorkout.getState().clear();
    setSendFailed(null);
    nav(homeRoute, { replace: true });
    toast('Тренировка закрыта');
  }

  // Автоповтор при возврате сети — без этого пришлось бы самому вспомнить нажать
  // «Завершить» ещё раз; тренировка тем временем цела в сторе, не в очереди на сервер.
  useEffect(() => {
    if (sendFailed?.kind !== 'network') return;
    const onOnline = () => void finishOrSave();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendFailed?.kind]);

  // Все подходы отмечены — кнопка «Завершить» начинает мягко пульсировать и
  // появляется подсказка: самое время закрыть тренировку и отправить отчёт.
  // как в ленте: разминка в счёт не идёт, неотмеченная не держит кнопку «Завершить тренировку»
  const setsNow = workout ? workout.exercises.flatMap((e) => e.sets.filter((st) => !isWarmupSet(st))) : [];
  const everyDone = setsNow.length > 0 && setsNow.every((st) => st.done);
  // следующий несделанный подход по порядку упражнений — главная кнопка внизу листа и «дальше:» в отдыхе
  const nextUp = (() => {
    for (const ex of workout?.exercises ?? []) {
      // разминка, пропущенная после начала работы, следующим подходом не считается
      const workStarted = ex.sets.some((x) => x.done && !isWarmupSet(x));
      const st = ex.sets.find((x) => !x.done && !(workStarted && isWarmupSet(x)));
      if (st) return { ex, set: st, label: isTimedExercise(ex.name) ? fmtSeconds(st.reps) : `${String(st.weight).replace('.', ',')}×${st.reps}` };
    }
    return null;
  })();
  const allDoneEdge = useRisingEdge(everyDone);
  useEffect(() => {
    if (!allDoneEdge || editWorkoutId) return;
    haptics.success();
    // без уведомления: главная кнопка уже говорит «Завершить тренировку», а уведомление ложилось прямо на неё
  }, [allDoneEdge, editWorkoutId]);

  // низ листа — опора для подсказки после подхода (lib/bottomStack): нижняя панель и док
  // отдыха; когда лист закрыт режимом зала или «по одному упражнению», опора — у них
  const overlayOpen = showFocus || showGym;
  const listShown = Boolean(workout) && !overlayOpen;
  // лист под режимом фокуса или зала — недоступен для клавиатуры и диктора (inert):
  // раньше Tab уходил в 64 невидимых элемента под оверлеем (разбор Impeccable 04.10)
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // лист, его нижняя панель и док отдыха, шапка экрана — всё, что под оверлеем
    const header = listRef.current?.parentElement?.querySelector<HTMLElement>(':scope > header.app-header') ?? null;
    const els = [listRef.current, barRef.current, dockRef.current, header] as Array<(HTMLElement & { inert?: boolean }) | null>;
    for (const el of els) if (el) el.inert = overlayOpen;
    return () => { for (const el of els) if (el) el.inert = false; };
  }, [overlayOpen]);
  useBottomStack(barRef, listShown);
  useBottomStack(dockRef, listShown && restActive);

  if (!workout) {
    return (
      <>
        <Header back />
        <div className="screen">
          <Skeleton height={64} radius={16} style={{ marginBottom: 12 }} />
          <Skeleton height={140} radius={16} style={{ marginBottom: 12 }} />
          <Skeleton height={140} radius={16} />
        </div>
      </>
    );
  }

  const bodyKg = client?.currentWeightKg ?? DEFAULT_BODY_KG;
  const doneSets = setsNow.filter((s) => s.done).length;
  const totalSets = setsNow.length;
  const anySetDone = doneSets > 0;

  // метки суперсетов: буква на группу (A, B…), номер участника внутри группы (A1, A2…)
  const supersetInfo = (() => {
    const letters = new Map<string, string>();
    let n = 0;
    return workout.exercises.map((ex, i) => {
      const grp = ex.supersetGroup ?? null;
      if (!grp) return { tag: null as string | null, groupedWithPrev: false, groupedWithNext: false };
      if (!letters.has(grp)) letters.set(grp, String.fromCharCode(65 + (n++ % 26)));
      const pos = workout.exercises.slice(0, i + 1).filter((e) => e.supersetGroup === grp).length;
      const prev = workout.exercises[i - 1];
      const nxt = workout.exercises[i + 1];
      return {
        tag: `${letters.get(grp)}${pos}`,
        groupedWithPrev: prev?.supersetGroup === grp,
        groupedWithNext: nxt?.supersetGroup === grp,
      };
    });
  })();

  /* Действия над подходом живут здесь, а не внутри карточки: их делят два вида
     тренировки — карточки и лист, и разъехавшееся поведение в них было бы худшим
     из возможных багов (тренер видит одно, записывается другое). */
  async function editWeight(exId: string, setId: string, current: number) {
    const v = await prompt({ title: 'Вес, кг', defaultValue: String(current), inputMode: 'decimal', confirmLabel: 'Готово' });
    if (v != null) setSetWeight(exId, setId, Number(v.replace(',', '.')));
  }
  async function editReps(exId: string, setId: string, current: number) {
    const exName = workout?.exercises.find((e) => e.id === exId)?.name;
    if (isTimedExercise(exName)) {
      // упражнение на время: секунды, можно и «1:30»
      const v = await prompt({ title: 'Время подхода', message: 'В секундах — или минуты:секунды, например 1:30', defaultValue: String(current), inputMode: 'text', confirmLabel: 'Готово' });
      if (v == null) return;
      const m = v.trim().match(/^(\d+):(\d{1,2})$/);
      const sec = m ? Number(m[1]) * 60 + Number(m[2]) : Number(v.replace(',', '.'));
      if (Number.isFinite(sec) && sec > 0) setSetReps(exId, setId, Math.min(3600, Math.round(sec)));
      return;
    }
    const v = await prompt({ title: 'Повторы', defaultValue: String(current), inputMode: 'numeric', confirmLabel: 'Готово' });
    if (v != null) setSetReps(exId, setId, Number(v.replace(',', '.')));
  }
  function openPlates(exId: string, setId: string, current: number) {
    const ex = workout!.exercises.find((e) => e.id === exId);
    if (!ex) return;
    const idx = ex.sets.findIndex((st) => st.id === setId);
    show('plates', {
      exerciseId: ex.exerciseId,
      exId,
      setId,
      reps: ex.sets[idx]?.reps ?? null,
      weight: current,
      prevWeight: idx > 0 ? ex.sets[idx - 1]?.weight ?? null : ex.prev?.weight ?? null,
    });
  }
  // заметка к подходу из листа (долгое нажатие на строку) — та же шторка комментария
  function editNote(exId: string, setId: string, _current?: string) {
    setComment({ exId, setId, level: 'set' });
  }
  async function saveAsTemplate() {
    const w = useWorkout.getState().workout;
    if (!w || w.exercises.length === 0) { toast('Добавьте упражнения, чтобы сохранить шаблон'); return; }
    const title = await prompt({ title: 'Название шаблона', defaultValue: w.title ?? 'Моя программа', confirmLabel: 'Сохранить' });
    if (!title) return;
    try {
      await api.saveTemplate(title, w.exercises.map((ex) => ({
        exerciseId: ex.exerciseId,
        name: ex.name,
        sets: ex.sets.length,
        reps: ex.sets[0]?.reps ?? 8,
        weightKg: ex.sets[0]?.weight ?? null,
      })));
      toast(`Шаблон «${title}» сохранён ✓`);
    } catch {
      toast('Не удалось сохранить шаблон');
    }
  }

  /** Пункт меню тренировки: сначала шторка уезжает, потом действие — иначе новая
   *  панель открывалась бы поверх уходящей шторки. */
  function fromMenu(action: () => void) {
    setSheet(null);
    setTimeout(action, 180);
  }

  /** Тренировка в буфер как таблица: вставляется в гугл-таблицу столбцами,
   *  в ИИ и в переписку — читаемым текстом. Пока данные заперты внутри
   *  приложения, оно проигрывает таблице, даже будучи умнее. */
  function copyAsTable() {
    const w = workout!;
    const payload = {
      title: w.title,
      clientName: client?.fullName ?? null,
      date: w.startedAt ? new Date(w.startedAt) : new Date(),
      exercises: w.exercises.map((ex) => ({
        name: ex.name,
        sets: ex.sets.map((st, i) => ({
          setIndex: st.setIndex || i + 1,
          weight: st.weight, reps: st.reps, rpe: st.rpe, done: st.done, note: st.note,
        })),
      })),
    };
    // разминка в таблице остаётся строкой, а в итог и тоннаж не идёт
    const t = workoutTotals({ ...payload, exercises: w.exercises.map((ex) => ({ name: ex.name, sets: ex.sets.filter((st) => !isWarmupSet(st)).map((st, i) => ({ setIndex: st.setIndex || i + 1, weight: st.weight, reps: st.reps, rpe: st.rpe, done: st.done, note: st.note })) })) });
    const text = `${workoutToTsv(payload)}\n\nПодходов отмечено: ${t.doneSets} из ${t.sets} · тоннаж ${t.tonnage} кг`;
    copyText(text, toast, 'Таблица');
  }

  /** Разбор считается по снимку экрана, а не по базе: посреди тренировки
   *  несохранённые подходы живут только в сторе, а разбор нужен именно тогда. */
  function openAnalysis() {
    const w = workout!;
    show('analysis', {
      clientId: id,
      snapshot: {
        title: w.title,
        exercises: w.exercises.map((ex) => ({
          exerciseId: ex.exerciseId,
          name: ex.name,
          sets: ex.sets.map((st) => ({
            weight: st.weight, reps: st.reps, rpe: st.rpe, done: st.done, note: st.note ?? null,
          })),
        })),
      },
    });
  }

  async function confirmRemoveExercise(exId: string) {
    const ex = workout!.exercises.find((e) => e.id === exId);
    if (!ex) return;
    const okToRemove = await confirm({ title: `Убрать «${ex.name}»?`, message: 'Упражнение и все его подходы будут удалены из тренировки.' });
    if (okToRemove) removeExercise(exId);
  }

  /* Действия над упражнением — тоже общие для карточек и листа. Раньше замена,
     видео и суперсет были только в карточках, а по умолчанию открыт лист. */
  function replaceExercise(ex: WorkoutExercise) {
    setSwapEx(ex);
  }
  function replaceFromDb(ex: WorkoutExercise) {
    setSwapEx(null);
    setTimeout(() => show('db', { mode: 'replace', replaceExerciseId: ex.id, workoutId: workout!.id, clientId: id }), 180);
  }

  /**
   * «Завершить» с защитой (разбор Impeccable, 01.10.2026). Это самая крупная кнопка под
   * пальцем, и при 0 из 6 подходов она молча завершала тренировку: списывалось занятие из
   * пакета, клиенту уходил отчёт «0 из 6», а на экране было конфетти. Теперь пустую
   * тренировку завершить нельзя (только продолжить, отложить или отменить), недоделанную —
   * сперва спрашиваем. Всё сделано — завершаем сразу, как раньше.
   * before — что сделать перед самим завершением (режим зала закрывается только тогда).
   */
  function requestFinish(before?: () => void) {
    const cur = useWorkout.getState().workout;
    if (!cur || completing) return;
    // неотмеченная разминка в счёт не идёт (как в ленте): всё рабочее сделано — завершаем сразу
    const all = cur.exercises.flatMap((e) => e.sets.filter((st) => !isWarmupSet(st)));
    if (editWorkoutId || (all.length > 0 && all.every((st) => st.done))) {
      before?.();
      void finishOrSave();
      return;
    }
    beforeFinish.current = before ?? null;
    setSheet('finish');
  }
  function finishFromSheet(opts?: { carryOver?: boolean }) {
    setSheet(null);
    beforeFinish.current?.();
    beforeFinish.current = null;
    void finishOrSave(opts);
  }

  /**
   * Выйти, не завершая: без вопросов (владелец 03.11.2026: «хочется выйти и потыкать статистику»).
   * Тренировка идёт дальше, вернуться — кнопкой с таймером справа внизу. На экран уходим сразу,
   * отметки догоняют в фоне: на слабой сети раньше ждали ответа сервера.
   */
  function leaveForLater() {
    setSheet(null);
    flushWorkoutSync();
    // гриф летит обратно на карточку дня; нет поддержки или грифа — обычный переход
    withTransition(() => { nav(homeRoute); }, 'back', 'to-home');
    toast('Тренировка идёт — вернуться можно по таймеру справа внизу');
  }
  /**
   * Выход из режима зала. Ни одного подхода не отмечено (тренировку открыли случайно) —
   * закрываем сразу, без шторки: крестик или «Назад» — и ты на главной (владелец 19.10.2026:
   * «случайно нажимаешь на тренировку, потом никак не выйдешь»). Есть отметки — шторка с выбором.
   */
  const requestExit = () => {
    const current = useWorkout.getState().workout;
    const nothingDone = !current?.exercises.some((e) => e.sets.some((st) => st.done));
    if (nothingDone) void cancelWorkout();
    else leaveForLater();
  };
  async function cancelWorkout() {
    const current = useWorkout.getState().workout;
    if (!current || cancelling) return;
    // ни одного подхода не отмечено — терять нечего, второй вопрос не нужен
    // (случайно начатая тренировка закрывается в два касания, а не в три)
    const nothingDone = !current.exercises.some((e) => e.sets.some((st) => st.done));
    const ok = nothingDone || await confirm({
      title: 'Отменить тренировку?',
      message: 'Отметки подходов не сохранятся. Если тренировка была в расписании — она вернётся туда.',
      confirmLabel: 'Отменить тренировку',
    });
    if (!ok) return;
    setCancelling(true);
    try {
      await api.cancelWorkout(current.id).catch((e: unknown) => {
        // на сервере её нет (демо «Глазами клиента», удалена) — отменять там нечего
        if (!(e instanceof Error && e.message === 'WORKOUT_NOT_FOUND')) throw e;
      });
      useWorkout.getState().clear();
      setSheet(null);
      void qc.invalidateQueries();
      nav(homeRoute, { replace: true });
      toast('Тренировка отменена');
    } catch (e) {
      toast(errorText(e, 'Не удалось отменить'));
    } finally {
      setCancelling(false);
    }
  }
  function attachVideo(ex: WorkoutExercise) {
    const lastSet = ex.sets[ex.sets.length - 1];
    show('attach', { setId: lastSet?.id, exId: ex.id });
  }
  // с clientId — чтобы в технике была и история по упражнению
  function openTech(ex: WorkoutExercise) {
    show('tech', { exercise: ex, clientId: id });
  }

  function applyParsed(parsed: ParsedWorkout) {
    const baseOrder = useWorkout.getState().workout?.exercises.length ?? 0;
    let added = 0;
    parsed.exercises.forEach((pe) => {
      if (!pe.matchedExerciseId) return;
      const lookup = EXERCISES.find((e) => e.id === pe.matchedExerciseId);
      const sets: WorkoutSet[] = pe.sets.map((ps, i) => ({
        id: randId('set'),
        setIndex: i + 1,
        weight: ps.weightKg ?? 0,
        reps: ps.reps ?? 0,
        rpe: ps.rpe ?? null,
        done: false,
      }));
      const ex: WorkoutExercise = {
        id: randId('wex'),
        exerciseId: pe.matchedExerciseId,
        name: lookup?.nameRu ?? pe.exerciseNameRaw,
        muscles: [],
        mediaId: lookup?.mediaId ?? null,
        orderIndex: baseOrder + added,
        prev: null,
        sets,
      };
      addExercise(ex);
      added += 1;
    });
    if (added > 0) toast(`Добавлено упражнений: ${added}`);
  }

  return (
    <>
      {/* у тренера — чья тренировка: имени клиента не было нигде (разбор 08.10.2026) */}
      <Header back title={!clientView && client ? `${client.fullName} · ${workout.title ?? 'Тренировка'}` : undefined} />
      <div ref={listRef} className="screen" style={{ paddingBottom: 'calc(var(--bottom-stack, 96px) + 16px)' }}>
        {/* Session bar */}
        <Card style={{ padding: '14px 14px 12px', marginBottom: 14 }}>
          <div style={{ display: 'flex' }}>
            <ElapsedStat />
            <Divider />
            <Stat icon="check" label="подходы" value={`${doneSets}/${totalSets}`} pop />
            <Divider />
            <KcalStat bodyKg={bodyKg} doneSets={doneSets} />
          </div>
          {totalSets > 0 && (
            <div style={{ marginTop: 12 }}>
              <ProgressBar value={doneSets} max={totalSets} />
            </div>
          )}
          {/* вид тренировки — те же три таблетки, что в режиме зала (владелец 09.10.2026) */}
          {workout.exercises.length > 0 && !editWorkoutId && (
            <div style={{ marginTop: 12 }}>
              <WorkoutModeSwitch value="list" onChange={(v) => { setZoneClosed(false); if (v === 'focus' || v === 'gym') setZoneMode(v); }} />
            </div>
          )}
        </Card>

        {workout.loadAdjust && !editWorkoutId && <DayAdjustBanner workoutId={workout.id} adjust={workout.loadAdjust} />}
        {!editWorkoutId && <TimeBoxBanner style={{ marginBottom: 14 }} />}

        {view === 'sheet' && workout.exercises.length > 0 && (
          <WorkoutSheet
            exercises={workout.exercises}
            clientId={id}
            onEditWeight={editWeight}
            onEditReps={editReps}
            onCycleRpe={(exId, setId) => cycleSetRpe(exId, setId)}
            onToggleDone={(exId, setId) => { if (!workout.exercises.find((x) => x.id === exId)?.sets.find((x) => x.id === setId)?.done) burstAtPointer({ count: 14, spread: 64 }); toggleSetDone(exId, setId); }}
            onAddSet={(exId) => addSet(exId)}
            onRemoveSet={(exId, setId) => removeSet(exId, setId)}
            onRemoveExercise={confirmRemoveExercise}
            onOpenExercise={openTech}
            onPlates={openPlates}
            onEditNote={editNote}
            supersets={supersetInfo}
            onReplace={replaceExercise}
            onAttach={attachVideo}
            onToggleSuperset={(ex) => toggleSupersetWithPrev(ex.id)}
          />
        )}

        {/* Exercise cards */}
        <div style={{ display: view === 'cards' ? 'flex' : 'none', flexDirection: 'column', gap: 12 }}>
          {workout.exercises.map((ex, i) => {
            const ss = supersetInfo[i]!;
            return (
              <div key={ex.id} style={{ marginTop: ss.groupedWithPrev ? -8 : 0 }}>
                {ss.groupedWithPrev && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, fontSize: 'var(--t-xs)', fontWeight: 600, color: 'var(--text-dim)', padding: '2px 0 4px' }}>
                    <Icon name="chain" size={12} strokeWidth={2.2} />
                    Суперсет · без отдыха между
                  </div>
                )}
                <ExerciseCard
                  ex={ex}
                  clientId={id}
                  supersetTag={ss.tag}
                  grouped={ss.groupedWithPrev || ss.groupedWithNext}
                  canLinkPrev={i > 0}
                  linkedWithPrev={ss.groupedWithPrev}
                  onLinkPrev={() => toggleSupersetWithPrev(ex.id)}
                  onThumb={() => show('tech', { exercise: ex, clientId: id })}
                  onStepWeight={(setId, dir) => stepSetWeight(ex.id, setId, dir)}
                  onStepReps={(setId, dir) => stepSetReps(ex.id, setId, dir)}
                  onEditWeight={(setId, current) => editWeight(ex.id, setId, current)}
                  onPlates={(setId, current) => openPlates(ex.id, setId, current)}
                  onEditReps={(setId, current) => editReps(ex.id, setId, current)}
                  onCycleRpe={(setId) => cycleSetRpe(ex.id, setId)}
                  onToggleDone={(setId) => { if (!ex.sets.find((x) => x.id === setId)?.done) burstAtPointer({ count: 14, spread: 64 }); toggleSetDone(ex.id, setId); }}
                  onAddSet={() => addSet(ex.id)}
                  onRemoveSet={(setId) => removeSet(ex.id, setId)}
                  onRemoveExercise={() => confirmRemoveExercise(ex.id)}
                  onReplace={() => replaceExercise(ex)}
                  onAttach={() => attachVideo(ex)}
                  onTech={() => openTech(ex)}
                  onEditNote={(setId, current) => editNote(ex.id, setId, current)}
                />
              </div>
            );
          })}
        </div>

        {workout.exercises.length === 0 && (
          <EmptyState
            icon="dumbbell"
            title="Пока нет упражнений"
            description={viewRole === 'client'
              ? 'Добавь из базы или надиктуй: «жим 60 на 8, 3 подхода».'
              : 'Добавьте из базы или надиктуйте: «жим 60 на 8, 3 подхода».'}
          />
        )}

        {/* Добавить — два пути рядом: из базы (точнее) и текстом/голосом (быстрее) */}
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <Button
            variant="surface"
            style={{ flex: 1.4, minWidth: 0 }}
            onClick={() => show('db', { mode: 'add', workoutId: workout.id })}
          >
            <Icon name="plus" size={16} strokeWidth={2.2} />
            Упражнение
          </Button>
          <Button variant="ghost" style={{ flex: 1, minWidth: 0 }} onClick={() => setSheet('text')}>
            <Icon name="mic" size={15} />
            Голосом
          </Button>
        </div>
      </div>

      {/* Меню тренировки — одно на все три вида («Упражнение», «Подход», «Список»): те же пункты
          в том же порядке. Раньше у каждого вида было своё — «Тренировка» и «Ещё» с разным
          составом, и при смене вида меню приходилось учить заново (разбор 12.10.2026). */}
      <Sheet local open={sheet === 'more'} onClose={() => setSheet(null)} title="Тренировка">
        {(() => {
          const has = workout.exercises.length > 0;
          // Клиенту с тренером — ни шаблонов (они падали в библиотеку тренера), ни журнала
          // тренера (он личный). Занимающемуся сам — свои шаблоны и свои заметки.
          // Плитками по смыслу, опасное — отдельной строкой (владелец 09.10.2026).
          const groups: ActionGroup[] = [
            { title: 'По ходу', items: [
              { icon: 'plus', label: 'Добавить упражнение', sub: 'из базы — в конец тренировки', tone: 'red', onClick: () => fromMenu(() => show('db', { mode: 'add', workoutId: workout.id })) },
              { icon: 'moon', label: 'Лёгкий день', sub: 'оставшиеся подходы на 10 % легче', tone: 'blue', onClick: () => { setSheet(null); lightenDay(); }, hidden: !has || !!lightDay || !!workout.loadAdjust?.applied || !!editWorkoutId },
              { icon: 'timer', label: timeBoxOn ? `Сжата под ${timeBoxOn.minutes} мин` : 'Мало времени', sub: timeBoxOn ? 'вернуть как было или сжать иначе' : 'сжать под 20, 30 или 45 минут', tone: 'ink', onClick: () => fromMenu(() => setTimeBoxOpen(true)), hidden: !has || !!editWorkoutId },
              { icon: 'chat', label: workout.note ? 'Комментарий' : 'Написать комментарий', sub: workout.note ? 'написан — изменить или стереть' : (isSelf ? 'самочувствие, зал — для себя' : 'самочувствие, зал — тренер увидит'), tone: 'yellow', onClick: () => fromMenu(() => setComment({ level: 'workout' })), hidden: !!editWorkoutId },
              { icon: 'pin', label: gymLabel ? `Зал: ${gymLabel}` : 'Другой зал', sub: 'у тренажёров в каждом зале свои веса', tone: 'ink', onClick: () => fromMenu(() => setGymsOpen(true)), hidden: !!editWorkoutId },
            ] },
            // вид тренировки — здесь, а не переключателем на экране (облик «Воздух», 19.10.2026:
            // владелец «делай как лучше»); в «Подходе» и «Списке» переключатель остался — назад
            { title: 'Вид', items: [
              { icon: 'expand', label: 'Крупно по подходу', sub: 'большие цифры — удобно в зале', tone: 'ink', onClick: () => { setSheet(null); setZoneMode('gym'); }, hidden: !showFocus || !has },
              { icon: 'stack', label: 'Списком', sub: 'вся тренировка одним листом', tone: 'ink', onClick: () => { setSheet(null); showList(workout.id); }, hidden: !showFocus || !has },
            ] },
            { title: 'Разбор', items: [
              { icon: 'flame', label: 'Карта нагрузки', sub: 'какие мышцы нагружены сегодня и за неделю', tone: 'red', onClick: () => setSheet('heat'), hidden: !has },
              { icon: 'sparkles', label: 'Разобрать', sub: 'что получилось и что поправить', tone: 'yellow', onClick: () => fromMenu(openAnalysis), hidden: !has },
            ] },
            // редкое — за «Ещё реже»: в меню было девять плиток, половину открывают раз в месяц
            // (разбор 12.10.2026, «минимализм»)
            { title: rareOpen ? 'Редко нужно' : undefined, items: [
              { icon: 'copy', label: 'Скопировать', sub: 'таблицей — для гугл-таблицы или чата', tone: 'ink', onClick: () => fromMenu(copyAsTable), hidden: !has || !rareOpen },
              { icon: 'blocks', label: 'В шаблоны', sub: 'запустить такую же в один тап', tone: 'blue', onClick: () => fromMenu(() => void saveAsTemplate()), hidden: coachedClient || !rareOpen },
              { icon: 'note', label: isSelf ? 'Мои заметки' : 'Заметки о клиенте', sub: isSelf ? 'самочувствие, травмы, мысли' : 'для себя или сообщение клиенту', tone: 'yellow', onClick: () => fromMenu(() => show('notes', { clientId: id })), hidden: coachedClient || !rareOpen },
            ] },
            { title: 'Закончить', items: [
              { icon: 'check', label: completing ? 'Сохраняем…' : 'Завершить тренировку', sub: 'итог, рекорды и серия — про несделанное спросим', tone: 'green', wide: true, onClick: () => { setSheet(null); setTimeout(() => requestFinish(showGym ? () => setZoneClosed(true) : undefined), 180); }, hidden: !has || !!sendFailed || !!editWorkoutId },
              { icon: 'back', label: 'Выйти, не завершая', sub: 'тренировка идёт, вернуться — по таймеру', wide: true, onClick: leaveForLater, hidden: !!editWorkoutId },
              { icon: 'trash', label: 'Отменить тренировку', sub: 'отметки не сохранятся', wide: true, danger: true, onClick: () => void cancelWorkout(), hidden: !!editWorkoutId },
            ] },
          ];
          return (
            <>
              <ActionGrid groups={groups} onDone={() => undefined} />
              {!rareOpen && (
                <MoreButton full onClick={() => setRareOpen(true)}>Редко нужно: скопировать, в шаблоны, заметки</MoreButton>
              )}
            </>
          );
        })()}
      </Sheet>

      <Sheet local open={sheet === 'text'} onClose={() => setSheet(null)} title="Текстом или голосом">
        <TextParser clientId={id} onApply={(p) => { applyParsed(p); setSheet(null); }} />
      </Sheet>

      <Sheet local open={sheet === 'heat'} onClose={() => setSheet(null)} title="Карта нагрузки">
        <LoadHeatmap workout={workout} weekLoad={weekLoad} />
      </Sheet>

      {/* Одна шторка на «Завершить» и «Выйти»: раньше их было две с пересекающимся выбором в
          разном порядке (разбор 12.10.2026). Что показать — решает число отмеченных подходов:
          ноль — «открылась случайно?»; часть — сохранить сделанное / остальное потом / позже;
          всё — завершить. «Отменить» — текстом внизу, не кнопкой в общем ряду. */}
      {(() => {
        // числа — как в шапке: разминка в счёт не идёт (setsNow, doneSets)
        const all = setsNow;
        const done = doneSets;
        const left = all.length - done;
        // отмечена только разминка — это уже не «открылась случайно»: завершить можно, как и раньше
        const nothingMarked = !workout.exercises.some((e) => e.sets.some((st) => st.done));
        const note = { fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.45, margin: '-4px 0 14px' } as const;
        const hint = { fontSize: 13, color: 'var(--text-mute)', textAlign: 'center', margin: '-2px 0 4px', lineHeight: 1.4 } as const;
        const link = { minHeight: 44, padding: '0 6px', border: 0, background: 'none', fontSize: 14, fontWeight: 600 } as const;
        const finish = (opts?: { carryOver?: boolean }) => {
          // из «Подхода» итог открывается на экране под ним — вид закрываем, как при «Завершить» там же
          if (showGym && !beforeFinish.current) beforeFinish.current = () => setZoneClosed(true);
          finishFromSheet(opts);
        };
        const later = (
          <>
            <Button full variant="surface" onClick={() => void leaveForLater()}>
              <Icon name="timer" size={16} />
              Продолжить позже
            </Button>
            <div style={hint}>тренировка останется открытой — кнопка с таймером справа внизу вернёт в неё</div>
          </>
        );
        const open = sheet === 'finish' || sheet === 'exit';
        const onClose = () => { beforeFinish.current = null; setSheet(null); };
        if (nothingMarked) {
          return (
            <Sheet local open={open} onClose={onClose} title="Подходов пока нет">
              <div style={note}>
                {editWorkoutId
                  ? 'В этой тренировке не отмечено ни одного подхода.'
                  : 'Открылась случайно? Отмена ничего не сотрёт: тренировка из расписания вернётся на своё место.'}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {!editWorkoutId && (
                  // отмена — тушью, не красным: красная кнопка в приложении значит «вперёд», а не «стереть»
                  <Button full variant="surface" disabled={cancelling} onClick={() => void cancelWorkout()} style={{ background: 'var(--text)', color: 'var(--bg)', borderColor: 'transparent', fontWeight: 650 }}>
                    <Icon name="close" size={16} strokeWidth={2.4} />
                    {cancelling ? 'Отменяю…' : 'Отменить тренировку'}
                  </Button>
                )}
                {later}
                <Button full variant="surface" onClick={onClose}>Остаться</Button>
              </div>
            </Sheet>
          );
        }
        return (
          <Sheet local open={open} onClose={onClose} title={all.length > 0 ? `Сделано ${done} из ${all.length}` : 'Отмечена только разминка'}>
            <div style={note}>
              {left > 0 ? `Осталось ${pluralRu(left, 'подход', 'подхода', 'подходов')}.` : 'Все подходы отмечены — можно завершать.'}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Button full disabled={completing} onClick={() => finish()}>
                <Icon name="check" size={16} strokeWidth={2.4} />
                {left > 0 ? 'Завершить — сохранить сделанное' : 'Завершить тренировку'}
              </Button>
              {/* сделал часть — остальное добить в другой день (просьба владельца:
                  «сегодня что-то сделал, завтра приду — доделаю») */}
              {left > 0 && !editWorkoutId && (
                <>
                  <Button full variant="surface" disabled={completing} onClick={() => finish({ carryOver: true })}>
                    Сохранить сделанное, остальное — потом
                  </Button>
                  <div style={hint}>
                    {pluralRu(left, 'подход уйдёт', 'подхода уйдут', 'подходов уйдут')} в тренировку «Добить» — {clientView ? 'начнёшь' : 'начнёте'} её в любой день
                  </div>
                </>
              )}
              {!editWorkoutId && later}
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <button type="button" onClick={onClose} style={{ ...link, color: 'var(--text)' }}>Вернуться к тренировке</button>
                {!editWorkoutId && (
                  <button type="button" disabled={cancelling} onClick={() => void cancelWorkout()} style={{ ...link, color: 'var(--fatigued)' }}>
                    {cancelling ? 'Отменяю…' : 'Отменить тренировку'}
                  </button>
                )}
              </div>
            </div>
          </Sheet>
        );
      })()}

      <WorkoutSwapSheet
        clientId={id}
        exercise={swapEx}
        otherExerciseIds={workout.exercises.filter((e) => e.id !== swapEx?.id).map((e) => e.exerciseId)}
        canForever={!coachedClient}
        onPickFromDb={() => swapEx && replaceFromDb(swapEx)}
        onClose={() => setSwapEx(null)}
      />

      {/* Таймер отдыха: сворачивается в узкую полоску, чтобы не закрывать подходы */}
      {/* в режиме зала отдых показывает он сам — док под ним не нужен */}
      {/* Отдых в листе: крупные цифры, «+15 с» и «Пропустить» под пальцем, что дальше. Раньше док
          через 6 секунд сжимался до кольца 34 px с цифрами 10 px — из зала не прочесть, а
          развёрнутый давал восемь кнопок разом (разбор Impeccable). Длина отдыха и «написать
          в Telegram» — по «Настроить». */}
      {restActive && !overlayOpen && (
        <RestDock dockRef={dockRef} next={nextUp ? `${nextUp.ex.name} · ${nextUp.label}` : null} />
      )}

      {/* Bottom bar */}
      <div
        ref={barRef}
        className="bottom-bar"
        style={{
          position: 'fixed',
          left: '50%',
          transform: 'translateX(-50%)',
          bottom: 0,
          width: '100%',
          maxWidth: 'var(--frame-w)',
          display: 'flex',
          gap: 8,
          padding: '12px 14px calc(12px + env(safe-area-inset-bottom, 0px))',
          borderTop: '1px solid var(--line-2)',
          zIndex: 45,
        }}
      >
        <button
          onClick={() => setSheet('more')}
          aria-label="Действия с тренировкой"
          style={{
            width: 52,
            minHeight: 52,
            borderRadius: 'var(--r-md)',
            border: '1px solid var(--line)',
            background: 'var(--surface)',
            color: 'var(--text-dim)',
            display: 'grid',
            placeItems: 'center',
            flexShrink: 0,
          }}
        >
          <Icon name="more" size={22} />
        </button>
        {/* Пока есть несделанные подходы, главная кнопка отмечает следующий: самой крупной
            кнопкой под пальцем раньше было необратимое «Завершить» (разбор Impeccable). Всё
            сделано, повтор отправки или правка готовой — как было. «Завершить» — в меню тренировки. */}
        {nextUp && !everyDone && !sendFailed && !editWorkoutId ? (
          <Button
            full
            className="cta-tight"
            style={{ minHeight: 52, fontSize: 15, padding: '0 12px', gap: 8 }}
            onClick={() => { burstAtPointer({ count: 18, spread: 80 }); toggleSetDone(nextUp.ex.id, nextUp.set.id ?? ''); }}
            aria-label={`Отметить подход: ${nextUp.ex.name}, ${nextUp.label}`}
          >
            <Icon name="check" size={18} strokeWidth={2.6} />
            <span style={{ overflowWrap: 'break-word', minWidth: 0 }}>
              {nextUp.ex.name} · {nextUp.label}
            </span>
          </Button>
        ) : (
          <Button
            full
            disabled={completing}
            className="cta-tight"
            style={{
              minHeight: 52, fontSize: 15, padding: '0 10px',
            }}
            // повтор отправки — сразу; обычное «Завершить» — через защиту от пустой и недоделанной
            onClick={() => (sendFailed?.kind === 'lost' ? discardLost() : sendFailed ? void finishOrSave() : requestFinish())}
          >
            {completing ? 'Сохраняем…' : sendFailed?.kind === 'lost' ? 'Закрыть тренировку' : sendFailed ? 'Повторить отправку' : editWorkoutId ? 'Сохранить изменения' : 'Завершить тренировку'}
          </Button>
        )}
      </div>
      {sendFailed && (
        <div
          style={{
            // выше режима зала (790): причину должно быть видно и там
            position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 76,
            width: '100%', maxWidth: 396, padding: '0 14px', zIndex: 795,
          }}
        >
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderRadius: 12,
            background: 'var(--surface)', border: '1px solid var(--fatigued)', boxShadow: 'var(--card-shadow)',
          }}
          >
            <Icon name="warning" size={16} style={{ color: 'var(--fatigued)', flexShrink: 0 }} />
            <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.4 }}>
              {sendFailed.text}
            </span>
            {sendFailed.kind === 'lost' && (
              <Button variant="surface" onClick={discardLost} style={{ minHeight: 34, padding: '0 10px', fontSize: 14, flexShrink: 0 }}>
                Закрыть
              </Button>
            )}
          </div>
        </div>
      )}

      {/* подсказка после подхода: лучше прошлого, рекорд, техника — со звуком и частицами;
          режим фокуса показывает её сам, в своей нижней полосе (один слой вместо трёх) */}
      {!editWorkoutId && !showFocus && <SetFeedbackToast />}

      {showFocus && (
        <FocusWorkout
          title={workout.title ?? 'Тренировка'}
          onExit={requestExit}
          // «Показать списком» — правда список: режим зала включён по умолчанию, и раньше
          // эта кнопка открывала его, а не лист (разбор Impeccable 05.10)
          onList={() => showList(workout.id)}
          // «по одному подходу» — второй режим зала (крупный вес и повторы на весь экран)
          onGymMode={() => setZoneMode('gym')}
          onAdd={() => show('db', { mode: 'add', workoutId: workout.id })}
          onMenu={() => setSheet('more')}
          onFinish={() => requestFinish()}
          finishing={completing}
          onTech={(ex) => show('tech', { exercise: ex, clientId: id })}
          onReplace={replaceExercise}
          onRemove={(ex) => void confirmRemoveExercise(ex.id)}
          onComment={(exId, setId) => setComment({ exId, setId })}
          onWorkoutComment={() => setComment({ level: 'workout' })}
          gymLabel={gymLabel}
          onGyms={() => setGymsOpen(true)}
          who={clientView ? null : client?.fullName.split(' ')[0] ?? null}
        />
      )}

      {/* без упражнений режиму зала нечего показывать, а закрыл бы он всё —
          вместе с кнопкой «+ Упражнение» */}
      {showGym && (
        <GymMode
          onExit={() => showList(workout.id)}
          onLeave={requestExit}
          onMenu={() => setSheet('more')}
          // закрываем только на экране, выбор не сбрасываем: следующая тренировка
          // снова откроется в режиме зала (а баннер «нет связи» не спрячется под ним)
          onFinish={() => requestFinish(() => setZoneClosed(true))}
          finishing={completing}
          onEditWeight={editWeight}
          onEditReps={editReps}
          onTech={(ex) => show('tech', { exercise: ex, clientId: id })}
          onComment={(exId, setId) => setComment({ exId, setId })}
          onFocusMode={() => setZoneMode('focus')}
          who={clientView ? null : client?.fullName ?? null}
          gymLabel={gymLabel}
          onGyms={() => setGymsOpen(true)}
        />
      )}

      <WorkoutTimeBoxSheet clientId={id} open={timeBoxOpen} onClose={() => setTimeBoxOpen(false)} />
      <CommentSheet target={comment} onClose={() => setComment(null)} />
      <GymSheet clientId={id} workoutId={editWorkoutId ? null : workout.id} open={gymsOpen} onClose={() => setGymsOpen(false)} />
    </>
  );
}


/* --------------------- Секундомер, ккал и отдых: тикают сами --------------------- */
function ElapsedStat() {
  const elapsedSec = useWorkout((s) => s.elapsedSec);
  return <Stat icon="timer" label="время" value={formatClock(elapsedSec)} />;
}
function KcalStat({ bodyKg, doneSets }: { bodyKg: number; doneSets: number }) {
  const elapsedSec = useWorkout((s) => s.elapsedSec);
  return <Stat icon="flame" label="ккал" value={String(caloriesBurned({ bodyKg, elapsedSec, doneSets }))} />;
}

/**
 * Док отдыха в листе. Живёт только пока идёт отдых, поэтому настройки сворачиваются к новому
 * отдыху сами. Док больше не сжимается через 6 секунд до кольца 34 px с цифрами 10 px: из зала
 * их было не прочесть (разбор Impeccable).
 */
function RestDock({ dockRef, next }: { dockRef: React.RefObject<HTMLDivElement>; next: string | null }) {
  const rest = useWorkout((s) => s.rest);
  const addRest = useWorkout((s) => s.addRest);
  const setRestPreset = useWorkout((s) => s.setRestPreset);
  const skipRest = useWorkout((s) => s.skipRest);
  const restNotifyEnabled = useWorkout((s) => s.restNotifyEnabled);
  const toggleRestNotify = useWorkout((s) => s.toggleRestNotify);
  // настройки отдыха (длина, «написать в Telegram») — по тапу, а не восемь кнопок разом
  const [restSettings, setRestSettings] = useState(false);
  return (
    <div
      ref={dockRef}
      style={{
        position: 'fixed',
        left: '50%',
        transform: 'translateX(-50%)',
        bottom: 76,
        width: '100%',
        maxWidth: 'var(--frame-w)',
        padding: '0 14px',
        zIndex: 40,
        // своя анимация, а не panel-in: та перезаписывала transform целиком,
        // и док на время появления съезжал вправо на полширины
        animation: 'dock-in .42s var(--ease-quick)',
      }}
    >
      <Card
        style={{
          // белая карточка без «стекла» и красноватой рамки (The One Plate / No-Gloss Rule):
          // красный — только у главной кнопки под доком
          padding: '12px 12px 6px',
          background: 'var(--surface)',
          border: `1px solid ${rest.left <= 5 ? 'var(--fatigued)' : 'var(--line)'}`,
          boxShadow: 'var(--shadow)',
        }}
      >
        <div role="timer" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {/* то же синее кольцо отдыха, что в «Упражнении» и «Подходе» (разбор 12.10.2026:
              три вида — три разных таймера); последние секунды — тоном «устал» */}
          <svg width={36} height={36} viewBox="0 0 40 40" aria-hidden style={{ transform: 'rotate(-90deg)', flexShrink: 0, color: rest.left <= 5 ? 'var(--fatigued)' : 'var(--plate-blue)' }}>
            <circle cx={20} cy={20} r={16} fill="none" stroke="currentColor" strokeOpacity={0.15} strokeWidth={4} />
            <circle cx={20} cy={20} r={16} fill="none" stroke="currentColor" strokeWidth={4} strokeLinecap="round"
              strokeDasharray={100.53} strokeDashoffset={100.53 * (1 - Math.max(0, rest.left) / Math.max(1, rest.total))}
              style={{ transition: 'stroke-dashoffset .3s linear' }} />
          </svg>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              className="display"
              style={{
                fontSize: 28, fontWeight: 600, lineHeight: 1, fontVariantNumeric: 'tabular-nums',
                color: rest.left <= 5 ? 'var(--fatigued)' : 'var(--text)',
                animation: rest.left > 0 && rest.left <= 5 ? 'ring-pulse 1s ease infinite' : undefined,
              }}
            >
              {formatClock(rest.left)}
            </div>
            <div style={{ overflowWrap: 'break-word', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 5 }}>
              {next ? `дальше: ${next}` : 'отдых'}
            </div>
          </div>
          <Button variant="surface" onClick={() => addRest(15)} style={{ minHeight: 44, padding: '0 14px', flexShrink: 0 }}>
            +15 с
          </Button>
          {/* второстепенная: была красной в 60 px над красной главной — промах пальцем пропускал отдых */}
          <Button variant="surface" onClick={skipRest} style={{ minHeight: 44, padding: '0 14px', flexShrink: 0 }}>
            Пропустить
          </Button>
        </div>
        <div aria-hidden style={{ height: 4, borderRadius: 999, background: 'var(--surface-2)', marginTop: 10, overflow: 'hidden' }}>
          <div
            style={{
              height: '100%', borderRadius: 999, transformOrigin: 'left',
              background: rest.left <= 5 ? 'var(--fatigued)' : 'var(--plate-blue)',
              transform: `scaleX(${Math.max(0, Math.min(1, rest.left / Math.max(1, rest.total)))})`,
              transition: 'transform 1s linear',
            }}
          />
        </div>
        <button
          onClick={() => setRestSettings((v) => !v)}
          aria-expanded={restSettings}
          style={{
            display: 'flex', alignItems: 'center', gap: 6, minHeight: 34, padding: 0, background: 'none', border: 'none',
            color: 'var(--text-mute)', fontSize: 'var(--t-xs)', fontWeight: 600,
          }}
        >
          Настроить отдых · {rest.total} с
          <Icon name="chevron" size={12} style={{ transform: restSettings ? 'rotate(-90deg)' : 'rotate(90deg)' }} />
        </button>
        {restSettings && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: 6 }}>
            <div style={{ display: 'flex', gap: 6 }}>
              {/* назначенный программой отдых (например, 150с) — тоже кнопкой, чтобы было видно, какой идёт */}
              {(REST_PRESETS.includes(rest.total) ? REST_PRESETS : [...REST_PRESETS, rest.total].sort((x, y) => x - y)).map((sec) => (
                <button
                  key={sec}
                  onClick={() => setRestPreset(sec)}
                  style={{
                    flex: 1, minHeight: 40, borderRadius: 10, fontSize: 'var(--t-sm)', fontWeight: 600,
                    border: rest.total === sec ? '1px solid var(--text)' : '1px solid var(--line)',
                    background: rest.total === sec ? 'var(--volt-soft)' : 'var(--surface)',
                    color: rest.total === sec ? 'var(--text)' : 'var(--text-mute)',
                  }}
                >
                  {sec}с
                </button>
              ))}
            </div>
            {/* WebApp не даёт push — если свернуть приложение, единственный способ
                узнать, что отдых кончился, это сообщение от бота (Ф4.4.8) */}
            <button
              onClick={toggleRestNotify}
              style={{
                display: 'flex', alignItems: 'center', gap: 6, minHeight: 34, padding: 0, background: 'none', border: 'none', alignSelf: 'flex-start',
                color: restNotifyEnabled ? 'var(--text)' : 'var(--text-mute)', fontSize: 'var(--t-xs)', fontWeight: 600,
              }}
            >
              <Icon name="bell" size={13} />
              {restNotifyEnabled ? 'Напишем в Telegram, если свернёшь' : 'Уведомить в Telegram, если свернёшь'}
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}

/* ------------------------------- Session-bar stat ------------------------------- */
function Stat({ icon, label, value, pop }: { icon: IconName; label: string; value: string; pop?: boolean }) {
  // Крупно, но по ширине колонки: во весь --t-hero «0:21» и «0/11» не влезали в треть
  // карточки и слипались в «0:210/11». Длинное значение (1:05:30) — мельче.
  const size = value.length > 5 ? 'min(var(--t-hero), 5.4vw)' : 'min(var(--t-hero), 7.6vw)';
  return (
    <div style={{ flex: 1, minWidth: 0, textAlign: 'center' }}>
      {/* главное число сессии крупное: в зале на него смотрят с вытянутой руки.
          pop — только для чисел, что меняются дискретным действием (отметил
          подход), а не тикают сами по себе (время, ккал зависят от elapsedSec) */}
      <div key={pop ? value : undefined} className="num" style={{ fontSize: size, fontWeight: 650, whiteSpace: 'nowrap', animation: pop ? 'num-bump .4s var(--ease-quick)' : undefined }}>{value}</div>
      <div
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
          fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 8,
        }}
      >
        <Icon name={icon} size={13} />
        {label}
      </div>
    </div>
  );
}
function Divider() {
  return <span style={{ width: 1, alignSelf: 'stretch', background: 'var(--line-2)', margin: '4px 0' }} />;
}

/* ------------------------------- Exercise card ------------------------------- */
function ExerciseCard({
  ex,
  supersetTag,
  grouped,
  canLinkPrev,
  linkedWithPrev,
  onLinkPrev,
  onThumb,
  onStepWeight,
  onStepReps,
  onEditWeight,
  onPlates,
  onEditReps,
  onCycleRpe,
  onToggleDone,
  onAddSet,
  onRemoveSet,
  onRemoveExercise,
  onReplace,
  onAttach,
  onTech,
  onEditNote,
}: {
  ex: WorkoutExercise;
  clientId: string;
  supersetTag: string | null;
  grouped: boolean;
  canLinkPrev: boolean;
  linkedWithPrev: boolean;
  onLinkPrev: () => void;
  onThumb: () => void;
  onStepWeight: (setId: string, dir: 1 | -1) => void;
  onStepReps: (setId: string, dir: 1 | -1) => void;
  onEditWeight: (setId: string, current: number) => void;
  onPlates: (setId: string, current: number) => void;
  onEditReps: (setId: string, current: number) => void;
  onCycleRpe: (setId: string) => void;
  onToggleDone: (setId: string) => void;
  onAddSet: () => void;
  onRemoveSet: (setId: string) => void;
  onRemoveExercise: () => void;
  onReplace: () => void;
  onAttach: () => void;
  onTech: () => void;
  onEditNote: (setId: string, current: string) => void;
}) {
  const activeSetIndex = (() => {
    const idx = ex.sets.findIndex((s) => !s.done);
    return idx < 0 ? ex.sets.length - 1 : idx;
  })();
  const activeSet = ex.sets[activeSetIndex];
  // планка и прочее «на время»: в reps секунды
  const timed = isTimedExercise(ex.name);
  const delta = computeDelta(ex.prev ?? null, ex.sets);
  const deltaColor =
    delta == null
      ? 'var(--text-mute)'
      : delta.direction === 'up'
        ? 'var(--ready)'
        : delta.direction === 'down'
          ? 'var(--fatigued)'
          : 'var(--text-dim)';

  return (
    // суперсет видно по метке на картинке и связке между карточками — без красной полосы сбоку
    <Card style={{ padding: 'var(--s-3)' }}>
      {/* header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 10 }}>
        <button onClick={onThumb} style={{ padding: 0, background: 'none', border: 'none', position: 'relative' }}>
          <TechniqueThumb mediaId={ex.mediaId} exerciseId={ex.exerciseId} size={48} />
          {supersetTag && (
            <span style={{ position: 'absolute', top: -6, left: -6, minWidth: 20, height: 20, padding: '0 4px', borderRadius: 7, background: 'var(--text)', color: 'var(--bg)', fontSize: 12, fontWeight: 650, display: 'grid', placeItems: 'center' }}>
              {supersetTag}
            </span>
          )}
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 'var(--t-lg)', letterSpacing: 'var(--tr-snug)' }}>{ex.name}</div>
          <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 3 }}>
            {ex.muscles.length > 0 ? ex.muscles.map(muscleName).join(' · ') : '—'}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <Pill color={deltaColor} bg="var(--surface-2)">
            {delta?.label ?? '='}
          </Pill>
          {ex.prev && (
            <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 4, whiteSpace: 'nowrap' }}>
              был {setLabel(ex.name, ex.prev.weight, ex.prev.reps)}
            </div>
          )}
        </div>
        {/* Калькулятор блинов переехал из строки подхода в шапку: гриф запоминается
            на упражнение, а не на подход, а в строке эта кнопка отнимала ширину,
            из-за которой ряд переносился на вторую строку уже на 375px — на самой
            ходовой ширине телефона. */}
        {activeSet && !timed && (
          <button
            onClick={() => onPlates(activeSet.id ?? '', activeSet.weight)}
            title="Калькулятор блинов"
            style={{ width: 32, height: 32, borderRadius: 9, color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
          >
            <Icon name="dumbbell" size={16} />
          </button>
        )}
        <button
          onClick={onReplace}
          title="Заменить упражнение"
          style={{ width: 32, height: 32, borderRadius: 9, color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
        >
          <Icon name="refresh" size={15} strokeWidth={2} />
        </button>
        <button
          onClick={onRemoveExercise}
          title="Убрать упражнение"
          style={{ width: 32, height: 32, borderRadius: 9, color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
        >
          <Icon name="close" size={15} strokeWidth={2.2} />
        </button>
      </div>

      {/* set rows — свайп влево удаляет подход */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {ex.sets.map((s, i) => {
          const setId = s.id ?? '';
          // Логирование в два тапа: полный набор кнопок — только у текущего подхода,
          // остальные показывают значения компактно (тап по числу правит вручную).
          // Так на экране вместо трёх десятков кнопок остаётся одна очевидная — «✓».
          const isActive = i === activeSetIndex;
          // «В прошлый раз» — подсказка веса именно у текущего подхода, а не у
          // каждой строки: во всех остальных она просто повторялась бы без пользы.
          // Прогрессия — небольшая, +2.5%, округлённая до шага блина: не рецепт
          // тренировки, а лёгкий толчок «в прошлый раз было X — попробуй чуть больше».
          const showPrevHint = isActive && !s.done && ex.prev;
          const suggestedWeight = ex.prev ? roundToPlate(ex.prev.weight * 1.025) : null;
          return (
            <Fragment key={setId || i}>
              {/* вне SwipeToDelete: иначе подсказка свайпалась бы и удалялась вместе со строкой */}
              {showPrevHint && ex.prev && (
                <div style={{ fontSize: 12, color: 'var(--text-mute)', padding: '0 8px', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Icon name="refresh" size={11} style={{ opacity: 0.6 }} />
                  было {setLabel(ex.name, ex.prev.weight, ex.prev.reps)}
                  {suggestedWeight != null && suggestedWeight > ex.prev.weight && ` · попробуй ${String(suggestedWeight).replace('.', ',')} кг`}
                  {perHandLabel(ex.name) && ` · ${perHandLabel(ex.name)}`}
                </div>
              )}
            <SwipeToDelete onDelete={() => onRemoveSet(setId)}>
              {/* Раньше у ряда стоял overflowX: auto, и на 390px кнопка «отметить
                  подход» уезжала за правый край — до неё приходилось скроллить
                  вбок каждый подход. Теперь ряд помещается целиком начиная с 360px
                  (ширина большинства телефонов), а на совсем узких экранах
                  переносится на вторую строку — см. .set-row в global.css. */}
              <div
                className="set-row"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 3,
                  padding: '6px 8px',
                  borderRadius: 'var(--r-sm)',
                  background: s.done ? 'var(--volt-soft)' : 'var(--surface-2)',
                  border: `1px solid ${s.done ? 'rgba(var(--volt-rgb), .28)' : 'var(--line-2)'}`,
                  transition: 'background .2s ease, border-color .2s ease',
                  rowGap: 6,
                  position: 'relative',
                  isolation: 'isolate',
                }}
              >
                <span className="mono" style={{ fontSize: 13, color: 'var(--text-mute)', width: 14, flexShrink: 0 }}>
                  {s.setIndex || i + 1}
                </span>
                {isActive ? (
                  <>
                    {/* на время (планка): только секунды; вес — если он есть (планка с блином) */}
                    {(!timed || s.weight > 0) && (
                      <Stepper
                        compact
                        value={s.weight}
                        onStep={(dir) => onStepWeight(setId, dir)}
                        onTap={() => onEditWeight(setId, s.weight)}
                        // с запятой, как везде (было «42.5кг» рядом с «37,5×8»)
                        format={(v) => `${String(v).replace('.', ',')}кг`}
                        width={34}
                      />
                    )}
                    <Stepper
                      compact
                      value={s.reps}
                      onStep={(dir) => onStepReps(setId, dir)}
                      onTap={() => onEditReps(setId, s.reps)}
                      format={timed ? fmtSeconds : undefined}
                      width={timed ? 40 : 18}
                    />
                    <button
                      onClick={() => onCycleRpe(setId)}
                      aria-label={`Тяжесть подхода: ${s.rpe == null ? 'не отмечена' : rpeWord(s.rpe)}. Нажмите, чтобы изменить`}
                      style={{
                        width: 56, height: 44, borderRadius: 10, padding: 0,
                        border: '1px solid var(--line)', background: 'var(--surface)',
                        color: rpeColor(s.rpe), fontWeight: 600, fontSize: 13, flexShrink: 0, whiteSpace: 'nowrap',
                      }}
                    >
                      {rpeWord(s.rpe)}
                    </button>
                  </>
                ) : (
                  <>
                    {/* спокойная строка: значения читаются, тап по ним правит вручную */}
                    {(!timed || s.weight > 0) && (
                      <>
                        <button
                          onClick={() => onEditWeight(setId, s.weight)}
                          className="mono"
                          style={{ minHeight: 44, padding: '0 6px', fontSize: 14, fontWeight: 600, color: 'var(--text)', background: 'none' }}
                        >
                          {String(s.weight).replace('.', ',')} кг
                        </button>
                        <span style={{ color: 'var(--text-mute)', fontSize: 13 }}>×</span>
                      </>
                    )}
                    <button
                      onClick={() => onEditReps(setId, s.reps)}
                      className="mono"
                      style={{ minHeight: 44, padding: '0 4px', fontSize: 14, fontWeight: 600, color: 'var(--text)', background: 'none' }}
                    >
                      {timed ? fmtSeconds(s.reps) : s.reps}
                    </button>
                    <button
                      onClick={() => onCycleRpe(setId)}
                      title="Тяжесть подхода (RPE)"
                      className="mono"
                      style={{ minHeight: 40, padding: '0 6px', fontSize: 14, fontWeight: 600, color: rpeColor(s.rpe), background: 'none' }}
                    >
                      {rpeWord(s.rpe)}
                    </button>
                  </>
                )}
                <DoneCheck done={s.done} onToggle={() => onToggleDone(setId)} />
              </div>
              {/* Заметка видна в обоих видах, хотя пишется в листе: невидимая
                  в карточках запись читалась бы как потерянная. */}
              {s.note && (
                <button
                  onClick={() => onEditNote(setId, s.note ?? '')}
                  style={{
                    display: 'flex', alignItems: 'flex-start', gap: 6, width: '100%', textAlign: 'left',
                    padding: '4px 8px 2px 22px', background: 'none', border: 'none',
                    color: 'var(--text-mute)', fontSize: 'var(--t-xs)', lineHeight: 1.35,
                  }}
                >
                  <Icon name="note" size={12} strokeWidth={1.8} />
                  <span style={{ flex: 1, minWidth: 0 }}>{s.note}</span>
                </button>
              )}
            </SwipeToDelete>
            </Fragment>
          );
        })}
      </div>

      {/* footer */}
      {/* три кнопки в ряд: у Button свой боковой padding, из-за него на 360px
          ряд не помещался — здесь он ужат, а сами кнопки могут сжиматься */}
      <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
        <div style={{ display: 'flex', gap: 4, flex: 1.4, minWidth: 0 }}>
          {/* видимая убавка подхода — раньше единственный способ был свайп влево,
              который никто не находил (см. HANDOFF, «нельзя уменьшить количество») */}
          <button
            onClick={() => {
              const last = ex.sets[ex.sets.length - 1];
              if (last) onRemoveSet(last.id ?? '');
            }}
            disabled={ex.sets.length <= 1}
            title="Убрать последний подход"
            style={{
              width: 38, minHeight: 38, borderRadius: 'var(--r-sm)', flexShrink: 0,
              border: '1px solid var(--line)', background: 'var(--surface-2)',
              color: 'var(--text-mute)', display: 'grid', placeItems: 'center',
              opacity: ex.sets.length <= 1 ? 0.4 : 1,
            }}
          >
            <Icon name="minus" size={15} />
          </button>
          <Button variant="ghost" onClick={onAddSet} style={{ flex: 1, minWidth: 0, minHeight: 38, fontSize: 14, padding: '0 8px', gap: 5 }}>
            <Icon name="plus" size={15} /> Подход
          </Button>
        </div>
        <Button variant="ghost" onClick={onAttach} style={{ flex: 1, minWidth: 0, minHeight: 38, fontSize: 14, padding: '0 8px', gap: 5 }}>
          <Icon name="video" size={15} /> Видео
        </Button>
        <Button variant="ghost" onClick={onTech} style={{ flex: 1, minWidth: 0, minHeight: 38, fontSize: 14, padding: '0 8px', gap: 5 }}>
          <Icon name="play" size={14} /> Техника
        </Button>
      </div>
      {canLinkPrev && (
        <button
          onClick={onLinkPrev}
          style={{
            width: '100%', marginTop: 8, minHeight: 34, borderRadius: 10,
            border: `1px ${linkedWithPrev ? 'solid' : 'dashed'} ${linkedWithPrev ? 'var(--text)' : 'var(--line)'}`,
            background: linkedWithPrev ? 'var(--volt-soft)' : 'transparent',
            color: linkedWithPrev ? 'var(--text)' : 'var(--text-mute)', fontWeight: 600, fontSize: 13,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Icon name="chain" size={13} strokeWidth={2} />
            {linkedWithPrev ? 'Разорвать суперсет с предыдущим' : 'В суперсет с предыдущим'}
          </span>
        </button>
      )}
    </Card>
  );
}

/* ------------------------------- Отметка подхода (карточки) ------------------------------- */
/**
 * Круглая галочка подхода. Анимация — только в момент отметки (useRisingEdge),
 * а не у всех уже сделанных подходов при каждом открытии экрана. Волна
 * .done-sweep ложится в строку-родителя (у неё position: relative).
 */
function DoneCheck({ done, onToggle }: { done: boolean; onToggle: () => void }) {
  const celebrate = useRisingEdge(done);
  return (
    <>
      {done && celebrate > 0 && <span key={celebrate} aria-hidden className="done-sweep" />}
      <button
        key={`done-${celebrate}`}
        onClick={onToggle}
        aria-label={done ? 'Отменить подход' : 'Отметить подход'}
        style={{
          width: 44,
          height: 44,
          marginLeft: 'auto',
          borderRadius: 999,
          display: 'grid',
          placeItems: 'center',
          border: done ? 'none' : '1.5px solid var(--line)',
          // сделано — зелёным блином с белой галочкой (Plate Meaning)
          background: done ? 'var(--plate-green)' : 'transparent',
          color: done ? '#fff' : 'var(--text-mute)',
          flexShrink: 0,
          animation: done && celebrate > 0 ? 'check-pop .4s var(--ease-quick), done-ring .6s ease-out' : undefined,
        }}
      >
        <Icon name="check" size={19} strokeWidth={2.6} />
      </button>
    </>
  );
}

/* ------------------------------- Text parser pill ------------------------------- */
/* Web Speech API (голосовой ввод «жим шестьдесят на восемь») — есть в Chrome/Safari/TG WebView */
type SpeechRecognitionLike = {
  lang: string; interimResults: boolean; maxAlternatives: number;
  onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null;
  start: () => void; stop: () => void;
};
function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as (new () => SpeechRecognitionLike) | null;
}

/** Мы во вложенном окне? Так работает Telegram Web — и там нет доступа к микрофону. */
function inFrame(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true; // доступ к window.top запрещён — значит, точно во вложенном окне
  }
}

/** Список MIME-типов MediaRecorder — от предпочитаемого к запасному, первый поддерживаемый браузером и берём. */
const RECORD_MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/aac'];
const MAX_RECORD_SEC = 60;

function canRecordAudio(): boolean {
  return !!(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== 'undefined';
}

function TextParser({ clientId, onApply }: { clientId: string; onApply: (p: ParsedWorkout) => void }) {
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<ParsedWorkout | null>(null);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const toast = useApp((s) => s.toast);
  const SR = getSpeechRecognition();

  async function parse() {
    if (!text.trim()) return;
    setLoading(true);
    try {
      const result = await api.parseWorkoutText(clientId, text);
      setParsed(result);
    } catch {
      toast('Не удалось разобрать — проверьте соединение');
    } finally {
      setLoading(false);
    }
  }

  function toggleVoice() {
    if (!SR) return;
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const rec = new SR();
    rec.lang = 'ru-RU';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const said = Array.from({ length: (e.results as unknown as { length: number }).length }, (_, i) => e.results[i]!)
        .map((r) => r[0].transcript).join(' ').trim();
      if (said) setText((t) => (t ? `${t}, ${said}` : said));
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => {
      setListening(false);
      // «Микрофон недоступен» — правда, но бесполезная: непонятно, что делать.
      // Самая частая причина именно такая: Telegram в браузере открывает мини-апп
      // во вложенном окне и не выдаёт ему разрешение на микрофон. Выдать его может
      // только Telegram — с нашей стороны это не чинится, зато чинится сменой клиента.
      toast(
        inFrame()
          ? 'Telegram в браузере не пускает к микрофону. Откройте приложение Telegram на телефоне — там надиктовка работает.'
          : 'Микрофон недоступен: проверьте разрешение для браузера.',
      );
    };
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  const elapsedRef = useRef(0);

  function stopMediaTracks() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  async function sendRecording() {
    const mime = mediaRecRef.current?.mimeType || 'audio/webm';
    const blob = new Blob(chunksRef.current, { type: mime });
    chunksRef.current = [];
    if (blob.size === 0) return;
    setLoading(true);
    try {
      const { text: said } = await api.transcribeAudio(clientId, blob);
      if (said) setText((t) => (t ? `${t}, ${said}` : said));
      else toast(inClientVoice('Не расслышал — попробуйте ещё раз'));
    } catch {
      toast('Не удалось распознать — проверьте соединение');
    } finally {
      setLoading(false);
    }
  }

  function stopRecording() {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
      mediaRecRef.current.stop();
    }
    stopMediaTracks();
    setRecording(false);
  }

  async function startRecording() {
    if (recording) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = RECORD_MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m));
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = () => { void sendRecording(); };
      mediaRecRef.current = rec;
      rec.start();
      haptics.impact('light');
      elapsedRef.current = 0;
      setRecordSec(0);
      setRecording(true);
      recordTimerRef.current = setInterval(() => {
        elapsedRef.current += 1;
        setRecordSec(elapsedRef.current);
        if (elapsedRef.current >= MAX_RECORD_SEC) stopRecording();
      }, 1000);
    } catch {
      toast('Микрофон недоступен: проверьте разрешение для браузера.');
    }
  }

  useEffect(() => () => {
    if (recordTimerRef.current) clearInterval(recordTimerRef.current);
    stopMediaTracks();
  }, []);

  const showRecordButton = !SR && canRecordAudio();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="жим 60 на 8 три подхода"
          style={{
            flex: 1,
            // без minWidth: 0 input не сжимается ниже своей «встроенной» ширины
            // (~20 символов) и выталкивал кнопку «Разложить» за край экрана
            minWidth: 0,
            minHeight: 44,
            padding: '0 12px',
            borderRadius: 12,
            border: '1px solid var(--line)',
            background: 'var(--surface)',
            color: 'var(--text)',
            fontSize: 14,
          }}
        />
        {SR && (
          <button
            onClick={toggleVoice}
            title="Надиктовать подходы"
            style={{
              width: 44,
              minHeight: 44,
              borderRadius: 12,
              border: listening ? '1.5px solid var(--volt)' : '1px solid var(--line)',
              background: listening ? 'var(--volt-soft)' : 'var(--surface)',
              display: 'grid',
              placeItems: 'center',
              color: listening ? 'var(--volt-text)' : 'var(--text-dim)',
              flexShrink: 0,
            }}
          >
            <Icon name="mic" size={18} strokeWidth={listening ? 2.2 : 1.75} />
          </button>
        )}
        {showRecordButton && (
          <button
            onPointerDown={(e) => { e.preventDefault(); void startRecording(); }}
            onPointerUp={stopRecording}
            onPointerLeave={() => { if (recording) stopRecording(); }}
            onPointerCancel={stopRecording}
            title="Зажмите и надиктуйте подходы"
            style={{
              width: recording ? 64 : 44,
              minHeight: 44,
              borderRadius: 12,
              border: recording ? '1.5px solid var(--volt)' : '1px solid var(--line)',
              background: recording ? 'var(--volt-soft)' : 'var(--surface)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              color: recording ? 'var(--volt-text)' : 'var(--text-dim)',
              flexShrink: 0,
              touchAction: 'none',
            }}
          >
            <Icon name="mic" size={18} strokeWidth={recording ? 2.2 : 1.75} />
            {recording && <span style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>{formatClock(recordSec)}</span>}
          </button>
        )}
        <Button onClick={parse} disabled={loading || !text.trim()} style={{ flexShrink: 0 }}>
          {loading ? '…' : 'Разложить'}
        </Button>
      </div>

      {parsed && (
        <Card style={{ background: 'var(--surface-2)', boxShadow: 'none', padding: 12 }}>
          {parsed.exercises.map((pe, i) => {
            const lookup = pe.matchedExerciseId ? EXERCISES.find((e) => e.id === pe.matchedExerciseId) : null;
            return (
              <div key={i} style={{ marginBottom: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontWeight: 600, fontSize: 14 }}>{lookup?.nameRu ?? pe.exerciseNameRaw}</span>
                  <Pill color={pe.matchedExerciseId ? 'var(--ready)' : 'var(--fatigued)'} bg="var(--surface-2)">
                    {pe.matchedExerciseId ? `${Math.round(pe.confidence * 100)}%` : 'не найдено'}
                  </Pill>
                </div>
                <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 2 }}>
                  {pe.sets.map((s) => `${s.weightKg != null ? String(s.weightKg).replace('.', ',') : '—'}×${s.reps ?? '—'}`).join(', ')}
                </div>
              </div>
            );
          })}

          {parsed.warnings.length > 0 && (
            <div style={{ fontSize: 12, color: 'var(--fatigued)', marginTop: 4 }}>
              {parsed.warnings.map((w, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 5 }}>
                  <Icon name="warning" size={12} style={{ marginTop: 2, flexShrink: 0 }} />
                  {w}
                </div>
              ))}
            </div>
          )}

          <Button
            full
            style={{ marginTop: 10 }}
            disabled={!parsed.exercises.some((e) => e.matchedExerciseId)}
            onClick={() => {
              onApply(parsed);
              setParsed(null);
              setText('');
            }}
          >
            Применить
          </Button>
        </Card>
      )}
    </div>
  );
}
