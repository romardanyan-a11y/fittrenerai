import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/index.js';
import { useWorkout } from '../store/workout.js';
import { ARTICLES } from '@fit/shared/data';
import { averageReadiness, readinessColor, daysUntilReadiness } from '@fit/domain';
import { MUSCLE_GROUPS } from '@fit/shared/data';
import type { Exercise, MuscleReadiness } from '@fit/shared';
import type { DailyCheckIn } from '../api/types.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { fmtRelativeDay, fmtRecoveryEta } from '../lib/dates.js';
import { errorText } from '../lib/errors.js';
import { Header } from '../components/Header.js';
import { StateRings } from '../components/StateRings.js';
import { Card, Ring, Avatar, ProgressBar, SectionTitle, Button, EmptyState, Pill } from '../components/ui.js';
import { TechniqueThumb } from '../components/TechniqueThumb.js';
import { ClientOnboardingScreen } from './ClientOnboardingScreen.js';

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
  if (!onboarded && me != null && (!me.primaryGoal || !me.experienceLevel || !me.environment)) {
    return <ClientOnboardingScreen client={me} onDone={() => setOnboarded(true)} />;
  }
  return <ClientHomeInner />;
}

function ClientHomeInner() {
  const theme = useApp((s) => s.theme);
  const show = useOverlay((s) => s.show);
  const nav = useNavigate();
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
  // тот же ключ, что и внутри CheckInCard — react-query дедуплицирует запрос
  const { data: todayCheckin } = useQuery({
    queryKey: ['checkin-today', clientId],
    queryFn: () => api.getTodayCheckIn(clientId),
  });
  const lastNote = notes[0] ?? null;
  // «сегодняшний» день программы — ротация по дню недели (Пн=0…) в пределах недели 1
  const progDays = program?.weeks[0]?.days ?? [];
  const todayIdx = progDays.length ? new Date().getDay() % progDays.length : 0;
  const todayDay = progDays[todayIdx] ?? null;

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
          <Avatar name={clientName} size={46} dot={readinessColor(avg, theme)} />
        </div>

        {/* overall readiness ring */}
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <Ring value={avg ?? 0} max={100} size={108} stroke={11} color={readinessColor(avg, theme)}>
              <div>
                <div className="display" style={{ fontSize: 30, fontWeight: 800, lineHeight: 1, color: readinessColor(avg, theme) }}>
                  {avg ?? '—'}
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

        {/* состояние дня: объективное восстановление + субъективный чек-ин */}
        <div style={{ marginTop: 12 }}>
          <StateRings clientId={clientId} />
        </div>

        {/* самочувствие сегодня — субъективный сигнал для тренера, отдельно от готовности по нагрузке */}
        <div style={{ marginTop: 12 }}>
          <CheckInCard clientId={clientId} />
        </div>

        {/* ready / tired columns */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
          <MuscleColumn title="Готовы" emoji="✅" rows={ready} empty="Пока никто не готов" theme={theme} />
          <MuscleColumn title="Ещё устали" emoji="😴" rows={tired} empty="Все отдохнули 🎉" theme={theme} showEta />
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
                    неделя 1 из {program.weeks.length} · {program.weeks[0]?.days.length ?? 0} тренировок в неделю
                  </div>
                </div>
                <Pill color="var(--volt)" bg="var(--volt-soft)">от тренера</Pill>
              </div>
              <div style={{ display: 'flex', gap: 5, marginTop: 12 }}>
                {(program.weeks[0]?.days ?? []).map((d, i) => {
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
                        nav(`/clients/${clientId}/workout`);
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
            <SectionTitle>🎮 Уровень</SectionTitle>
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
                    <div className="display" style={{ fontSize: 20, fontWeight: 800 }}>🔥 {game.streakWeeks}</div>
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
                <SectionTitle>
                  🏆 Лига недели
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
                        style={{ width: 20, textAlign: 'center', fontWeight: 800, fontSize: 13, color: row.place <= 3 ? 'var(--volt)' : 'var(--text-mute)' }}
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
            <SectionTitle>🏅 Достижения</SectionTitle>
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4, WebkitOverflowScrolling: 'touch' }}>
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
                  <div style={{ fontSize: 24, filter: a.unlocked ? 'none' : 'grayscale(1)' }}>{a.emoji}</div>
                  <div style={{ fontSize: 11, fontWeight: 700, marginTop: 4, lineHeight: 1.25 }}>{a.title}</div>
                  {!a.unlocked && a.progress && (
                    <div className="mono" style={{ fontSize: 9, color: 'var(--text-mute)', marginTop: 3 }}>
                      {a.progress.current >= 1000 ? `${Math.round(a.progress.current / 1000)}к` : a.progress.current}
                      /{a.progress.target >= 1000 ? `${Math.round(a.progress.target / 1000)}к` : a.progress.target}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}

        {/* полезные материалы — короткие статьи вместо голосовых объяснений на бегу */}
        <SectionTitle
          action={
            <button onClick={() => show('articles')} style={{ fontSize: 12, fontWeight: 700, color: 'var(--volt)', background: 'none' }}>
              Все
            </button>
          }
        >
          Полезное
        </SectionTitle>
        <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 4 }}>
          {ARTICLES.slice(0, 4).map((a) => (
            <Card
              key={a.id}
              onClick={() => show('articles', { articleId: a.id })}
              style={{ width: 210, flexShrink: 0, padding: 13 }}
            >
              <Pill color="var(--volt)" bg="var(--volt-soft)">{a.category}</Pill>
              <div style={{ fontWeight: 700, fontSize: 13.5, lineHeight: 1.32, marginTop: 8 }}>{a.title}</div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>{a.minutes} мин чтения</div>
            </Card>
          ))}
        </div>

        {/* coach message */}
        <SectionTitle>Заметки тренера</SectionTitle>
        <Card accent="var(--volt)" onClick={() => show('comments', { clientId })}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Avatar name="Тренер" size={36} />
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
            <Ring value={nutrition?.consumedKcal ?? 0} max={nutrition?.targetKcal ?? 1} size={88} stroke={9} color="var(--volt)">
              <div>
                <div className="mono" style={{ fontSize: 18, fontWeight: 800, lineHeight: 1 }}>{kcalLeft}</div>
                <div style={{ fontSize: 9, color: 'var(--text-mute)', marginTop: 2 }}>осталось ккал</div>
              </div>
            </Ring>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <MacroBar label="Белки" current={nutrition?.protein.current ?? 0} target={nutrition?.protein.target ?? 0} color="var(--ready)" />
              <MacroBar label="Жиры" current={nutrition?.fat.current ?? 0} target={nutrition?.fat.target ?? 0} color="var(--partial)" />
              <MacroBar label="Углеводы" current={nutrition?.carbs.current ?? 0} target={nutrition?.carbs.target ?? 0} color="var(--volt)" />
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
            <Button full style={{ marginTop: 12, minHeight: 50 }} onClick={() => nav(`/clients/${clientId}/workout?pw=1&pd=${todayIdx + 1}`)}>
              ▶ Начать тренировку
            </Button>
            <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8 }}>
              Проведи тренировку сам — тренер увидит результат и рекорды.
            </div>
          </>
        ) : (
          <EmptyState
            icon="📋"
            title="Программа ещё не назначена"
            description="Тренер составит для тебя план — он появится здесь. А пока можно начать свободную тренировку."
            action={<Button full onClick={() => nav(`/clients/${clientId}/workout`)}>▶ Начать тренировку</Button>}
          />
        )}
      </div>
    </>
  );
}

