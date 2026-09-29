import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import type { WorkoutExercise, WorkoutSet } from '@fit/shared';
import { formatClock, platesFor, warmupLadder } from '@fit/domain';
import { EXERCISES, MUSCLE_GROUPS } from '@fit/shared/data';
import { useWorkout } from '../store/workout.js';
import { backButton, haptics } from '../platform/telegram.js';
import { Icon } from './Icon.js';
import { Sheet, ListCard, ListRow } from './ui.js';

/**
 * Тренировка клиента по одному упражнению — как в «Роме» (выбор владельца,
 * сентябрь 2026). Сверху — чипы упражнений, в центре — одно упражнение: схема,
 * какие мышцы работают, крупно рабочий вес с блинами на грифе, разминка,
 * подходы (текущий — с крупными «−/+»), «Как прошло?». Внизу — одна большая
 * кнопка «Подход N из M готов», во время отдыха над ней — таблетка таймера.
 *
 * Тренер ведёт тренировку листом (ему нужна вся картина сразу), а человеку в
 * зале нужно одно: что делать прямо сейчас.
 */

type Props = {
  title: string;
  onExit: () => void;
  onList: () => void;
  onAdd: () => void;
  onFinish: () => void;
  finishing: boolean;
  onTech: (ex: WorkoutExercise) => void;
  onEditWeight: (exId: string, setId: string, current: number) => void;
  onEditReps: (exId: string, setId: string, current: number) => void;
};

const byOrder = (a: WorkoutExercise, b: WorkoutExercise) => a.orderIndex - b.orderIndex;
const fmt = (n: number) => String(n).replace('.', ',');
const muscleName = (slug: string) => MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
const restTxt = (s: number) => (s >= 120 ? `${fmt(Math.round((s / 60) * 10) / 10)} мин` : `${s} с`);
const shortName = (n: string) => (n.length > 16 ? `${n.split(' ')[0]}` : n);

/** Цвета блинов, как на реальных: 25 — красный, 20 — синий, 15 — жёлтый, 10 — зелёный. */
const PLATE: Record<string, { bg: string; h: number; w?: number }> = {
  '25': { bg: 'var(--c-red)', h: 48 }, '20': { bg: 'var(--c-blue)', h: 48 }, '15': { bg: 'var(--c-yellow)', h: 42 },
  '10': { bg: 'var(--c-green)', h: 35 }, '5': { bg: '#e9eae6', h: 27 }, '2.5': { bg: '#8e969d', h: 21, w: 7 }, '1.25': { bg: '#8e969d', h: 16, w: 6 },
};

function isBarbell(ex: WorkoutExercise): boolean {
  const cat = EXERCISES.find((e) => e.id === ex.exerciseId);
  if (cat) return cat.equipment.includes('barbell');
  return /штанг/i.test(ex.name);
}

const RATES: Array<{ key: string; label: string; rpe: number }> = [
  { key: 'easy', label: 'Легко', rpe: 6.5 },
  { key: 'ok', label: 'Как надо', rpe: 8 },
  { key: 'hard', label: 'Тяжело', rpe: 9.5 },
];

