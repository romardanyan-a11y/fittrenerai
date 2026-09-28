import { repsLabel, rirLabel } from '../../lib/program.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useOverlay } from '../../store/ui.js';
import { useApp, useIsSelf } from '../../store/app.js';
import { useWorkout } from '../../store/workout.js';
import { api } from '../../api/index.js';
import { EXERCISES } from '@fit/shared/data';
import type { GeneratedWorkout, WorkoutExercise, ProgramDraft, ProgramDay, BaselineInput, MuscleSlug } from '@fit/shared';
import { MUSCLE_SLUGS } from '@fit/shared';
import type { ExerciseAlternative } from '../../api/types.js';
import { equipmentRu, muscleRu } from '../../lib/exerciseLabels.js';
import {
  LIFTS, LIFT_RU, periodize, parseStrengthFromText, completeBaselines, mergeBaselines, WEEK_PHASE_RU, MAX_PROGRAM_WEEKS,
  splitsFor, splitFrequency, deloadEvery, SPLIT_RU,
  type Lift, type PartialBaselines, type TrainingLevel, type SplitStyle,
} from '@fit/domain';
import { Sheet, Card, Button, Chip, Segmented, Stepper, Pill, Skeleton } from '../../components/ui.js';
import { Icon, type IconName } from '../../components/Icon.js';
import { PhaseChart } from '../../components/PhaseChart.js';
import { StrengthEditor, type StrengthRow } from '../../components/StrengthEditor.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';
import { errorText } from '../../lib/errors.js';
import { haptics } from '../../platform/telegram.js';

const rnd = () => Math.random().toString(36).slice(2, 8);
const mediaOf = (exId: string) => EXERCISES.find((e) => e.id === exId)?.mediaId ?? null;

type Kind = 'workout' | 'program';
type Intensity = 'light' | 'medium' | 'heavy';
type Phase = 'setup' | 'thinking' | 'program' | 'workout';

const WEEK_PRESETS = [1, 4, 8, 12];
const MINUTE_PRESETS = [30, 45, 60, 75, 90, 120, 150];
const FOCUS_OPTIONS = ['Грудь', 'Спина', 'Ноги', 'Ягодицы', 'Плечи', 'Руки', 'Кор'];
const EQUIPMENT_OPTIONS = ['Штанга', 'Гантели', 'Тренажёры', 'Турник', 'Эспандер', 'Гиря', 'Своё тело'];
/** Подсказка «что тренировать сегодня» (TodayAdvice) → фокус генератора. */
const SPLIT_FOCUS: Record<string, string[]> = { push: ['Грудь', 'Плечи'], pull: ['Спина'], legs: ['Ноги'], core: ['Кор'] };

/**
 * Цели «Сила / Масса / Тонус» здесь больше нет: это миф, мышцы растут в широком
 * диапазоне повторов, если подход близок к отказу, а сила — от тяжёлых подходов.
 * Каждая программа даёт и то и другое (см. packages/domain/src/prescription.ts).
 */
const METHOD_POINTS: { icon: IconName; text: string }[] = [
  { icon: 'calendar', text: 'Недельный объём на мышцу — по норме для уровня' },
  { icon: 'bolt', text: 'База волной: тяжёлый день на силу, объёмный — на рост' },
  { icon: 'target', text: 'Изоляция 10–15 повторов, запас 3 → 2 → 1 повтор, потом разгрузка' },
];

/** Подсказка под схемой: чем она отличается — честно, без «правильной» и «неправильной». */
const SPLIT_HINT: Record<SplitStyle, string> = {
  auto: 'Подберём по числу дней так, чтобы каждая мышца работала дважды в неделю.',
  fullbody: 'Каждая тренировка — на всё тело. Удобно при 2–4 днях: пропуск одного дня почти не сбивает план.',
  upperlower: 'Верх и низ по очереди — каждая мышца дважды в неделю, тренировки короче.',
  ppl: 'Жим, тяга, ноги по очереди. При 6 днях — каждая мышца дважды в неделю, при 3 — раз.',
  bodypart: 'Классика бодибилдинга: день на группу мышц. Мышца работает раз в неделю, но большим объёмом — при равном объёме растёт почти так же.',
};

export function weeksWord(n: number): string {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'неделя';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'недели';
  return 'недель';
}
const levelOf = (l: string | null | undefined): TrainingLevel => (l === 'beginner' || l === 'advanced' ? l : 'intermediate');
const fmtKg = (kg: number) => String(kg).replace('.', ',');

/**
 * ИИ-генератор v2: одна шторка на тренировку сегодня и программу на любой срок.
 *
 * Что изменилось по сути: веса теперь опираются на силовые клиента (1ПМ в пяти
 * базовых движениях). Они видны прямо здесь, с источником каждой цифры, и
 * тренер правит их до генерации; «жмёт 200 кг» из пожеланий распознаётся на
 * лету и сразу попадает в поле. Программа — любой срок от 1 до 16 недель
 * с периодизацией, форма которой видна ещё до нажатия «Составить».
 */
