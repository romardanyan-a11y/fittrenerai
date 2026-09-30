import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useWorkout } from '../store/workout.js';
import { averageReadiness, readinessColor, readinessTextColor, pluralRu } from '@fit/domain';
import type { Achievement, NutritionDay } from '@fit/shared';
import type { DailyCheckIn } from '../api/types.js';
import { useApp, useIsSelf } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useTransitionNav } from '../lib/transitions.js';
import { fmtRelativeDay } from '../lib/dates.js';
import { errorText } from '../lib/errors.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { Header } from '../components/Header.js';
import { StateRings } from '../components/StateRings.js';
import { Card, Ring, Avatar, ProgressBar, SectionTitle, Button, EmptyState, ScrollRow, CountUp } from '../components/ui.js';
import { RingsCard, WeekStrip, DayHero, ProgressMomentumCard, dayLetter } from '../components/Momentum.js';
import { HabitsCard, habitsPercent } from '../components/Habits.js';
import { CoachAskCard } from '../components/CoachAskCard.js';
import { WaterCard } from '../components/WaterCard.js';
import { DayPreview } from '../components/DayPreview.js';
import { StaleWorkoutBanner } from '../components/CoachDay.js';
import { photoUrl } from '../lib/media.js';
import { Icon, ACHIEVEMENT_ICON, type IconName } from '../components/Icon.js';
import { MuscleMap, ReadinessLegend } from '../components/MuscleMap.js';
import { ClientOnboardingScreen, needsOnboarding } from './ClientOnboardingScreen.js';
import { FirstProgramScreen } from './FirstProgramScreen.js';
import { programProgress, todaysProgramSession, nextProgramDay } from '../lib/program.js';
import { haptics } from '../platform/telegram.js';

/** Фолбэк для превью тренера (👁): демо-клиент Анна. Реальный клиент берётся из /me/client. */
const FALLBACK_CLIENT_ID = 'cl_anna';
const FALLBACK_NAME = 'Анна Соколова';

/** «четверг, 24 сентября» — подпись под приветствием, когда тренера нет. */
function todayLabel(): string {
  return new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
}

/**
 * Plain-language readiness explanation for the client. Готовность считается только
 * по нагрузке (объективно) — но если сегодняшнее самочувствие (сон/боль/энергия)
 * ему прямо противоречит, это честно показывается рядом, а не подмешивается в цифру.
 */
function readinessBlurb(avg: number, checkin?: DailyCheckIn | null): string {
  const base = avg >= 75
    ? 'Мышцы восстановились — можно тренироваться в полную силу.'
    : avg >= 50
    ? 'Восстановление неплохое — тренироваться можно, но без рекордов.'
    : 'Тело ещё устало — сегодня лучше лёгкая тренировка и побольше отдыха.';
  if (!checkin) return base;
  const feelsBad = checkin.soreness <= 2 || checkin.sleepQuality <= 2 || checkin.energy <= 2;
  const feelsGreat = checkin.soreness >= 4 && checkin.sleepQuality >= 4 && checkin.energy >= 4;
  if (avg >= 50 && feelsBad) return `${base} Но по самочувствию сегодня не очень — доверяй себе, а не только цифре.`;
  if (avg < 50 && feelsGreat) return `${base} Хотя чувствуешь себя бодро — можно попробовать размяться полегче.`;
  return base;
}

/**
 * Ближайшее закрытое достижение — то, до которого меньше всего осталось (по доле
 * пути). Показываем одно: ряд серых значков «ещё не открыто» у новичка был просто
 * стеной недоступного, а одна цель с «ещё 2 тренировки» — повод прийти.
 */
function nearestLocked(list: Achievement[]): (Achievement & { progress: { current: number; target: number } }) | null {
  const open = list.filter((a): a is Achievement & { progress: { current: number; target: number } } =>
    !a.unlocked && a.progress != null && a.progress.target > 0);
  // sort стабильный: при равной доле (у новичка у всех 0) выигрывает первое по списку — «Первый шаг»
  return [...open].sort((a, b) => b.progress.current / b.progress.target - a.progress.current / a.progress.target)[0] ?? null;
}

/** «ещё 2 тренировки», «ещё 3,5 т», «ещё 1 неделя подряд» — сколько осталось до достижения. */
function achievementLeft(a: Achievement & { progress: { current: number; target: number } }): string {
  const left = Math.max(0, a.progress.target - a.progress.current);
  if (a.key === 'first' || /^w\d+$/.test(a.key)) return `ещё ${pluralRu(left, 'тренировка', 'тренировки', 'тренировок')}`;
  if (/^t\d+$/.test(a.key)) return left >= 1000 ? `ещё ${String(Math.round(left / 100) / 10).replace('.', ',')} т` : `ещё ${left} кг`;
  if (a.key.startsWith('streak')) return `ещё ${pluralRu(left, 'неделя', 'недели', 'недель')} подряд`;
  return `${a.progress.current} из ${a.progress.target}`;
}