export function FocusWorkout({ title, onExit, onList, onAdd, onFinish, finishing, onTech, onEditWeight, onEditReps }: Props) {
  const workout = useWorkout((s) => s.workout);
  const rest = useWorkout((s) => s.rest);
  const elapsed = useWorkout((s) => s.elapsedSec);
  const toggleSetDone = useWorkout((s) => s.toggleSetDone);
  const stepSetWeight = useWorkout((s) => s.stepSetWeight);
  const stepSetReps = useWorkout((s) => s.stepSetReps);
  const rateExercise = useWorkout((s) => s.rateExercise);
  const addRest = useWorkout((s) => s.addRest);
  const skipRest = useWorkout((s) => s.skipRest);

  const exs = useMemo(() => [...(workout?.exercises ?? [])].sort(byOrder), [workout?.exercises]);
  const firstOpen = exs.findIndex((e) => e.sets.some((s) => !s.done));
  const [focus, setFocus] = useState(() => Math.max(0, firstOpen));
  const [menu, setMenu] = useState(false);
  const idx = Math.min(focus, Math.max(0, exs.length - 1));
  const ex = exs[idx];

  // «Назад» Telegram — выход с экрана тренировки, как стрелка в шапке
  useEffect(() => {
    backButton.show(onExit);
    return () => backButton.hide();
  }, [onExit]);

  // экран не гаснет между подходами (где браузер это умеет)
  useEffect(() => {
    let lock: { release?: () => Promise<void> } | null = null;
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
      nav.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => undefined);
    } catch { /* нет API — не страшно */ }
    return () => { lock?.release?.().catch(() => undefined); };
  }, []);

  const allSets = exs.flatMap((e) => e.sets);
  const done = allSets.filter((s) => s.done).length;
  const allDone = allSets.length > 0 && done === allSets.length;
  const curIdx = ex ? ex.sets.findIndex((s) => !s.done) : -1;
  const cur = ex && curIdx >= 0 ? ex.sets[curIdx] : undefined;
  const nextOpen = exs.findIndex((e, i) => i !== idx && e.sets.some((s) => !s.done));

  function markDone() {
    if (!ex || !cur?.id) return;
    haptics.impact('medium');
    toggleSetDone(ex.id, cur.id);
  }

  function goTo(i: number) {
    haptics.selection();
    setFocus(i);
    window.scrollTo({ top: 0 });
  }

  const doneOfEx = ex ? ex.sets.filter((s) => s.done).length : 0;
  const plannedReps = cur?.reps ?? ex?.sets[ex.sets.length - 1]?.reps ?? 0;
  const weight = cur?.weight ?? ex?.sets[0]?.weight ?? 0;
  const bar = ex ? isBarbell(ex) : false;
  const plates = bar && weight > 20 ? platesFor(weight, 20) : null;
  // до 60 кг лесенка выходит бессмысленной (22,5×3 к рабочим 40) — там хватает пустого грифа
  const warm = bar && doneOfEx === 0 && weight >= 60 ? warmupLadder(weight, 20) : [];
  const lastRpe = ex?.sets.filter((s) => s.done).at(-1)?.rpe ?? null;
  const rated = RATES.find((r) => lastRpe != null && Math.abs(r.rpe - lastRpe) < 0.01)?.key ?? null;

  return (
    <div
      role="dialog"
      aria-label="Тренировка"
      style={{
        position: 'fixed', inset: 0, zIndex: 850, maxWidth: 420, margin: '0 auto', overflowY: 'auto',
        background: 'var(--bg-grad), var(--bg)', paddingBottom: 'calc(120px + env(safe-area-inset-bottom, 0px))',
      }}
    >
      {/* шапка: назад, день и прогресс, меню */}
      <div style={{ position: 'sticky', top: 0, zIndex: 5, background: 'var(--bg)', paddingTop: 'env(safe-area-inset-top, 0px)' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '48px 1fr 48px', alignItems: 'center', padding: '6px 8px 4px' }}>
          <button onClick={onExit} aria-label="Назад" style={iconBtn}>
            <Icon name="back" size={22} strokeWidth={2} />
          </button>
          <div style={{ textAlign: 'center', lineHeight: 1.2, minWidth: 0 }}>
            <b style={{ fontSize: 16, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</b>
            <span style={{ fontSize: 12.5, color: 'var(--text-mute)' }}>{formatClock(elapsed)} · {done} из {allSets.length} подходов</span>
          </div>
          <button onClick={() => setMenu(true)} aria-label="Действия" style={iconBtn}>
            <Icon name="more" size={22} />
          </button>
        </div>
        <div style={{ height: 3, background: 'var(--line)', margin: '0 16px', borderRadius: 2, overflow: 'hidden' }}>
          <i style={{ display: 'block', height: '100%', background: 'var(--c-green)', width: `${allSets.length ? (done / allSets.length) * 100 : 0}%`, transition: 'width .6s var(--ease-out)' }} />
        </div>
        {/* чипы упражнений: сделанные — с галочкой, текущее — залито */}
        <div role="tablist" style={{ display: 'flex', gap: 6, overflowX: 'auto', scrollbarWidth: 'none', padding: '12px 16px 6px' }}>
          {exs.map((e, i) => {
            const eDone = e.sets.length > 0 && e.sets.every((s) => s.done);
            const act = i === idx;
            return (
              <button
                key={e.id}
                role="tab"
                aria-selected={act}
                onClick={() => goTo(i)}
                style={{
                  flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 7, height: 40, borderRadius: 999, border: 0,
                  padding: '0 13px 0 5px', fontSize: 14, fontWeight: 500,
                  background: act ? 'var(--text)' : 'var(--surface)', color: act ? 'var(--bg)' : eDone ? 'var(--text-mute)' : 'var(--text)',
                  boxShadow: act ? undefined : 'var(--card-shadow)',
                }}
              >
                <span style={{
                  minWidth: 30, height: 30, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700,
                  background: act ? 'var(--bg)' : eDone ? 'var(--c-green)' : 'var(--surface-2)', color: act ? 'var(--text)' : eDone ? '#fff' : 'var(--text)',
                }}>
                  {eDone ? <Icon name="check" size={14} strokeWidth={3} /> : i + 1}
                </span>
                {shortName(e.name)}
              </button>
            );
          })}
        </div>
      </div>

      <div style={{ padding: '4px 16px 0' }}>
        {!ex ? (
          <div style={{ ...card, marginTop: 10, color: 'var(--text-mute)' }}>
            Упражнений пока нет.{' '}
            <button onClick={onAdd} style={linkBtn}>Добавить упражнение</button>
          </div>
        ) : (
          <article key={ex.id} style={{ ...card, marginTop: 10, borderRadius: 26, padding: '18px 16px 16px', animation: 'gym-in .28s var(--ease-out)' }}>
            <p style={{ margin: '0 0 4px', fontSize: 13.5, color: 'var(--text-mute)', fontWeight: 500, display: 'flex', alignItems: 'center', gap: 7 }}>
              <i style={{ width: 9, height: 9, borderRadius: 999, background: bar ? 'var(--c-red)' : 'var(--c-blue)' }} />
              {ex.supersetGroup ? 'Суперсет · ' : ''}Упражнение {idx + 1} из {exs.length}
            </p>
            <h2 className="display" style={{ fontSize: 22, fontWeight: 600, lineHeight: 1.2, margin: '2px 0 6px', overflowWrap: 'anywhere' }}>{ex.name}</h2>
            <p style={{ margin: 0, fontSize: 15, color: 'var(--text-mute)' }}>
              <b style={{ color: 'var(--text)' }}>{ex.sets.length} × {plannedReps}</b>
              {ex.restSeconds ? `, отдых ${restTxt(ex.restSeconds)}` : ''}
              {ex.prev ? ` · в прошлый раз ${fmt(ex.prev.weight)}×${ex.prev.reps}` : ''}
            </p>

            {/* какие мышцы работают и техника */}
            <button
              onClick={() => onTech(ex)}
              style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', marginTop: 12, padding: '10px 12px', border: 0, borderRadius: 18, background: 'var(--surface-2)', color: 'var(--text)', textAlign: 'left' }}
            >
              <span style={{ width: 34, height: 34, borderRadius: 11, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface)' }}>
                <Icon name="muscle" size={18} />
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--text-mute)' }}>Работают</span>
                <b style={{ fontSize: 14.5, lineHeight: 1.3 }}>{ex.muscles.map(muscleName).join(', ') || 'смотри технику'}</b>
              </span>
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-blue)', flexShrink: 0 }}>Техника</span>
            </button>

            {/* рабочий вес крупно и блины на грифе */}
            {!allDone && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, margin: '16px 0 4px', padding: '14px 16px', background: 'var(--surface-2)', borderRadius: 20, minHeight: 92 }}>
                <div>
                  <span className="display" style={{ display: 'block', fontSize: weight > 0 ? 48 : 30, fontWeight: 700, lineHeight: 1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums', color: weight > 0 ? 'var(--text)' : 'var(--text-mute)' }}>
                    {weight > 0 ? fmt(weight) : 'свой вес'}
                  </span>
                  <span style={{ display: 'block', fontSize: 13, color: 'var(--text-mute)', marginTop: 5 }}>{weight > 0 ? 'кг' : 'без отягощения'}</span>
                </div>
                {plates && plates.perSide.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, minWidth: 0 }}>
                    <div aria-hidden style={{ display: 'flex', flexDirection: 'row-reverse', alignItems: 'center', height: 50, position: 'relative', paddingRight: 10 }}>
                      <span style={{ position: 'absolute', left: -12, right: 0, top: '50%', height: 7, marginTop: -3.5, background: '#8e969d', borderRadius: 3 }} />
                      {plates.perSide.map((p, i) => {
                        const st = PLATE[String(p)] ?? PLATE['1.25']!;
                        return <i key={i} style={{ position: 'relative', width: st.w ?? 10, height: st.h, borderRadius: 2.5, marginLeft: 2, background: st.bg, boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.14)' }} />;
                      })}
                    </div>
                    <small style={{ fontSize: 11.5, color: 'var(--text-mute)', textAlign: 'right', lineHeight: 1.25 }}>
                      {plates.perSide.map(fmt).join(' + ')}<br />на каждую сторону, гриф 20
                    </small>
                  </div>
                )}
              </div>
            )}

            {warm.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <b style={{ fontSize: 13, color: 'var(--text-mute)', fontWeight: 600 }}>Разминка</b>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                  {warm.map((w, i) => (
                    <span key={i} style={{ background: 'var(--surface-2)', borderRadius: 999, padding: '5px 11px', fontSize: 13.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                      {fmt(w.weightKg)}×{w.reps}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* подходы: сделанные, текущий (крупные −/+), следующие */}
            <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 7 }}>
              {ex.sets.map((s, i) => (
                i === curIdx && cur?.id ? (
                  <CurrentSet
                    key={s.id ?? i}
                    index={i}
                    total={ex.sets.length}
                    set={cur}
                    onW={(d) => stepSetWeight(ex.id, cur.id!, d)}
                    onR={(d) => stepSetReps(ex.id, cur.id!, d)}
                    onTapW={() => onEditWeight(ex.id, cur.id!, cur.weight)}
                    onTapR={() => onEditReps(ex.id, cur.id!, cur.reps)}
                  />
                ) : s.done ? (
                  <button
                    key={s.id ?? i}
                    onClick={() => s.id && toggleSetDone(ex.id, s.id)}
                    aria-label={`Подход ${i + 1} сделан — снять отметку, чтобы изменить`}
                    style={{ ...setRow, background: 'var(--surface-2)' }}
                  >
                    <span style={{ ...setNum, background: 'var(--c-green)', color: '#fff', boxShadow: 'none' }}><Icon name="check" size={13} strokeWidth={3} /></span>
                    <span style={{ flex: 1, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{s.weight > 0 ? `${fmt(s.weight)} кг × ` : ''}{s.reps}</span>
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--c-green-text)' }}>изменить</span>
                  </button>
                ) : (
                  <div key={s.id ?? i} style={{ ...setRow, background: 'transparent', boxShadow: 'inset 0 0 0 1.5px var(--line)', color: 'var(--text-mute)' }}>
                    <span style={setNum}>{i + 1}</span>
                    <span style={{ flex: 1, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{s.weight > 0 ? `${fmt(s.weight)} кг × ` : ''}{s.reps}</span>
                  </div>
                )
              ))}
            </div>

            {doneOfEx > 0 && (
              <div role="group" aria-label="Как прошло упражнение" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 14, alignItems: 'center' }}>
                <span style={{ flex: '0 0 100%', fontSize: 13.5, color: 'var(--text-mute)', margin: '0 0 2px 2px' }}>Как прошло?</span>
                {RATES.map((r) => (
                  <button
                    key={r.key}
                    aria-pressed={rated === r.key}
                    onClick={() => rateExercise(ex.id, r.rpe)}
                    style={{
                      flex: 1, border: 0, height: 42, borderRadius: 13, fontSize: 14, fontWeight: 600,
                      background: rated === r.key ? 'var(--text)' : 'var(--surface-2)', color: rated === r.key ? 'var(--bg)' : 'var(--text)',
                    }}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            )}
          </article>
        )}
      </div>

      {/* таймер отдыха — таблетка над главной кнопкой */}
      {rest.active && (
        <div
          role="timer"
          style={{
            position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 'calc(88px + env(safe-area-inset-bottom, 0px))', zIndex: 9,
            display: 'flex', alignItems: 'center', gap: 8, padding: 6, borderRadius: 999, maxWidth: 'calc(100% - 24px)',
            background: rest.left <= 0 ? 'var(--c-green)' : 'var(--text)', color: 'var(--bg)', boxShadow: '0 8px 30px rgba(0,0,0,.25)',
            animation: 'gym-in .3s var(--ease-spring)',
          }}
        >
          <svg width={40} height={40} viewBox="0 0 40 40" aria-hidden style={{ transform: 'rotate(-90deg)', flexShrink: 0 }}>
            <circle cx={20} cy={20} r={16} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth={4} />
            <circle cx={20} cy={20} r={16} fill="none" stroke="var(--c-yellow)" strokeWidth={4} strokeLinecap="round"
              strokeDasharray={100.53} strokeDashoffset={100.53 * (1 - Math.max(0, rest.left) / Math.max(1, rest.total))}
              style={{ transition: 'stroke-dashoffset .3s linear' }} />
          </svg>
          <span className="display" style={{ fontSize: 19, fontWeight: 600, fontVariantNumeric: 'tabular-nums', minWidth: 58 }}>{formatClock(Math.max(0, rest.left))}</span>
          <span style={{ fontSize: 12.5, opacity: 0.8, maxWidth: 120, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>отдых</span>
          <button onClick={() => addRest(30)} style={pillBtn}>+30</button>
          <button onClick={skipRest} aria-label="Закончить отдых" style={pillBtn}>✕</button>
        </div>
      )}

      {/* одна главная кнопка */}
      <div style={{ position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 0, width: '100%', maxWidth: 420, zIndex: 8, padding: '14px 16px calc(12px + env(safe-area-inset-bottom, 0px))', background: 'linear-gradient(to top, var(--bg) 72%, transparent)' }}>
        {allDone ? (
          <button onClick={onFinish} disabled={finishing} style={{ ...cta, background: 'var(--c-green)', color: '#fff' }}>
            <Icon name="check" size={20} strokeWidth={2.6} />
            {finishing ? 'Сохраняем…' : 'Завершить тренировку'}
          </button>
        ) : cur ? (
          <button onClick={markDone} style={cta}>
            <Icon name="check" size={20} strokeWidth={2.6} />
            Подход {curIdx + 1} из {ex!.sets.length} готов
          </button>
        ) : nextOpen >= 0 ? (
          <button onClick={() => goTo(nextOpen)} style={cta}>
            Дальше: {shortName(exs[nextOpen]!.name)}
            <Icon name="chevron" size={20} strokeWidth={2.4} />
          </button>
        ) : (
          <button onClick={onAdd} style={cta}>Добавить упражнение</button>
        )}
      </div>

      <Sheet local open={menu} onClose={() => setMenu(false)} title="Тренировка">
        <ListCard style={{ background: 'var(--surface-2)' }}>
          <ListRow first onClick={() => { setMenu(false); onAdd(); }}>
            <Icon name="plus" size={18} /> <span style={{ fontWeight: 600 }}>Добавить упражнение</span>
          </ListRow>
          <ListRow onClick={() => { setMenu(false); onList(); }}>
            <Icon name="doc" size={18} /> <span style={{ fontWeight: 600 }}>Показать списком</span>
          </ListRow>
          <ListRow onClick={() => { setMenu(false); onFinish(); }}>
            <Icon name="check" size={18} /> <span style={{ fontWeight: 600 }}>{finishing ? 'Сохраняем…' : 'Завершить тренировку'}</span>
          </ListRow>
        </ListCard>
      </Sheet>
    </div>
  );
}

/** Текущий подход: два крупных поля «−/+» — вес и повторы; тап по числу — ввести. */
function CurrentSet({ index, total, set, onW, onR, onTapW, onTapR }: {
  index: number; total: number; set: WorkoutSet;
  onW: (d: 1 | -1) => void; onR: (d: 1 | -1) => void; onTapW: () => void; onTapR: () => void;
}) {
  return (
    <div style={{ borderRadius: 20, padding: 12, background: 'var(--surface-2)', boxShadow: 'inset 0 0 0 2px var(--text)', animation: 'gym-in .3s var(--ease-out)' }}>
      <div style={{ fontSize: 13.5, fontWeight: 700, margin: '0 0 10px 2px' }}>Подход {index + 1} из {total}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Stepper label="Вес, кг" value={fmt(set.weight)} onMinus={() => onW(-1)} onPlus={() => onW(1)} onTap={onTapW} />
        <Stepper label="Повторы" value={String(set.reps)} onMinus={() => onR(-1)} onPlus={() => onR(1)} onTap={onTapR} />
      </div>
    </div>
  );
}

function Stepper({ label, value, onMinus, onPlus, onTap }: { label: string; value: string; onMinus: () => void; onPlus: () => void; onTap: () => void }) {
  return (
    <div style={{ minWidth: 0 }}>
      <span style={{ display: 'block', fontSize: 12, color: 'var(--text-mute)', margin: '0 0 5px 2px' }}>{label}</span>
      <div style={{ display: 'grid', gridTemplateColumns: '38px minmax(0, 1fr) 38px', height: 58, borderRadius: 15, background: 'var(--surface)', boxShadow: 'inset 0 0 0 1px var(--line)', overflow: 'hidden' }}>
        <button onClick={onMinus} aria-label={`Меньше: ${label}`} style={stepBtn}>−</button>
        <button onClick={onTap} aria-label={`Ввести: ${label}`} style={{ border: 0, background: 'transparent', color: 'var(--text)', fontSize: 21, fontWeight: 700, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em', padding: 0, minWidth: 0 }}>
          {value}
        </button>
        <button onClick={onPlus} aria-label={`Больше: ${label}`} style={stepBtn}>+</button>
      </div>
    </div>
  );
}

const iconBtn: React.CSSProperties = { width: 44, height: 44, border: 0, background: 'transparent', borderRadius: 12, display: 'grid', placeItems: 'center', color: 'var(--text)' };
const card: React.CSSProperties = { background: 'var(--surface)', borderRadius: 22, padding: 16, boxShadow: 'var(--card-shadow)' };
const linkBtn: React.CSSProperties = { border: 0, background: 'transparent', color: 'var(--c-blue)', fontWeight: 600, padding: 0 };
const setRow: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 12, width: '100%', border: 0, textAlign: 'left', height: 52, borderRadius: 15, padding: '0 14px', fontSize: 16, color: 'var(--text)' };
const setNum: React.CSSProperties = { width: 24, height: 24, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: 12.5, fontWeight: 700, color: 'var(--text-mute)', boxShadow: 'inset 0 0 0 1.5px var(--line)', flexShrink: 0 };
const stepBtn: React.CSSProperties = { border: 0, background: 'transparent', fontSize: 26, fontWeight: 400, color: 'var(--text)' };
const cta: React.CSSProperties = { width: '100%', height: 58, borderRadius: 18, border: 0, background: 'var(--text)', color: 'var(--bg)', fontSize: 17, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 };
const pillBtn: React.CSSProperties = { border: 0, background: 'rgba(127,127,127,.25)', color: 'inherit', borderRadius: 999, height: 38, minWidth: 38, padding: '0 11px', fontSize: 14, fontWeight: 600 };
