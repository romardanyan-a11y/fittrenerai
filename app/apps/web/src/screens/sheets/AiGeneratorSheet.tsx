import { repsLabel, rirLabel, tempoLabel } from '../../lib/program.js';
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
  LIFTS, LIFT_RU, parseStrengthFromText, completeBaselines, mergeBaselines, WEEK_PHASE_RU, MAX_PROGRAM_WEEKS,
  splitsFor, splitFrequency, SPLIT_RU, hasBackToBack, MESO_EMPHASIS_RU,
  REST_PREF_RU, EFFORT_PREF_RU, TEMPO_PREF_RU, CYCLE_MODEL_RU, tempoFor,
  type Lift, type PartialBaselines, type TrainingLevel, type SplitStyle,
  type RestPref, type EffortPref, type TempoPref, type CycleModel,
} from '@fit/domain';
import { Sheet, Card, Button, Chip, Segmented, Stepper, Pill, Skeleton } from '../../components/ui.js';
import { Icon, type IconName } from '../../components/Icon.js';
import { PhaseChart } from '../../components/PhaseChart.js';
import { ProgramWeeksTable, ProgramVolumeCard } from '../../components/ProgramOverview.js';
import { CyclesDiagram } from '../../components/CyclesDiagram.js';
import { DEFAULT_DAYS } from '../../components/ProgramScheduleCard.js';
import { StrengthEditor, type StrengthRow } from '../../components/StrengthEditor.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';
import { ClientLimitsField } from '../../components/ClientLimitsField.js';
import { errorText } from '../../lib/errors.js';
import { isWorkoutBusy, runningRoute } from '../../lib/startedWorkout.js';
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
  const forClient = useApp((s) => s.viewRole === 'client');
  // составляет себе сам (занимающийся сам или клиент тренера), а не тренер клиенту
  const forSelf = useApp((s) => isSelf || s.session?.role === 'client');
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
  // дни недели, когда удобно заниматься (0 — вс … 6 — сб): их число — тренировок в неделю
  const [weekdays, setWeekdaysRaw] = useState<number[]>([1, 3, 5]);
  const days = Math.max(1, weekdays.length);
  const [split, setSplitRaw] = useState<SplitStyle>('auto');
  // как тренироваться: отдых, близость к отказу, темп, модель циклов (program-prefs.ts)
  const [rest, setRestRaw] = useState<RestPref>('standard');
  const [effort, setEffortRaw] = useState<EffortPref>('standard');
  const [tempo, setTempoRaw] = useState<TempoPref>('controlled');
  const [model, setModelRaw] = useState<CycleModel>('wave');
  // мастер программы — по шагам: один экран — один вопрос-блок
  const [step, setStep] = useState(0);
  const [minutes, setMinutesRaw] = useState(60);
  const [intensity, setIntensity] = useState<Intensity>('medium');
  const [focus, setFocus] = useState<string[]>(SPLIT_FOCUS[String(ctx.focusSplit ?? '')] ?? []);
  const [equipment, setEquipmentRaw] = useState<string[]>([]);
  const [note, setNoteRaw] = useState('');
  // упражнения, которые тренер не хочет видеть в программе (кроме травм и «Не делать» из анкеты)
  const [avoid, setAvoid] = useState<string[]>([]);
  const setWeeks = touch(setWeeksRaw);
  const setCustomWeeks = touch(setCustomWeeksRaw);
  const setWeekdays = touch(setWeekdaysRaw);
  const setSplit = touch(setSplitRaw);
  const setRest = touch(setRestRaw);
  const setEffort = touch(setEffortRaw);
  const setTempo = touch(setTempoRaw);
  const setModel = touch(setModelRaw);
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
  // программа уже записана сама — см. generate()
  const [saved, setSaved] = useState(false);

  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId), enabled: !!clientId });
  const { data: info } = useQuery({ queryKey: ['strength', clientId], queryFn: () => api.getStrength(clientId), enabled: !!clientId });
  const { data: current, isSuccess: currentKnown } = useQuery({ queryKey: ['program', clientId], queryFn: () => api.getProgram(clientId), enabled: !!clientId });

  // Прошлый запуск мастера — открываемся с теми же параметрами. Описание НЕ
  // подставляем: в нём цифры силовых, и старое «жмёт 100» перебило бы свежую
  // цифру, которую тренер с тех пор поправил в «Прогрессе».
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !info) return;
    prefilled.current = true;
    if (touched.current) return;
    const last = info.lastRequest as Partial<{
      weeks: number; daysPerWeek: number; minutesPerSession: number; equipment: string[]; split: SplitStyle;
      weekdays: number[]; rest: RestPref; effort: EffortPref; tempo: TempoPref; model: CycleModel;
    }> | null | undefined;
    // дни из расписания программы — если прошлых ответов нет
    const scheduled = current?.schedule?.weekdays;
    if (!last) { if (scheduled?.length) setWeekdaysRaw(scheduled.slice(0, 6)); return; }
    if (typeof last.weeks === 'number' && last.weeks >= 1 && last.weeks <= MAX_PROGRAM_WEEKS) {
      setWeeksRaw(last.weeks);
      setCustomWeeksRaw(!WEEK_PRESETS.includes(last.weeks));
    }
    const wd = Array.isArray(last.weekdays) ? last.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : [];
    if (wd.length) setWeekdaysRaw([...new Set(wd)].slice(0, 6));
    else if (scheduled?.length) setWeekdaysRaw(scheduled.slice(0, 6));
    else if (typeof last.daysPerWeek === 'number') setWeekdaysRaw(DEFAULT_DAYS[Math.max(1, Math.min(6, last.daysPerWeek))] ?? [1, 3, 5]);
    if (last.rest && last.rest in REST_PREF_RU) setRestRaw(last.rest);
    if (last.effort && last.effort in EFFORT_PREF_RU) setEffortRaw(last.effort);
    if (last.tempo && last.tempo in TEMPO_PREF_RU) setTempoRaw(last.tempo);
    if (last.model && last.model in CYCLE_MODEL_RU) setModelRaw(last.model);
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
          weeks, daysPerWeek: days, weekdays, rest, effort, tempo, model, minutesPerSession: minutes, focus, baselines, split: effSplit,
          avoidExerciseIds: avoid,
          ...(note.trim() ? { note: note.trim() } : {}), equipment,
        });
        // Своей программы ещё нет — сохраняем сразу, как короткий мастер (FirstProgramScreen).
        // Раньше готовая программа ждала «Сохранить» в конце длинной шторки: 26.10 человек
        // пролистал недели, закрыл приложение — и 12 недель пропали. Заменить уже
        // существующую без вопроса нельзя — там кнопка, как раньше.
        const auto = forSelf && currentKnown && !current;
        setSaved(auto ? await persist(d).then(() => true, () => false) : false);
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

  async function persist(d: ProgramDraft) {
    await api.saveProgram(clientId, d);
    // новая программа встаёт в прежнее расписание — записи тоже поменялись
    await Promise.all([qc.invalidateQueries({ queryKey: ['program', clientId] }), qc.invalidateQueries({ queryKey: ['schedule'] })]);
  }

  async function saveProgram() {
    if (!draft || busy) return;
    setBusy(true);
    try {
      await persist(draft);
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
      // уже идёт другая (с другого устройства): ведём в неё, а собранное остаётся здесь
      const to = isWorkoutBusy(e) ? runningRoute(clientId) : null;
      if (to) { close(); nav(to); }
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
      <Sheet open onClose={close} title={saved ? 'Программа сохранена' : 'Программа готова'}>
        {saved && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 'var(--t-sm)', color: 'var(--text-dim)', margin: '0 2px 12px', lineHeight: 1.45 }}>
            <Icon name="check" size={15} strokeWidth={2.4} style={{ color: 'var(--c-green-text)', flexShrink: 0 }} />
            <span>Уже в «Плане» — можно закрыть, она не пропадёт.</span>
          </div>
        )}
        <ProgramPreview draft={draft} level={level} />
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', margin: '10px 2px 0', lineHeight: 1.45 }}>
          {saved ? 'Любое упражнение можно заменить в «Плане»' : 'Любое упражнение можно будет заменить после сохранения'} — кнопкой ↻ рядом с ним.
        </div>
        {current && !saved && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 'var(--t-sm)', color: 'var(--text-dim)', margin: '14px 2px 0', lineHeight: 1.45 }}>
            <Icon name="warning" size={15} style={{ color: 'var(--partial)', flexShrink: 0, marginTop: 1 }} />
            <span>Заменит текущую программу «{current.title}».</span>
          </div>
        )}
        {saved ? (
          <Button full onClick={() => show('program', { clientId })} style={{ marginTop: 14 }}>
            К программе
          </Button>
        ) : (
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <Button variant="surface" onClick={() => setPhase('setup')} disabled={busy} style={{ flexShrink: 0 }}>
            <Icon name="edit" size={15} />
            Изменить
          </Button>
          <Button full onClick={saveProgram} disabled={busy}>
            {busy ? '…' : (<><Icon name="check" size={16} strokeWidth={2.4} />{isSelf ? 'Сохранить программу' : 'Сохранить клиенту'}</>)}
          </Button>
        </div>
        )}
        <button
          onClick={generate}
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', minHeight: 44, marginTop: 6, background: 'transparent', border: 0, color: 'var(--text-dim)', fontSize: 'var(--t-sm)', fontWeight: 600 }}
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
  // поля, общие для тренировки и шага «Силовые» программы
  const strengthField = (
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
          {isSelf || forClient
            ? '«Около» — оценка по анкете. Впиши реальные цифры или напиши в пожеланиях «жму 100 на 5» — пересчитаю в максимум на раз.'
            : '≈ — оценка по анкете. Впишите реальные цифры или напишите в пожеланиях «жмёт 100 на 5» — пересчитаю в 1ПМ.'}
        </div>
      )}
    </Field>
  );
  const noteField = (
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
                background: 'var(--volt-soft)', color: 'var(--text-dim)', fontSize: 'var(--t-xs)', fontWeight: 600,
                animation: 'pop-in .28s var(--ease-quick) both',
              }}
            >
              <Icon name="check" size={12} strokeWidth={2.6} />
              {LIFT_RU[f.lift]} {fmtKg(f.kg)} кг — {edited[f.lift] != null ? (isSelf ? 'но в поле твоя цифра' : 'но в поле ваша цифра') : 'учту'}
            </span>
          ))}
        </div>
      )}
    </Field>
  );
  const minutesField = (
    <Field label="Длительность тренировки">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {MINUTE_PRESETS.map((m) => (
          <Chip key={m} label={`${m} мин`} active={minutes === m} onClick={() => setMinutes(m)} />
        ))}
      </div>
    </Field>
  );
  const focusField = (
    <Field label={kind === 'program' ? 'Акцент · необязательно' : 'Фокус · пусто — по восстановлению'}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {FOCUS_OPTIONS.map((f) => (
          <Chip key={f} label={f} active={focus.includes(f)} onClick={() => setFocus((p) => toggle(p, f))} />
        ))}
      </div>
    </Field>
  );
  const kindCards = (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 8 }}>
      <KindCard active={kind === 'workout'} icon="bolt" title="Тренировка" hint="на сегодня" onClick={() => { setKind('workout'); setStep(0); }} />
      <KindCard active={kind === 'program'} icon="calendar" title="Программа" hint="на любой срок" onClick={() => { setKind('program'); setStep(0); }} />
    </div>
  );
  const forWhom = client && !isSelf && (
    <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: -6 }}>
      для <b style={{ color: 'var(--text)' }}>{client.fullName}</b>
    </div>
  );

  // Тренировка на сегодня — коротко, одним экраном
  if (kind === 'workout') {
    return (
      <Sheet open onClose={close} title={sheetTitle}>
        <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {forWhom}
          {kindCards}
          {minutesField}
          <Field label="Интенсивность" hint="по самочувствию: в тяжёлый день база 4–6 повторов, в лёгкий — дальше от отказа">
            <Segmented<Intensity>
              value={intensity}
              onChange={setIntensity}
              options={[{ value: 'light', label: 'Лёгкая' }, { value: 'medium', label: 'Средняя' }, { value: 'heavy', label: 'Тяжёлая' }]}
            />
          </Field>
          {focusField}
          {strengthField}
          {noteField}
          <div>
            <Button full onClick={generate} disabled={!clientId} style={{ minHeight: 52, fontSize: 15 }} className="btn-volt">
              <Icon name="sparkles" size={17} />
              Составить тренировку
            </Button>
            <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', textAlign: 'center', marginTop: 8, lineHeight: 1.45 }}>
              ИИ подбирает упражнения, веса считает приложение от 1ПМ.{isSelf ? ' Всё можно поправить после.' : ' Решение — за тренером.'}
            </div>
          </div>
        </div>
      </Sheet>
    );
  }

  /* Программа — по шагам (просьба владельца: «много-много вопросов», и каждый что-то
     меняет в программе): когда → как тяжело → циклы → упражнения → силовые. */
  const last = step === PROGRAM_STEPS.length - 1;
  const backToBack = hasBackToBack(weekdays);
  return (
    <Sheet open onClose={close} title={sheetTitle}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {step === 0 && forWhom}
        {step === 0 && kindCards}
        <StepHeader step={step} titles={PROGRAM_STEPS} onJump={(i) => setStep(i)} />

        <div key={step} className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {step === 0 && (
            <>
              <Field label="В какие дни удобно заниматься" hint="программа ляжет на эти дни — и в расписание тоже">
                <WeekdayPicker value={weekdays} onChange={setWeekdays} />
                <div style={{ fontSize: 'var(--t-xs)', color: backToBack ? 'var(--text-dim)' : 'var(--text-mute)', marginTop: 8, lineHeight: 1.45 }}>
                  {days} {days === 1 ? 'тренировка' : days < 5 ? 'тренировки' : 'тренировок'} в неделю
                  {backToBack ? ' · есть дни подряд — соседние тренировки поставим на разные мышцы' : ''}
                </div>
              </Field>
              {minutesField}
              <Field label="Срок программы">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {WEEK_PRESETS.map((w) => (
                    <Chip key={w} label={`${w} нед`} active={!customWeeks && weeks === w} onClick={() => { setCustomWeeks(false); setWeeks(w); }} />
                  ))}
                  <Chip label="Своё" active={customWeeks} onClick={() => setCustomWeeks(true)} />
                </div>
                {customWeeks && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, padding: '6px 6px 6px 12px', borderRadius: 12, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
                    <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-dim)', fontWeight: 600 }}>Недель (до {MAX_PROGRAM_WEEKS})</span>
                    <Stepper value={weeks} width={44} onStep={(d) => setWeeks((v) => Math.max(1, Math.min(MAX_PROGRAM_WEEKS, v + d)))} />
                  </div>
                )}
              </Field>
            </>
          )}

          {step === 1 && (
            <>
              <Field label="Отдых между подходами">
                <ChoiceList value={rest} onChange={setRest} options={(['short', 'standard', 'long'] as RestPref[]).map((v) => ({ value: v, ...REST_PREF_RU[v] }))} />
              </Field>
              <Field label="Насколько близко к отказу">
                <ChoiceList value={effort} onChange={setEffort} options={(['easy', 'standard', 'hard'] as EffortPref[]).map((v) => ({ value: v, ...EFFORT_PREF_RU[v] }))} />
              </Field>
              <Field label="Темп повторения" hint="уступающая фаза · пауза · подъём · пауза, в секундах">
                <ChoiceList
                  value={tempo}
                  onChange={setTempo}
                  options={(['controlled', 'slow_eccentric', 'explosive'] as TempoPref[]).map((v) => ({
                    value: v, label: `${TEMPO_PREF_RU[v].label} · ${tempoFor('main', v)}`, hint: TEMPO_PREF_RU[v].hint,
                  }))}
                />
              </Field>
            </>
          )}

          {step === 2 && (
            <>
              <Field label="Как меняются блоки">
                <ChoiceList value={model} onChange={setModel} options={(['wave', 'blocks'] as CycleModel[]).map((v) => ({ value: v, ...CYCLE_MODEL_RU[v] }))} />
              </Field>
              <Card style={{ padding: '12px 12px 10px' }}>
                <CyclesDiagram weeks={weeks} level={level} model={model} days={days} weekdays={weekdays} />
              </Card>
              <Card style={{ padding: '12px 14px' }}>
                <div style={{ fontWeight: 650, fontSize: 'var(--t-sm)', marginBottom: 8 }}>Как составим</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  {METHOD_POINTS.map((m) => (
                    <div key={m.text} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 'var(--t-xs)', color: 'var(--text-dim)', lineHeight: 1.45 }}>
                      <Icon name={m.icon} size={14} style={{ color: 'var(--text)', flexShrink: 0, marginTop: 1 }} />
                      <span>{m.text}</span>
                    </div>
                  ))}
                </div>
                <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.45 }}>
                  Отдельных программ «на массу» и «на силу» нет — хорошая программа даёт и то и другое. Похудение решает питание, а не повторы.
                </div>
              </Card>
            </>
          )}

          {step === 3 && (
            <>
              <ClientLimitsField
                clientId={clientId}
                name={isSelf ? null : client?.fullName.split(' ')[0] ?? null}
                anketaAvoid={client?.anketa?.avoidExerciseIds ?? []}
                value={avoid}
                onChange={setAvoid}
              />
              {splitOptions.length > 1 && (
                <Field label="Схема недели">
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {splitOptions.map((sp) => (
                      <Chip key={sp} label={sp === 'auto' ? 'Авто · советую' : SPLIT_RU[sp]} active={effSplit === sp} onClick={() => setSplit(sp)} />
                    ))}
                  </div>
                  <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.45 }}>
                    {effSplit === 'auto' && backToBack && days <= 3
                      ? 'Дни идут подряд — возьмём схему, где соседние тренировки грузят разные мышцы.'
                      : SPLIT_HINT[effSplit]}
                    {effSplit !== 'auto' && splitFrequency(effSplit, days) === 1 ? ' Каждая мышца — раз в неделю.' : ''}
                  </div>
                </Field>
              )}
              {focusField}
              <Field label="Оборудование" hint={`ничего не выбрано — по месту тренировок из ${isSelf ? 'анкеты' : 'карточки'} (${client?.environment === 'home' ? 'дом' : 'зал'})`}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {EQUIPMENT_OPTIONS.map((e) => (
                    <Chip key={e} label={e} active={equipment.includes(e)} onClick={() => setEquipment((p) => toggle(p, e))} />
                  ))}
                </div>
              </Field>
            </>
          )}

          {step === 4 && (
            <>
              {strengthField}
              {noteField}
            </>
          )}
        </div>

        <div>
          <div style={{ display: 'flex', gap: 8 }}>
            {step > 0 && (
              <Button variant="surface" onClick={() => setStep((v) => v - 1)} style={{ minHeight: 52, flexShrink: 0 }}>
                <Icon name="back" size={16} strokeWidth={2.2} />
                Назад
              </Button>
            )}
            {last ? (
              <Button full onClick={generate} disabled={!clientId || !weekdays.length} style={{ minHeight: 52, fontSize: 15 }} className="btn-volt">
                <Icon name="sparkles" size={17} />
                Составить на {weeks} {weeksWord(weeks)}
              </Button>
            ) : (
              <Button full onClick={() => { haptics.selection(); setStep((v) => v + 1); }} disabled={step === 0 && !weekdays.length} style={{ minHeight: 52, fontSize: 15 }}>
                Дальше
                <Icon name="chevron" size={16} strokeWidth={2.4} />
              </Button>
            )}
          </div>
          {last && (
            <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', textAlign: 'center', marginTop: 8, lineHeight: 1.45 }}>
              ИИ подбирает упражнения, веса считает приложение от 1ПМ.{isSelf ? ' Всё можно поправить после.' : ' Решение — за тренером.'}
            </div>
          )}
        </div>
      </div>
    </Sheet>
  );
}

