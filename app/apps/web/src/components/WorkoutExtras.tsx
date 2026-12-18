import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { estimate1rm, toInformal, duelVerdict, type Duel } from '@fit/domain';
import { isTimedExercise, fmtSeconds } from '@fit/shared';
import type { WorkoutExercise } from '@fit/shared';
import { api } from '../api/index.js';
import type { ExerciseNote } from '../api/types.js';
import { Icon } from './Icon.js';
import { Sheet } from './ui.js';
import { duelWords } from './PastSelf.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';

/*
 * Три вещи в экране тренировки, о которых попросил владелец 09.10.2026:
 *   ExerciseNotes — прошлые заметки к этому упражнению («делал с зелёной резинкой»): видно
 *     прямо в тренировке, можно стереть и написать новую;
 *   TechniqueInline — «Как выполнять» раскрывается под анимацией, без ухода в шторку;
 *   ExerciseDoneProgress — упражнение сделано: сегодня против прошлого раза и линия роста,
 *     которая дорисовывается на глазах (прогресс «прям во время или после упражнения»).
 */

const fmt = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
const dayLabel = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');

function noteContextLabel(weightKg: number | null | undefined, reps: number | null | undefined, setsCount: number | undefined, timed: boolean): string {
  const parts: string[] = [];
  if (timed && reps) parts.push(fmtSeconds(reps));
  else if (weightKg && weightKg > 0 && reps) parts.push(`${fmt(weightKg)} кг × ${reps}`);
  else if (weightKg && weightKg > 0) parts.push(`${fmt(weightKg)} кг`);
  else if (reps) parts.push(`${reps} повт.`);
  if (setsCount && setsCount > 0) parts.push(`${setsCount} подх.`);
  return parts.join(' · ');
}

/**
 * Заметки по упражнению — значком у названия, а не текстом на экране (владелец 09.10.2026:
 * «заметки лучше иконку поставить, чем прям текстом писать»). На значке — сколько заметок
 * (жёлтым, «записи»); касание — шторка: сегодняшняя (изменить), прошлые с датой (стереть),
 * «Новая заметка».
 */