export function AiGeneratorSheet() {
  const { ctx, close, show } = useOverlay();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const isSelf = useIsSelf();
  const clientId = typeof ctx.clientId === 'string' ? ctx.clientId : '';
  // занимающийся сам составляет себе: «ИИ-тренер для <своё имя>» читалось как
  // тренерский инструмент, открытый по ошибке
  const sheetTitle = isSelf ? 'Составить с ИИ' : 'ИИ-тренер';

  // Прошлые параметры подставляются, когда придут данные с сервера (на холодном
  // Render — до минуты). Если тренер уже начал заполнять — его ввод не трогаем.
  const touched = useRef(false);
  const touch = <A,>(fn: (a: A) => void) => (a: A) => { touched.current = true; fn(a); };
  const [kind, setKind] = useState<Kind>(ctx.mode === 'program' ? 'program' : 'workout');
  const [weeks, setWeeksRaw] = useState(8);
  const [customWeeks, setCustomWeeksRaw] = useState(false);
  const [days, setDaysRaw] = useState(3);
  const [split, setSplitRaw] = useState<SplitStyle>('auto');
  const [minutes, setMinutesRaw] = useState(60);
  const [intensity, setIntensity] = useState<Intensity>('medium');
  const [focus, setFocus] = useState<string[]>(SPLIT_FOCUS[String(ctx.focusSplit ?? '')] ?? []);
  const [equipment, setEquipmentRaw] = useState<string[]>([]);
  const [note, setNoteRaw] = useState('');
  const setWeeks = touch(setWeeksRaw);
  const setCustomWeeks = touch(setCustomWeeksRaw);
  const setDays = touch(setDaysRaw);
  const setSplit = touch(setSplitRaw);
  // схема, невозможная при новом числе дней, возвращается к «Авто»
  const splitOptions = splitsFor(days);
  const effSplit: SplitStyle = splitOptions.includes(split) ? split : 'auto';
  const setMinutes = touch(setMinutesRaw);
  const setEquipment = touch(setEquipmentRaw);
  const setNote = touch(setNoteRaw);
  const [edited, setEdited] = useState<Partial<Record<Lift, number>>>({});
  const [moreOpen, setMoreOpen] = useState(false);

  const [phase, setPhase] = useState<Phase>('setup');
  const [draft, setDraft] = useState<ProgramDraft | null>(null);
  const [workout, setWorkoutResult] = useState<GeneratedWorkout | null>(null);
  const [busy, setBusy] = useState(false);

  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId), enabled: !!clientId });
  const { data: info } = useQuery({ queryKey: ['strength', clientId], queryFn: () => api.getStrength(clientId), enabled: !!clientId });
  const { data: current } = useQuery({ queryKey: ['program', clientId], queryFn: () => api.getProgram(clientId), enabled: !!clientId });

  // Прошлый запуск мастера — открываемся с теми же параметрами. Описание НЕ
  // подставляем: в нём цифры силовых, и старое «жмёт 100» перебило бы свежую
  // цифру, которую тренер с тех пор поправил в «Прогрессе».
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !info) return;
    prefilled.current = true;
    if (touched.current) return;
    const last = info.lastRequest as Partial<{ weeks: number; daysPerWeek: number; minutesPerSession: number; equipment: string[]; split: SplitStyle }> | null | undefined;
    if (!last) return;
    if (typeof last.weeks === 'number' && last.weeks >= 1 && last.weeks <= MAX_PROGRAM_WEEKS) {
      setWeeksRaw(last.weeks);
      setCustomWeeksRaw(!WEEK_PRESETS.includes(last.weeks));
    }
    if (typeof last.daysPerWeek === 'number') setDaysRaw(Math.max(1, Math.min(6, last.daysPerWeek)));
    if (typeof last.split === 'string') setSplitRaw(last.split);
    if (typeof last.minutesPerSession === 'number' && MINUTE_PRESETS.includes(last.minutesPerSession)) setMinutesRaw(last.minutesPerSession);
    if (Array.isArray(last.equipment)) setEquipmentRaw(last.equipment.filter((e) => EQUIPMENT_OPTIONS.includes(e)));
  }, [info]);

  /* ---- силовые: та же сборка, что на сервере, чтобы тренер видел ровно то, от чего посчитают ---- */
  const found = useMemo(() => parseStrengthFromText(note), [note]);
  // Цифра в описании изменилась — значит, тренер только что её написал: она
  // главнее того, что он вписывал в поле раньше (иначе чип «учту» врал бы).
  const lastFound = useRef<Partial<Record<Lift, number>>>({});
  useEffect(() => {
    const changed = found.filter((f) => lastFound.current[f.lift] !== f.kg).map((f) => f.lift);
    lastFound.current = Object.fromEntries(found.map((f) => [f.lift, f.kg]));
    if (changed.length) setEdited((p) => { const n = { ...p }; for (const l of changed) delete n[l]; return n; });
  }, [found]);
  const rows = useMemo<Record<Lift, StrengthRow> | null>(() => {
    if (!info) return null;
    const known: PartialBaselines = {};
    for (const l of LIFTS) {
      const b = info.baselines[l];
      if (b && b.source !== 'derived' && b.source !== 'estimate') known[l] = { kg: b.kg, source: b.source };
    }
    const fromNote: PartialBaselines = {};
    for (const f of found) fromNote[f.lift] = { kg: f.kg, source: 'note' };
    const fromCoach: PartialBaselines = {};
    for (const l of LIFTS) if (edited[l] != null) fromCoach[l] = { kg: edited[l]!, source: 'coach' };
    return completeBaselines(mergeBaselines(known, fromNote, fromCoach), { bodyWeightKg: info.bodyWeightKg, sex: info.sex, level: info.level });
  }, [info, found, edited]);
  const hasEstimates = rows ? LIFTS.some((l) => rows[l].source === 'estimate') : false;

  const level = levelOf(client?.experienceLevel);
  const specs = useMemo(() => periodize(weeks, level), [weeks, level]);
  const deloads = specs.filter((s) => s.phase === 'deload').length;

  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  /* ---------------------------------- генерация ---------------------------------- */
  async function generate() {
    if (!clientId) return;
    setPhase('thinking');
    const baselines: BaselineInput = {};
    for (const l of LIFTS) if (edited[l] != null) baselines[l] = edited[l];
    try {
      if (kind === 'program') {
        const d = await api.draftProgram(clientId, {
          weeks, daysPerWeek: days, minutesPerSession: minutes, focus, baselines, split: effSplit,
          ...(note.trim() ? { note: note.trim() } : {}), equipment,
        });
        setDraft(d);
        setPhase('program');
      } else {
        const r = await api.generateWorkout({
          clientId, mode: 'single', focus, durationMinutes: Math.max(30, minutes), daysPerWeek: 3, intensity, baselines,
          ...(note.trim() ? { note: note.trim() } : {}),
        });
        if ('days' in r) throw new Error('unexpected plan');
        setWorkoutResult(r);
        setPhase('workout');
      }
      haptics.success();
      void qc.invalidateQueries({ queryKey: ['strength', clientId] });
    } catch (e) {
      toast(errorText(e, isSelf ? 'Не удалось составить — попробуй ещё раз' : 'Не удалось составить — попробуйте ещё раз'));
      setPhase('setup');
    }
  }

  async function saveProgram() {
    if (!draft || busy) return;
    setBusy(true);
    try {
      await api.saveProgram(clientId, draft);
      // новая программа встаёт в прежнее расписание — записи тоже поменялись
      await Promise.all([qc.invalidateQueries({ queryKey: ['program', clientId] }), qc.invalidateQueries({ queryKey: ['schedule'] })]);
      toast(`Программа на ${draft.weeks.length} ${weeksWord(draft.weeks.length)} сохранена ✓`);
      show('program', { clientId });
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить программу'));
    } finally {
      setBusy(false);
    }
  }

  async function startWorkout(keep: GeneratedWorkout['exercises'], sets: Record<string, number>) {
    if (!workout || busy) return;
    setBusy(true);
    try {
      const w = await api.startWorkout(clientId);
      const exercises: WorkoutExercise[] = keep.map((e, i) => {
        const n = sets[e.exerciseId] ?? e.sets.length;
        const s0 = e.sets[0];
        return {
          id: `we_${rnd()}`, exerciseId: e.exerciseId, name: e.name, muscles: e.muscles,
          mediaId: mediaOf(e.exerciseId), orderIndex: i + 1, prev: null,
          sets: Array.from({ length: n }, (_, si) => ({
            id: `set_${rnd()}`, setIndex: si + 1,
            weight: s0?.recommendedWeightKg ?? 0, reps: s0?.targetRepsMax ?? 8, rpe: null, done: false,
          })),
        };
      });
      useWorkout.getState().setWorkout({ ...w, exercises });
      toast('Тренировка создана 💪');
      close();
      nav(`/clients/${clientId}/workout`);
    } catch (e) {
      toast(errorText(e, 'Не удалось начать тренировку'));
    } finally {
      setBusy(false);
    }
  }

  /* ----------------------------------- экраны ----------------------------------- */
  if (phase === 'thinking') {
    return (
      <Sheet open onClose={close} title={sheetTitle}>
        <Thinking kind={kind} weeks={weeks} />
      </Sheet>
    );
  }

  if (phase === 'program' && draft) {
    return (
      <Sheet open onClose={close} title="Программа готова">
        <ProgramPreview draft={draft} />
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', margin: '10px 2px 0', lineHeight: 1.45 }}>
          Любое упражнение можно будет заменить после сохранения — кнопкой ↻ рядом с ним.
        </div>
        {current && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 'var(--t-sm)', color: 'var(--text-dim)', margin: '14px 2px 0', lineHeight: 1.45 }}>
            <Icon name="warning" size={15} style={{ color: 'var(--partial)', flexShrink: 0, marginTop: 1 }} />
            <span>Заменит текущую программу «{current.title}».</span>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <Button variant="surface" onClick={() => setPhase('setup')} disabled={busy} style={{ flexShrink: 0 }}>
            <Icon name="edit" size={15} />
            Изменить
          </Button>
          <Button full onClick={saveProgram} disabled={busy}>
            {busy ? '…' : (<><Icon name="check" size={16} strokeWidth={2.4} />{isSelf ? 'Сохранить программу' : 'Сохранить клиенту'}</>)}
          </Button>
        </div>
        <button
          onClick={generate}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', minHeight: 44, marginTop: 6, background: 'transparent', border: 0, color: 'var(--text-dim)', fontSize: 'var(--t-sm)', fontWeight: 700 }}
        >
          <Icon name="refresh" size={14} />
          Другой вариант
        </button>
      </Sheet>
    );
  }

  if (phase === 'workout' && workout) {
    return (
      <Sheet open onClose={close} title="Тренировка готова">
        <WorkoutPreview clientId={clientId} workout={workout} busy={busy} onRegenerate={generate} onBack={() => setPhase('setup')} onStart={startWorkout} />
      </Sheet>
    );
  }

  /* ----------------------------------- настройка ----------------------------------- */
  return (
    <Sheet open onClose={close} title={sheetTitle}>
      <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {client && !isSelf && (
          <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: -6 }}>
            для <b style={{ color: 'var(--text)' }}>{client.fullName}</b>
          </div>
        )}

        {/* что составить */}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 8 }}>
          <KindCard active={kind === 'workout'} icon="bolt" title="Тренировка" hint="на сегодня" onClick={() => setKind('workout')} />
          <KindCard active={kind === 'program'} icon="calendar" title="Программа" hint="на любой срок" onClick={() => setKind('program')} />
        </div>

        {kind === 'program' && (
          <Field label="Срок">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {WEEK_PRESETS.map((w) => (
                <Chip key={w} label={`${w} нед`} active={!customWeeks && weeks === w} onClick={() => { setCustomWeeks(false); setWeeks(w); }} />
              ))}
              <Chip label="Своё" active={customWeeks} onClick={() => setCustomWeeks(true)} />
            </div>
            {customWeeks && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, padding: '6px 6px 6px 12px', borderRadius: 12, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
                <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', fontWeight: 700 }}>Недель (до {MAX_PROGRAM_WEEKS})</span>
                <Stepper value={weeks} width={44} onStep={(d) => setWeeks((v) => Math.max(1, Math.min(MAX_PROGRAM_WEEKS, v + d)))} />
              </div>
            )}
            <Card style={{ marginTop: 10, padding: '12px 12px 10px' }}>
              <PhaseChart weeks={specs.map((s) => ({ week: s.week, phase: s.phase }))} height={52} />
              <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.45 }}>
                {weeks} {weeksWord(weeks)} · {weeks * days} тренировок
                {deloads > 0 ? ` · ${deloads} ${deloads === 1 ? 'разгрузка' : 'разгрузки'} (каждая ${deloadEvery(level)}-я неделя — по уровню)` : ' · без разгрузки — короткий блок'}
              </div>
            </Card>
          </Field>
        )}

        {kind === 'program' && (
          <Field label="Тренировок в неделю">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0,1fr))', gap: 6 }}>
              {[1, 2, 3, 4, 5, 6].map((d) => (
                <NumToggle key={d} value={d} active={days === d} onClick={() => setDays(d)} />
              ))}
            </div>
          </Field>
        )}

        {kind === 'program' && splitOptions.length > 1 && (
          <Field label="Схема">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {splitOptions.map((sp) => (
                <Chip key={sp} label={sp === 'auto' ? 'Авто · советую' : SPLIT_RU[sp]} active={effSplit === sp} onClick={() => setSplit(sp)} />
              ))}
            </div>
            <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.45 }}>
              {SPLIT_HINT[effSplit]}
              {effSplit !== 'auto' && splitFrequency(effSplit, days) === 1 ? ' Каждая мышца — раз в неделю.' : ''}
            </div>
          </Field>
        )}

        <Field label="Длительность">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {MINUTE_PRESETS.map((m) => (
              <Chip key={m} label={`${m} мин`} active={minutes === m} onClick={() => setMinutes(m)} />
            ))}
          </div>
        </Field>

        {kind === 'program' && (
          <Card style={{ padding: '12px 14px' }}>
            <div style={{ fontWeight: 800, fontSize: 'var(--t-sm)', marginBottom: 8 }}>Как составим</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              {METHOD_POINTS.map((m) => (
                <div key={m.text} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 'var(--t-xs)', color: 'var(--text-dim)', lineHeight: 1.45 }}>
                  <Icon name={m.icon} size={14} style={{ color: 'var(--volt-text)', flexShrink: 0, marginTop: 1 }} />
                  <span>{m.text}</span>
                </div>
              ))}
            </div>
            <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.45 }}>
              Отдельных программ «на массу» и «на силу» нет — хорошая программа даёт и то и другое. Похудение решает питание, а не повторы.
            </div>
          </Card>
        )}

        {kind === 'workout' && (
          <Field label="Интенсивность" hint="по самочувствию: в тяжёлый день база 4–6 повторов, в лёгкий — дальше от отказа">
            <Segmented<Intensity>
              value={intensity}
              onChange={setIntensity}
              options={[{ value: 'light', label: 'Лёгкая' }, { value: 'medium', label: 'Средняя' }, { value: 'heavy', label: 'Тяжёлая' }]}
            />
          </Field>
        )}

        <Field label={kind === 'program' ? 'Акцент · необязательно' : 'Фокус · пусто — по восстановлению'}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {FOCUS_OPTIONS.map((f) => (
              <Chip key={f} label={f} active={focus.includes(f)} onClick={() => setFocus((p) => toggle(p, f))} />
            ))}
          </div>
        </Field>

        <Field label={isSelf ? 'Мои силовые · 1ПМ' : 'Силовые клиента · 1ПМ'} hint="максимум на раз — от него считаются все веса">
          <Card style={{ padding: '2px 12px' }}>
            {rows ? (
              <StrengthEditor
                rows={rows}
                history={info?.history as Partial<Record<Lift, number>> | undefined}
                onEdit={(l, kg) => setEdited((p) => ({ ...p, [l]: kg ?? undefined }))}
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '12px 0' }}>
                {LIFTS.map((l) => <Skeleton key={l} height={22} />)}
              </div>
            )}
          </Card>
          {hasEstimates && (
            <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.45 }}>
              {isSelf
                ? '≈ — оценка по анкете. Впиши реальные цифры или напиши в пожеланиях «жму 100 на 5» — пересчитаю в 1ПМ.'
                : '≈ — оценка по анкете. Впишите реальные цифры или напишите в пожеланиях «жмёт 100 на 5» — пересчитаю в 1ПМ.'}
            </div>
          )}
        </Field>

        <Field label={isSelf ? 'Пожелания и ограничения' : 'Пожелания и описание клиента'}>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={isSelf ? 'Например: жму 80 кг, болит левое колено, хочу больше ягодиц…' : 'Например: жмёт 200 кг, болит левое колено, хочет больше ягодиц…'}
            rows={3}
            maxLength={1000}
            style={{
              width: '100%', resize: 'vertical', padding: '11px 12px', borderRadius: 12,
              background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text)',
              fontSize: 16, fontFamily: 'inherit', boxSizing: 'border-box', lineHeight: 1.45,
            }}
          />
          {found.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              {found.map((f) => (
                <span
                  key={f.lift}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 9px', borderRadius: 8,
                    background: 'var(--volt-soft)', color: 'var(--volt-text)', fontSize: 'var(--t-xs)', fontWeight: 700,
                    animation: 'pop-in .28s var(--ease-spring) both',
                  }}
                >
                  <Icon name="check" size={12} strokeWidth={2.6} />
                  {LIFT_RU[f.lift]} {fmtKg(f.kg)} кг — {edited[f.lift] != null ? (isSelf ? 'но в поле твоя цифра' : 'но в поле ваша цифра') : 'учту'}
                </span>
              ))}
            </div>
          )}
        </Field>

        {kind === 'program' && (
          <div>
            <button
              onClick={() => setMoreOpen((v) => !v)}
              aria-expanded={moreOpen}
              style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 44, padding: 0, background: 'transparent', border: 0, color: 'var(--text-dim)', fontSize: 'var(--t-sm)', fontWeight: 700 }}
            >
              <span style={{ display: 'grid', transform: moreOpen ? 'rotate(90deg)' : 'none', transition: 'transform .2s var(--ease-spring)' }}>
                <Icon name="chevron" size={14} strokeWidth={2.4} />
              </span>
              Оборудование{equipment.length ? ` · ${equipment.length}` : ''}
            </button>
            {moreOpen && (
              <div style={{ animation: 'fade-in .2s ease both' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {EQUIPMENT_OPTIONS.map((e) => (
                    <Chip key={e} label={e} active={equipment.includes(e)} onClick={() => setEquipment((p) => toggle(p, e))} />
                  ))}
                </div>
                <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 8 }}>
                  Ничего не выбрано — по месту тренировок из {isSelf ? 'анкеты' : 'карточки'} ({client?.environment === 'home' ? 'дом' : 'зал'}).
                </div>
              </div>
            )}
          </div>
        )}

        <div>
          <Button full onClick={generate} disabled={!clientId} style={{ minHeight: 52, fontSize: 15 }} className="btn-volt">
            <Icon name="sparkles" size={17} />
            {kind === 'program' ? `Составить на ${weeks} ${weeksWord(weeks)}` : 'Составить тренировку'}
          </Button>
          <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', textAlign: 'center', marginTop: 8, lineHeight: 1.45 }}>
            ИИ подбирает упражнения, веса считает приложение от 1ПМ.{isSelf ? ' Всё можно поправить после.' : ' Решение — за тренером.'}
          </div>
        </div>
      </div>
    </Sheet>
  );
}