/**
 * Ведёт ли человек питание. Сервер отдаёт только сегодняшний день, поэтому «вёл
 * недавно» помним на устройстве: блок не должен пропадать каждое утро до первой
 * записи. Не ведёт — блока нет вовсе (питание — своей вкладкой): пустое
 * кольцо «осталось 2000 ккал» новичку ничего не говорило.
 */
const FOOD_SEEN_DAYS = 7;
function useLogsFood(clientId: string, nutrition: NutritionDay | undefined): boolean {
  const today = (nutrition?.meals.length ?? 0) > 0;
  const key = `fit-food-logged:${clientId}`;
  useEffect(() => {
    if (today) storageSet(key, new Date().toISOString());
  }, [today, key]);
  if (today) return true;
  const last = Date.parse(storageGet(key) ?? '');
  return Number.isFinite(last) && Date.now() - last < FOOD_SEEN_DAYS * 86_400_000;
}

/**
 * Гейт домашнего экрана клиента: незаполненная карточка → сперва опеннинг-опросник.
 * Отдельный компонент, чтобы не нарушать правила хуков (условный ранний return до
 * остальных хуков внутренностей был бы багом).
 */

export function ClientHomeScreen() {
  // анкета → (занимается сам) своя программа → главная
  const [stage, setStage] = useState<'auto' | 'firstProgram' | 'done'>('auto');
  const isSelf = useIsSelf();
  const { data: me, isLoading } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() });
  // пока карточка грузится — ничего не мигаем (иначе мелькнёт домашний экран перед опеннингом)
  if (isLoading) return null;
  // реальный клиент (me != null) с незаполненным ключевым — опеннинг. В превью тренера me == null.
  if (stage === 'auto' && me != null && needsOnboarding(me)) {
    return <ClientOnboardingScreen client={me} onDone={() => setStage(isSelf ? 'firstProgram' : 'done')} />;
  }
  // клиенту тренера программу составит тренер; занимающемуся сам — сразу своя
  if (stage === 'firstProgram' && me != null) {
    return <FirstProgramScreen client={me} onboarding onDone={() => setStage('done')} />;
  }
  return <ClientHomeInner />;
}