export function ExerciseNotesButton({ clientId, workoutId, exerciseIds, ex, onAdd, forCoach }: {
  clientId: string;
  workoutId: string;
  /** все упражнения тренировки — одним запросом на всю тренировку */
  exerciseIds: string[];
  ex: WorkoutExercise;
  /** написать или изменить заметку к упражнению в этой тренировке */
  onAdd: () => void;
  forCoach?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const [open, setOpen] = useState(false);
  const key = ['exercise-notes', clientId, workoutId, exerciseIds.join(',')];
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => api.getExerciseNotes(clientId, exerciseIds, workoutId),
    staleTime: 5 * 60_000,
    enabled: exerciseIds.length > 0,
  });
  const list = data?.notes[ex.exerciseId] ?? [];
  const own = ex.note?.trim() || null;
  const count = list.length + (own ? 1 : 0);
  const timed = isTimedExercise(ex.name);
  const todayWork = ex.sets.filter((s) => s.done && s.setType !== 'warmup');
  const todayBest = todayWork.reduce<{ w: number; r: number }>((b, s) => (s.weight > b.w || (s.weight === b.w && s.reps > b.r) ? { w: s.weight, r: s.reps } : b), { w: 0, r: 0 });
  const todayMeta = noteContextLabel(todayBest.w || null, todayBest.r || null, todayWork.length || undefined, timed);

  async function remove(n: ExerciseNote) {
    const ok = await confirm({ title: 'Стереть заметку?', message: `«${n.text}»`, confirmLabel: 'Стереть', danger: true });
    if (!ok) return;
    qc.setQueryData<{ notes: Record<string, ExerciseNote[]> }>(key, (old) => old ? { notes: { ...old.notes, [ex.exerciseId]: (old.notes[ex.exerciseId] ?? []).filter((x) => x.id !== n.id) } } : old);
    try {
      await api.deleteExerciseNote(n.id);
      haptics.success();
    } catch (e) {
      toast(errorText(e, 'Не получилось стереть'));
      void qc.invalidateQueries({ queryKey: key });
    }
  }

  return (
    <>
      <button
        type="button"
        className={count ? 'wx-note-btn has' : 'wx-note-btn'}
        onClick={() => { haptics.selection(); if (count) setOpen(true); else onAdd(); }}
        aria-label={count ? `Заметки к упражнению: ${count}` : 'Написать заметку к упражнению'}
      >
        <Icon name="note" size={21} />
        {count > 0 && <span className="wx-note-badge" aria-hidden>{count}</span>}
      </button>
      {createPortal(
        <Sheet local open={open} onClose={() => setOpen(false)} title={`Заметки · ${ex.name}`}>
          <ul className="wx-note-list">
            {own && (
              <li>
                <span className="wx-note-text">{own}<small>{todayMeta ? `сегодня · ${todayMeta}` : 'сегодня'}</small></span>
                <button type="button" className="wx-note-act" onClick={() => { setOpen(false); onAdd(); }} aria-label="Изменить сегодняшнюю заметку">
                  <Icon name="edit" size={15} />
                </button>
              </li>
            )}
            {list.map((n) => {
              const ctx = noteContextLabel(n.weightKg, n.reps, n.setsCount, timed);
              return (
                <li key={n.id}>
                  <span className="wx-note-text">{n.text}<small>{ctx ? `${dayLabel(n.date)} · ${ctx}` : dayLabel(n.date)}</small></span>
                  <button type="button" className="wx-note-act" onClick={() => void remove(n)} aria-label={`Стереть заметку от ${dayLabel(n.date)}`}>
                    <Icon name="trash" size={15} />
                  </button>
                </li>
              );
            })}
          </ul>
          {!own && (
            <button type="button" className="wx-note-new" onClick={() => { setOpen(false); onAdd(); }}>
              <Icon name="plus" size={16} strokeWidth={2.4} /> Новая заметка
            </button>
          )}
          <p className="wx-mute" style={{ marginTop: 10 }}>
            {forCoach ? 'Заметки видны и клиенту — в каждой тренировке с этим упражнением.' : 'Заметки видны в каждой тренировке с этим упражнением — резинка, сиденье, хват.'}
          </p>
        </Sheet>,
        document.body,
      )}
    </>
  );
}

/** «Как выполнять» — раскрывается под анимацией: шаги, частые ошибки. */
export function TechniqueInline({ exerciseId, open: openProp, bare }: { exerciseId: string; /** управляется снаружи (кнопка на анимации) */ open?: boolean; /** без своей строки-кнопки */ bare?: boolean }) {
  const [openOwn, setOpen] = useState(false);
  const open = openProp ?? openOwn;
  // тот же ключ, что у шторки техники: открытое здесь не грузится там второй раз
  const { data: ex, isLoading } = useQuery({ queryKey: ['exercise', exerciseId], queryFn: () => api.getExercise(exerciseId), enabled: open, staleTime: 30 * 60_000 });
  // клиенту — на «ты», как всё приложение (тексты каталога написаны на «вы»); тренеру — как есть
  const forClient = useApp((s) => s.viewRole === 'client');
  const say = (t: string) => (forClient ? toInformal(t) : t);
  const steps = (ex?.techniqueJson?.steps ?? (ex?.techniqueRu ? [ex.techniqueRu] : [])).map(say);
  const mistakes = (ex?.techniqueJson?.mistakes ?? []).map(say);
  return (
    <div className={open ? 'wx-tech open' : 'wx-tech'} hidden={bare && !open}>
      {!bare && (
      <button type="button" className="wx-tech-toggle" aria-expanded={open} onClick={() => { haptics.selection(); setOpen(!open); }}>
        <Icon name="book" size={15} />
        <span style={{ flex: 1 }}>Как выполнять</span>
        <Icon name="chevron" size={15} style={{ transform: open ? 'rotate(-90deg)' : 'rotate(90deg)', transition: 'transform .2s var(--ease-out)' }} />
      </button>
      )}
      {open && (
        <div className="wx-tech-body">
          {isLoading ? (
            <p className="wx-mute">Загружаю…</p>
          ) : steps.length ? (
            <>
              <ol>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
              {mistakes.length > 0 && (
                <>
                  <div className="wx-tech-warn">Частые ошибки</div>
                  <ul>{mistakes.map((m, i) => <li key={i}>{m}</li>)}</ul>
                </>
              )}
            </>
          ) : (
            <p className="wx-mute">Описания техники пока нет — смотри анимацию и спроси тренера.</p>
          )}
        </div>
      )}
    </div>
  );
}

