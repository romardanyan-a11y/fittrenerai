import { useEffect, useRef, useState } from 'react';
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
import { Card, Avatar, ProgressBar, SectionTitle, Button, EmptyState, LoadError, Sheet } from '../components/ui.js';
import { PHASE_PLAIN } from '../components/Momentum.js';
import { HabitsCard, habitsCount } from '../components/Habits.js';
import { CoachAskCard } from '../components/CoachAskCard.js';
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
import { HomeHead, BarHero, DoneHero, ChalkWeek, heroMeta } from '../components/ChalkHome.js';
import { useAchievementsBaseline } from '../components/Medals.js';
import { MissedSessionCard } from '../components/MissedSession.js';
import { MiniRecoveryCard } from '../components/BodyRecovery.js';
import { MonthRecapCard } from '../components/MonthRecap.js';
import { Notices } from '../components/Notices.js';
import { ResultPathCard } from '../components/ResultPath.js';
import { UsualSlotCard } from '../components/UsualSlot.js';
import { MeasureNudge } from '../components/MeasureNudge.js';
import { StreakChip, StreakSheet, StreakCelebration, useStreakCelebration } from '../components/DailyStreak.js';
import { ProgramDayPickSheet, programWeekDays, earlierUndone, type PickDay } from '../components/ProgramDayPick.js';

/** Фолбэк для превью тренера (👁): демо-клиент Анна. Реальный клиент берётся из /me/client. */
const FALLBACK_CLIENT_ID = 'cl_anna';
const FALLBACK_NAME = 'Анна Соколова';