function ClientHomeInner() {
  const theme = useApp((s) => s.theme);
  const session = useApp((s) => s.session);
  const show = useOverlay((s) => s.show);
  const go = useTransitionNav();
  const toast = useApp((st) => st.toast);
  const isSelf = useIsSelf();
  const [dayPreview, setDayPreview] = useState(false);

  // реальный вошедший клиент (role=client) или демо-Анна в превью тренера
  const { data: me } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() });
  const { data: coach } = useQuery({ queryKey: ['me-coach'], queryFn: () => api.getMyCoach(), enabled: !isSelf });
  const clientId = me?.id ?? FALLBACK_CLIENT_ID;
  const clientName = me?.fullName ?? FALLBACK_NAME;
  const firstName = clientName.split(' ')[0] ?? clientName;

  const { data: readiness = [] } = useQuery({
    queryKey: ['readiness', clientId],
    queryFn: () => api.getReadiness(clientId),
  });
  const { data: nutrition } = useQuery({
    queryKey: ['nutrition', clientId],
    queryFn: () => api.getNutrition(clientId),
  });
  const { data: momentum } = useQuery({ queryKey: ['momentum', clientId], queryFn: () => api.getMomentum(clientId) });
  const { data: habitsState } = useQuery({ queryKey: ['habits', clientId], queryFn: () => api.getHabits(clientId) });
  const qcHome = useQueryClient();
  const { data: assignedAll = [] } = useQuery({
    queryKey: ['assigned', clientId],
    queryFn: () => api.getAssignedWorkouts(clientId),
  });
  // «Добить: …» — недоделанное с прошлой тренировки: наверху, отдельно от назначенного тренером
  const carry = assignedAll.filter((a) => a.carryOver);
  const assigned = assignedAll.filter((a) => !a.carryOver);
  async function startPlanned(id: string) {
    try {
      const w = await api.startAssignedWorkout(id);
      useWorkout.getState().setWorkout(w);
      void qcHome.invalidateQueries({ queryKey: ['assigned', clientId] });
      go(`/clients/${clientId}/workout`);
    } catch {
      toast('Не удалось начать тренировку');
    }
  }
  const { data: game } = useQuery({
    queryKey: ['gamification', clientId],
    queryFn: () => api.getGamification(clientId),
  });
  const { data: achievements = [] } = useQuery({
    queryKey: ['achievements', clientId],
    queryFn: () => api.getAchievements(clientId),
  });
  const { data: program } = useQuery({
    queryKey: ['program', clientId],
    queryFn: () => api.getProgram(clientId),
  });
  const { data: notes = [] } = useQuery({
    queryKey: ['notes', clientId],
    queryFn: () => api.getNotes(clientId),
    enabled: !isSelf,
  });
  // самозапись: карточка есть, только если тренер открыл окна или у клиента уже есть записи
  const { data: booking } = useQuery({ queryKey: ['booking-slots'], queryFn: () => api.getBookingSlots(), staleTime: 60_000, enabled: !isSelf });
  const nextBooking = booking?.mine[0];
  // тот же ключ, что и внутри CheckInCard — react-query дедуплицирует запрос
  /**
   * Идёт ли тренировка прямо сейчас. Опрашиваем раз в 8 секунд, пока экран открыт.
   *
   * Тренер начинает тренировку у себя — клиент об этом не узнавал: у него
   * по-прежнему висело «тренировка на сегодня», хотя они стоят рядом в зале.
   * Постоянное соединение здесь хуже: на бесплатном хостинге сервер засыпает и
   * рвёт его, а webview Telegram переживает сворачивание приложения хуже обычной
   * вкладки. Опрос переживает и то, и другое, а задержка в секунды в зале незаметна.
   */
  const { data: activeWorkout } = useQuery({
    queryKey: ['my-active-workout'],
    queryFn: () => api.getMyActiveWorkout(),
    refetchInterval: 8000,
    refetchOnWindowFocus: true,
  });

  const { data: todayCheckin } = useQuery({
    queryKey: ['checkin-today', clientId],
    queryFn: () => api.getTodayCheckIn(clientId),
  });
  // сервер отдаёт клиенту только «Сообщения клиенту»; фильтр здесь — для просмотра «Глазами клиента»
  const lastNote = notes.find((n) => n.toClient) ?? null;
  // «сегодняшний» день программы: по расписанию — тренировка, назначенная на сегодня
  // (нет её — сегодня отдых); без расписания (плавающий график) — следующая по порядку
  const { week: weekNo } = programProgress(program);
  const floating = !program?.schedule;
  const nextSeq = nextProgramDay(program);
  const curWeek = program?.weeks.find((w) => w.week === (floating ? nextSeq.week : weekNo)) ?? program?.weeks[0];
  const progDays = curWeek?.days ?? [];
  const booked = todaysProgramSession(program);
  // программа пройдена (впереди записей нет) — как без расписания: день по кругу, а не вечный отдых
  const scheduled = Boolean(program?.schedule) && (program?.upcoming?.length ?? 0) > 0;
  const bookedWeek = booked ? program?.weeks.find((w) => w.week === booked.week) : undefined;
  const todayIdx = booked ? booked.day - 1 : floating ? nextSeq.day - 1 : progDays.length ? new Date().getDay() % progDays.length : 0;
  const todayDay = booked ? bookedWeek?.days[booked.day - 1] ?? null : scheduled ? null : progDays[todayIdx] ?? null;
  const nextSession = scheduled && !booked ? program?.upcoming?.[0] ?? null : null;
  const nextSessionDay = nextSession ? program?.weeks.find((w) => w.week === nextSession.week)?.days[nextSession.day - 1] : undefined;

  async function startToday() {
    if (!booked) { go(`/clients/${clientId}/workout?pw=${curWeek?.week ?? 1}&pd=${todayIdx + 1}`); return; }
    try {
      // запись из расписания: упражнения и веса подставит сервер — из программы, какой она стала к сегодня
      const w = await api.startAssignedWorkout(booked.id);
      useWorkout.getState().setWorkout(w);
      go(`/clients/${clientId}/workout`);
    } catch {
      toast('Не удалось начать тренировку');
    }
  }

  // null — данных о нагрузке ещё нет (новичок): карточки готовности тогда нет вовсе
  const avg = averageReadiness(readiness.map((r) => r.score));
  // кольцо «Режим дня» — доля привычек, отмеченных сегодня (тот же запрос, что в карточке ниже)
  const habitsPct = habitsPercent(habitsState);
  // буквы дней программы в полосе недели: записи из расписания, попавшие на эту неделю
  const plannedLetters: Record<number, string> = {};
  if (momentum) {
    const weekStart = new Date(`${momentum.week.start}T00:00:00`).getTime();
    for (const sess of program?.upcoming ?? []) {
      const d = new Date(sess.scheduledAt);
      const idx = Math.floor((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - weekStart) / 86_400_000);
      if (idx >= 0 && idx < 7) plannedLetters[idx] = dayLetter(sess.day);
    }
  }

  const unlocked = achievements.filter((a) => a.unlocked);
  const nextAchievement = nearestLocked(achievements);

  const logsFood = useLogsFood(clientId, nutrition);
  const kcalLeft = nutrition ? Math.max(0, nutrition.targetKcal - nutrition.consumedKcal) : null;

  return (
    <>
      <Header />
      <div className="screen stagger-in">
        {/* greeting */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <div style={{ flex: 1 }}>
            <h1 className="display" style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>
              Привет, {firstName} 👋
            </h1>
            <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 4 }}>
              {!isSelf && coach?.name ? `Тренер: ${coach.name}` : todayLabel()}
            </div>
          </div>
          {/* без цветной точки готовности: готовность — одной карточкой ниже, а не в четырёх местах.
              Аватарка — вход в «Я»: вкладки «Я» больше нет, её место заняло «Питание» */}
          <button
            onClick={() => { haptics.selection(); go('/me/profile'); }}
            aria-label="Профиль и настройки"
            data-tour="avatar"
            style={{ padding: 0, border: 0, background: 'none', borderRadius: 999, flexShrink: 0 }}
          >
            <Avatar name={clientName} size={46} src={me?.avatarFileId ? photoUrl(me.avatarFileId) : session?.user.telegramPhotoUrl ?? null} />
          </button>
        </div>

        {/* начатая и забытая тренировка (таймер тикает часами) — спросить, что с ней */}
        <StaleWorkoutBanner />

        {/* Идёт тренировка — самое важное, что сейчас можно показать, поэтому
            в самом верху. Появляется сама, без действий клиента. */}
        {activeWorkout && (
          <Card
            accent="var(--volt)"
            onClick={() => go(`/clients/${activeWorkout.clientId}/workout`)}
            style={{ marginBottom: 12 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span
                style={{
                  width: 44, height: 44, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: 'var(--volt-grad)', color: 'var(--volt-ink)',
                  animation: 'pulse-volt 2.4s ease-in-out infinite',
                }}
              >
                <Icon name="play" size={20} strokeWidth={2} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 15 }}>Идёт тренировка</div>
                <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 2 }}>
                  {activeWorkout.title} · подходов {activeWorkout.setsDone} из {activeWorkout.setsTotal}
                </div>
              </div>
              <Icon name="chevron" size={18} color="var(--text-mute)" />
            </div>
            {activeWorkout.setsTotal > 0 && (
              <div style={{ marginTop: 10 }}>
                <ProgressBar value={activeWorkout.setsDone} max={activeWorkout.setsTotal} />
              </div>
            )}
          </Card>
        )}

        {/* кольца недели и полоса дней — как в «Роме»: движение к цели видно сразу */}
        {momentum && (
          <div style={{ marginBottom: 14 }}>
            <RingsCard m={momentum} habits={habitsPct} readiness={avg} />
            <WeekStrip m={momentum} planned={plannedLetters} />
          </div>
        )}

        {/* today's workout — из реальной программы клиента, если она есть */}
        {!todayDay && <SectionTitle
          action={program ? (
            <button onClick={() => go('/me/program', 'tab')} style={{ fontSize: 12, fontWeight: 700, color: 'var(--volt-text)', background: 'none' }}>
              Программа
            </button>
          ) : undefined}
        >
          Тренировка на сегодня
        </SectionTitle>}
        {/* всё про сегодняшнюю тренировку — одна цель для экскурсии */}
        <div data-tour="today-hero">
        {todayDay ? (
          <DayHero
            day={todayDay}
            dayNumber={booked ? booked.day : todayIdx + 1}
            week={booked ? booked.week : curWeek?.week ?? 1}
            phase={(booked ? bookedWeek : curWeek)?.phase ?? null}
            minutes={program?.meta?.minutesPerSession ?? null}
            readiness={avg}
            onStart={() => void startToday()}
            // тап по карточке — «Тренировка дня»: упражнения, минуты, замена, «Начать»
            onOpen={() => setDayPreview(true)}
            note={[
              booked
                ? `По расписанию — в ${new Date(booked.scheduledAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}${booked.mode === 'inperson' ? ', с тренером' : ''}.`
                : floating ? 'Следующая по порядку — график плавающий.' : '',
              isSelf ? 'Веса следующих недель подстроятся по результату.' : 'Тренер увидит результат и рекорды.',
            ].filter(Boolean).join(' ')}
          />
        ) : null}
        {todayDay && dayPreview && (
          <DayPreview
            day={todayDay}
            dayNumber={booked ? booked.day : todayIdx + 1}
            week={booked ? booked.week : curWeek?.week ?? 1}
            phase={(booked ? bookedWeek : curWeek)?.phase ?? null}
            minutes={program?.meta?.minutesPerSession ?? null}
            clientId={clientId}
            canSwap={isSelf}
            onStart={() => { setDayPreview(false); void startToday(); }}
            onClose={() => setDayPreview(false)}
          />
        )}
        {carry.map((a) => (
          <Card key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12, border: '1.5px solid var(--c-blue)' }}>
            <span style={{ width: 44, height: 44, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--c-blue)' }}>
              <Icon name="refresh" size={20} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 15, overflowWrap: 'anywhere' }}>{a.title}</div>
              <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 2 }}>
                осталось {a.exercisesCount} упр. · {a.setsCount} подх.
              </div>
            </div>
            <Button onClick={() => void startPlanned(a.id)} style={{ minHeight: 40, padding: '0 14px', flexShrink: 0 }}>Добить</Button>
          </Card>
        ))}

        {todayDay ? null : scheduled ? (
          // программа в расписании, но сегодня тренировки нет — это отдых, а не «программы нет»
          <Card style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ width: 44, height: 44, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--ready)' }}>
              <Icon name="sleep" size={20} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 15 }}>Сегодня отдых</div>
              <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>
                {nextSession
                  ? `Следующая: ${new Date(nextSession.scheduledAt).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })}, ${new Date(nextSession.scheduledAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })} — ${nextSessionDay?.title ?? 'тренировка'}`
                  : 'Мышцы растут, пока ты отдыхаешь.'}
              </div>
            </div>
            {/* планы поменялись — следующую тренировку можно сделать сегодня */}
            {nextSession && (
              <Button variant="surface" onClick={() => void startPlanned(nextSession.id)} style={{ minHeight: 40, padding: '0 12px', flexShrink: 0, fontSize: 13 }}>
                Сделать сегодня
              </Button>
            )}
          </Card>
        ) : isSelf ? (
          // занимается сам: программу составить некому, кроме ИИ — это и есть главное действие
          <Card className="glow-volt" style={{ border: '1.5px solid var(--volt)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ width: 44, height: 44, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--volt)', color: 'var(--volt-ink)' }}>
                <Icon name="sparkles" size={22} strokeWidth={2.2} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 15 }}>Программы пока нет</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-dim)', marginTop: 2, lineHeight: 1.4 }}>
                  ИИ составит её под цель за минуту — с весами и разгрузками
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
              {/* тот же короткий поток, что при первом входе; большая форма — внутри */}
              <Button full onClick={() => show('newProgram')}>
                <Icon name="sparkles" size={15} />
                Составить программу
              </Button>
              {/* «Повторить прошлую» убрана по просьбе владельца: смысла в ней он не видит */}
              <Button full variant="surface" onClick={() => go(`/clients/${clientId}/workout`)}>
                <Icon name="play" size={15} />
                Свободная тренировка
              </Button>
            </div>
          </Card>
        ) : (
          <EmptyState
            icon="dumbbell"
            title="Программа ещё не назначена"
            description="Тренер составит для тебя план — он появится здесь. А пока можно начать свободную тренировку."
            action={
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <Button full onClick={() => go(`/clients/${clientId}/workout`)}>Начать тренировку</Button>
              </div>
            }
          />
        )}

        </div>

        {/* привычки дня пузырьками — есть что отметить каждый день, а не только в дни тренировок */}
        <div data-tour="habits">
          <HabitsCard clientId={clientId} weightKg={me?.currentWeightKg ?? null} />
        </div>
        {/* вода стаканами — рядом с привычками: на норме привычка «Вода» отмечается сама */}
        {nutrition?.water && (
          <WaterCard clientId={clientId} glasses={nutrition.water.glasses} goal={nutrition.water.goal} editable style={{ marginTop: 12 }} />
        )}

        {/* ИИ-тренер — только тем, кто занимается сам: у клиента тренера есть живой тренер */}
        {isSelf && <div data-tour="coach-ask"><CoachAskCard clientId={clientId} /></div>}

        {/* записаться к тренеру самому — без переписки «а в четверг можно?» */}
        {!isSelf && booking && (booking.enabled || nextBooking) && (
          <Card onClick={() => show('booking')} style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ width: 42, height: 42, borderRadius: 13, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--volt-soft)', color: 'var(--volt-text)' }}>
              <Icon name="calendar" size={19} strokeWidth={2.2} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 15 }}>{nextBooking ? 'Моя запись' : 'Записаться к тренеру'}</div>
              {/* переносится, а не обрезается: «свободных окон: 113…» не влезало в 320px */}
              <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.3 }}>
                {nextBooking
                  ? `${new Date(nextBooking.scheduledAt).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })}, ${new Date(nextBooking.scheduledAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}${booking.enabled ? ' · ещё окна' : ''}`
                  : `свободных окон: ${booking.days.reduce((n, d) => n + d.slots.length, 0)} на 2 недели`}
              </div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </Card>
        )}

        {/* самочувствие сегодня — субъективный сигнал для тренера, отдельно от готовности по нагрузке */}
        <div style={{ marginTop: 12 }}>
          <CheckInCard clientId={clientId} isSelf={isSelf} />
        </div>

        {/* Готовность — одна карточка: кольцо, короткий вывод и карта тела.
            Раньше одно и то же показывали четыре раза (точка на аватаре, кольцо,
            карта, столбики «готовы / ещё устали»), и без данных столбики
            противоречили друг другу. Пока данных нет (новичок) — карточки нет:
            путь к данным — отметка самочувствия выше и первая тренировка. */}
        {avg != null && (
          <>
            <SectionTitle icon="muscle">Готовность</SectionTitle>
            <Card>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <Ring value={avg} max={100} size={84} stroke={9} color={readinessColor(avg, theme)}>
                  <div className="display" style={{ fontSize: 24, fontWeight: 800, lineHeight: 1, color: readinessTextColor(avg, theme) }}>
                    <CountUp value={avg} durationMs={900} />
                  </div>
                </Ring>
                <div style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--text-dim)' }}>
                  {readinessBlurb(avg, todayCheckin)}
                </div>
              </div>
              <div style={{ marginTop: 14 }}>
                <MuscleMap readiness={readiness} sex={me?.sex ?? null} theme={theme} />
                <ReadinessLegend />
              </div>
            </Card>
          </>
        )}

        {/* прирост в весах за месяц — то, чего не видно в зеркале */}
        {momentum && <ProgressMomentumCard m={momentum} />}

        {/* дистанционка: тренер назначил — клиент ведёт сам, со своим таймером */}
        {assigned.length > 0 && (
          <>
            <SectionTitle>Тренировка от тренера</SectionTitle>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {assigned.map((a) => (
                <Card key={a.id} accent="var(--volt)">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{a.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>
                        {a.exercisesCount} упр. · {a.setsCount} подходов
                        {a.scheduledAt ? ` · на ${a.scheduledAt.slice(8, 10)}.${a.scheduledAt.slice(5, 7)}` : ''}
                      </div>
                    </div>
                  </div>
                  <Button
                    full
                    style={{ marginTop: 12 }}
                    onClick={async () => {
                      try {
                        const w = await api.startAssignedWorkout(a.id);
                        useWorkout.getState().setWorkout(w);
                        go(`/clients/${clientId}/workout`);
                      } catch {
                        toast('Не удалось начать тренировку');
                      }
                    }}
                  >
                    Начать тренировку
                  </Button>
                </Card>
              ))}
            </div>
          </>
        )}

        {/* уровень, серия недель и мини-лига — ради возвращаемости, а не ради цифр.
            Уровень — только когда есть опыт: «уровень 1, 0 XP» новичку ни о чём не говорит. */}
        {game && game.xp > 0 && (
          <>
            <SectionTitle>Уровень</SectionTitle>
            <Card>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div
                  style={{
                    width: 46, height: 46, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center',
                    background: 'var(--volt)', color: 'var(--volt-ink)', fontWeight: 900, fontSize: 18,
                  }}
                >
                  {game.level}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 15 }}>{game.title}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
                    {game.xpToNext != null ? `до следующего уровня ${game.xpToNext} XP` : 'максимальный уровень'}
                  </div>
                </div>
                {/* серия недель — в карточке «Эта неделя» наверху, здесь не дублируем */}
              </div>
              {game.xpForLevel != null && (
                <div style={{ marginTop: 10 }}>
                  <ProgressBar value={game.xpInLevel} max={game.xpForLevel} />
                  <div className="mono" style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 4, textAlign: 'right' }}>
                    {game.xpInLevel} / {game.xpForLevel} XP
                  </div>
                </div>
              )}
            </Card>
          </>
        )}

        {game && game.league.length > 1 && (
          <>
            <SectionTitle icon="trophy">
              Лига недели
              {game.myPlace ? <span style={{ fontWeight: 400, textTransform: 'none' }}> · твоё место {game.myPlace}</span> : null}
            </SectionTitle>
            <Card style={{ padding: 10 }}>
              {game.league.slice(0, 5).map((row) => (
                <div
                  key={row.clientId}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, padding: '7px 4px',
                    borderRadius: 10, background: row.isMe ? 'var(--volt-soft)' : 'transparent',
                  }}
                >
                  <span
                    className="mono"
                    style={{ width: 20, textAlign: 'center', fontWeight: 800, fontSize: 13, color: row.place <= 3 ? 'var(--volt-text)' : 'var(--text-mute)' }}
                  >
                    {row.place}
                  </span>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: row.isMe ? 800 : 600 }}>
                    {row.isMe ? 'Ты' : row.name}
                  </span>
                  <span className="mono" style={{ fontSize: 12, color: 'var(--text-mute)' }}>
                    {row.tonnage >= 1000 ? `${(row.tonnage / 1000).toFixed(1)} т` : `${row.tonnage} кг`}
                  </span>
                </div>
              ))}
              <div style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 6, textAlign: 'center' }}>
                по поднятому весу за эту неделю · обновляется после тренировки
              </div>
            </Card>
          </>
        )}

        {/* Достижения: открытые — значками, из закрытых — одно ближайшее с тем, сколько
            до него осталось. Ряд серых «ещё не открыто» раньше был просто стеной. */}
        {(unlocked.length > 0 || nextAchievement) && (
          <>
            <SectionTitle icon="trophy">Достижения</SectionTitle>
            {unlocked.length > 0 && (
              <ScrollRow gap={8}>
                {unlocked.map((a) => (
                  <div
                    key={a.key}
                    title={a.description}
                    style={{
                      flexShrink: 0, width: 92, padding: '10px 8px', borderRadius: 13, textAlign: 'center',
                      border: '1px solid var(--volt)', background: 'var(--volt-soft)',
                    }}
                  >
                    <span
                      style={{
                        width: 34, height: 34, margin: '0 auto', borderRadius: 999, display: 'grid', placeItems: 'center',
                        background: 'var(--volt-soft)', color: 'var(--volt-text)',
                      }}
                    >
                      <Icon name={ACHIEVEMENT_ICON[a.key] ?? 'trophy'} size={17} />
                    </span>
                    <div style={{ fontSize: 11, fontWeight: 700, marginTop: 4, lineHeight: 1.25 }}>{a.title}</div>
                  </div>
                ))}
              </ScrollRow>
            )}
            {nextAchievement && (
              <Card style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12, marginTop: unlocked.length > 0 ? 8 : 0 }}>
                <span
                  style={{
                    width: 38, height: 38, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center',
                    background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text-mute)',
                  }}
                >
                  <Icon name={ACHIEVEMENT_ICON[nextAchievement.key] ?? 'trophy'} size={17} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.35 }}>
                    {achievementLeft(nextAchievement)} до «{nextAchievement.title}»
                  </div>
                  <div style={{ marginTop: 6 }}>
                    <ProgressBar value={nextAchievement.progress.current} max={nextAchievement.progress.target} />
                  </div>
                </div>
              </Card>
            )}
          </>
        )}

        {/* последнее сообщение тренера — только если оно есть: пустая карточка
            «тренер пока ничего не писал» занимала место зря. Все сообщения — во вкладке «Я». */}
        {!isSelf && lastNote && (
          <>
            <SectionTitle>От тренера</SectionTitle>
            <Card accent="var(--volt)" onClick={() => show('notes', { clientId })}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Avatar name={coach?.name ?? 'Тренер'} size={36} src={coach?.avatarFileId ? photoUrl(coach.avatarFileId) : coach?.telegramPhotoUrl ?? null} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, lineHeight: 1.5, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                    «{lastNote.text}»
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4 }}>{fmtRelativeDay(lastNote.createdAt)} · открыть →</div>
                </div>
              </div>
            </Card>
          </>
        )}

        {/* питание — только тем, кто его ведёт (см. useLogsFood). Пока данные грузятся,
            блока нет совсем: раньше на это время рисовалось «0 ккал». */}
        {nutrition && logsFood && (
          <>
            <SectionTitle>Питание сегодня</SectionTitle>
            <Card onClick={() => go('/me/nutrition', 'tab')}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                <Ring value={nutrition.consumedKcal} max={nutrition.targetKcal || 1} size={88} stroke={9} color="var(--volt-text)">
                  <div>
                    <div className="mono" style={{ fontSize: 18, fontWeight: 800, lineHeight: 1 }}>{kcalLeft}</div>
                    <div style={{ fontSize: 9, color: 'var(--text-mute)', marginTop: 2 }}>осталось ккал</div>
                  </div>
                </Ring>
                {/* Б/Ж/У вписывать необязательно — пустые полоски «0/130 г» выглядели как
                    недобор, хотя человек просто считает только калории */}
                {nutrition.protein.current + nutrition.fat.current + nutrition.carbs.current > 0 ? (
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <MacroBar label="Белки" current={nutrition.protein.current} target={nutrition.protein.target} color="var(--ready)" />
                    <MacroBar label="Жиры" current={nutrition.fat.current} target={nutrition.fat.target} color="var(--partial)" />
                    <MacroBar label="Углеводы" current={nutrition.carbs.current} target={nutrition.carbs.target} color="var(--volt-text)" />
                  </div>
                ) : (
                  <div style={{ flex: 1, fontSize: 'var(--t-sm)', color: 'var(--text-dim)', lineHeight: 1.45 }}>
                    {nutrition.consumedKcal} из {nutrition.targetKcal} ккал за сегодня
                  </div>
                )}
              </div>
            </Card>
          </>
        )}

      </div>
    </>
  );
}