const PROGRAM_STEPS = ['Когда', 'Нагрузка', 'Циклы', 'Упражнения', 'Силовые'] as const;

/** «Шаг 2 из 5 · Нагрузка» и полоска шагов; пройденный шаг можно открыть тапом. */
function StepHeader({ step, titles, onJump }: { step: number; titles: readonly string[]; onJump: (i: number) => void }) {
  return (
    <div>
      <div style={{ display: 'flex', gap: 4 }}>
        {titles.map((t, i) => (
          <button
            key={t}
            onClick={() => { if (i < step) { haptics.selection(); onJump(i); } }}
            aria-label={`Шаг ${i + 1}: ${t}`}
            disabled={i > step}
            style={{ flex: 1, minWidth: 0, height: 20, padding: 0, background: 'transparent', display: 'flex', alignItems: 'center' }}
          >
            <span style={{ display: 'block', width: '100%', height: 4, borderRadius: 999, background: i <= step ? 'var(--text)' : 'var(--surface-2)', transition: 'background .25s ease' }} />
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 4 }}>
        <span className="display" style={{ fontSize: 20, fontWeight: 650 }}>{titles[step]}</span>
        <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', fontWeight: 600 }}>шаг {step + 1} из {titles.length}</span>
      </div>
    </div>
  );
}

const WEEKDAY_ORDER: Array<{ value: number; label: string }> = [
  { value: 1, label: 'Пн' }, { value: 2, label: 'Вт' }, { value: 3, label: 'Ср' }, { value: 4, label: 'Чт' },
  { value: 5, label: 'Пт' }, { value: 6, label: 'Сб' }, { value: 0, label: 'Вс' },
];

/** Дни недели для программы: до шести (седьмой день — отдых, хоть один нужен). */
function WeekdayPicker({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 5 }}>
      {WEEKDAY_ORDER.map((d) => {
        const on = value.includes(d.value);
        const full = !on && value.length >= 6;
        return (
          <button
            key={d.value}
            onClick={() => {
              if (full) return;
              haptics.selection();
              onChange(on ? value.filter((x) => x !== d.value) : [...value, d.value]);
            }}
            aria-pressed={on}
            aria-label={`${d.label}${on ? ' — выбран' : ''}`}
            style={{
              // чип выбора — таблетка, как везде (DESIGN.md, Chips)
              minWidth: 0, minHeight: 44, borderRadius: 999, fontSize: 14, fontWeight: 650,
              border: on ? '1.5px solid transparent' : '1px solid var(--line)',
              background: on ? 'var(--volt)' : 'var(--surface)', color: on ? 'var(--volt-ink)' : 'var(--text-dim)',
              opacity: full ? 0.45 : 1, transition: 'background .2s ease, color .2s ease',
            }}
          >
            {d.label}
          </button>
        );
      })}
    </div>
  );
}

