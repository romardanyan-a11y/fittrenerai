import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useOverlay } from '../../store/ui.js';
import { useApp } from '../../store/app.js';
import { useWorkout } from '../../store/workout.js';
import { api } from '../../api/index.js';
import { EXERCISES } from '@fit/shared/data';
import type {
  GenerateWorkoutRequest, GeneratedWorkout, GeneratedPlan, WorkoutExercise, TemplateExercise,
} from '@fit/shared';
import { Sheet, Card, Button, Chip, Segmented, Stepper, Pill } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

const rnd = () => Math.random().toString(36).slice(2, 8);
const mediaOf = (exId: string) => EXERCISES.find((e) => e.id === exId)?.mediaId ?? null;

/** GenExerciseSchema has no exported type in @fit/shared — derive it from the workout. */
type GenExercise = GeneratedWorkout['exercises'][number];

type Mode = 'single' | 'week';
type Style = 'strength' | 'hypertrophy' | 'endurance';
type Intensity = 'light' | 'medium' | 'heavy';
type Phase = 'settings' | 'thinking' | 'result';

const FOCUS_OPTIONS = ['Авто', 'Грудь', 'Спина', 'Ноги', 'Плечи', 'Руки'] as const;

const STYLE_OPTS: { value: Style; label: string }[] = [
  { value: 'strength', label: 'Сила' },
  { value: 'hypertrophy', label: 'Гипертрофия' },
  { value: 'endurance', label: 'Выносливость' },
];
const INTENSITY_OPTS: { value: Intensity; label: string }[] = [
  { value: 'light', label: 'Лёгкая' },
  { value: 'medium', label: 'Средняя' },
  { value: 'heavy', label: 'Тяжёлая' },
];

/** Distinguish week plan from single workout. */
function isPlan(r: GeneratedWorkout | GeneratedPlan): r is GeneratedPlan {
  return 'days' in r;
}