function MacroBar({ label, current, target, color }: { label: string; current: number; target: number; color: string }) {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
        <span style={{ color: 'var(--text-dim)' }}>{label}</span>
        <span className="mono" style={{ color: 'var(--text-mute)' }}>
          {current}/{target} г
        </span>
      </div>
      <ProgressBar value={current} max={target || 1} color={color} />
    </div>
  );
}

const MOOD = ['😣', '😕', '😐', '🙂', '🤩'];
/** Цвет отметки: от «плохо» к «отлично» — та же шкала, что у готовности. */
const MOOD_TONE = ['var(--fatigued)', 'var(--partial)', 'var(--text-mute)', 'var(--ready)', 'var(--ready)'];

const CHECKIN_FIELDS: { key: 'sleepQuality' | 'soreness' | 'energy'; label: string; icon: IconName; lowHint: string; highHint: string }[] = [
  { key: 'sleepQuality', label: 'Сон', icon: 'sleep', lowHint: 'не выспался', highHint: 'выспался' },
  { key: 'soreness', label: 'Мышцы', icon: 'muscle', lowHint: 'болят', highHint: 'свежие' },
  { key: 'energy', label: 'Энергия', icon: 'bolt', lowHint: 'нет сил', highHint: 'полно сил' },
];

/**
 * Самочувствие дня (сон / мышцы / энергия).
 *
 * Было: три ряда по пять крупных серых эмодзи-плиток плюс три пустых кольца «—»
 * над ними — полэкрана тяжёлых кнопок, которые выглядели выключенными. Стало:
 * одна строка на вопрос, выбор — лицо в цветной подложке, остальные варианты
 * тихие. Кольца показываем только когда есть что показать — после отметки.
 */