/** Выбор одного варианта с пояснением — отдых, отказ, темп, модель циклов. */
export function ChoiceList<T extends string>({ value, onChange, options }: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string; hint: string }>;
}) {
  return (
    <div role="radiogroup" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            role="radio"
            aria-checked={on}
            onClick={() => { if (!on) haptics.selection(); onChange(o.value); }}
            style={{
              display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '10px 12px', borderRadius: 14, textAlign: 'left',
              border: on ? '1.5px solid var(--text)' : '1px solid var(--line)', background: on ? 'var(--surface-2)' : 'var(--surface)',
              color: 'var(--text)', transition: 'background .2s ease, border-color .2s ease',
            }}
          >
            <span
              aria-hidden
              style={{
                width: 20, height: 20, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center',
                border: on ? 'none' : '1.5px solid var(--line)', background: on ? 'var(--text)' : 'transparent', color: 'var(--bg)',
              }}
            >
              {on && <Icon name="check" size={12} strokeWidth={3} />}
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontWeight: 650, fontSize: 'var(--t-sm)' }}>{o.label}</span>
              <span style={{ display: 'block', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.4, marginTop: 1 }}>{o.hint}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* ================================ кусочки настройки ================================ */

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <div style={{ fontSize: 13, fontWeight: 650, color: 'var(--text-dim)', marginBottom: hint ? 2 : 8 }}>{label}</div>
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
        border: active ? '1.5px solid var(--text)' : '1px solid var(--line)',
        background: active ? 'var(--volt-soft)' : 'var(--surface)',
        color: 'var(--text)', transition: 'background .22s ease, border-color .22s ease, transform .1s ease',
      }}
    >
      <span
        style={{
          display: 'grid', placeItems: 'center', width: 34, height: 34, borderRadius: 10, marginBottom: 8,
          background: active ? 'var(--text)' : 'var(--surface-2)', color: active ? 'var(--bg)' : 'var(--text-dim)',
          transition: 'background .22s ease, color .22s ease',
        }}
      >
        <Icon name={icon} size={18} strokeWidth={2.2} />
      </span>
      <div style={{ fontWeight: 650, fontSize: 'var(--t-md)' }}>{title}</div>
      <div style={{ fontSize: 'var(--t-xs)', color: active ? 'var(--text-dim)' : 'var(--text-mute)', fontWeight: 600, marginTop: 1 }}>{hint}</div>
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
        minWidth: 0, minHeight: 44, borderRadius: 999, fontSize: 16, fontWeight: 650,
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
    ? ['Считаю рабочие веса от максимума на раз', 'Подбираю упражнения под цель и оборудование', `Раскладываю ${weeks} ${weeksWord(weeks)}: вход → набор → интенсив → разгрузка`, 'Проверяю ограничения и травмы']
    : ['Смотрю восстановление мышц', 'Подбираю упражнения', 'Считаю веса от максимума на раз'];
  const [done, setDone] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setDone((d) => Math.min(steps.length - 1, d + 1)), 900);
    return () => clearInterval(t);
  }, [steps.length]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '26px 4px 12px' }}>
      <div className="ai-orb" aria-hidden />
      <div className="display" style={{ fontWeight: 650, fontSize: 17, marginTop: 18 }}>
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
                  background: state === 'done' ? 'var(--text)' : 'var(--surface-2)', color: 'var(--bg)',
                  border: state === 'now' ? '2px solid var(--text)' : '1px solid var(--line)',
                  animation: state === 'done' ? 'check-pop .3s var(--ease-quick) both' : undefined,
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

