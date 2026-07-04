import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/index.js';
import { averageReadiness, readinessColor } from '@fit/domain';
import { MUSCLE_GROUPS } from '@fit/shared/data';
import type { Exercise, MuscleReadiness } from '@fit/shared';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useWorkout } from '../store/workout.js';
import { Header } from '../components/Header.js';
import { Card, Ring, Avatar, ProgressBar, SectionTitle, Button } from '../components/ui.js';
import { TechniqueThumb } from '../components/TechniqueThumb.js';

/** Фолбэк для превью тренера (👁): демо-клиент Анна. Реальный клиент берётся из /me/client. */
const FALLBACK_CLIENT_ID = 'cl_anna';
const FALLBACK_NAME = 'Анна Соколова';

/** Today's plan — a small, deterministic demo list (README B). */
interface PlanRow {
  exerciseId: string;
  name: string;
  mediaId: string | null;
  weight: number;
  reps: number;
}
const TODAY_PLAN: PlanRow[] = [
  { exerciseId: 'ex_bench_press', name: 'Жим лёжа', mediaId: '0025', weight: 60, reps: 8 },
  { exerciseId: 'ex_lat_pulldown', name: 'Тяга верхнего блока', mediaId: '0259', weight: 55, reps: 10 },
  { exerciseId: 'ex_leg_press', name: 'Жим ногами', mediaId: '0739', weight: 120, reps: 12 },
  { exerciseId: 'ex_db_curl', name: 'Сгибания на бицепс', mediaId: '0294', weight: 14, reps: 12 },
];

function muscleName(slug: string): string {
  return MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
}

/** Plain-language readiness explanation for the client. */
function readinessBlurb(avg: number | null): string {
  if (avg == null) return 'Пока нет данных о восстановлении — начнём собирать после первых тренировок.';
  if (avg >= 75) return 'Ты отлично восстановилась — можно тренироваться в полную силу 💪';
  if (avg >= 50) return 'Ты неплохо восстановилась — можно тренироваться, но без фанатизма.';
  return 'Тело ещё устало — сегодня лучше лёгкая тренировка и побольше отдыха.';
}

export function ClientHomeScreen() {
  const theme = useApp((s) => s.theme);
  const show = useOverlay((s) => s.show);
  const nav = useNavigate();
  const attachedMedia = useWorkout((s) => s.attachedMedia);

  // реальный вошедший клиент (role=client) или демо-Анна в превью тренера
  const { data: me } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() });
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
  const { data: achievements = [] } = useQuery({
    queryKey: ['achievements', clientId],
    queryFn: () => api.getAchievements(clientId),
  });
  const { data: program } = useQuery({
    queryKey: ['program', clientId],
    queryFn: () => api.getProgram(clientId),
  });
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
      <div className="screen">
        {/* greeting */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <div style={{ flex: 1 }}>
            <h1 className="display" style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>
              Привет, {firstName} 👋
            </h1>
            <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 4 }}>Моя программа на сегодня</div>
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
              <div style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text-dim)' }}>{readinessBlurb(avg)}</div>
            </div>
          </div>
        </Card>

        {/* ready / tired columns */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
          <MuscleColumn title="Готовы" emoji="✅" rows={ready} empty="Пока никто не готов" theme={theme} />
          <MuscleColumn title="Ещё устали" emoji="😴" rows={tired} empty="Все отдохнули 🎉" theme={theme} />
        </div>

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

        {/* coach message */}
        <SectionTitle>Сообщение от тренера</SectionTitle>
        <Card accent="var(--volt)" onClick={() => show('comments', { clientId })}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Avatar name="Тренер" size={36} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                «Отличная работа на прошлой! Сегодня добавим спину 💪»
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4 }}>Нажми, чтобы ответить →</div>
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {TODAY_PLAN.map((row, i) => {
            const setId = `demo_${i}`;
            const hasVideo = attachedMedia[setId] === true;
            const exercise: Exercise = {
              id: row.exerciseId,
              slug: row.exerciseId,
              nameRu: row.name,
              nameEn: row.name,
              movementType: null,
              equipment: [],
              primaryMuscles: [],
              secondaryMuscles: [],
              category: '',
              mediaId: row.mediaId,
            };
            return (
              <Card key={setId} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
                <button
                  onClick={() => show('tech', { exercise })}
                  style={{ padding: 0, background: 'transparent', border: 'none', lineHeight: 0 }}
                  title="Эталон техники"
                >
                  <TechniqueThumb mediaId={row.mediaId} size={48} />
                </button>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {row.name}
                  </div>
                  <div className="mono" style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 2 }}>
                    {row.weight} кг × {row.reps}
                  </div>
                </div>
                {hasVideo ? (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '6px 10px',
                      borderRadius: 9,
                      fontSize: 12,
                      fontWeight: 700,
                      color: 'var(--ready)',
                      background: 'var(--surface-2)',
                      border: '1px solid var(--line)',
                    }}
                  >
                    ✓ видео
                  </span>
                ) : (
                  <button
                    onClick={() => show('attach', { setId })}
                    title="Записать своё видео"
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 11,
                      border: '1px solid var(--line)',
                      background: 'var(--surface-2)',
                      fontSize: 17,
                      flexShrink: 0,
                    }}
                  >
                    ⏺
                  </button>
                )}
              </Card>
            );
          })}
        </div>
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
}: {
  title: string;
  emoji: string;
  rows: Array<MuscleReadiness & { score: number }>;
  empty: string;
  theme: 'dark' | 'light';
}) {
  return (
    <Card style={{ padding: 12 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-dim)', marginBottom: 8 }}>
        {emoji} {title}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {rows.map((r) => (
          <div key={r.muscle} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ flex: 1, minWidth: 0, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {muscleName(r.muscle)}
            </span>
            <span className="mono" style={{ fontWeight: 700, fontSize: 13, color: readinessColor(r.score, theme) }}>
              {r.score}
            </span>
          </div>
        ))}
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