/* ================================ кусочки настройки ================================ */

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-dim)', marginBottom: hint ? 2 : 8 }}>{label}</div>
      {hint && <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginBottom: 8 }}>{hint}</div>}
      {children}
    </div>
  );
}

function KindCard({ active, icon, title, hint, onClick }: { active: boolean; icon: IconName; title: string; hint: string; onClick: () => void }) {
  return (
    <button
      onClick={() => { if (!active) haptics.selection(); onClick(); }}
      aria-pressed={active}
      aria-label={`${title} ${hint}`}
      style={{
        position: 'relative', overflow: 'hidden', textAlign: 'left', minHeight: 84, padding: 12, borderRadius: 16,
        border: active ? '1.5px solid var(--volt)' : '1px solid var(--line)',
        background: active ? 'var(--volt-soft)' : 'var(--surface)',
        color: 'var(--text)', transition: 'background .22s ease, border-color .22s ease, transform .1s ease',
      }}
    >
      <span
        style={{
          display: 'grid', placeItems: 'center', width: 34, height: 34, borderRadius: 10, marginBottom: 8,
          background: active ? 'var(--volt)' : 'var(--surface-2)', color: active ? 'var(--volt-ink)' : 'var(--text-dim)',
          transition: 'background .22s ease, color .22s ease',
        }}
      >
        <Icon name={icon} size={18} strokeWidth={2.2} />
      </span>
      <div style={{ fontWeight: 800, fontSize: 'var(--t-md)' }}>{title}</div>
      <div style={{ fontSize: 'var(--t-xs)', color: active ? 'var(--volt-text)' : 'var(--text-mute)', fontWeight: 700, marginTop: 1 }}>{hint}</div>
    </button>
  );
}