/** Лучшее за сегодня по упражнению: вес — 1ПМ по формуле, без веса — повторы, на время — секунды. */
export function todayValue(ex: WorkoutExercise): { value: number; kind: 'weight' | 'reps' | 'time'; set: { weight: number; reps: number } } | null {
  const done = ex.sets.filter((s) => s.done && s.reps > 0);
  if (!done.length) return null;
  const top = (list: typeof done, score: (s: (typeof done)[number]) => number) => list.reduce((a, b) => (score(b) > score(a) ? b : a));
  if (isTimedExercise(ex.name)) { const b = top(done, (s) => s.reps); return { value: b.reps, kind: 'time', set: b }; }
  const weighted = done.filter((s) => s.weight > 0);
  if (weighted.length) {
    // сила подхода — расчётный максимум без поправки на «тяжесть»: так же считают «лучше
    // прошлого раза» и «+6 %» в остальных местах экрана (один ответ, а не три — разбор 12.10.2026)
    const b = top(weighted, (s) => estimate1rm(s.weight, s.reps));
    return { value: Math.round(estimate1rm(b.weight, b.reps) * 10) / 10, kind: 'weight', set: b };
  }
  const b = top(done, (s) => s.reps);
  return { value: b.reps, kind: 'reps', set: b };
}

/**
 * Забег с Пунктиром по одному упражнению: лучший подход сегодня против прошлого раза (ex.prev —
 * тот же, что в подсказках экрана). null — подходов ещё нет; 'first' — сравнивать не с чем.
 */
export function exerciseDuel(ex: WorkoutExercise): { verdict: Duel | 'first'; today: NonNullable<ReturnType<typeof todayValue>>; prevValue: number | null } | null {
  const today = todayValue(ex);
  if (!today) return null;
  const prev = ex.prev ?? null;
  const prevValue = prev
    ? (today.kind === 'weight' ? (prev.weight > 0 ? Math.round(estimate1rm(prev.weight, prev.reps) * 10) / 10 : null) : prev.reps)
    : null;
  return { verdict: prevValue != null && prevValue > 0 ? duelVerdict(today.value, prevValue) : 'first', today, prevValue };
}

/**
 * Упражнение сделано — сразу видно, как растёт: лучший подход сегодня крупно («42,5 кг × 8»),
 * рядом прошлый раз теми же словами («в прошлый раз 40 × 8») и разница в процентах; ниже —
 * линия по тренировкам, сегодняшняя точка последней. «Прошлый раз» — тот же, что в подсказках
 * экрана (ex.prev), а не из отдельного запроса: раньше карточка говорила «−5,1 %», а подсказка
 * рядом — «Лучше прошлого раза» (разбор 12.10.2026). Лучший за всё время — жёлтая «Рекорд».
 */
