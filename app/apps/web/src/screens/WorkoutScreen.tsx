import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/index.js';
import { computeDelta, caloriesBurned, formatClock, rpeColor } from '@fit/domain';
import { MUSCLE_GROUPS, EXERCISES } from '@fit/shared/data';
import type { MuscleSlug } from '@fit/shared';
import type { ParsedWorkout, WorkoutExercise, WorkoutSet } from '@fit/shared';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useWorkout } from '../store/workout.js';
import { setClosingConfirmation, setVerticalSwipesEnabled } from '../platform/telegram.js';
import { Header } from '../components/Header.js';
import { Card, Button, Pill, Stepper, Ring, SectionTitle } from '../components/ui.js';
import { TechniqueThumb } from '../components/TechniqueThumb.js';

const DEFAULT_BODY_KG = 80;

function randId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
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
  const show = useOverlay((s) => s.show);
  const toast = useApp((s) => s.toast);
  const prompt = useApp((s) => s.prompt);
  const [completing, setCompleting] = useState(false);

  const workout = useWorkout((s) => s.workout);
  const elapsedSec = useWorkout((s) => s.elapsedSec);
  const rest = useWorkout((s) => s.rest);
  const setWorkout = useWorkout((s) => s.setWorkout);
  const stepSetWeight = useWorkout((s) => s.stepSetWeight);
  const stepSetReps = useWorkout((s) => s.stepSetReps);
  const cycleSetRpe = useWorkout((s) => s.cycleSetRpe);
  const toggleSetDone = useWorkout((s) => s.toggleSetDone);
  const addSet = useWorkout((s) => s.addSet);
  const addExercise = useWorkout((s) => s.addExercise);
  const addRest = useWorkout((s) => s.addRest);
  const skipRest = useWorkout((s) => s.skipRest);
  const toggleSupersetWithPrev = useWorkout((s) => s.toggleSupersetWithPrev);

  const { data: client } = useQuery({ queryKey: ['client', id], queryFn: () => api.getClient(id) });

  // On mount: start a workout if none is active (из шаблона / дня программы / повтора).
  useEffect(() => {
    if (useWorkout.getState().workout) return;
    let cancelled = false;
    void api.startWorkout(id, { templateId, programWeek, programDay, repeatWorkoutId }).then((w) => {
      if (!cancelled) useWorkout.getState().setWorkout(w);
    }).catch(() => toast('Не удалось начать тренировку — проверьте соединение'));
    return () => {
      cancelled = true;
    };
  }, [id, templateId, programWeek, programDay, repeatWorkoutId, toast]);

  // Single 1s tick driving both the session stopwatch and the rest timer.
  useEffect(() => {
    const handle = setInterval(() => {
      if (useWorkout.getState().workout) useWorkout.getState().tick();
    }, 1000);
    return () => clearInterval(handle);
  }, []);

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

  if (!workout) return <div className="screen" />;

  const bodyKg = client?.currentWeightKg ?? DEFAULT_BODY_KG;
  const allSets = workout.exercises.flatMap((e) => e.sets);
  const doneSets = allSets.filter((s) => s.done).length;
  const totalSets = allSets.length;
  const kcal = caloriesBurned({ bodyKg, elapsedSec, doneSets });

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
      <Header back />
      <div className="screen" style={{ paddingBottom: rest.active ? 140 : 96 }}>
        {/* Session bar */}
        <Card style={{ display: 'flex', padding: 12, marginBottom: 12 }}>
          <Stat icon="⏱" label="время" value={formatClock(elapsedSec)} mono />
          <Divider />
          <Stat icon="✅" label="подходы" value={`${doneSets}/${totalSets}`} mono />
          <Divider />
          <Stat icon="🔥" label="ккал" value={String(kcal)} mono />
        </Card>

        {/* Exercise cards */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {workout.exercises.map((ex, i) => {
            const ss = supersetInfo[i]!;
            return (
              <div key={ex.id} style={{ marginTop: ss.groupedWithPrev ? -8 : 0 }}>
                {ss.groupedWithPrev && (
                  <div style={{ textAlign: 'center', fontSize: 10, fontWeight: 700, color: 'var(--volt)', letterSpacing: 0.5, padding: '2px 0 4px' }}>
                    ⛓ СУПЕРСЕТ · без отдыха между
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
                  onCycleRpe={(setId) => cycleSetRpe(ex.id, setId)}
                  onToggleDone={(setId) => toggleSetDone(ex.id, setId)}
                  onAddSet={() => addSet(ex.id)}
                  onAttach={() => {
                    const lastSet = ex.sets[ex.sets.length - 1];
                    show('attach', { setId: lastSet?.id, exId: ex.id });
                  }}
                  onTech={() => show('tech', { exercise: ex })}
                />
              </div>
            );
          })}
          {workout.exercises.length === 0 && (
            <div style={{ fontSize: 13, color: 'var(--text-mute)', padding: '8px 2px' }}>
              Пока нет упражнений. Добавьте из базы или разложите текстом ниже.
            </div>
          )}
        </div>

        {/* Add from DB */}
        <Button
          variant="surface"
          full
          style={{ marginTop: 12 }}
          onClick={() => show('db', { mode: 'add', workoutId: workout.id })}
        >
          ＋ Добавить упражнение из базы
        </Button>

        {/* Text parser */}
        <SectionTitle>✨ Разложить текстом</SectionTitle>
        <TextParser clientId={id} onApply={applyParsed} />
      </div>

      {/* Rest timer dock */}
      {rest.active && (
        <div
          style={{
            position: 'fixed',
            left: '50%',
            transform: 'translateX(-50%)',
            bottom: 76,
            width: '100%',
            maxWidth: 420,
            padding: '0 14px',
            zIndex: 40,
          }}
        >
          <Card
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              padding: 12,
              background: 'var(--raised)',
              border: '1px solid var(--volt)',
            }}
          >
            <Ring value={rest.left} max={rest.total} size={56} stroke={6}>
              <span className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                {formatClock(rest.left)}
              </span>
            </Ring>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 13 }}>Отдых</div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>до следующего подхода</div>
            </div>
            <Button variant="surface" onClick={() => addRest(15)} style={{ minHeight: 38, padding: '0 12px' }}>
              +15с
            </Button>
            <Button variant="ghost" onClick={skipRest} style={{ minHeight: 38, padding: '0 12px' }}>
              Пропустить
            </Button>
          </Card>
        </div>
      )}

      {/* Bottom bar */}
      <div
        style={{
          position: 'fixed',
          left: '50%',
          transform: 'translateX(-50%)',
          bottom: 0,
          width: '100%',
          maxWidth: 420,
          display: 'flex',
          gap: 8,
          padding: 14,
          background: 'linear-gradient(to top, var(--bg) 70%, transparent)',
          zIndex: 45,
        }}
      >
        <button
          onClick={() => show('comments', { clientId: id })}
          style={{
            width: 52,
            minHeight: 52,
            borderRadius: 12,
            border: '1px solid var(--line)',
            background: 'var(--surface)',
            fontSize: 20,
            flexShrink: 0,
          }}
        >
          💬
        </button>
        <button
          title="Сохранить как шаблон"
          onClick={async () => {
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
          }}
          style={{
            width: 52,
            minHeight: 52,
            borderRadius: 12,
            border: '1px solid var(--line)',
            background: 'var(--surface)',
            fontSize: 20,
            flexShrink: 0,
          }}
        >
          📋
        </button>
        <Button
          full
          disabled={completing}
          style={{ minHeight: 52, fontSize: 16 }}
          onClick={async () => {
            setCompleting(true);
            try {
              // persist current set state first — the workout store is local-only
              const current = useWorkout.getState().workout;
              if (current) await api.saveWorkout(current);
              const res = await api.completeWorkout(workout.id);
              useWorkout.getState().clear();
              nav(`/clients/${id}`);
              if (res.report) {
                show('report', { report: res.report });
              } else {
                toast('Тренировка сохранена 💪');
              }
            } catch {
              toast('Не удалось завершить — проверьте соединение');
            } finally {
              setCompleting(false);
            }
          }}
        >
          {completing ? 'Сохраняем…' : 'Завершить тренировку'}
        </Button>
      </div>
    </>
  );
}

