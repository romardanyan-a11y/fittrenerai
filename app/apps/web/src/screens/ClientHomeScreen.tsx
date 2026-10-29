import type React from 'react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useWorkout } from '../store/workout.js';
import { averageReadiness } from '@fit/domain';
import type { DailyCheckIn } from '../api/types.js';
import { useApp, useIsSelf } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useTransitionNav } from '../lib/transitions.js';
import { fmtRelativeDay } from '../lib/dates.js';
import { errorText } from '../lib/errors.js';
import { Header } from '../components/Header.js';
import { Card, Avatar, ProgressBar, Button, LoadError, Sheet } from '../components/ui.js';
import { HabitsCard, habitsCount } from '../components/Habits.js';
import { DayPreview } from '../components/DayPreview.js';
import { StaleWorkoutBanner } from '../components/CoachDay.js';
import { photoUrl } from '../lib/media.js';
import { Icon } from '../components/Icon.js';
import { ClientOnboardingScreen, needsOnboarding } from './ClientOnboardingScreen.js';
import { FirstProgramScreen } from './FirstProgramScreen.js';
import { programProgress, todaysProgramSession, nextProgramDay } from '../lib/program.js';
import { haptics } from '../platform/telegram.js';
import { CheckInScale, CHECKIN_FIELDS, NEUTRAL_CHECKIN, useCheckInGate } from '../components/CheckIn.js';
import { PauseBanner } from '../components/Pause.js';
import { FirstStepsCard } from '../components/FirstSteps.js';
import { BotMoveCard } from '../components/BotMoveCard.js';
import { HomeScreenHint, InstallAppHint } from '../components/HomeScreenRow.js';
import { WeeklyReportCard } from '../components/WeeklyReport.js';
import { whatsNewDot } from '../components/WhatsNew.js';
import { HomeHead } from '../components/ChalkHome.js';
import { PhotoHero, WeekStrip, Rings, dayPhoto, daySummary, type Ring } from '../components/AirHome.js';
import { useAchievementsBaseline } from '../components/Medals.js';
import { MissedSessionCard } from '../components/MissedSession.js';
import { MonthRecapCard } from '../components/MonthRecap.js';
import { WeekReviewCard } from '../components/WeekReview.js';
import { Notices } from '../components/Notices.js';
import { UsualSlotCard } from '../components/UsualSlot.js';
import { MeasureNudge } from '../components/MeasureNudge.js';
import { StreakChip, StreakSheet, StreakCelebration, useStreakCelebration } from '../components/DailyStreak.js';
import { ProgramDayPickSheet, programWeekDays, earlierUndone, type PickDay } from '../components/ProgramDayPick.js';

/** Фолбэк для превью тренера (👁): демо-клиент Анна. Реальный клиент берётся из /me/client. */
const FALLBACK_CLIENT_ID = 'cl_anna';
const FALLBACK_NAME = 'Анна Соколова';


/**
 * Гейт домашнего экрана клиента: незаполненная карточка → сперва опеннинг-опросник.
 * Отдельный компонент, чтобы не нарушать правила хуков (условный ранний return до
 * остальных хуков внутренностей был бы багом).
 */

