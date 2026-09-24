import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useWorkout } from '../store/workout.js';
import { ARTICLES } from '@fit/shared/data';
import { averageReadiness, readinessColor, readinessTextColor, daysUntilReadiness } from '@fit/domain';
import { MUSCLE_GROUPS } from '@fit/shared/data';
import type { Exercise, MuscleReadiness } from '@fit/shared';
import type { DailyCheckIn } from '../api/types.js';
import { useApp } from '../store/app.js';
import { useOverlay, type Overlay } from '../store/ui.js';
import { useTransitionNav } from '../lib/transitions.js';
import { fmtRelativeDay, fmtRecoveryEta } from '../lib/dates.js';
import { errorText } from '../lib/errors.js';
import { Header } from '../components/Header.js';
import { StateRings } from '../components/StateRings.js';
import { Card, Ring, Avatar, ProgressBar, SectionTitle, Button, EmptyState, Pill, ScrollRow, CountUp } from '../components/ui.js';
import { TechniqueThumb } from '../components/TechniqueThumb.js';
import { photoUrl } from '../lib/media.js';
import { Icon, ACHIEVEMENT_ICON, type IconName } from '../components/Icon.js';
import { MuscleMap, ReadinessLegend } from '../components/MuscleMap.js';
import { ClientOnboardingScreen, needsOnboarding } from './ClientOnboardingScreen.js';
import { PhaseChart, PHASE_RU } from '../components/PhaseChart.js';
import { programProgress, todaysProgramSession } from '../lib/program.js';
import { haptics } from '../platform/telegram.js';

/** Разделы клиента о самом себе. Панели те же, что у тренера, — просто со своим id. */
const MY_DATA: Array<{ panel: Overlay; icon: IconName; title: string; hint: string }> = [
  { panel: 'progress', icon: 'chart', title: 'Динамика', hint: 'веса и объём' },
  { panel: 'measure', icon: 'scale', title: 'Замеры', hint: 'вес и обхваты' },
  { panel: 'photos', icon: 'camera', title: 'Фото', hint: 'как меняется тело' },
  { panel: 'notes', icon: 'book', title: 'Заметки', hint: 'журнал тренера' },
];

/** Фолбэк для превью тренера (👁): демо-клиент Анна. Реальный клиент берётся из /me/client. */
const FALLBACK_CLIENT_ID = 'cl_anna';
const FALLBACK_NAME = 'Анна Соколова';

function muscleName(slug: string): string {
  return MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
}

/**
 * Plain-language readiness explanation for the client. Готовность считается только
 * по нагрузке (объективно) — но если сегодняшнее самочувствие (сон/боль/энергия)
 * ему прямо противоречит, это честно показывается рядом, а не подмешивается в цифру.
 */
function readinessBlurb(avg: number | null, checkin?: DailyCheckIn | null): string {
  const base = avg == null
    ? 'Пока нет данных о восстановлении — начнём собирать после первых тренировок.'
    : avg >= 75
    ? 'Ты отлично восстановилась — можно тренироваться в полную силу 💪'
    : avg >= 50
    ? 'Ты неплохо восстановилась — можно тренироваться, но без фанатизма.'
    : 'Тело ещё устало — сегодня лучше лёгкая тренировка и побольше отдыха.';
  if (!checkin || avg == null) return base;
  const feelsBad = checkin.soreness <= 2 || checkin.sleepQuality <= 2 || checkin.energy <= 2;
  const feelsGreat = checkin.soreness >= 4 && checkin.sleepQuality >= 4 && checkin.energy >= 4;
  if (avg >= 50 && feelsBad) return `${base} Но по самочувствию сегодня не очень — доверяй себе, а не только цифре.`;
  if (avg < 50 && feelsGreat) return `${base} Хотя чувствуешь себя бодро — можно попробовать размяться полегче.`;
  return base;
}

/**
 * Гейт домашнего экрана клиента: незаполненная карточка → сперва опеннинг-опросник.
 * Отдельный компонент, чтобы не нарушать правила хуков (условный ранний return до
 * остальных хуков внутренностей был бы багом).
 */