/* ------------------------------- Session-bar stat ------------------------------- */
function Stat({ icon, label, value, mono }: { icon: string; label: string; value: string; mono?: boolean }) {
  return (
    <div style={{ flex: 1, textAlign: 'center' }}>
      <div className={mono ? 'mono' : 'display'} style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.1 }}>
        {value}
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 3 }}>
        {icon} {label}
      </div>
    </div>
  );
}
function Divider() {
  return <span style={{ width: 1, alignSelf: 'stretch', background: 'var(--line)', margin: '2px 0' }} />;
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
  onCycleRpe,
  onToggleDone,
  onAddSet,
  onAttach,
  onTech,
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
  onCycleRpe: (setId: string) => void;
  onToggleDone: (setId: string) => void;
  onAddSet: () => void;
  onAttach: () => void;
  onTech: () => void;
}) {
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
    <Card style={{ padding: 12, borderLeft: grouped ? '3px solid var(--volt)' : undefined }}>
      {/* header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 10 }}>
        <button onClick={onThumb} style={{ padding: 0, background: 'none', border: 'none', position: 'relative' }}>
          <TechniqueThumb mediaId={ex.mediaId} size={48} />
          {supersetTag && (
            <span style={{ position: 'absolute', top: -6, left: -6, minWidth: 20, height: 20, padding: '0 4px', borderRadius: 7, background: 'var(--volt)', color: 'var(--volt-ink)', fontSize: 11, fontWeight: 800, display: 'grid', placeItems: 'center' }}>
              {supersetTag}
            </span>
          )}
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>{ex.name}</div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 2 }}>
            {ex.muscles.length > 0 ? ex.muscles.map(muscleName).join(' · ') : '—'}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <Pill color={deltaColor} bg="var(--surface-2)">
            {delta?.label ?? '='}
          </Pill>
          {ex.prev && (
            <div style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 4 }}>
              был {ex.prev.weight}×{ex.prev.reps}
            </div>
          )}
        </div>
      </div>

      {/* set rows */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {ex.sets.map((s, i) => {
          const setId = s.id ?? '';
          return (
            <div
              key={setId || i}
              style={{
                display: 'grid',
                gridTemplateColumns: 'auto 1fr 1fr auto auto',
                alignItems: 'center',
                gap: 8,
                padding: '6px 8px',
                borderRadius: 10,
                background: 'var(--surface-2)',
                border: '1px solid var(--line)',
              }}
            >
              <span className="mono" style={{ fontSize: 12, color: 'var(--text-mute)', width: 16 }}>
                {s.setIndex || i + 1}
              </span>
              <Stepper value={s.weight} onStep={(dir) => onStepWeight(setId, dir)} format={(v) => `${v} кг`} width={48} />
              <Stepper value={s.reps} onStep={(dir) => onStepReps(setId, dir)} width={28} />
              <button
                onClick={() => onCycleRpe(setId)}
                style={{
                  minWidth: 34,
                  height: 30,
                  borderRadius: 9,
                  border: '1px solid var(--line)',
                  background: 'var(--surface)',
                  color: rpeColor(s.rpe),
                  fontWeight: 700,
                  fontSize: 13,
                }}
                className="mono"
              >
                {s.rpe ?? '—'}
              </button>
              <button
                onClick={() => onToggleDone(setId)}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 9,
                  border: s.done ? 'none' : '1px solid var(--line)',
                  background: s.done ? 'var(--volt)' : 'var(--surface)',
                  color: s.done ? 'var(--volt-ink)' : 'var(--text-mute)',
                  fontSize: 16,
                  fontWeight: 800,
                }}
              >
                ✓
              </button>
            </div>
          );
        })}
      </div>

      {/* footer */}
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <Button variant="ghost" onClick={onAddSet} style={{ flex: 1, minHeight: 38, fontSize: 13 }}>
          ＋ Подход
        </Button>
        <Button variant="ghost" onClick={onAttach} style={{ flex: 1, minHeight: 38, fontSize: 13 }}>
          ⏺ Видео
        </Button>
        <Button variant="ghost" onClick={onTech} style={{ flex: 1, minHeight: 38, fontSize: 13 }}>
          ▶ Техника
        </Button>
      </div>
      {canLinkPrev && (
        <button
          onClick={onLinkPrev}
          style={{
            width: '100%', marginTop: 8, minHeight: 34, borderRadius: 10,
            border: `1px ${linkedWithPrev ? 'solid' : 'dashed'} ${linkedWithPrev ? 'var(--volt)' : 'var(--line)'}`,
            background: linkedWithPrev ? 'var(--volt-soft)' : 'transparent',
            color: linkedWithPrev ? 'var(--volt)' : 'var(--text-mute)', fontWeight: 700, fontSize: 12,
          }}
        >
          {linkedWithPrev ? '⛓ Разорвать суперсет с предыдущим' : '⛓ В суперсет с предыдущим'}
        </button>
      )}
    </Card>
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