function MuscleColumn({
  title,
  emoji,
  rows,
  empty,
  theme,
  showEta,
}: {
  title: string;
  emoji: string;
  rows: Array<MuscleReadiness & { score: number }>;
  empty: string;
  theme: 'dark' | 'light';
  showEta?: boolean;
}) {
  const mult = rows[0]?.recoveryMultiplier ?? 1;
  return (
    <Card style={{ padding: 12 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-dim)', marginBottom: 8 }}>
        {emoji} {title}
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
              <span className="mono" style={{ fontWeight: 700, fontSize: 13, color: readinessColor(r.score, theme) }}>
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

const CHECKIN_FIELDS: { key: 'sleepQuality' | 'soreness' | 'energy'; label: string; emoji: string; lowHint: string; highHint: string }[] = [
  { key: 'sleepQuality', label: 'Сон', emoji: '😴', lowHint: 'плохо спал', highHint: 'выспался' },
  { key: 'soreness', label: 'Мышцы', emoji: '💪', lowHint: 'сильно болят', highHint: 'свежие' },
  { key: 'energy', label: 'Энергия', emoji: '⚡', lowHint: 'нет сил', highHint: 'полно сил' },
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
        <span style={{ fontSize: 22 }}>✅</span>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 13 }}>Самочувствие отмечено на сегодня</div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
            {CHECKIN_FIELDS.map((f) => `${f.emoji}${existing[f.key]}`).join('  ')} · тап — изменить
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>Как ты сегодня?</div>
      {CHECKIN_FIELDS.map((f) => (
        <div key={f.key} style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-dim)', marginBottom: 6 }}>
            <span>{f.emoji} {f.label}</span>
            <span style={{ color: 'var(--text-mute)' }}>{draft[f.key] <= 2 ? f.lowHint : draft[f.key] >= 4 ? f.highHint : ''}</span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {[1, 2, 3, 4, 5].map((v) => (
              <button
                key={v}
                onClick={() => setDraft((d) => ({ ...d, [f.key]: v }))}
                style={{
                  flex: 1, minHeight: 40, borderRadius: 10, fontWeight: 800, fontSize: 14,
                  border: draft[f.key] === v ? '1.5px solid var(--volt)' : '1px solid var(--line)',
                  background: draft[f.key] === v ? 'var(--volt-soft)' : 'var(--surface-2)',
                  color: draft[f.key] === v ? 'var(--volt)' : 'var(--text-mute)',
                }}
              >
                {v}
              </button>
            ))}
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