export function ClientHomeScreen() {
  const [onboarded, setOnboarded] = useState(false);
  const { data: me, isLoading } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() });
  // пока карточка грузится — ничего не мигаем (иначе мелькнёт домашний экран перед опеннингом)
  if (isLoading) return null;
  // реальный клиент (me != null) с незаполненным ключевым — опеннинг. В превью тренера me == null.
  if (!onboarded && me != null && needsOnboarding(me)) {
    return <ClientOnboardingScreen client={me} onDone={() => setOnboarded(true)} />;
  }
  return <ClientHomeInner />;
}

function ClientHomeInner() {
  const theme = useApp((s) => s.theme);
  const show = useOverlay((s) => s.show);
  const go = useTransitionNav();
  const toast = useApp((st) => st.toast);

  // реальный вошедший клиент (role=client) или демо-Анна в превью тренера
  const { data: me } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() });
  const { data: coach } = useQuery({ queryKey: ['me-coach'], queryFn: () => api.getMyCoach() });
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
  const { data: recent = [] } = useQuery({
    queryKey: ['recent', clientId],
    queryFn: () => api.getRecentWorkouts(clientId),
  });
  const lastWorkout = recent[0];
  const { data: assigned = [] } = useQuery({
    queryKey: ['assigned', clientId],
    queryFn: () => api.getAssignedWorkouts(clientId),
  });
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
  });
  // самозапись: карточка есть, только если тренер открыл окна или у клиента уже есть записи
  const { data: booking } = useQuery({ queryKey: ['booking-slots'], queryFn: () => api.getBookingSlots(), staleTime: 60_000 });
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
  const lastNote = notes[0] ?? null;
  // «сегодняшний» день программы: по расписанию — тренировка, назначенная на сегодня
  // (нет её — сегодня отдых); без расписания — ротация по дню недели внутри недели
  const { week: weekNo, round } = programProgress(program);
  const curWeek = program?.weeks.find((w) => w.week === weekNo) ?? program?.weeks[0];
  const progDays = curWeek?.days ?? [];
  const booked = todaysProgramSession(program);
  // программа пройдена (впереди записей нет) — как без расписания: день по кругу, а не вечный отдых
  const scheduled = Boolean(program?.schedule) && (program?.upcoming?.length ?? 0) > 0;
  const bookedWeek = booked ? program?.weeks.find((w) => w.week === booked.week) : undefined;
  const todayIdx = booked ? booked.day - 1 : progDays.length ? new Date().getDay() % progDays.length : 0;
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

  const avg = averageReadiness(readiness.map((r) => r.score));

  const scored = readiness.filter((r): r is MuscleReadiness & { score: number } => r.score != null);
  const ready = [...scored].filter((r) => r.score >= 75).sort((a, b) => b.score - a.score).slice(0, 4);
  const tired = [...scored].filter((r) => r.score < 50).sort((a, b) => a.score - b.score).slice(0, 4);

  const kcalLeft = nutrition ? Math.max(0, nutrition.targetKcal - nutrition.consumedKcal) : 0;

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
              {coach?.name ? `Тренер: ${coach.name}` : 'Моя программа на сегодня'}
            </div>
          </div>
          <Avatar name={clientName} size={46} src={me?.avatarFileId ? photoUrl(me.avatarFileId) : null} dot={readinessColor(avg, theme)} />
        </div>

        {/* Идёт тренировка — самое важное, что сейчас можно показать, поэтому
            выше кольца готовности. Появляется сама, без действий клиента. */}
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

        {/* overall readiness ring */}
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <Ring value={avg ?? 0} max={100} size={108} stroke={11} color={readinessColor(avg, theme)}>
              <div>
                <div className="display" style={{ fontSize: 30, fontWeight: 800, lineHeight: 1, color: readinessTextColor(avg, theme) }}>
                  {avg != null ? <CountUp value={avg} durationMs={900} /> : '—'}
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 2 }}>готовность</div>
              </div>
            </Ring>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>Общая готовность</div>
              <div style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text-dim)' }}>{readinessBlurb(avg, todayCheckin)}</div>
            </div>
          </div>
        </Card>

        {/* today's workout — из реальной программы клиента, если она есть */}
        <SectionTitle>{todayDay ? `Сегодня: ${todayDay.title}` : 'Тренировка на сегодня'}</SectionTitle>
        {todayDay ? (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {todayDay.exercises.map((ex, i) => {
                const exercise: Exercise = {
                  id: ex.exerciseId, slug: ex.exerciseId, nameRu: ex.name, nameEn: ex.name,
                  movementType: null, equipment: [], primaryMuscles: [], secondaryMuscles: [],
                  category: '', mediaId: ex.mediaId ?? null,
                };
                return (
                  <Card key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
                    <button onClick={() => show('tech', { exercise })} style={{ padding: 0, background: 'transparent', border: 'none', lineHeight: 0 }} title="Эталон техники">
                      <TechniqueThumb mediaId={ex.mediaId ?? null} size={48} />
                    </button>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ex.name}</div>
                      <div className="mono" style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 2 }}>
                        {ex.sets}×{ex.reps}{ex.weightKg ? ` · ${ex.weightKg} кг` : ''}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
            <Button full style={{ marginTop: 12, minHeight: 50 }} onClick={() => void startToday()}>
              <Icon name="play" size={15} strokeWidth={2.2} />
              Начать тренировку
            </Button>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8 }}>
              {booked
                ? `По расписанию — в ${new Date(booked.scheduledAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}${booked.mode === 'inperson' ? ', с тренером' : ''}. Тренер увидит результат и рекорды.`
                : 'Проведи тренировку сам — тренер увидит результат и рекорды.'}
            </div>
          </>
        ) : scheduled ? (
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
          </Card>
        ) : (
          <EmptyState
            icon="dumbbell"
            title="Программа ещё не назначена"
            description="Тренер составит для тебя план — он появится здесь. А пока можно начать свободную тренировку."
            action={
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <Button full onClick={() => go(`/clients/${clientId}/workout`)}>Начать тренировку</Button>
                {lastWorkout && (
                  <Button
                    full
                    variant="surface"
                    onClick={() => go(`/clients/${clientId}/workout?repeat=${lastWorkout.id}`)}
                  >
                    <Icon name="refresh" size={15} />
                    Повторить «{lastWorkout.title}»
                  </Button>
                )}
              </div>
            }
          />
        )}

        {/* записаться к тренеру самому — без переписки «а в четверг можно?» */}
        {booking && (booking.enabled || nextBooking) && (
          <Card onClick={() => show('booking')} style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ width: 42, height: 42, borderRadius: 13, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--volt-soft)', color: 'var(--volt-text)' }}>
              <Icon name="calendar" size={19} strokeWidth={2.2} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 15 }}>{nextBooking ? 'Моя запись' : 'Записаться к тренеру'}</div>
              <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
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
          <CheckInCard clientId={clientId} />
        </div>

        {/* Карта восстановления — то же, что видит тренер.
            Раньше клиенту доставались только два списка «готовы / устали», а
            картинки с телом не было вовсе: попасть в неё из своего экрана было
            неоткуда. Списки отвечают «какие мышцы», карта — «где они». */}
        <SectionTitle icon="muscle">Восстановление по мышцам</SectionTitle>
        <Card>
          <MuscleMap readiness={readiness} sex={me?.sex ?? null} theme={theme} />
          <ReadinessLegend />
        </Card>

        {/* ready / tired columns */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
          <MuscleColumn title="Готовы" icon="check" rows={ready} empty="Пока никто не готов" theme={theme} />
          <MuscleColumn title="Ещё устали" icon="sleep" rows={tired} empty="Все отдохнули" theme={theme} showEta />
        </div>

        {/* текущая программа: клиент должен видеть, по чему он занимается и где находится */}
        {program && (
          <>
            <SectionTitle>Моя программа</SectionTitle>
            <Card className="glow-volt">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: '-0.01em' }}>{program.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 2 }}>
                    неделя {weekNo} из {program.weeks.length}{curWeek?.phase ? ` · ${PHASE_RU[curWeek.phase]}` : ''}{round > 1 ? ` · повтор ${round}` : ''} · {progDays.length} трен. в неделю
                  </div>
                </div>
                <Pill color="var(--volt)" bg="var(--volt-soft)">от тренера</Pill>
              </div>
              {program.weeks.length > 1 && (
                <div style={{ marginTop: 12 }}>
                  <PhaseChart weeks={program.weeks.map((w) => ({ week: w.week, phase: w.phase }))} selected={weekNo} height={34} legend={false} />
                </div>
              )}
              <div style={{ display: 'flex', gap: 5, marginTop: 12 }}>
                {progDays.map((d, i) => {
                  const isToday = todayDay ? d.title === todayDay.title : false;
                  return (
                    <div
                      key={`${d.title}-${i}`}
                      title={d.title}
                      style={{
                        flex: 1, height: 34, borderRadius: 9, display: 'grid', placeItems: 'center',
                        fontSize: 11, fontWeight: 800,
                        background: isToday ? 'var(--volt)' : 'var(--surface-2)',
                        color: isToday ? 'var(--volt-ink)' : 'var(--text-mute)',
                        border: isToday ? 'none' : '1px solid var(--line)',
                      }}
                    >
                      {i + 1}
                    </div>
                  );
                })}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8 }}>
                {todayDay ? `Сегодня: ${todayDay.title}` : 'Сегодня отдых — следующая тренировка по плану'}
              </div>
            </Card>
          </>
        )}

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

        {/* уровень, серия недель и мини-лига — ради возвращаемости, а не ради цифр */}
        {game && (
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
                {game.streakWeeks > 0 && (
                  <div style={{ textAlign: 'center', flexShrink: 0 }}>
                    <div className="display" style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 20, fontWeight: 800 }}>
                      <Icon name="flame" size={17} strokeWidth={2} style={{ color: 'var(--partial)' }} />
                      {game.streakWeeks}
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--text-mute)' }}>
                      {game.streakWeeks === 1 ? 'неделя' : game.streakWeeks < 5 ? 'недели' : 'недель'} подряд
                    </div>
                  </div>
                )}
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

            {game.league.length > 1 && (
              <>
                <SectionTitle icon="trophy">
                  Лига недели
                  {game.myPlace ? <span style={{ fontWeight: 400, textTransform: 'none' }}> · вы {game.myPlace}-й</span> : null}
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
                        {row.isMe ? 'Вы' : row.name}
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
          </>
        )}

        {/* achievements */}
        {achievements.length > 0 && (
          <>
            <SectionTitle icon="trophy">Достижения</SectionTitle>
            <ScrollRow gap={8}>
              {[...achievements].sort((a, b) => Number(b.unlocked) - Number(a.unlocked)).map((a) => (
                <div
                  key={a.key}
                  title={a.description}
                  style={{
                    flexShrink: 0, width: 92, padding: '10px 8px', borderRadius: 13, textAlign: 'center',
                    border: a.unlocked ? '1px solid var(--volt)' : '1px solid var(--line)',
                    background: a.unlocked ? 'var(--volt-soft)' : 'var(--surface)',
                    opacity: a.unlocked ? 1 : 0.55,
                  }}
                >
                  <span
                    style={{
                      width: 34, height: 34, margin: '0 auto', borderRadius: 999, display: 'grid', placeItems: 'center',
                      background: a.unlocked ? 'var(--volt-soft)' : 'var(--surface-2)',
                      color: a.unlocked ? 'var(--volt-text)' : 'var(--text-mute)',
                    }}
                  >
                    <Icon name={ACHIEVEMENT_ICON[a.key] ?? 'trophy'} size={17} />
                  </span>
                  <div style={{ fontSize: 11, fontWeight: 700, marginTop: 4, lineHeight: 1.25 }}>{a.title}</div>
                  {!a.unlocked && a.progress && (
                    <div className="mono" style={{ fontSize: 9, color: 'var(--text-mute)', marginTop: 3 }}>
                      {a.progress.current >= 1000 ? `${Math.round(a.progress.current / 1000)}к` : a.progress.current}
                      /{a.progress.target >= 1000 ? `${Math.round(a.progress.target / 1000)}к` : a.progress.target}
                    </div>
                  )}
                </div>
              ))}
            </ScrollRow>
          </>
        )}

        {/* полезные материалы — короткие статьи вместо голосовых объяснений на бегу */}
        <SectionTitle
          action={
            <button onClick={() => show('articles')} style={{ fontSize: 12, fontWeight: 700, color: 'var(--volt-text)', background: 'none' }}>
              Все
            </button>
          }
        >
          Полезное
        </SectionTitle>
        <ScrollRow gap={10}>
          {ARTICLES.slice(0, 4).map((a) => (
            <Card
              key={a.id}
              onClick={() => show('articles', { articleId: a.id })}
              style={{ width: 210, flexShrink: 0, padding: 13 }}
            >
              <Pill color={a.category === 'Питание' ? 'var(--ready)' : a.category === 'Восстановление' ? 'var(--partial)' : a.category === 'Мотивация' ? 'var(--fatigued)' : 'var(--volt-text)'}>{a.category}</Pill>
              <div style={{ fontWeight: 700, fontSize: 13.5, lineHeight: 1.32, marginTop: 8 }}>{a.title}</div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>{a.minutes} мин чтения</div>
            </Card>
          ))}
        </ScrollRow>

        {/* Свои данные.
            Клиент видел только то, что ему показывали: готовность, питание,
            программу. Прогресс, замеры и фото существовали лишь в кабинете
            тренера — хотя это данные о самом клиенте. Открываем их ему.
            Доступ к чужим данным закрыт на сервере (см. хук в apps/api/src/server.ts). */}
        <SectionTitle icon="chart">Мои данные</SectionTitle>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          {MY_DATA.map((it) => (
            <Card
              key={it.panel}
              onClick={() => show(it.panel, { clientId })}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 12 }}
            >
              <span
                style={{
                  width: 34, height: 34, borderRadius: 10, flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: 'var(--surface-2)', color: 'var(--volt-text)',
                }}
              >
                <Icon name={it.icon} size={17} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{it.title}</div>
                <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>{it.hint}</div>
              </div>
            </Card>
          ))}
        </div>

        {/* coach message */}
        <SectionTitle>Заметки тренера</SectionTitle>
        <Card accent="var(--volt)" onClick={() => show('comments', { clientId })}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Avatar name="Тренер" size={36} src={coach?.avatarFileId ? photoUrl(coach.avatarFileId) : coach?.telegramPhotoUrl ?? null} />
            <div style={{ flex: 1, minWidth: 0 }}>
              {lastNote ? (
                <>
                  <div style={{ fontSize: 13, lineHeight: 1.5, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                    «{lastNote.text}»
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4 }}>{fmtRelativeDay(lastNote.createdAt)} · открыть →</div>
                </>
              ) : (
                <>
                  <div style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text-dim)' }}>Тренер пока не оставлял заметок.</div>
                  <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4 }}>Открыть журнал →</div>
                </>
              )}
            </div>
          </div>
        </Card>

        {/* nutrition today */}
        <SectionTitle>Питание сегодня</SectionTitle>
        <Card onClick={() => show('nutrition', { clientId })}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <Ring value={nutrition?.consumedKcal ?? 0} max={nutrition?.targetKcal ?? 1} size={88} stroke={9} color="var(--volt-text)">
              <div>
                <div className="mono" style={{ fontSize: 18, fontWeight: 800, lineHeight: 1 }}>{kcalLeft}</div>
                <div style={{ fontSize: 9, color: 'var(--text-mute)', marginTop: 2 }}>осталось ккал</div>
              </div>
            </Ring>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <MacroBar label="Белки" current={nutrition?.protein.current ?? 0} target={nutrition?.protein.target ?? 0} color="var(--ready)" />
              <MacroBar label="Жиры" current={nutrition?.fat.current ?? 0} target={nutrition?.fat.target ?? 0} color="var(--partial)" />
              <MacroBar label="Углеводы" current={nutrition?.carbs.current ?? 0} target={nutrition?.carbs.target ?? 0} color="var(--volt-text)" />
            </div>
          </div>
        </Card>

      </div>
    </>
  );
}