function TextParser({ clientId, onApply }: { clientId: string; onApply: (p: ParsedWorkout) => void }) {
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<ParsedWorkout | null>(null);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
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
    rec.onerror = () => { setListening(false); toast('Микрофон недоступен'); };
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="жим 60 на 8 три подхода"
          style={{
            flex: 1,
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
              fontSize: 18,
              flexShrink: 0,
            }}
          >
            {listening ? '⏺' : '🎙'}
          </button>
        )}
        <Button onClick={parse} disabled={loading || !text.trim()} style={{ flexShrink: 0 }}>
          {loading ? '…' : 'Разложить'}
        </Button>
      </div>

      {parsed && (
        <Card style={{ background: 'var(--volt-soft)', border: '1px solid var(--volt)', padding: 12 }}>
          {parsed.exercises.map((pe, i) => {
            const lookup = pe.matchedExerciseId ? EXERCISES.find((e) => e.id === pe.matchedExerciseId) : null;
            return (
              <div key={i} style={{ marginBottom: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontWeight: 700, fontSize: 13 }}>{lookup?.nameRu ?? pe.exerciseNameRaw}</span>
                  <Pill color={pe.matchedExerciseId ? 'var(--ready)' : 'var(--fatigued)'} bg="var(--surface-2)">
                    {pe.matchedExerciseId ? `${Math.round(pe.confidence * 100)}%` : 'не найдено'}
                  </Pill>
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 2 }}>
                  {pe.sets.map((s) => `${s.weightKg ?? '—'}×${s.reps ?? '—'}`).join(', ')}
                </div>
              </div>
            );
          })}

          {parsed.warnings.length > 0 && (
            <div style={{ fontSize: 11, color: 'var(--fatigued)', marginTop: 4 }}>
              {parsed.warnings.map((w, i) => (
                <div key={i}>⚠ {w}</div>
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