export function ProgramPreview({ draft, level }: { draft: ProgramDraft; level: TrainingLevel }) {
  const [week, setWeek] = useState(1);
  const cur = draft.weeks.find((w) => w.week === week) ?? draft.weeks[0]!;
  const meta = draft.meta;
  // ответы мастера — чипами: видно, с какими настройками составлено
  const p = meta.prefs;
  const prefChips = p ? [
    p.rest && p.rest !== 'standard' ? `отдых: ${REST_PREF_RU[p.rest].label.toLowerCase()}` : null,
    p.effort && p.effort !== 'standard' ? EFFORT_PREF_RU[p.effort].label.toLowerCase() : null,
    p.tempo ? `темп ${tempoFor('main', p.tempo)}` : null,
    p.model === 'blocks' ? 'блоки' : null,
  ].filter((x): x is string => Boolean(x)) : [];
  const baselines = meta.baselines as Record<string, { kg: number; source: string }> | undefined;
  return (
    <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="display" style={{ fontSize: 20, fontWeight: 650, minWidth: 0 }}>{draft.title}</div>
          <Pill bg={meta.source === 'ai' ? 'var(--volt-soft)' : 'var(--surface-2)'} color={meta.source === 'ai' ? 'var(--text-dim)' : 'var(--text-mute)'}>
            {meta.source === 'ai' ? 'ИИ' : meta.source === 'import' ? 'своя' : meta.source === 'book' ? 'из книги' : 'по правилам'}
          </Pill>
        </div>
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 3 }}>
          {meta.weeks} {weeksWord(meta.weeks)} · {meta.daysPerWeek} {meta.daysPerWeek >= 2 && meta.daysPerWeek <= 4 ? 'раза' : 'раз'} в неделю{meta.minutesPerSession ? ` · ${meta.minutesPerSession} мин` : ''}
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
              {LIFT_RU[l]} <b className="mono" style={{ color: baselines[l]!.source === 'derived' || baselines[l]!.source === 'estimate' ? 'var(--text-dim)' : 'var(--text)' }}>{fmtKg(baselines[l]!.kg)}</b>
            </span>
          ))}
        </div>
      )}

      {prefChips.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {prefChips.map((c) => (
            <span key={c} style={{ padding: '5px 9px', borderRadius: 999, background: 'var(--surface-2)', border: '1px solid var(--line)', fontSize: 'var(--t-xs)', fontWeight: 600, color: 'var(--text-dim)' }}>
              {c}
            </span>
          ))}
        </div>
      )}

      <Card style={{ padding: '12px 12px 10px' }}>
        {meta.prefs ? (
          <CyclesDiagram
            weeks={draft.weeks.length}
            level={level}
            model={meta.prefs.model ?? 'wave'}
            days={meta.daysPerWeek}
            weekdays={meta.prefs.weekdays}
            selected={week}
            onSelect={setWeek}
          />
        ) : (
          <PhaseChart weeks={draft.weeks.map((w) => ({ week: w.week, phase: w.phase }))} selected={week} onSelect={setWeek} height={46} />
        )}
        <div style={{ fontSize: 'var(--t-sm)', fontWeight: 600, marginTop: 8 }}>
          {cur.label}
          {cur.phase && (
            <span style={{ color: 'var(--text-mute)', fontWeight: 500 }}>
              {/* своя программа «как в источнике» — без запаса повторов: фаза тут ничего не обещает */}
              {' · '}{meta.source === 'import' && cur.days.every((d) => d.exercises.every((e) => e.targetRpe == null)) ? 'как в источнике' : phaseHint(cur.phase)}
            </span>
          )}
          {cur.emphasis && cur.emphasis !== 'base' && (
            <span style={{ color: 'var(--text-mute)', fontWeight: 500 }}> · {MESO_EMPHASIS_RU[cur.emphasis].label.toLowerCase()}</span>
          )}
        </div>
        {/* до сохранения видно всю программу: как тают запас и объём, как растут веса */}
        <ProgramWeeksTable program={draft} selected={week} now={0} onSelect={setWeek} />
      </Card>

      {/* акцент настоящий: ягодицам — объём фокуса, остальным — поддержка */}
      <ProgramVolumeCard meta={meta} />

      <div key={week} className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {cur.days.map((d, i) => <DayPreview key={i} day={d} index={i} />)}
      </div>

      {meta.warnings && meta.warnings.length > 0 && (
        <Card>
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
        <span className="mono" style={{ fontSize: 'var(--t-xs)', fontWeight: 650, color: 'var(--text-dim)' }}>Д{index + 1}</span>
        <span style={{ fontWeight: 650, fontSize: 'var(--t-md)', minWidth: 0, flex: 1 }}>{day.title}</span>
        <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', flexShrink: 0 }}>{day.exercises.length} упр.</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {day.exercises.map((ex, i) => (
          <div key={`${ex.exerciseId}_${i}`} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <TechniqueThumb mediaId={ex.mediaId} exerciseId={ex.exerciseId} size={40} radius={10} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {ex.role === 'main' && <span aria-label="основное" style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--text)', flexShrink: 0 }} />}
                <span style={{ fontSize: 'var(--t-sm)', fontWeight: 600, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{ex.name}</span>
              </div>
              {ex.note && <div style={{ overflowWrap: 'break-word', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 1 }}>{ex.note}</div>}
            </div>
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div className="mono" style={{ fontSize: 'var(--t-sm)', fontWeight: 650 }}>
                {ex.sets}×{repsLabel(ex)}
                {ex.weightKg != null && <span> · {fmtKg(ex.weightKg)}</span>}
              </div>
              {ex.targetRpe != null && <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>{rirLabel(ex.targetRpe)}</div>}
              {ex.tempo && <div className="mono" style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>{tempoLabel(ex.tempo)}</div>}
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
      <div className="display" style={{ fontSize: 20, fontWeight: 650 }}>{workout.title}</div>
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
                  <div style={{ overflowWrap: 'break-word', fontWeight: 600, fontSize: 'var(--t-sm)' }}>{ex.name}</div>
                  <div className="mono" style={{ fontSize: 'var(--t-xs)', color: 'var(--text-dim)', marginTop: 2 }}>
                    × {reps}{s0?.recommendedWeightKg != null ? <b style={{ color: 'var(--text)' }}> · {fmtKg(s0.recommendedWeightKg)} кг</b> : ''}
                    {s0?.targetRpe != null ? ` · ${rirLabel(s0.targetRpe)}` : ''}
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
                    fontSize: 'var(--t-sm)', fontWeight: 600,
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
        <Card style={{ marginTop: 12 }}>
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
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', minHeight: 44, marginTop: 6, background: 'transparent', border: 0, color: 'var(--text-dim)', fontSize: 'var(--t-sm)', fontWeight: 600 }}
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
              borderRadius: 14, border: '1px solid', borderColor: a.sameLift ? 'var(--text)' : 'var(--line)',
              background: a.sameLift ? 'var(--volt-soft)' : 'var(--surface-2)', color: 'var(--text)',
            }}
          >
            <TechniqueThumb mediaId={a.mediaId} exerciseId={a.exerciseId} size={48} radius={11} animate={false} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ overflowWrap: 'break-word', fontWeight: 600, fontSize: 'var(--t-md)' }}>{a.name}</div>
              <div style={{ overflowWrap: 'break-word', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>
                {a.sameLift ? 'то же движение · ' : ''}{muscleRu(a.primaryMuscles[0])} · {equipmentRu(a.equipment)}
              </div>
            </div>
            {a.weightKg ? <span className="mono" style={{ flexShrink: 0, fontSize: 'var(--t-sm)', fontWeight: 650, color: 'var(--text-dim)' }}>{fmtKg(a.weightKg)} кг</span> : null}
          </button>
        ))}
      </div>
    </Sheet>,
    document.body,
  );
}