function MuscleColumn({
  title,
  icon,
  rows,
  empty,
  theme,
  showEta,
}: {
  title: string;
  icon: IconName;
  rows: Array<MuscleReadiness & { score: number }>;
  empty: string;
  theme: 'dark' | 'light';
  showEta?: boolean;
}) {
  const mult = rows[0]?.recoveryMultiplier ?? 1;
  return (
    <Card style={{ padding: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--text-dim)', marginBottom: 8 }}>
        <Icon name={icon} size={14} strokeWidth={2} />
        {title}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {rows.map((r) => {
          const eta = showEta ? daysUntilReadiness(r.muscle, r.score, 75, mult) : null;
          return (
            <div key={r.muscle} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {muscleName(r.muscle)}
                </div>
                {eta != null && eta > 0 && (
                  <div style={{ fontSize: 10, color: 'var(--text-mute)' }}>восстановится {fmtRecoveryEta(eta)}</div>
                )}
              </div>
              <span className="mono" style={{ fontWeight: 700, fontSize: 13, color: readinessTextColor(r.score, theme) }}>
                {r.score}
              </span>
            </div>
          );
        })}
        {rows.length === 0 && <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>{empty}</div>}
      </div>
    </Card>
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

const CHECKIN_FIELDS: { key: 'sleepQuality' | 'soreness' | 'energy'; label: string; icon: IconName; lowHint: string; highHint: string }[] = [
  { key: 'sleepQuality', label: 'Сон', icon: 'sleep', lowHint: 'плохо спал', highHint: 'выспался' },
  { key: 'soreness', label: 'Мышцы', icon: 'muscle', lowHint: 'сильно болят', highHint: 'свежие' },
  { key: 'energy', label: 'Энергия', icon: 'bolt', lowHint: 'нет сил', highHint: 'полно сил' },
];

/** Быстрое ежедневное самочувствие (сон/боль/энергия) — тренер видит это отдельно от готовности по нагрузке. */
function CheckInCard({ clientId }: { clientId: string }) {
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
      toast('Спасибо! Тренер увидит это ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    } finally {
      setSaving(false);
    }
  }

  if (isLoading) return null;

  if (existing && !editing) {
    return (
      <Card style={{ display: 'flex', alignItems: 'center', gap: 12 }} onClick={() => { setDraft(existing); setEditing(true); }}>
        <span style={{ color: 'var(--ready)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
          <Icon name="check" size={22} strokeWidth={2.4} />
        </span>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 13 }}>Самочувствие отмечено на сегодня</div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
            {CHECKIN_FIELDS.map((f) => `${f.label} ${MOOD[(existing[f.key] ?? 3) - 1] ?? existing[f.key]}`).join(' · ')} · тап — изменить
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card>
      {/* кольца самочувствия — шапка этой же карточки: раньше они жили
          отдельным блоком выше и читались как повтор */}
      <StateRings clientId={clientId} bare />
      <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', margin: '14px 0 10px' }}>Как ты сегодня?</div>
      {CHECKIN_FIELDS.map((f) => (
        <div key={f.key} style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-dim)', marginBottom: 6 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Icon name={f.icon} size={14} strokeWidth={2} />
              {f.label}
            </span>
            <span style={{ color: 'var(--text-mute)' }}>{draft[f.key] <= 2 ? f.lowHint : draft[f.key] >= 4 ? f.highHint : ''}</span>
          </div>
          {/* лица вместо цифр 1–5: отметить самочувствие — секунда, а не решение задачки */}
          <div style={{ display: 'flex', gap: 6 }}>
            {[1, 2, 3, 4, 5].map((v) => {
              const on = draft[f.key] === v;
              return (
                <button
                  key={v}
                  aria-label={`${f.label}: ${v} из 5`}
                  aria-pressed={on}
                  onClick={() => { haptics.selection(); setDraft((d) => ({ ...d, [f.key]: v })); }}
                  style={{
                    flex: 1, minWidth: 0, minHeight: 44, borderRadius: 12, fontSize: 22, lineHeight: 1,
                    border: on ? '1.5px solid var(--volt)' : '1px solid var(--line)',
                    background: on ? 'var(--volt-soft)' : 'var(--surface-2)',
                    filter: on ? 'none' : 'grayscale(0.85)',
                    opacity: on ? 1 : 0.7,
                    transform: on ? 'scale(1.06)' : 'scale(1)',
                    transition: 'transform .25s var(--ease-spring), filter .2s ease, opacity .2s ease, background .2s ease',
                  }}
                >
                  {MOOD[v - 1]}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8 }}>
        {existing && (
          <Button variant="surface" full disabled={saving} onClick={() => setEditing(false)}>Отмена</Button>
        )}
        <Button full disabled={saving} onClick={submit}>{saving ? 'Сохраняю…' : 'Отметить'}</Button>
      </div>
    </Card>
  );
}