function CheckInCard({ clientId, isSelf }: { clientId: string; isSelf: boolean }) {
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const { data: existing, isLoading } = useQuery({
    queryKey: ['checkin-today', clientId],
    queryFn: () => api.getTodayCheckIn(clientId),
  });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<DailyCheckIn>({ sleepQuality: 3, soreness: 3, energy: 3, note: null });
  const [saving, setSaving] = useState(false);

  async function submit() {
    setSaving(true);
    try {
      await api.submitCheckIn(clientId, draft);
      await qc.invalidateQueries({ queryKey: ['checkin-today', clientId] });
      setEditing(false);
      toast(isSelf ? 'Отмечено ✓' : 'Спасибо! Тренер увидит это ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    } finally {
      setSaving(false);
    }
  }

  if (isLoading) return null;

  if (existing && !editing) {
    return (
      <Card onClick={() => { setDraft(existing); setEditing(true); }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <span style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Самочувствие сегодня</span>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--volt-text)' }}>изменить</span>
        </div>
        <StateRings clientId={clientId} bare />
      </Card>
    );
  }

  return (
    <Card>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
        <span style={{ fontWeight: 800, fontSize: 'var(--t-md)' }}>Как ты сегодня?</span>
        <span style={{ fontSize: 11.5, color: 'var(--text-mute)' }}>{isSelf ? 'поправит готовность' : 'тренер увидит'}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {CHECKIN_FIELDS.map((f) => {
          const v = draft[f.key];
          return (
            <div key={f.key}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, marginBottom: 5 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, color: 'var(--text-dim)' }}>
                  <Icon name={f.icon} size={14} strokeWidth={2} />
                  {f.label}
                </span>
                <span style={{ color: MOOD_TONE[v - 1], fontWeight: 600 }}>{v <= 2 ? f.lowHint : v >= 4 ? f.highHint : 'нормально'}</span>
              </div>
              <div role="radiogroup" aria-label={f.label} style={{ display: 'flex', gap: 3, padding: 3, borderRadius: 13, background: 'var(--surface-2)' }}>
                {[1, 2, 3, 4, 5].map((n) => {
                  const on = v === n;
                  return (
                    <button
                      key={n}
                      role="radio"
                      aria-checked={on}
                      aria-label={`${f.label}: ${n} из 5`}
                      onClick={() => { haptics.selection(); setDraft((d) => ({ ...d, [f.key]: n })); }}
                      style={{
                        flex: 1, minWidth: 0, height: 38, padding: 0, borderRadius: 10, border: 0,
                        display: 'grid', placeItems: 'center', lineHeight: 1,
                        fontSize: on ? 21 : 16,
                        background: on ? 'var(--surface)' : 'transparent',
                        boxShadow: on ? `inset 0 0 0 1.5px ${MOOD_TONE[n - 1]}, var(--card-shadow)` : 'none',
                        opacity: on ? 1 : 0.42,
                        transition: 'font-size .2s var(--ease-spring), opacity .15s ease, background .15s ease',
                      }}
                    >
                      {MOOD[n - 1]}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        {existing && (
          <Button variant="surface" full disabled={saving} onClick={() => setEditing(false)}>Отмена</Button>
        )}
        {/* не акцентная: главная кнопка экрана — тренировка выше; две одинаково яркие
            кнопки подряд спорили, куда жать */}
        <Button variant="surface" full disabled={saving} onClick={submit}>{saving ? 'Сохраняю…' : 'Отметить'}</Button>
      </div>
    </Card>
  );
}