export function ClientHomeScreen() {
  // анкета → (занимается сам) своя программа → главная
  const [stage, setStage] = useState<'auto' | 'firstProgram' | 'done'>('auto');
  const isSelf = useIsSelf();
  const { data: me, isLoading, isError, error, refetch } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() });
  // пока карточка грузится — ничего не мигаем (иначе мелькнёт домашний экран перед опеннингом)
  if (isLoading) return null;
  // карточка не пришла — честный экран с «Повторить», а не пустая главная без данных
  if (isError && me === undefined) {
    return (
      <>
        <Header />
        <div className="screen" style={{ paddingTop: 24 }}>
          <LoadError error={error} what="ваши тренировки" onRetry={() => void refetch()} />
        </div>
      </>
    );
  }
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
  const session = useApp((s) => s.session);
  const show = useOverlay((s) => s.show);
  const go = useTransitionNav();
  const toast = useApp((st) => st.toast);
  const isSelf = useIsSelf();
  const [dayPreview, setDayPreview] = useState(false);
  const [dayPick, setDayPick] = useState(false);
  const [streakOpen, setStreakOpen] = useState(false);

  // реальный вошедший клиент (role=client) или демо-Анна в превью тренера
  const { data: me } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() });
  const { data: coach } = useQuery({ queryKey: ['me-coach'], queryFn: () => api.getMyCoach(), enabled: !isSelf });
  const clientId = me?.id ?? FALLBACK_CLIENT_ID;
  // запомнить, что уже открыто, — чтобы «Итог» после тренировки показал именно новое
  useAchievementsBaseline(me?.id ?? null);
  // «Как ты сегодня?» — перед стартом: веса на сегодня считаются в момент старта
  const { gate: checkInGate, sheet: checkInSheet } = useCheckInGate(clientId, isSelf);
  const clientName = me?.fullName ?? FALLBACK_NAME;
  const firstName = clientName.split(' ')[0] ?? clientName;

  const { data: readiness = [] } = useQuery({
    queryKey: ['readiness', clientId],
    queryFn: () => api.getReadiness(clientId),
  });
  const { data: momentum } = useQuery({ queryKey: ['momentum', clientId], queryFn: () => api.getMomentum(clientId) });
  // серия недель — плиткой в «Неделе» (тот же запрос, что в «Я» и наградах)
  const { data: game } = useQuery({ queryKey: ['gamification', clientId], queryFn: () => api.getGamification(clientId) });
  // рубеж серии (3, 7, 14…) — праздник один раз; день засчитан вживую — «серия +1»
  const streakParty = useStreakCelebration(me?.id ?? (isSelf ? clientId : null), game?.daily);
  // «Новое в Setly» — в профиле; здесь только точка на аватарке (для тех, кто уже тренируется)
  const newsDot = whatsNewDot((momentum?.history ?? []).reduce((n, h) => n + h.count, 0) >= 3);
  const { data: habitsState } = useQuery({ queryKey: ['habits', clientId], queryFn: () => api.getHabits(clientId) });
  const qcHome = useQueryClient();
  const { data: assignedAll = [] } = useQuery({
    queryKey: ['assigned', clientId],
    queryFn: () => api.getAssignedWorkouts(clientId),
  });
  // «Добить: …» — недоделанное с прошлой тренировки: наверху, отдельно от назначенного тренером
  const carry = assignedAll.filter((a) => a.carryOver);
  const assigned = assignedAll.filter((a) => !a.carryOver);
  function startPlanned(id: string) {
    checkInGate(() => void startPlannedNow(id));
  }
  async function startPlannedNow(id: string) {
    try {
      const w = await api.startAssignedWorkout(id);
      useWorkout.getState().setWorkout(w);
      void qcHome.invalidateQueries({ queryKey: ['assigned', clientId] });
      go(`/clients/${clientId}/workout`);
    } catch {
      toast('Не удалось начать тренировку');
    }
  }
  const { data: program, isFetched: programReady } = useQuery({
    queryKey: ['program', clientId],
    queryFn: () => api.getProgram(clientId),
  });
  // переписка с тренером: непрочитанное — числом на кнопке в шапке, последнее сообщение
  // тренера — карточкой «От тренера» (запрос не отмечает прочитанным)
  const { data: chatInfo } = useQuery({
    queryKey: ['chat-unread'],
    queryFn: () => api.getChatUnread(),
    enabled: !isSelf,
    refetchInterval: 60_000,
  });
  const chatUnread = chatInfo?.byClient[clientId] ?? 0;
  const openChat = () => { haptics.selection(); show('chat', { clientId }); };
  // кнопка «Ответить» в Telegram ведёт сюда с ?chat=1 — сразу переписка; параметр одноразовый
  const [homeParams, setHomeParams] = useSearchParams();
  useEffect(() => {
    if (isSelf || !me || !homeParams.get('chat')) return;
    setHomeParams({}, { replace: true });
    show('chat', { clientId: me.id });
  }, [isSelf, me, homeParams, setHomeParams, show]);
  // воскресное «Итоги недели» в Telegram ведёт сюда с ?week=1 — сразу разбор недели (у занимающегося сам)
  useEffect(() => {
    if (!isSelf || !me || !homeParams.get('week')) return;
    setHomeParams({}, { replace: true });
    show('week-recap', { clientId: me.id });
  }, [isSelf, me, homeParams, setHomeParams, show]);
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

  const lastNote = chatInfo?.last ?? null;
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
  // сегодня отдых, но впереди тренировка по расписанию — на грифе ближайшая, «Сделать сегодня» контуром
  const restHero = !todayDay && nextSession && nextSessionDay ? { day: nextSessionDay, session: nextSession } : null;
  const restWeek = restHero ? program?.weeks.find((w) => w.week === restHero.session.week) : undefined;
  // тренировка сегодня уже сделана — гриф «Сегодня сделано» и где следующая, а не сразу новое
  // задание (разбор Impeccable 05.10, решение владельца 05.10). Неделя — из «импульса»
  const doneToday = (() => {
    if (!momentum || activeWorkout) return false;
    const start = new Date(`${momentum.week.start}T12:00:00`);
    const now = new Date();
    const i = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).getTime() - start.getTime()) / 86_400_000);
    return i >= 0 && i <= 6 && (momentum.week.days[i] ?? 0) > 0;
  })();
  const fmtWhen = (iso: string) => `${new Date(iso).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })} в ${new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
  const doneNext = todayDay
    ? `${todayDay.title.split(':')[0]!.trim().toLowerCase()}${booked ? `, ${fmtWhen(booked.scheduledAt)}` : ''}`
    : nextSession && nextSessionDay
      ? `${nextSessionDay.title.split(':')[0]!.trim().toLowerCase()}, ${fmtWhen(nextSession.scheduledAt)}`
      : null;

  function startToday() {
    checkInGate(() => void startTodayNow());
  }
  async function startTodayNow() {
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

  // другой день программы: дни недели со статусами; «День 1 ещё не сделан», если по
  // расписанию сегодня уже день 2 (владелец 15.10.2026 — жена не нашла, где выбрать другой)
  // на карточке — сегодняшняя запись или (сегодня отдых) ближайшая следующая
  const shown = booked ?? restHero?.session ?? null;
  const pickDays = program && (todayDay || restHero) && !doneToday ? programWeekDays(program, shown) : [];
  const undone = booked ? earlierUndone(pickDays) : null;
  function pickDay(d: PickDay) {
    setDayPick(false);
    if (booked && d.week === booked.week && d.day === booked.day) { startToday(); return; }
    if (!booked && restHero && d.week === restHero.session.week && d.day === restHero.session.day) { startPlanned(restHero.session.id); return; }
    // пропущенную свою тренировку — переносим на сегодня: следующие сдвигаются, и расписание
    // снова идёт по порядку (очные с тренером переносит тренер — тогда просто начинаем день)
    const m = program?.missed?.find((x) => x.week === d.week && x.day === d.day && (isSelf || x.mode === 'online'));
    if (m) {
      checkInGate(() => void (async () => {
        try {
          const now = new Date();
          const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
          await api.resolveMissed(m.id, { action: 'move', date: today });
          await startPlannedNow(m.id);
          void qcHome.invalidateQueries({ queryKey: ['program', clientId] });
        } catch {
          go(`/clients/${clientId}/workout?pw=${d.week}&pd=${d.day}`);
        }
      })());
      return;
    }
    checkInGate(() => go(`/clients/${clientId}/workout?pw=${d.week}&pd=${d.day}`));
  }

  // null — данных о нагрузке ещё нет (новичок): карточки готовности тогда нет вовсе
  const avg = averageReadiness(readiness.map((r) => r.score));
  // кольцо «Режим дня» — доля привычек, отмеченных сегодня (тот же запрос, что в карточке ниже)
  const habits = habitsCount(habitsState);


  const workoutsTotal = (momentum?.history ?? []).reduce((n, h) => n + h.count, 0);
  const { ring: checkInRing, sheet: checkInRingSheet } = useCheckInRing(clientId, isSelf);

  // ── карточка дня: фото и одна кнопка (облик «Воздух», вариант Б владельца 19.10.2026) ──
  const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const minutes = program?.meta?.minutesPerSession ?? null;
  const corner = pickDays.length > 1
    ? { label: undone ? 'Есть несделанная' : 'Другой день', warn: !!undone, onClick: () => { haptics.selection(); setDayPick(true); } }
    : undefined;
  const freeWorkout = { label: 'Свободная тренировка', icon: 'play' as const, onClick: () => go(`/clients/${clientId}/workout`) };
  let hero: React.ReactNode = null;
  if (doneToday) {
    hero = (
      <PhotoHero
        photo="done"
        ariaLabel="Сегодня тренировка сделана"
        tag="Сегодня сделано"
        title={workoutsTotal > 1 ? `Это ${workoutsTotal}-я тренировка` : 'Первая тренировка сделана'}
        sub={doneNext ? `следующая — ${doneNext}` : 'мышцы растут на отдыхе'}
        action={{
          label: 'Ещё тренировка',
          ghost: true,
          onClick: () => {
            if (todayDay) startToday();
            else if (nextSession) startPlanned(nextSession.id);
            else show('newWorkout', { clientId });
          },
        }}
        onOpen={todayDay ? () => setDayPreview(true) : undefined}
        openLabel="Посмотреть следующую тренировку"
      />
    );
  } else if (todayDay) {
    hero = (
      <PhotoHero
        photo={dayPhoto(todayDay)}
        ariaLabel="Тренировка на сегодня"
        tag={['Тренировка дня', booked ? `в ${timeOf(booked.scheduledAt)}` : minutes ? `~${minutes} мин` : null].filter(Boolean).join(' · ')}
        title={todayDay.title.split(':')[0]!.trim()}
        sub={daySummary(todayDay)}
        action={{ label: 'Начать', icon: 'play', onClick: () => void startToday() }}
        corner={corner}
        onOpen={() => setDayPreview(true)}
      />
    );
  } else if (restHero) {
    hero = (
      <PhotoHero
        photo="rest"
        ariaLabel="Сегодня отдых — ближайшая тренировка"
        tag="Сегодня отдых"
        title={restHero.day.title.split(':')[0]!.trim()}
        sub={`следующая — ${fmtWhen(restHero.session.scheduledAt)}`}
        action={{ label: 'Сделать сегодня', ghost: true, onClick: () => void startPlanned(restHero.session.id) }}
        corner={corner}
        onOpen={() => setDayPreview(true)}
      />
    );
  } else if (scheduled) {
    hero = <PhotoHero photo="rest" ariaLabel="Сегодня отдых" tag="Сегодня отдых" title="Мышцы растут, пока ты отдыхаешь" />;
  } else if (programReady) {
    // программы нет: занимающемуся сам её составит ИИ; клиент тренера может составить сам —
    // тренер увидит и поправит (владелец 19.10.2026), назначит свою — она заменит эту
    hero = (
      <PhotoHero
        photo="legs"
        ariaLabel="Программы пока нет"
        tag={isSelf ? 'Своя программа' : 'Программа'}
        title={isSelf ? 'Программы пока нет' : 'Программа ещё не назначена'}
        sub={isSelf ? 'ИИ составит её под цель за минуту — с весами' : 'Можно составить самому — тренер увидит и поправит'}
        action={{ label: 'Составить программу', icon: 'sparkles', onClick: () => show('newProgram') }}
        secondary={freeWorkout}
      />
    );
  }

  // ── кольца: готовность мышц, самочувствие, привычки (нет данных — тренировки недели) ──
  const goal = momentum ? Math.max(momentum.week.goal, momentum.week.done) : 0;
  const trainingRing: Ring | null = momentum && goal > 0 ? {
    key: 'week', label: 'Тренировки', tone: 'red',
    value: <>{momentum.week.done}<small>/{goal}</small></>,
    frac: momentum.week.done / goal,
    aria: `Тренировки на этой неделе: ${momentum.week.done} из ${goal} — открыть план`,
    onClick: () => { haptics.selection(); go('/me/program', 'tab'); },
  } : null;
  const readinessRing: Ring | null = avg != null ? {
    key: 'ready', label: 'Готовность', tone: 'green',
    value: <>{avg}<small>%</small></>,
    frac: avg / 100,
    aria: `Готовность мышц ${avg} процентов — открыть карту тела`,
    onClick: () => { haptics.selection(); show('body', { clientId }); },
  } : null;
  const habitsRing: Ring | null = habits ? {
    key: 'habits', label: 'Привычки', tone: 'yellow',
    value: <>{habits.done}<small>/{habits.total}</small></>,
    frac: habits.total ? habits.done / habits.total : 0,
    aria: `Привычки: отмечено ${habits.done} из ${habits.total} — перейти к привычкам`,
    onClick: () => { haptics.selection(); document.querySelector('[data-tour="habits"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); },
  } : null;
  const rings = [readinessRing ?? trainingRing, checkInRing, habitsRing ?? (readinessRing ? trainingRing : null)].filter((r): r is Ring => r != null);

  return (
    <>
      <Header />
      <div className="screen home-chalk stagger-in">
        <HomeHead
          name={clientName}
          avatarSrc={me?.avatarFileId ? photoUrl(me.avatarFileId) : session?.user.telegramPhotoUrl ?? null}
          newsDot={newsDot}
          onAvatar={() => { haptics.selection(); go('/me/profile'); }}
          chat={isSelf ? undefined : { unread: chatUnread, onOpen: openChat }}
          streak={game?.daily ? <StreakChip daily={game.daily} onOpen={() => setStreakOpen(true)} /> : undefined}
        />
        {game?.daily && (
          <StreakSheet
            open={streakOpen}
            onClose={() => setStreakOpen(false)}
            daily={game.daily}
            onCheckIn={() => { setStreakOpen(false); setHomeParams({ checkin: '1' }, { replace: true }); }}
            onHabits={() => { setStreakOpen(false); document.querySelector('[data-tour="habits"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}
            onWorkout={() => { setStreakOpen(false); if (todayDay) startToday(); else show('newWorkout', { clientId }); }}
          />
        )}
        {streakParty.milestone != null && <StreakCelebration days={streakParty.milestone} onClose={streakParty.close} />}

        <div className="hc-flow air">
          {/* идёт тренировка — самое важное, что сейчас можно показать */}
          {activeWorkout && (
            <Card onClick={() => go(`/clients/${activeWorkout.clientId}/workout`)}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ width: 44, height: 44, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--volt)', color: 'var(--volt-ink)' }}>
                  <Icon name="play" size={20} strokeWidth={2} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 16 }}>Идёт тренировка</div>
                  <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2 }}>
                    {activeWorkout.title} · {activeWorkout.setsDone} из {activeWorkout.setsTotal} подходов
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

          {/* срочное — по одному: забытая тренировка, пропущенная, пауза, переезд бота */}
          <Notices>
            <StaleWorkoutBanner />
            <MissedSessionCard clientId={clientId} program={program} mineOnly={!isSelf} />
            {me?.pause && <PauseBanner clientId={clientId} pause={me.pause} />}
            <BotMoveCard />
          </Notices>

          {momentum && <WeekStrip m={momentum} onOpen={() => { haptics.selection(); go('/me/program', 'tab'); }} />}

          {/* якорь экскурсии — только когда программа есть: иначе она рассказывала бы про
              тренировку дня, которой на экране нет */}
          <div data-tour={program ? 'today-hero' : undefined}>{hero}</div>

          {rings.length > 0 && <Rings items={rings} />}
          {checkInRingSheet}

          {todayDay && dayPreview && (
            <DayPreview
              day={todayDay}
              dayNumber={booked ? booked.day : todayIdx + 1}
              week={booked ? booked.week : curWeek?.week ?? 1}
              phase={(booked ? bookedWeek : curWeek)?.phase ?? null}
              minutes={minutes}
              clientId={clientId}
              canSwap={isSelf}
              onStart={() => { setDayPreview(false); void startToday(); }}
              onClose={() => setDayPreview(false)}
            />
          )}
          {!todayDay && restHero && dayPreview && (
            <DayPreview
              day={restHero.day}
              dayNumber={restHero.session.day}
              week={restHero.session.week}
              phase={restWeek?.phase ?? null}
              minutes={minutes}
              clientId={clientId}
              canSwap={isSelf}
              onStart={() => { setDayPreview(false); void startPlanned(restHero.session.id); }}
              onClose={() => setDayPreview(false)}
            />
          )}
          <ProgramDayPickSheet open={dayPick} onClose={() => setDayPick(false)} days={pickDays} onPick={pickDay} shownLabel={booked ? 'сегодня по расписанию' : 'следующая по расписанию'} onWholeProgram={() => { setDayPick(false); go('/me/program', 'tab'); }} />

          {/* «Добить» — недоделанное с прошлой тренировки */}
          {carry.map((a) => (
            <Card key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 16, overflowWrap: 'anywhere' }}>{a.title}</div>
                <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2 }}>
                  осталось {a.exercisesCount} упр. · {a.setsCount} подх.
                </div>
              </div>
              <Button onClick={() => void startPlanned(a.id)} style={{ minHeight: 44, padding: '0 16px', flexShrink: 0 }}>Добить</Button>
            </Card>
          ))}

          {/* дистанционка: тренер назначил — клиент ведёт сам, со своим таймером */}
          {assigned.map((a) => (
            <Card key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, color: 'var(--text-mute)' }}>От тренера{a.scheduledAt ? ` · на ${a.scheduledAt.slice(8, 10)}.${a.scheduledAt.slice(5, 7)}` : ''}</div>
                <div style={{ fontWeight: 600, fontSize: 16, overflowWrap: 'anywhere', marginTop: 1 }}>{a.title}</div>
                <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 1 }}>{a.exercisesCount} упр. · {a.setsCount} подходов</div>
              </div>
              <Button onClick={() => startPlanned(a.id)} style={{ minHeight: 44, padding: '0 16px', flexShrink: 0 }}>Начать</Button>
            </Card>
          ))}

          {/* последнее сообщение тренера — касание открывает переписку */}
          {!isSelf && lastNote && (
            <Card onClick={openChat} ariaLabel="Сообщение от тренера — открыть переписку">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Avatar name={coach?.name ?? 'Тренер'} size={40} src={coach?.avatarFileId ? photoUrl(coach.avatarFileId) : coach?.telegramPhotoUrl ?? null} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div data-clamp-ok style={{ fontSize: 15, lineHeight: 1.4, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                    {lastNote.text}
                  </div>
                  <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 3 }}>
                    {coach?.name?.split(' ')[0] ?? 'Тренер'} · {fmtRelativeDay(lastNote.at)}{chatUnread ? <b style={{ color: 'var(--text)' }}> · новое</b> : null}
                  </div>
                </div>
              </div>
            </Card>
          )}

          {/* подсказки — по одной (правило 2 «Воздуха»): отчёт тренеру, обычное время, замеры,
              итоги месяца, первые шаги, значок на экран */}
          <Notices label={['подсказка', 'подсказки', 'подсказок']}>
            {!isSelf && <WeeklyReportCard clientId={clientId} />}
            {isSelf && <WeekReviewCard clientId={clientId} />}
            {momentum?.month && <MonthRecapCard clientId={clientId} recap={momentum.month} />}
            {momentum && me && (
              <FirstStepsCard
                clientId={clientId}
                isSelf={isSelf}
                hasProgram={!!program}
                workouts={workoutsTotal}
                anketaShort={!me.anketa?.nutritionMode}
              />
            )}
            {isSelf && <UsualSlotCard clientId={clientId} program={program} />}
            <MeasureNudge clientId={clientId} workouts={workoutsTotal} />
            {!activeWorkout && workoutsTotal > 0 && <HomeScreenHint />}
            <InstallAppHint />
          </Notices>
          {checkInSheet}

          {/* привычки дня — есть что отметить каждый день, а не только в дни тренировок */}
          <div data-tour="habits">
            <HabitsCard clientId={clientId} weightKg={me?.currentWeightKg ?? null} heightCm={me?.heightCm ?? null} />
          </div>

          {/* записаться к тренеру самому — без переписки «а в четверг можно?» */}
          {!isSelf && booking && (booking.enabled || nextBooking) && (
            <Card onClick={() => show('booking')} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ width: 44, height: 44, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
                <Icon name="calendar" size={20} strokeWidth={2.2} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 16 }}>{nextBooking ? 'Моя запись' : 'Записаться к тренеру'}</div>
                <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.3 }}>
                  {nextBooking
                    ? `${new Date(nextBooking.scheduledAt).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })}, ${timeOf(nextBooking.scheduledAt)}`
                    : `свободных окон: ${booking.days.reduce((n, d) => n + d.slots.length, 0)}`}
                </div>
              </div>
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * Самочувствие дня (сон / мышцы / энергия) — кольцом на главной, шкалы — в шторке.
 * «Самочувствие» из меню «+» ведёт сюда с ?checkin=1 — сразу шторка; параметр одноразовый.
 */
function useCheckInRing(clientId: string, isSelf: boolean): { ring: Ring | null; sheet: React.ReactNode } {
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const { data: existing, isLoading } = useQuery({
    queryKey: ['checkin-today', clientId],
    queryFn: () => api.getTodayCheckIn(clientId),
  });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<DailyCheckIn>(NEUTRAL_CHECKIN);
  const [saving, setSaving] = useState(false);
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (isLoading || !params.get('checkin')) return;
    setDraft(existing ?? NEUTRAL_CHECKIN);
    setEditing(true);
    setParams({}, { replace: true });
  }, [isLoading, existing, params, setParams]);

  async function submit() {
    setSaving(true);
    try {
      await api.submitCheckIn(clientId, draft);
      await qc.invalidateQueries({ queryKey: ['checkin-today', clientId] });
      void qc.invalidateQueries({ queryKey: ['gamification', clientId] });
      setEditing(false);
      toast(isSelf ? 'Отмечено' : 'Отмечено — тренер увидит');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    } finally {
      setSaving(false);
    }
  }

  const open = () => { haptics.selection(); setDraft(existing ?? NEUTRAL_CHECKIN); setEditing(true); };
  const avg = existing ? Math.round((CHECKIN_FIELDS.reduce((n, f) => n + existing[f.key], 0) / CHECKIN_FIELDS.length) * 10) / 10 : null;
  const ring: Ring | null = isLoading ? null : {
    key: 'checkin',
    label: existing ? 'Самочувствие' : 'Как ты?',
    tone: 'blue',
    value: avg != null ? <>{String(avg).replace('.', ',')}<small>/5</small></> : <Icon name="plus" size={22} strokeWidth={2.4} />,
    frac: avg != null ? avg / 5 : null,
    aria: existing
      ? `Самочувствие: ${CHECKIN_FIELDS.map((f) => `${f.label.toLowerCase()} ${existing[f.key]} из 5`).join(', ')} — изменить`
      : 'Как ты сегодня? Отметить сон, мышцы и энергию',
    onClick: open,
  };
  const sheet = (
    <Sheet local open={editing} onClose={() => setEditing(false)} title="Как ты сегодня?">
      <p style={{ margin: '-4px 0 14px', fontSize: 15, lineHeight: 1.45, color: 'var(--text-dim)' }}>
        {isSelf ? 'Веса на сегодня подстроятся под самочувствие.' : 'Веса подстроятся, а тренер увидит отметку.'}
      </p>
      <CheckInScale value={draft} onChange={setDraft} />
      <Button full disabled={saving} onClick={submit} style={{ marginTop: 16 }}>{saving ? 'Сохраняю…' : 'Отметить'}</Button>
    </Sheet>
  );
  return { ring, sheet };
}