function NumToggle({ value, active, onClick }: { value: number; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={() => { if (!active) haptics.selection(); onClick(); }}
      aria-pressed={active}
      aria-label={`${value} в неделю`}
      className="mono"
      style={{
        minWidth: 0, minHeight: 44, borderRadius: 12, fontSize: 16, fontWeight: 800,
        border: active ? '1.5px solid transparent' : '1px solid var(--line)',
        background: active ? 'var(--volt)' : 'var(--surface)', color: active ? 'var(--volt-ink)' : 'var(--text-dim)',
        transition: 'background .22s ease, color .22s ease',
      }}
    >
      {value}
    </button>
  );
}

/* ===================================== «думаю» ===================================== */

function Thinking({ kind, weeks }: { kind: Kind; weeks: number }) {
  const steps = kind === 'program'
    ? ['Считаю рабочие веса от 1ПМ', 'Подбираю упражнения под цель и оборудование', `Раскладываю ${weeks} ${weeksWord(weeks)}: вход → набор → интенсив → разгрузка`, 'Проверяю ограничения и травмы']
    : ['Смотрю восстановление мышц', 'Подбираю упражнения', 'Считаю веса от 1ПМ'];
  const [done, setDone] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setDone((d) => Math.min(steps.length - 1, d + 1)), 900);
    return () => clearInterval(t);
  }, [steps.length]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '26px 4px 12px' }}>
      <div className="ai-orb" aria-hidden />
      <div className="display" style={{ fontWeight: 800, fontSize: 17, marginTop: 18 }}>
        {kind === 'program' ? 'Составляю программу…' : 'Составляю тренировку…'}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 18, alignSelf: 'stretch' }}>
        {steps.map((s, i) => {
          const state = i < done ? 'done' : i === done ? 'now' : 'next';
          return (
            <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 10, opacity: state === 'next' ? 0.45 : 1, transition: 'opacity .3s ease' }}>
              <span
                style={{
                  width: 22, height: 22, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: state === 'done' ? 'var(--volt)' : 'var(--surface-2)', color: 'var(--volt-ink)',
                  border: state === 'now' ? '2px solid var(--volt)' : '1px solid var(--line)',
                  animation: state === 'done' ? 'check-pop .3s var(--ease-spring) both' : undefined,
                }}
              >
                {state === 'done' && <Icon name="check" size={12} strokeWidth={3} />}
              </span>
              <span style={{ fontSize: 'var(--t-sm)', fontWeight: state === 'now' ? 700 : 500, color: state === 'next' ? 'var(--text-mute)' : 'var(--text)' }}>{s}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ================================ превью программы ================================ */

function ProgramPreview({ draft }: { draft: ProgramDraft }) {
  const [week, setWeek] = useState(1);
  const cur = draft.weeks.find((w) => w.week === week) ?? draft.weeks[0]!;
  const meta = draft.meta;
  const baselines = meta.baselines as Record<string, { kg: number; source: string }> | undefined;
  return (
    <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="display" style={{ fontSize: 20, fontWeight: 800, minWidth: 0 }}>{draft.title}</div>
          <Pill bg={meta.source === 'ai' ? 'var(--volt-soft)' : 'var(--surface-2)'} color={meta.source === 'ai' ? 'var(--volt-text)' : 'var(--text-mute)'}>
            {meta.source === 'ai' ? 'ИИ' : 'по правилам'}
          </Pill>
        </div>
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 3 }}>
          {meta.weeks} {weeksWord(meta.weeks)} · {meta.daysPerWeek}×/нед{meta.minutesPerSession ? ` · ${meta.minutesPerSession} мин` : ''}
        </div>
        {meta.explanation && <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', marginTop: 8, lineHeight: 1.5 }}>{meta.explanation}</div>}
      </div>

      {baselines && (
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', margin: '0 -2px', padding: '0 2px 2px', scrollbarWidth: 'none' }}>
          {LIFTS.filter((l) => baselines[l]).map((l) => (
            <span
              key={l}
              style={{
                flexShrink: 0, padding: '6px 9px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--line)',
                fontSize: 'var(--t-xs)', color: 'var(--text-mute)',
              }}
            >
              {LIFT_RU[l]} <b className="mono" style={{ color: baselines[l]!.source === 'derived' || baselines[l]!.source === 'estimate' ? 'var(--text-dim)' : 'var(--volt-text)' }}>{fmtKg(baselines[l]!.kg)}</b>
            </span>
          ))}
        </div>
      )}

      <Card style={{ padding: '12px 12px 10px' }}>
        <PhaseChart weeks={draft.weeks.map((w) => ({ week: w.week, phase: w.phase }))} selected={week} onSelect={setWeek} height={46} />
        <div style={{ fontSize: 'var(--t-sm)', fontWeight: 700, marginTop: 6 }}>
          {cur.label}
          {cur.phase && <span style={{ color: 'var(--text-mute)', fontWeight: 500 }}> · {phaseHint(cur.phase)}</span>}
        </div>
      </Card>

      <div key={week} className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {cur.days.map((d, i) => <DayPreview key={i} day={d} index={i} />)}
      </div>

      {meta.warnings && meta.warnings.length > 0 && (
        <Card accent="var(--partial)">
          {meta.warnings.map((w, i) => <div key={i} style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', lineHeight: 1.45 }}>• {w}</div>)}
        </Card>
      )}
    </div>
  );
}

function phaseHint(p: string): string {
  if (p === 'intro') return 'вкатываемся, запас 3 повтора';
  if (p === 'build') return 'рабочая, запас 2 повтора';
  if (p === 'peak') return 'тяжёлая, запас 1–2 повтора';
  if (p === 'deload') return 'объём −40 %, восстановление';
  return WEEK_PHASE_RU[p as keyof typeof WEEK_PHASE_RU] ?? '';
}

export function DayPreview({ day, index }: { day: ProgramDay; index: number }) {
  return (
    <Card style={{ padding: 12 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
        <span className="mono" style={{ fontSize: 'var(--t-xs)', fontWeight: 800, color: 'var(--volt-text)' }}>Д{index + 1}</span>
        <span style={{ fontWeight: 800, fontSize: 'var(--t-md)', minWidth: 0, flex: 1 }}>{day.title}</span>
        <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', flexShrink: 0 }}>{day.exercises.length} упр.</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {day.exercises.map((ex, i) => (
          <div key={`${ex.exerciseId}_${i}`} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <TechniqueThumb mediaId={ex.mediaId} size={40} radius={10} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {ex.role === 'main' && <span aria-label="основное" style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--volt)', flexShrink: 0 }} />}
                <span style={{ fontSize: 'var(--t-sm)', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ex.name}</span>
              </div>
              {ex.note && <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ex.note}</div>}
            </div>
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div className="mono" style={{ fontSize: 'var(--t-sm)', fontWeight: 800 }}>
                {ex.sets}×{repsLabel(ex)}
                {ex.weightKg != null && <span style={{ color: 'var(--volt-text)' }}> · {fmtKg(ex.weightKg)}</span>}
              </div>
              {ex.targetRpe != null && <div style={{ fontSize: 10.5, color: 'var(--text-mute)' }}>{rirLabel(ex.targetRpe)}</div>}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

/* ================================ превью тренировки ================================ */

function WorkoutPreview({ clientId, workout: generated, busy, onRegenerate, onBack, onStart }: {
  clientId: string;
  workout: GeneratedWorkout;
  busy: boolean;
  onRegenerate: () => void;
  onBack: () => void;
  onStart: (keep: GeneratedWorkout['exercises'], sets: Record<string, number>) => void;
}) {
  // Упражнения можно заменить до старта (нет тренажёра, не нравится, болит) —
  // поэтому держим свою копию, а не показываем ответ ИИ как есть
  const [workout, setWorkout] = useState(generated);
  useEffect(() => { setWorkout(generated); }, [generated]);
  const [swapping, setSwapping] = useState<GeneratedWorkout['exercises'][number] | null>(null);
  const [sets, setSets] = useState<Record<string, number>>(() => Object.fromEntries(generated.exercises.map((e) => [e.exerciseId, e.sets.length])));
  const [dropped, setDropped] = useState<Set<string>>(new Set());
  const keep = workout.exercises.filter((e) => !dropped.has(e.exerciseId));
  return (
    <div>
      <div className="display" style={{ fontSize: 20, fontWeight: 800 }}>{workout.title}</div>
      <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 3 }}>
        {workout.goal} · ~{workout.estimatedDurationMinutes} мин · {keep.length} упр.
      </div>
      {workout.coachNotes && <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', marginTop: 8, lineHeight: 1.5 }}>{workout.coachNotes}</div>}

      <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
        {keep.map((ex) => {
          const s0 = ex.sets[0];
          const reps = s0?.targetRepsMin != null && s0.targetRepsMax != null && s0.targetRepsMin !== s0.targetRepsMax
            ? `${s0.targetRepsMin}–${s0.targetRepsMax}` : `${s0?.targetRepsMax ?? s0?.targetRepsMin ?? '—'}`;
          return (
            <Card key={ex.exerciseId} style={{ padding: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <TechniqueThumb mediaId={mediaOf(ex.exerciseId)} size={44} radius={11} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 'var(--t-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ex.name}</div>
                  <div className="mono" style={{ fontSize: 'var(--t-xs)', color: 'var(--text-dim)', marginTop: 2 }}>
                    × {reps}{s0?.recommendedWeightKg != null ? <b style={{ color: 'var(--volt-text)' }}> · {fmtKg(s0.recommendedWeightKg)} кг</b> : ''}
                    {s0?.targetRpe != null ? ` · RPE ${s0.targetRpe}` : ''}
                  </div>
                </div>
                <button
                  onClick={() => setDropped((p) => new Set(p).add(ex.exerciseId))}
                  aria-label={`Убрать «${ex.name}»`}
                  style={{ width: 32, height: 44, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'transparent', border: 0, color: 'var(--text-mute)' }}
                >
                  <Icon name="close" size={15} strokeWidth={2.2} />
                </button>
              </div>
              {/* подходы и замена — второй строкой: в одной с названием на 375px
                  название сжималось до «Тяга …» */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, paddingLeft: 54 }}>
                <Stepper value={sets[ex.exerciseId] ?? ex.sets.length} width={24} compact format={(v) => `${v}×`}
                  onStep={(d) => setSets((p) => ({ ...p, [ex.exerciseId]: Math.max(1, Math.min(8, (p[ex.exerciseId] ?? ex.sets.length) + d)) }))} />
                <span style={{ flex: 1 }} />
                <button
                  onClick={() => setSwapping(ex)}
                  aria-label={`Заменить «${ex.name}»`}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 6, minHeight: 34, padding: '0 12px', borderRadius: 10,
                    border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-dim)',
                    fontSize: 'var(--t-sm)', fontWeight: 700,
                  }}
                >
                  <Icon name="refresh" size={14} />
                  Заменить
                </button>
              </div>
              {ex.fatiguedNote && (
                <div style={{ marginTop: 6 }}><Pill bg="var(--fatigued)" color="#fff">{ex.fatiguedNote}</Pill></div>
              )}
            </Card>
          );
        })}
        {keep.length === 0 && <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', textAlign: 'center', padding: 12 }}>Все упражнения убраны.</div>}
      </div>

      {workout.warnings.length > 0 && (
        <Card accent="var(--fatigued)" style={{ marginTop: 12 }}>
          {workout.warnings.map((w, i) => <div key={i} style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)' }}>• {w}</div>)}
        </Card>
      )}

      <WorkoutSwapSheet
        clientId={clientId}
        target={swapping}
        exclude={workout.exercises.map((e) => e.exerciseId)}
        onClose={() => setSwapping(null)}
        onPick={(alt) => {
          const from = swapping;
          if (!from) return;
          setWorkout((w) => ({
            ...w,
            exercises: w.exercises.map((e) => (e.exerciseId !== from.exerciseId ? e : {
              ...e, exerciseId: alt.exerciseId, name: alt.name, fatiguedNote: null,
              muscles: alt.primaryMuscles.filter((m): m is MuscleSlug => (MUSCLE_SLUGS as readonly string[]).includes(m)),
              sets: e.sets.map((s) => ({ ...s, recommendedWeightKg: alt.weightKg })),
            })),
          }));
          setSets((p) => {
            const { [from.exerciseId]: n, ...rest } = p;
            return { ...rest, [alt.exerciseId]: n ?? from.sets.length };
          });
          setSwapping(null);
        }}
      />

      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <Button variant="surface" onClick={onBack} disabled={busy} style={{ flexShrink: 0 }}>
          <Icon name="edit" size={15} />
          Изменить
        </Button>
        <Button full onClick={() => onStart(keep, sets)} disabled={busy || keep.length === 0}>
          {busy ? '…' : (<><Icon name="play" size={15} strokeWidth={2.4} />Начать тренировку</>)}
        </Button>
      </div>
      <button
        onClick={onRegenerate}
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', minHeight: 44, marginTop: 6, background: 'transparent', border: 0, color: 'var(--text-dim)', fontSize: 'var(--t-sm)', fontWeight: 700 }}
      >
        <Icon name="refresh" size={14} />
        Другой вариант
      </button>
    </div>
  );
}

/**
 * Чем заменить упражнение в тренировке ИИ до старта: те же мышцы, сперва то же
 * движение, вес — в пропорции к предложенному. Шторка поверх шторки генератора.
 */
function WorkoutSwapSheet({ clientId, target, exclude, onClose, onPick }: {
  clientId: string;
  target: GeneratedWorkout['exercises'][number] | null;
  exclude: string[];
  onClose: () => void;
  onPick: (alt: ExerciseAlternative) => void;
}) {
  const last = useRef(target);
  if (target) last.current = target;
  const shown = target ?? last.current;
  const s0 = target?.sets[0];
  const { data, isLoading, isError } = useQuery({
    queryKey: ['workout-alts', clientId, target?.exerciseId],
    queryFn: () => api.getWorkoutAlternatives(clientId, target!.exerciseId, {
      exclude, reps: s0?.targetRepsMax ?? s0?.targetRepsMin ?? 10, weightKg: s0?.recommendedWeightKg ?? null,
    }),
    enabled: Boolean(target),
    staleTime: 0,
    gcTime: 0,
  });
  return createPortal(
    <Sheet local open={Boolean(target)} onClose={onClose} title={shown ? `Заменить «${shown.name}»` : undefined}>
      <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', lineHeight: 1.45, margin: '-6px 0 10px' }}>
        Те же мышцы, сначала то же движение. Подходы и повторы останутся.
      </div>
      {isLoading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={60} radius={14} />)}
        </div>
      )}
      {isError && <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', padding: '12px 2px' }}>Не удалось загрузить варианты — проверьте соединение.</div>}
      {data && data.list.length === 0 && (
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', padding: '12px 2px' }}>Нечем заменить: нет упражнений на те же мышцы с доступным оборудованием.</div>
      )}
      <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {data?.list.map((a) => (
          <button
            key={a.exerciseId}
            onClick={() => onPick(a)}
            style={{
              display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left', padding: 10,
              borderRadius: 14, border: '1px solid', borderColor: a.sameLift ? 'var(--volt)' : 'var(--line)',
              background: a.sameLift ? 'var(--volt-soft)' : 'var(--surface-2)', color: 'var(--text)',
            }}
          >
            <TechniqueThumb mediaId={a.mediaId} size={48} radius={11} animate={false} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</div>
              <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {a.sameLift ? 'то же движение · ' : ''}{muscleRu(a.primaryMuscles[0])} · {equipmentRu(a.equipment)}
              </div>
            </div>
            {a.weightKg ? <span className="mono" style={{ flexShrink: 0, fontSize: 'var(--t-sm)', fontWeight: 800, color: 'var(--text-dim)' }}>{fmtKg(a.weightKg)} кг</span> : null}
          </button>
        ))}
      </div>
    </Sheet>,
    document.body,
  );
}