export function ExerciseDoneProgress({ clientId, ex }: { clientId: string; ex: WorkoutExercise }) {
  const { data } = useQuery({ queryKey: ['exercise-progress', clientId], queryFn: () => api.getExerciseProgress(clientId), staleTime: 5 * 60_000 });
  const forClient = useApp((st) => st.viewRole === 'client');
  const ref = useRef<HTMLElement>(null);
  // карточка появляется под нижней полосой — подвозим её в видимую часть
  useEffect(() => { ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, []);
  const duel = exerciseDuel(ex);
  if (!duel) return null;
  const { today } = duel;
  const item = data?.exercises.find((x) => x.exerciseId === ex.exerciseId && x.kind === today.kind);
  const history = item?.sessions.map((s) => s.value) ?? [];
  const prev = ex.prev ?? null;
  // прошлого раза в тренировке нет, а в истории есть — сравниваем с последней записью
  const prevValue = duel.prevValue ?? (history.length ? history[history.length - 1]! : null);
  const verdict: Duel | 'first' = duel.verdict !== 'first' ? duel.verdict : prevValue ? duelVerdict(today.value, prevValue) : 'first';
  const best = Math.max(...history, prevValue ?? 0);
  const record = best > 0 && today.value > best;
  const pct = prevValue ? Math.round(((today.value - prevValue) / prevValue) * 1000) / 10 : null;
  const setTxt = (x: { weight: number; reps: number }) => (today.kind === 'time' ? fmtSeconds(x.reps) : today.kind === 'reps' ? `${x.reps} повт.` : `${fmt(x.weight)} × ${x.reps}`);
  const words = duelWords(verdict, record, forClient, prev ? setTxt(prev) : null);
  // линия по тренировкам: прошлые разы и сегодня последней точкой
  const values = prev && prevValue != null ? [...history.slice(-7, -1), prevValue, today.value] : [...history.slice(-7), today.value];
  return (
    <section ref={ref} className={record ? 'wx-prog record' : 'wx-prog'} aria-label="Сегодня против прошлого раза">
      <div className="wx-prog-head">
        <span className="wx-prog-kicker">
          {record ? <><Icon name="trophy" size={14} /> Рекорд</> : <><Icon name="chart" size={14} /> Прогресс</>}
        </span>
        {pct != null && (
          /* спад — спокойной тушью, не красным: красный здесь значил бы беду, а это «бывает» (BRAND: пропуск не ругаем) */
          <span className={pct > 0.4 ? 'wx-prog-pct up' : pct < -0.4 ? 'wx-prog-pct down' : 'wx-prog-pct'} style={pct < -0.4 ? { color: 'var(--text-dim)' } : undefined}>
            {pct > 0.4 ? '▲' : pct < -0.4 ? '▼' : '='} {pct > 0 ? '+' : ''}{fmt(pct)}%
          </span>
        )}
      </div>
      <div className="wx-prog-main">
        <div>
          {/* крупно — лучший подход сегодня как есть: вес и повторы, без расчётных «≈ кг на раз» */}
          <b className="wx-prog-value">
            {today.kind === 'time' ? fmtSeconds(today.set.reps) : today.kind === 'reps' ? today.set.reps : fmt(today.set.weight)}
            {today.kind === 'weight' && <small>кг × {today.set.reps}</small>}
            {today.kind === 'reps' && <small>повт.</small>}
          </b>
          {/* исход словами: «Сегодня ты впереди себя прошлого», «Вровень», «Прошлый раз был сильнее» */}
          <span className="wx-prog-title">{words.title}</span>
          <span className="wx-prog-sub">{words.sub}</span>
        </div>
        <ProgressLine values={values} />
      </div>
    </section>
  );
}

/** Линия по тренировкам: штрих дорисовывается (stroke-dashoffset), последняя точка — сегодня. */
function ProgressLine({ values }: { values: number[] }) {
  const w = 120;
  const h = 48;
  if (values.length < 2) {
    return (
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="wx-line">
        <circle cx={w - 6} cy={h / 2} r={5} className="wx-line-dot" />
      </svg>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * (w - 12) + 6, h - 6 - ((v - min) / span) * (h - 12)] as const);
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1]!;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="wx-line">
      <path d={d} pathLength={1} className="wx-line-path" />
      <circle cx={last[0]} cy={last[1]} r={5} className="wx-line-dot" />
    </svg>
  );
}

/** Режим зала (по одному подходу): последняя заметка к упражнению — одной строкой. */
export function LatestExerciseNote({ clientId, workoutId, exerciseIds, exerciseId }: { clientId: string; workoutId: string; exerciseIds: string[]; exerciseId: string }) {
  const { data } = useQuery({
    queryKey: ['exercise-notes', clientId, workoutId, exerciseIds.join(',')],
    queryFn: () => api.getExerciseNotes(clientId, exerciseIds, workoutId),
    staleTime: 5 * 60_000,
    enabled: exerciseIds.length > 0,
  });
  const n = data?.notes[exerciseId]?.[0];
  if (!n) return null;
  return (
    <div className="wx-note-line">
      <Icon name="note" size={14} style={{ flexShrink: 0, marginTop: 2 }} />
      <span>{n.text} <small>· {dayLabel(n.date)}</small></span>
    </div>
  );
}