/** A5 — AI-генератор тренировки. */
export function AiGeneratorSheet() {
  const { ctx, close } = useOverlay();
  const nav = useNavigate();
  const toast = useApp((s) => s.toast);
  const clientId = typeof ctx.clientId === 'string' ? ctx.clientId : '';
  const [accepting, setAccepting] = useState(false);

  // settings
  const [mode, setMode] = useState<Mode>('single');
  const [focus, setFocus] = useState<string[]>([]);
  const [daysPerWeek, setDaysPerWeek] = useState(3);
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [style, setStyle] = useState<Style>('hypertrophy');
  const [intensity, setIntensity] = useState<Intensity>('medium');
  const [note, setNote] = useState('');

  // flow
  const [phase, setPhase] = useState<Phase>('settings');
  const [result, setResult] = useState<GeneratedWorkout | GeneratedPlan | null>(null);

  // local edits to the single-workout result (per-exercise set count + dropped ids)
  const [setCounts, setSetCounts] = useState<Record<string, number>>({});
  const [dropped, setDropped] = useState<Set<string>>(new Set());
  /**
   * Правки недельного плана до сохранения: раньше план принимали как есть, а тренеру
   * почти всегда нужно что-то убрать или подкрутить. Ключ — «день:упражнение».
   */
  const [planSets, setPlanSets] = useState<Record<string, number>>({});
  const [planReps, setPlanReps] = useState<Record<string, number>>({});
  const [planDropped, setPlanDropped] = useState<Set<string>>(new Set());
  const planKey = (dayIndex: number, exerciseId: string) => `${dayIndex}:${exerciseId}`;

  const toggleFocus = (label: string) => {
    setFocus((prev) => (prev.includes(label) ? prev.filter((f) => f !== label) : [...prev, label]));
  };

  const generate = async () => {
    setPhase('thinking');
    setResult(null);
    setPlanSets({}); setPlanReps({}); setPlanDropped(new Set());
    const req: GenerateWorkoutRequest = {
      clientId,
      mode,
      focus: mode === 'single' ? focus : [],
      durationMinutes,
      daysPerWeek,
      style,
      intensity,
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    try {
      const res = await api.generateWorkout(req);
      const counts: Record<string, number> = {};
      if (!isPlan(res)) {
        for (const ex of res.exercises) counts[ex.exerciseId] = ex.sets.length;
      }
      setSetCounts(counts);
      setDropped(new Set());
      setResult(res);
      setPhase('result');
    } catch {
      toast('Не удалось сгенерировать — попробуйте ещё раз');
      setPhase('settings');
    }
  };

  const accept = async () => {
    if (!result || accepting) return;
    setAccepting(true);
    try {
      if (isPlan(result)) {
        // недельный план → сохраняем каждый день как шаблон (список — «Мои тренировки» на вкладке «Я»)
        let saved = 0;
        for (const [di, day] of result.days.entries()) {
          const exercises: TemplateExercise[] = day.exercises
            .filter((ex) => !planDropped.has(planKey(di, ex.exerciseId)))
            .map((ex) => ({
              exerciseId: ex.exerciseId,
              name: ex.name,
              sets: planSets[planKey(di, ex.exerciseId)] ?? ex.sets.length,
              reps: planReps[planKey(di, ex.exerciseId)] ?? ex.sets[0]?.targetRepsMax ?? 8,
              weightKg: ex.sets[0]?.recommendedWeightKg ?? null,
            }));
          if (exercises.length) { await api.saveTemplate(`${day.title}`, exercises); saved += 1; }
        }
        // Раньше тост звал «стартовать из 📋» — такой иконки в интерфейсе больше
        // нет, и подсказка отправляла искать несуществующее.
        toast(`Сохранено шаблонов: ${saved} — они в разделе «Мои тренировки»`);
        close();
      } else {
        // одиночная тренировка → создаём и СРАЗУ открываем, заполнив упражнениями
        const w = await api.startWorkout(clientId);
        const keep = result.exercises.filter((e) => !dropped.has(e.exerciseId));
        const exercises: WorkoutExercise[] = keep.map((e, i) => {
          const n = setCounts[e.exerciseId] ?? e.sets.length;
          const w0 = e.sets[0];
          return {
            id: `we_${rnd()}`, exerciseId: e.exerciseId, name: e.name, muscles: e.muscles,
            mediaId: mediaOf(e.exerciseId), orderIndex: i + 1, prev: null,
            sets: Array.from({ length: n }, (_, si) => ({
              id: `set_${rnd()}`, setIndex: si + 1,
              weight: w0?.recommendedWeightKg ?? 0, reps: w0?.targetRepsMax ?? 8, rpe: null, done: false,
            })),
          };
        });
        useWorkout.getState().setWorkout({ ...w, exercises });
        toast('Тренировка создана 💪');
        close();
        nav(`/clients/${clientId}/workout`);
      }
    } catch {
      toast('Не удалось применить — попробуйте ещё раз');
    } finally {
      setAccepting(false);
    }
  };

  const stepSets = (exId: string, dir: 1 | -1) => {
    setSetCounts((prev) => {
      const cur = prev[exId] ?? 0;
      return { ...prev, [exId]: Math.max(1, Math.min(8, cur + dir)) };
    });
  };
  const dropExercise = (exId: string) => {
    setDropped((prev) => {
      const next = new Set(prev);
      next.add(exId);
      return next;
    });
  };

  /* ------------------------------ thinking ------------------------------ */
  if (phase === 'thinking') {
    return (
      <Sheet open onClose={close} title="AI-генератор">
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '36px 0' }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: '50%',
              border: '3px solid var(--surface-2)',
              borderTopColor: 'var(--volt)',
              animation: 'spin 0.8s linear infinite',
            }}
          />
          <div style={{ fontWeight: 700, fontSize: 15 }}>AI подбирает тренировку…</div>
          <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>Учитываю восстановление и цель клиента.</div>
        </div>
        <style>{'@keyframes spin{to{transform:rotate(360deg)}}'}</style>
      </Sheet>
    );
  }

  /* ------------------------------ result ------------------------------ */
  if (phase === 'result' && result) {
    return (
      <Sheet open onClose={close} title="Предложение AI">
        {isPlan(result) ? (
          <PlanResult
            plan={result}
            sets={planSets}
            reps={planReps}
            dropped={planDropped}
            onStepSets={(di, exId, base, dir) => setPlanSets((p) => ({
              ...p, [planKey(di, exId)]: Math.max(1, Math.min(8, (p[planKey(di, exId)] ?? base) + dir)),
            }))}
            onStepReps={(di, exId, base, dir) => setPlanReps((p) => ({
              ...p, [planKey(di, exId)]: Math.max(1, Math.min(30, (p[planKey(di, exId)] ?? base) + dir)),
            }))}
            onToggleDrop={(di, exId) => setPlanDropped((prev) => {
              const next = new Set(prev); const k = planKey(di, exId);
              if (next.has(k)) next.delete(k); else next.add(k);
              return next;
            })}
          />
        ) : (
          <WorkoutResult
            workout={result}
            setCounts={setCounts}
            dropped={dropped}
            onStepSets={stepSets}
            onDrop={dropExercise}
          />
        )}

        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <Button variant="surface" full onClick={generate} disabled={accepting}>
            <Icon name="refresh" size={15} />
            Ещё
          </Button>
          <Button full onClick={accept} disabled={accepting}>
            {accepting ? '…' : (
              <>
                <Icon name={isPlan(result) ? 'check' : 'play'} size={15} strokeWidth={2.2} />
                {isPlan(result) ? 'Сохранить план' : 'Начать тренировку'}
              </>
            )}
          </Button>
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 10, textAlign: 'center' }}>
          AI предлагает — решение за тренером.
        </div>
      </Sheet>
    );
  }

  /* ------------------------------ settings ------------------------------ */
  return (
    <Sheet open onClose={close} title="AI-генератор">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <Field label="Режим">
          <Segmented<Mode>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'single', label: 'Одна тренировка' },
              { value: 'week', label: 'План на неделю' },
            ]}
          />
        </Field>

        {mode === 'single' && (
          <Field label="Фокус">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {FOCUS_OPTIONS.map((f) => (
                <Chip key={f} label={f} active={focus.includes(f)} onClick={() => toggleFocus(f)} />
              ))}
            </div>
          </Field>
        )}

        {mode === 'week' && (
          <Field label="Тренировок в неделю">
            <Stepper value={daysPerWeek} width={40} onStep={(d) => setDaysPerWeek((v) => Math.max(1, Math.min(7, v + d)))} />
          </Field>
        )}

        <Field label={`Длительность · ${durationMinutes} мин`}>
          <input
            type="range"
            min={30}
            max={180}
            step={5}
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(Number(e.target.value))}
            style={{ width: '100%', accentColor: 'var(--volt)' }}
          />
        </Field>

        <Field label="Стиль">
          <Segmented<Style> value={style} onChange={setStyle} options={STYLE_OPTS} />
        </Field>

        <Field label="Интенсивность">
          <Segmented<Intensity> value={intensity} onChange={setIntensity} options={INTENSITY_OPTS} />
        </Field>

        <Field label="Пожелания тренера">
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Например: без приседаний, акцент на верх…"
            rows={3}
            style={{
              width: '100%',
              resize: 'vertical',
              padding: '11px 12px',
              borderRadius: 12,
              background: 'var(--surface-2)',
              border: '1px solid var(--line)',
              color: 'var(--text)',
              fontSize: 14,
              fontFamily: 'inherit',
              boxSizing: 'border-box',
            }}
          />
        </Field>

        <Button full onClick={generate} style={{ minHeight: 50, fontSize: 15 }}>
          <Icon name="sparkles" size={17} />
          Сгенерировать
        </Button>
        <div style={{ fontSize: 11, color: 'var(--text-mute)', textAlign: 'center', marginTop: -6 }}>
          AI предлагает — решение за тренером.
        </div>
      </div>
    </Sheet>
  );
}