/** «четверг, 24 сентября» — подпись под приветствием, когда тренера нет. */
function todayLabel(): string {
  return new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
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


  return (
    <>
      <Header />
      <div className="screen home-chalk stagger-in">
        {/* облик «Мел и гриф»: дата сверху, крупное приветствие, аватар — вход в профиль */}
        <HomeHead
          date={todayLabel()}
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

        <div className="hc-flow">

        {/* Идёт тренировка — самое важное, что сейчас можно показать, поэтому
            в самом верху. Появляется сама, без действий клиента. */}
        {activeWorkout && (
          <Card
            onClick={() => go(`/clients/${activeWorkout.clientId}/workout`)}
            style={{ marginBottom: 12 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span
                style={{
                  width: 44, height: 44, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: 'var(--volt-grad)', color: 'var(--volt-ink)',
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

        {/* Одно дело за раз (разбор Codex 09.10.2026): идущая тренировка — выше, потом одно
            самое важное, остальные — «Ещё 2 дела». Порядок — по важности: забытая тренировка,
            пропущенная, пауза, переезд бота. */}
        <Notices>
          <StaleWorkoutBanner />
          <MissedSessionCard clientId={clientId} program={program} mineOnly={!isSelf} />
          {me?.pause && <PauseBanner clientId={clientId} pause={me.pause} />}
          <BotMoveCard />
        </Notices>
        </div>

        {/* тренировка дня — на грифе: название, вес первого подхода клеймом, «Начать».
            Якорь экскурсии — только когда программа есть: без неё экскурсия рассказывала про
            «тренировку дня», которой на экране нет («Программы пока нет») */}
        <div data-tour={program ? 'today-hero' : undefined}>
        {doneToday ? (
          <DoneHero
            next={doneNext}
            onMore={() => {
              if (todayDay) startToday();
              else if (nextSession) startPlanned(nextSession.id);
              else show('newWorkout', { clientId });
            }}
            onOpen={todayDay ? () => setDayPreview(true) : undefined}
          />
        ) : todayDay ? (
          <BarHero
            day={todayDay}
            meta={heroMeta(
              todayDay,
              program?.meta?.minutesPerSession ?? null,
              booked ? booked.week : curWeek?.week ?? 1,
              program?.weeks.length ?? 1,
              PHASE_PLAIN[(booked ? bookedWeek : curWeek)?.phase ?? ''] ?? null,
              booked ? new Date(booked.scheduledAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : null,
            )}
            onStart={() => void startToday()}
            // тап по полосе — «Тренировка дня»: упражнения, минуты, замена, «Начать»
            onOpen={() => setDayPreview(true)}
          />
        ) : restHero ? (
          <BarHero
            day={restHero.day}
            meta={`следующая — ${new Date(restHero.session.scheduledAt).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })} в ${new Date(restHero.session.scheduledAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`}
            rest
            startLabel="Сделать сегодня"
            onStart={() => void startPlanned(restHero.session.id)}
            onOpen={() => setDayPreview(true)}
          />
        ) : (
          <div className="hc-flow">
            <SectionTitle
              action={program ? (
                <button onClick={() => go('/me/program', 'tab')} style={{ fontSize: 12, fontWeight: 700, color: 'var(--text)', background: 'none' }}>
                  Программа
                </button>
              ) : undefined}
            >
              Тренировка на сегодня
            </SectionTitle>
          </div>
        )}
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
        {!todayDay && restHero && dayPreview && (
          <DayPreview
            day={restHero.day}
            dayNumber={restHero.session.day}
            week={restHero.session.week}
            phase={restWeek?.phase ?? null}
            minutes={program?.meta?.minutesPerSession ?? null}
            clientId={clientId}
            canSwap={isSelf}
            onStart={() => { setDayPreview(false); void startPlanned(restHero.session.id); }}
            onClose={() => setDayPreview(false)}
          />
        )}
        <div className="hc-flow">
        {pickDays.length > 1 && (
          <Card onClick={() => { haptics.selection(); setDayPick(true); }} style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', minHeight: 56 }}>
            <span aria-hidden style={{ width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: undone ? 'var(--partial)' : 'var(--text-dim)' }}>
              <Icon name="calendar" size={18} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 14, overflowWrap: 'anywhere' }}>
                {undone ? `«${undone.title}» ещё не сделана` : 'Другой день программы'}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 1, lineHeight: 1.35 }}>
                {undone ? `сделать её сегодня вместо дня ${booked!.day}` : booked ? `сегодня по расписанию — день ${booked.day}` : 'любой день этой недели'}
              </div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </Card>
        )}
        <ProgramDayPickSheet open={dayPick} onClose={() => setDayPick(false)} days={pickDays} onPick={pickDay} shownLabel={booked ? 'сегодня по расписанию' : 'следующая по расписанию'} onWholeProgram={() => { setDayPick(false); go('/me/program', 'tab'); }} />
        {carry.map((a) => (
          <Card key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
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

        {todayDay || restHero ? null : scheduled ? (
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
          // красная здесь одна кнопка ниже — карточка без красной рамки и красной плашки значка (One Plate)
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ width: 44, height: 44, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text)' }}>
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
          // клиент тренера без программы — может составить себе сам (владелец 19.10.2026: «тренер
          // увидит, исправит, если что»); тренеру придёт сообщение, назначит свою — она заменит эту
          <EmptyState
            icon="dumbbell"
            title="Программа ещё не назначена"
            description="Можно составить её самому за минуту — тренер увидит и поправит, если нужно. Или начни свободную тренировку."
            action={
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <Button full onClick={() => show('newProgram')}>
                  <Icon name="sparkles" size={15} />
                  Составить программу
                </Button>
                {/* свободная — без вопроса о самочувствии: плановых весов нет, снижать нечего */}
                <Button full variant="surface" onClick={() => go(`/clients/${clientId}/workout`)}>
                  <Icon name="play" size={15} />
                  Свободная тренировка
                </Button>
              </div>
            }
          />
        )}
        </div>

        </div>

        <div className="hc-flow">
        {/* дистанционка: тренер назначил — клиент ведёт сам, со своим таймером */}
        {assigned.length > 0 && (
          <>
            <SectionTitle>Тренировка от тренера</SectionTitle>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {assigned.map((a) => (
                <Card key={a.id}>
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
                    onClick={() => startPlanned(a.id)}
                  >
                    Начать тренировку
                  </Button>
                </Card>
              ))}
            </div>
          </>
        )}

        </div>

        {/* итоги прошлого месяца — первые 7 дней нового: красная карточка, касание — сторис */}
        {momentum?.month && <div className="hc-flow"><MonthRecapCard clientId={clientId} recap={momentum.month} style={{ marginTop: 12 }} /></div>}

        {/* неделя и самочувствие — парой: на телефоне друг под другом, на широком экране рядом */}
        <div className="hc-pair">
        {/* неделя мелом: черта — тренировался, круг — сегодня; ниже три счёта (макет «Мела и грифа») */}
        {momentum && (
          <ChalkWeek
            m={momentum}
            habits={habits}
            recovery={avg}
            streak={game ? game.streakWeeks : null}
          />
        )}

        {/* самочувствие сегодня — от него зависят веса на сегодня (поправка считается при старте) */}
        <CheckInCard clientId={clientId} isSelf={isSelf} />
        </div>

        {/* «Потренируйся ещё N раз» — до ближайшего рубежа, когда результат становится виден */}
        {momentum && <ResultPathCard clientId={clientId} workouts={(momentum.history ?? []).reduce((n, h) => n + h.count, 0)} />}

        <div className="hc-flow">
        {/* напоминания — по одному: отчёт за неделю (ждёт тренер) первым, установка значка —
            потом; остальные — «Ещё 1 напоминание» (разбор Codex 09.10.2026) */}
        <Notices label={['напоминание', 'напоминания', 'напоминаний']}>
          {/* отчёт за неделю — клиенту тренера, с пятницы по понедельник */}
          {!isSelf && <WeeklyReportCard clientId={clientId} />}
          {/* «обычно в вт и чт около 19:00 — поставить в расписание?» — занимающемуся сам */}
          {isSelf && <UsualSlotCard clientId={clientId} program={program} />}
          {/* замеры — раз в 4 недели: вес стоит, а объёмы уходят */}
          <MeasureNudge clientId={clientId} workouts={(momentum?.history ?? []).reduce((n, h) => n + h.count, 0)} />
          {/* иконка на экран телефона — после первой тренировки, когда ясно, что приложение нужно */}
          {!activeWorkout && (momentum?.history ?? []).reduce((n, h) => n + h.count, 0) > 0 && (
            <HomeScreenHint style={{ marginTop: 12 }} />
          )}
          {/* сайт в браузере — поставить значком (в Telegram карточка не появляется) */}
          <InstallAppHint style={{ marginTop: 12 }} />
        </Notices>
        {checkInSheet}

        {/* последнее сообщение тренера — только если оно есть: пустая карточка
            «тренер пока ничего не писал» занимала место зря. Касание — вся переписка. */}
        {!isSelf && lastNote && (
          <>
            <SectionTitle>От тренера</SectionTitle>
            <Card onClick={openChat}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Avatar name={coach?.name ?? 'Тренер'} size={36} src={coach?.avatarFileId ? photoUrl(coach.avatarFileId) : coach?.telegramPhotoUrl ?? null} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  {/* превью сообщения — целиком в «Заметках» по нажатию */}
                  <div data-clamp-ok style={{ fontSize: 13, lineHeight: 1.5, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' }}>
                    «{lastNote.text}»
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 4 }}>
                    {fmtRelativeDay(lastNote.at)} · {chatUnread ? <b style={{ color: 'var(--text)' }}>новое — ответить</b> : 'ответить'}
                  </div>
                </div>
              </div>
            </Card>
          </>
        )}


        {/* новичку — чек-лист «Первые шаги» (как у Caliber): программа, первая тренировка, фото, замеры */}
        {momentum && me && (
          <FirstStepsCard
            clientId={clientId}
            isSelf={isSelf}
            hasProgram={!!program}
            workouts={(momentum.history ?? []).reduce((n, h) => n + h.count, 0)}
            // короткая анкета (без «подробнее») не спрашивала про питание
            anketaShort={!me.anketa?.nutritionMode}
          />
        )}
        {/* Главная — только про сегодняшний день: тренировка, неделя, самочувствие, привычки и
            то, что нужно сейчас (сообщение тренера, отчёт, запись). Вода и питание — во вкладке
            «Питание», восстановление мышц и прирост за месяц — во вкладке «Прогресс»: раньше здесь
            было до десяти карточек подряд (владелец 04.10: «слишком много кнопок — человек теряется»). */}
        {/* привычки дня пузырьками — есть что отметить каждый день, а не только в дни тренировок */}
        <div data-tour="habits">
          <HabitsCard clientId={clientId} weightKg={me?.currentWeightKg ?? null} heightCm={me?.heightCm ?? null} />
        </div>

        {/* восстановление мини-картой — касание открывает «Тело» (как в «Роме» владельца, 06.10.2026) */}
        <MiniRecoveryCard clientId={clientId} sex={me?.sex ?? null} />

        {/* ИИ-тренер — только тем, кто занимается сам: у клиента тренера есть живой тренер */}
        {isSelf && <div data-tour="coach-ask"><CoachAskCard clientId={clientId} /></div>}

        {/* записаться к тренеру самому — без переписки «а в четверг можно?» */}
        {!isSelf && booking && (booking.enabled || nextBooking) && (
          <Card onClick={() => show('booking')} style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ width: 42, height: 42, borderRadius: 13, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--volt-soft)', color: 'var(--text-dim)' }}>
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


        </div>

      </div>
    </>
  );
}


/**
 * Самочувствие дня (сон / мышцы / энергия) — строкой на главной, шкалы — в шторке.
 * Отмечено — та же строка с итогом «сон 4/5 · мышцы 3/5 · энергия 4/5».
 */
function CheckInCard({ clientId, isSelf }: { clientId: string; isSelf: boolean }) {
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const { data: existing, isLoading } = useQuery({
    queryKey: ['checkin-today', clientId],
    queryFn: () => api.getTodayCheckIn(clientId),
  });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<DailyCheckIn>(NEUTRAL_CHECKIN);
  const [saving, setSaving] = useState(false);
  // «Самочувствие» из меню красной кнопки ведёт сюда с ?checkin=1 — сразу шторка со шкалами;
  // параметр одноразовый
  const [params, setParams] = useSearchParams();
  const cardRef = useRef<HTMLElement | null>(null);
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
      toast(isSelf ? 'Отмечено ✓' : 'Спасибо! Тренер увидит это ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    } finally {
      setSaving(false);
    }
  }

  if (isLoading) return null;

  const open = () => { haptics.selection(); setDraft(existing ?? NEUTRAL_CHECKIN); setEditing(true); };
  // Одна строка вместо трёх шкал по пять блоков и кнопки: на главной до тренировки было 15
  // целей, а заранее закрашенные «нормально» блоки выглядели уже отмеченными (разбор глазами
  // клиента 08.10.2026, решение владельца — «самочувствие одной строкой»). Шкалы — в шторке.
  return (
    <>
      <section
        ref={cardRef}
        className="hc-card hc-checkin-row"
        role="button"
        tabIndex={0}
        aria-label={existing ? 'Самочувствие сегодня — изменить' : 'Как ты сегодня? Отметить сон, мышцы и энергию'}
        onClick={open}
        onKeyDown={(e) => { if (e.key === 'Enter') open(); }}
      >
        <span className="hc-checkin-icons" aria-hidden>
          {CHECKIN_FIELDS.map((f) => (
            <span key={f.key} className={`checkin-row ${f.tone}`}><span className="checkin-icon"><Icon name={f.icon} size={15} strokeWidth={2.2} /></span></span>
          ))}
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="hc-checkin-title">{existing ? 'Самочувствие' : 'Как ты сегодня?'}</span>
          <span className="hc-checkin-sub">
            {existing
              ? CHECKIN_FIELDS.map((f) => `${f.label.toLowerCase()} ${existing[f.key]}/5`).join(' · ')
              : isSelf ? 'три касания — веса подстроятся' : 'три касания — тренер увидит'}
          </span>
        </span>
        <Icon name="chevron" size={16} style={{ color: 'var(--text-mute)', flexShrink: 0 }} />
      </section>
      <Sheet local open={editing} onClose={() => setEditing(false)} title="Как ты сегодня?">
        <p style={{ margin: '-4px 0 14px', fontSize: 13, lineHeight: 1.45, color: 'var(--text-dim)' }}>
          {isSelf ? 'Веса на сегодня подстроятся под самочувствие.' : 'Веса на сегодня подстроятся под самочувствие, а тренер увидит отметку.'}
        </p>
        <CheckInScale value={draft} onChange={setDraft} />
        <Button full disabled={saving} onClick={submit} style={{ marginTop: 16 }}>{saving ? 'Сохраняю…' : 'Отметить'}</Button>
      </Sheet>
    </>
  );
}
