import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useWorkout } from '../store/workout.js';
import { averageReadiness, readinessColor, readinessTextColor, pluralRu } from '@fit/domain';
import type { NutritionDay } from '@fit/shared';
import type { DailyCheckIn } from '../api/types.js';
import { useApp, useIsSelf } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useTransitionNav } from '../lib/transitions.js';
import { fmtRelativeDay } from '../lib/dates.js';
import { errorText } from '../lib/errors.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { Header } from '../components/Header.js';
import { StateRings } from '../components/StateRings.js';
import { Card, Ring, Avatar, ProgressBar, SectionTitle, Button, EmptyState, CountUp } from '../components/ui.js';
import { ProgressMomentumCard, PHASE_RU } from '../components/Momentum.js';
import { HabitsCard, habitsPercent } from '../components/Habits.js';
import { CoachAskCard } from '../components/CoachAskCard.js';
import { WaterCard } from '../components/WaterCard.js';
import { DayPreview } from '../components/DayPreview.js';
import { StaleWorkoutBanner } from '../components/CoachDay.js';
import { photoUrl } from '../lib/media.js';
import { Icon, type IconName } from '../components/Icon.js';
import { MuscleMap, ReadinessLegend } from '../components/MuscleMap.js';
import { ClientOnboardingScreen, needsOnboarding } from './ClientOnboardingScreen.js';
import { FirstProgramScreen } from './FirstProgramScreen.js';
import { programProgress, todaysProgramSession, nextProgramDay } from '../lib/program.js';
import { haptics } from '../platform/telegram.js';
import { CheckInScale, NEUTRAL_CHECKIN, useCheckInGate } from '../components/CheckIn.js';
import { PauseBanner } from '../components/Pause.js';
import { FirstStepsCard } from '../components/FirstSteps.js';
import { BotMoveCard } from '../components/BotMoveCard.js';
import { WeeklyReportCard } from '../components/WeeklyReport.js';
import { whatsNewDot } from '../components/WhatsNew.js';
import { HomeHead, BarHero, ChalkWeek, Dashes, heroMeta } from '../components/ChalkHome.js';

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
  // «Как ты сегодня?» — перед стартом: веса на сегодня считаются в момент старта
  const { gate: checkInGate, sheet: checkInSheet } = useCheckInGate(clientId, isSelf);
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

  // null — данных о нагрузке ещё нет (новичок): карточки готовности тогда нет вовсе
  const avg = averageReadiness(readiness.map((r) => r.score));
  // кольцо «Режим дня» — доля привычек, отмеченных сегодня (тот же запрос, что в карточке ниже)
  const habitsPct = habitsPercent(habitsState);

  const logsFood = useLogsFood(clientId, nutrition);
  const kcalLeft = nutrition ? Math.max(0, nutrition.targetKcal - nutrition.consumedKcal) : null;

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
        />

        <div className="hc-flow">
        {/* начатая и забытая тренировка (таймер тикает часами) — спросить, что с ней */}
        <BotMoveCard />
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

        {/* пауза (болею, травма, отпуск): серия не сгорает; вернуться раньше — отсюда */}
        {me?.pause && <PauseBanner clientId={clientId} pause={me.pause} />}
        </div>

        {/* тренировка дня — на грифе: название, вес первого подхода клеймом, «Начать» */}
        <div data-tour="today-hero">
        {todayDay ? (
          <BarHero
            day={todayDay}
            meta={heroMeta(
              todayDay,
              program?.meta?.minutesPerSession ?? null,
              booked ? booked.week : curWeek?.week ?? 1,
              program?.weeks.length ?? 1,
              PHASE_RU[(booked ? bookedWeek : curWeek)?.phase ?? ''] ?? null,
              booked ? new Date(booked.scheduledAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : null,
            )}
            onStart={() => void startToday()}
            // тап по полосе — «Тренировка дня»: упражнения, минуты, замена, «Начать»
            onOpen={() => setDayPreview(true)}
          />
        ) : (
          <div className="hc-flow">
            <SectionTitle
              action={program ? (
                <button onClick={() => go('/me/program', 'tab')} style={{ fontSize: 12, fontWeight: 700, color: 'var(--volt-text)', background: 'none' }}>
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
        <div className="hc-flow">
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
                {/* свободная — без вопроса о самочувствии: плановых весов нет, снижать нечего */}
                <Button full onClick={() => go(`/clients/${clientId}/workout`)}>Начать тренировку</Button>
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

        {/* неделя и самочувствие — парой: на телефоне друг под другом, на широком экране рядом */}
        <div className="hc-pair">
        {/* неделя мелом: черта — тренировался, круг — сегодня; ниже три счёта (макет «Мела и грифа») */}
        {momentum && (
          <ChalkWeek
            m={momentum}
            habits={habitsPct}
            readiness5={avg != null ? Math.max(1, Math.min(5, Math.round(avg / 20))) : null}
          />
        )}

        {/* самочувствие сегодня — от него зависят веса на сегодня (поправка считается при старте) */}
        <CheckInCard clientId={clientId} isSelf={isSelf} />
        </div>

        <div className="hc-flow">
        {/* отчёт за неделю — клиенту тренера, с пятницы по понедельник */}
        {!isSelf && <WeeklyReportCard clientId={clientId} />}
        {checkInSheet}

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


        {/* новичку — чек-лист «Первые шаги» (как у Caliber): программа, первая тренировка, фото, замеры */}
        {momentum && me && (
          <FirstStepsCard
            clientId={clientId}
            isSelf={isSelf}
            hasProgram={!!program}
            workouts={(momentum.history ?? []).reduce((n, h) => n + h.count, 0)}
          />
        )}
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


        {/* Готовность — одна карточка: кольцо, короткий вывод и карта тела.
            Раньше одно и то же показывали четыре раза (точка на аватаре, кольцо,
            карта, столбики «готовы / ещё устали»), и без данных столбики
            противоречили друг другу. Пока данных нет (новичок) — карточки нет:
            путь к данным — отметка самочувствия выше и первая тренировка. */}
        {avg != null && (
          <>
            {/* одна шкала готовности на экране: «4/5», как в неделе, — а не «73» рядом с «4/5»
                (разбор Impeccable, 02.10.2026); здесь подробно — по мышцам */}
            <SectionTitle icon="muscle">Восстановление мышц</SectionTitle>
            <Card>
              {/* «Мел и гриф»: вместо кольца — крупная цифра и пять черт, как «Готовность 4/5» в неделе */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="display" style={{ fontSize: 40, fontWeight: 800, lineHeight: 1 }}>
                    {Math.max(1, Math.min(5, Math.round(avg / 20)))}/5
                  </div>
                  <Dashes value={Math.max(1, Math.min(5, Math.round(avg / 20)))} />
                </div>
                <div style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--text-dim)' }}>
                  {readinessBlurb(avg, todayCheckin)}
                </div>
              </div>
              <div style={{ marginTop: 14 }}>
                <MuscleMap readiness={readiness} sex={me?.sex ?? null} theme={theme} ink />
                <ReadinessLegend theme={theme} />
              </div>
            </Card>
          </>
        )}

        {/* прирост в весах за месяц — то, чего не видно в зеркале */}
        {momentum && <ProgressMomentumCard m={momentum} />}

        {/* питание — только тем, кто его ведёт (см. useLogsFood). Пока данные грузятся,
            блока нет совсем: раньше на это время рисовалось «0 ккал». */}
        {nutrition && logsFood && (
          <>
            <SectionTitle>Питание сегодня</SectionTitle>
            <Card onClick={() => go('/me/nutrition', 'tab')}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                {/* вместо кольца — крупная цифра «осталось» и ровная полоса съеденного */}
                <div style={{ flexShrink: 0, width: 104 }}>
                  <div className="display" style={{ fontSize: 34, fontWeight: 800, lineHeight: 1 }}>{kcalLeft}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-mute)', margin: '4px 0 8px' }}>ккал осталось</div>
                  <ProgressBar value={nutrition.consumedKcal} max={nutrition.targetKcal || 1} color="var(--text)" />
                </div>
                {/* Б/Ж/У вписывать необязательно — пустые полоски «0/130 г» выглядели как
                    недобор, хотя человек просто считает только калории */}
                {nutrition.protein.current + nutrition.fat.current + nutrition.carbs.current > 0 ? (
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <MacroBar label="Белки" current={nutrition.protein.current} target={nutrition.protein.target} color="var(--text)" />
                    <MacroBar label="Жиры" current={nutrition.fat.current} target={nutrition.fat.target} color="var(--text)" />
                    <MacroBar label="Углеводы" current={nutrition.carbs.current} target={nutrition.carbs.target} color="var(--text)" />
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
  const [draft, setDraft] = useState<DailyCheckIn>(NEUTRAL_CHECKIN);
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
      <section
        className="hc-card hc-checkin"
        role="button"
        tabIndex={0}
        aria-label="Самочувствие сегодня — изменить"
        onClick={() => { setDraft(existing); setEditing(true); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { setDraft(existing); setEditing(true); } }}
      >
        <h2 className="hc-card-title">Как ты сегодня?</h2>
        <CheckInScale value={existing} readOnly />
      </section>
    );
  }

  return (
    <section className="hc-card hc-checkin">
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <h2 className="hc-card-title">Как ты сегодня?</h2>
        <span style={{ fontSize: 12, color: 'var(--text-mute)' }}>{isSelf ? 'поправит веса' : 'тренер увидит'}</span>
      </div>
      <CheckInScale value={draft} onChange={setDraft} />
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        {existing && (
          <Button variant="surface" full disabled={saving} onClick={() => setEditing(false)}>Отмена</Button>
        )}
        {/* не акцентная: главная кнопка экрана — «Начать тренировку» на грифе */}
        <Button variant="surface" full disabled={saving} onClick={submit}>{saving ? 'Сохраняю…' : 'Отметить'}</Button>
      </div>
    </section>
  );
}