/* ------------------------------ sub-views ------------------------------ */

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-dim)', marginBottom: 8 }}>{label}</div>
      {children}
    </div>
  );
}

function scheme(ex: GenExercise, setCount: number): string {
  const first = ex.sets[0];
  const reps = first == null ? '—'
    : first.targetRepsMin != null && first.targetRepsMax != null
      ? `${first.targetRepsMin}–${first.targetRepsMax}`
      : first.targetRepsMin != null ? `${first.targetRepsMin}` : '—';
  return `${setCount} × ${reps}`;
}
function weightOf(ex: GenExercise): string {
  const first = ex.sets[0];
  return first?.recommendedWeightKg != null ? `${first.recommendedWeightKg} кг` : '—';
}

function WorkoutResult({
  workout, setCounts, dropped, onStepSets, onDrop,
}: {
  workout: GeneratedWorkout;
  setCounts: Record<string, number>;
  dropped: Set<string>;
  onStepSets: (exId: string, dir: 1 | -1) => void;
  onDrop: (exId: string) => void;
}) {
  const visible = workout.exercises.filter((ex) => !dropped.has(ex.exerciseId));
  return (
    <div>
      <div style={{ marginBottom: 12 }}>
        <div className="display" style={{ fontSize: 17, fontWeight: 700 }}>{workout.title}</div>
        <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 2 }}>
          {workout.goal} · ~{workout.estimatedDurationMinutes} мин
        </div>
      </div>

      {workout.coachNotes && (
        <Card style={{ background: 'var(--volt-soft)', border: '1px solid var(--volt)', marginBottom: 12 }}>
          <div style={{ fontSize: 13, lineHeight: 1.5 }}>{workout.coachNotes}</div>
        </Card>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {visible.map((ex) => {
          const count = setCounts[ex.exerciseId] ?? ex.sets.length;
          return (
            <Card key={ex.exerciseId} style={{ padding: 12 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{ex.name}</div>
                  <div className="mono" style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 2 }}>
                    {scheme(ex, count)} · {weightOf(ex)}
                  </div>
                </div>
                <button
                  onClick={() => onDrop(ex.exerciseId)}
                  aria-label="удалить упражнение"
                  style={{
                    width: 28, height: 28, borderRadius: 8, flexShrink: 0, display: 'grid', placeItems: 'center',
                    background: 'var(--surface-2)', border: '1px solid var(--line)',
                    color: 'var(--text-mute)',
                  }}
                >
                  <Icon name="close" size={15} strokeWidth={2.2} />
                </button>
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.4 }}>{ex.reason}</div>

              {ex.fatiguedNote && (
                <div style={{ marginTop: 6 }}>
                  <Pill bg="var(--fatigued)" color="#fff">{ex.fatiguedNote}</Pill>
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 }}>
                <span style={{ fontSize: 12, color: 'var(--text-dim)', fontWeight: 700 }}>Подходов</span>
                <Stepper value={count} width={32} onStep={(d) => onStepSets(ex.exerciseId, d)} />
              </div>
            </Card>
          );
        })}
        {visible.length === 0 && (
          <div style={{ fontSize: 13, color: 'var(--text-mute)', textAlign: 'center', padding: 12 }}>
            Все упражнения убраны.
          </div>
        )}
      </div>

      {workout.warnings.length > 0 && (
        <Card accent="var(--fatigued)" style={{ marginTop: 12 }}>
          {workout.warnings.map((w, i) => (
            <div key={i} style={{ fontSize: 12, color: 'var(--text-dim)' }}>• {w}</div>
          ))}
        </Card>
      )}
    </div>
  );
}

function PlanResult({
  plan, sets, reps, dropped, onStepSets, onStepReps, onToggleDrop,
}: {
  plan: GeneratedPlan;
  sets: Record<string, number>;
  reps: Record<string, number>;
  dropped: Set<string>;
  onStepSets: (dayIndex: number, exerciseId: string, base: number, dir: 1 | -1) => void;
  onStepReps: (dayIndex: number, exerciseId: string, base: number, dir: 1 | -1) => void;
  onToggleDrop: (dayIndex: number, exerciseId: string) => void;
}) {
  const key = (di: number, exId: string) => `${di}:${exId}`;
  return (
    <div>
      <div style={{ marginBottom: 12 }}>
        <div className="display" style={{ fontSize: 17, fontWeight: 700 }}>{plan.title}</div>
        <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.5 }}>{plan.explanation}</div>
        <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6 }}>
          План можно править прямо здесь — подходы, повторы и лишние упражнения.
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {plan.days.map((d, di) => {
          const kept = d.exercises.filter((ex) => !dropped.has(key(di, ex.exerciseId)));
          return (
          <Card key={`${d.day}_${di}`} style={{ padding: 12, opacity: kept.length ? 1 : 0.5 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
              <Pill bg="var(--volt-soft)" color="var(--volt-text)">{d.day}</Pill>
              <span style={{ fontWeight: 700, fontSize: 14 }}>{d.title}</span>
              <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-mute)' }}>
                {kept.length ? `${kept.length} упр.` : 'день пропущен'}
              </span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {d.exercises.map((ex) => {
                const k = key(di, ex.exerciseId);
                const isDropped = dropped.has(k);
                const baseSets = ex.sets.length;
                const baseReps = ex.sets[0]?.targetRepsMax ?? 8;
                const nSets = sets[k] ?? baseSets;
                const nReps = reps[k] ?? baseReps;
                return (
                  <div key={ex.exerciseId} style={{ display: 'flex', alignItems: 'center', gap: 8, opacity: isDropped ? 0.4 : 1 }}>
                    <span
                      style={{
                        flex: 1, minWidth: 0, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap', textDecoration: isDropped ? 'line-through' : 'none',
                      }}
                    >
                      {ex.name}
                    </span>
                    <Stepper
                      value={nSets}
                      width={26}
                      compact
                      format={(v) => `${v}×`}
                      onStep={(dir) => onStepSets(di, ex.exerciseId, baseSets, dir)}
                    />
                    <Stepper
                      value={nReps}
                      width={26}
                      compact
                      onStep={(dir) => onStepReps(di, ex.exerciseId, baseReps, dir)}
                    />
                    <button
                      onClick={() => onToggleDrop(di, ex.exerciseId)}
                      style={{
                        width: 28, height: 28, borderRadius: 8, flexShrink: 0, display: 'grid', placeItems: 'center',
                        border: '1px solid var(--line)', background: 'var(--surface-2)',
                        color: isDropped ? 'var(--volt-text)' : 'var(--text-mute)',
                      }}
                      aria-label={isDropped ? 'Вернуть упражнение' : 'Убрать упражнение'}
                    >
                      <Icon name={isDropped ? 'refresh' : 'close'} size={14} strokeWidth={2.2} />
                    </button>
                  </div>
                );
              })}
            </div>
          </Card>
          );
        })}
      </div>

      {plan.warnings.length > 0 && (
        <Card accent="var(--fatigued)" style={{ marginTop: 12 }}>
          {plan.warnings.map((w, i) => (
            <div key={i} style={{ fontSize: 12, color: 'var(--text-dim)' }}>• {w}</div>
          ))}
        </Card>
      )}
    </div>
  );
}
