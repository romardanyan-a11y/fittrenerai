import { useState } from 'react';
import { platesFor, nearestAchievable, warmupLadder, BAR_WEIGHTS, DEFAULT_PLATES } from '@fit/domain';
import { useOverlay } from '../../store/ui.js';
import { useWorkout } from '../../store/workout.js';
import { useApp } from '../../store/app.js';
import { Sheet, Card, Button, Pill } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

/** Настройка грифа запоминается на упражнение: у жима свой гриф, у тяги свой. */
const BAR_KEY = 'fit.bar.byExercise';

function loadBars(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(BAR_KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}
export function barForExercise(exerciseId: string): number {
  return loadBars()[exerciseId] ?? 20;
}
function saveBar(exerciseId: string, bar: number) {
  try {
    localStorage.setItem(BAR_KEY, JSON.stringify({ ...loadBars(), [exerciseId]: bar }));
  } catch { /* приватный режим — просто не запоминаем */ }
}

const PLATE_COLOR: Record<number, string> = {
  25: '#e2453c', 20: '#3d7bef', 15: '#f0b429', 10: '#3fa96a', 5: '#d8dbe2', 2.5: '#9aa1ae', 1.25: '#6b7180',
};

/**
 * Калькулятор блинов и разминки.
 *
 * Отличия от того, что делают конкуренты: показываем не только раскладку, но и
 * разницу с предыдущим подходом («добавь по 2.5 с каждой стороны»), честно
 * говорим, если вес не набирается блинами, и тут же предлагаем ближайшие
 * достижимые. Разминочная лесенка добавляется в тренировку одним тапом.
 */
export function PlateSheet() {
  const { ctx, close } = useOverlay();
  const toast = useApp((s) => s.toast);
  const exerciseId = (ctx.exerciseId as string) ?? '';
  const exId = (ctx.exId as string) ?? '';
  const target = Number(ctx.weight ?? 0);
  const prevWeight = ctx.prevWeight != null ? Number(ctx.prevWeight) : null;

  const [bar, setBar] = useState<number>(barForExercise(exerciseId));
  const setup = platesFor(target, bar);
  const near = nearestAchievable(target, bar);
  const ladder = warmupLadder(target, bar);
  const prevSetup = prevWeight != null && prevWeight !== target ? platesFor(prevWeight, bar) : null;

  /** Что доложить/снять относительно прошлого подхода — считаем по одной стороне. */
  const delta = (() => {
    if (!prevSetup) return null;
    const count = (list: number[]) => {
      const m = new Map<number, number>();
      for (const p of list) m.set(p, (m.get(p) ?? 0) + 1);
      return m;
    };
    const now = count(setup.perSide);
    const was = count(prevSetup.perSide);
    const add: number[] = [];
    const remove: number[] = [];
    for (const p of DEFAULT_PLATES) {
      const d = (now.get(p) ?? 0) - (was.get(p) ?? 0);
      for (let i = 0; i < Math.abs(d); i++) (d > 0 ? add : remove).push(p);
    }
    return { add, remove };
  })();

  function addWarmup() {
    const st = useWorkout.getState();
    if (!st.workout || !exId) { toast('Разминку можно добавить во время тренировки'); return; }
    st.prependWarmup(exId, ladder.map((w) => ({ weight: w.weightKg, reps: w.reps })));
    toast(`Разминка добавлена: ${ladder.length} подхода`);
    close();
  }

  return (
    <Sheet open onClose={close} title={`Штанга · ${target} кг`}>
      {/* визуализация: гриф с блинами на одну сторону */}
      <Card style={{ padding: '18px 14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3, minHeight: 76 }}>
          <div style={{ width: 30, height: 8, borderRadius: 3, background: 'var(--text-mute)' }} />
          {setup.perSide.length === 0 && (
            <span style={{ fontSize: 12, color: 'var(--text-mute)', marginLeft: 8 }}>только гриф</span>
          )}
          {setup.perSide.map((p, i) => (
            <div
              key={`${p}-${i}`}
              title={`${p} кг`}
              style={{
                width: p >= 20 ? 15 : p >= 10 ? 12 : 9,
                height: p >= 20 ? 72 : p >= 10 ? 56 : p >= 5 ? 42 : 30,
                borderRadius: 3,
                background: PLATE_COLOR[p] ?? 'var(--text-mute)',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <span style={{ fontSize: 8, fontWeight: 800, color: '#0b0f06', transform: 'rotate(-90deg)' }}>{p}</span>
            </div>
          ))}
        </div>
        <div style={{ textAlign: 'center', marginTop: 12 }}>
          <div className="num" style={{ fontSize: 24, fontWeight: 800 }}>{setup.total} кг</div>
          <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 4 }}>
            гриф {bar} кг + {setup.perSide.length ? `${setup.perSide.join(' + ')} на сторону` : 'без блинов'}
          </div>
        </div>

        {setup.approximate && (
          <Card accent="var(--partial)" style={{ marginTop: 12, padding: 12 }}>
            <div style={{ fontSize: 13, fontWeight: 700 }}>{target} кг блинами не набирается</div>
            <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4 }}>
              Ближайшие достижимые: {near.down} кг или {near.up} кг.
            </div>
          </Card>
        )}
      </Card>

      {/* что доложить относительно прошлого подхода */}
      {delta && (delta.add.length > 0 || delta.remove.length > 0) && (
        <Card style={{ marginTop: 10, padding: 12 }}>
          <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 6 }}>
            Относительно прошлого подхода ({prevWeight} кг)
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {delta.add.map((p, i) => (
              <Pill key={`a${i}`} color="var(--ready)" bg="var(--volt-soft)">+ {p} кг на сторону</Pill>
            ))}
            {delta.remove.map((p, i) => (
              <Pill key={`r${i}`} color="var(--fatigued)">− {p} кг на сторону</Pill>
            ))}
          </div>
        </Card>
      )}

      {/* гриф — запоминается на упражнение */}
      <div style={{ fontSize: 12, color: 'var(--text-mute)', margin: '16px 0 8px' }}>Гриф</div>
      <div style={{ display: 'flex', gap: 6 }}>
        {BAR_WEIGHTS.map((b) => (
          <button
            key={b}
            onClick={() => { setBar(b); if (exerciseId) saveBar(exerciseId, b); }}
            style={{
              flex: 1, minHeight: 40, borderRadius: 10, fontSize: 13, fontWeight: 700,
              border: `1px solid ${bar === b ? 'var(--volt)' : 'var(--line)'}`,
              background: bar === b ? 'var(--volt-soft)' : 'var(--surface)',
              color: bar === b ? 'var(--volt)' : 'var(--text-dim)',
            }}
          >
            {b === 0 ? 'без' : `${b} кг`}
          </button>
        ))}
      </div>

      {/* разминочная лесенка */}
      {ladder.length > 0 && (
        <>
          <div style={{ fontSize: 12, color: 'var(--text-mute)', margin: '18px 0 8px' }}>
            Разминка до {target} кг
          </div>
          <Card style={{ padding: 12 }}>
            {ladder.map((wset, i) => (
              <div
                key={i}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10,
                  padding: '7px 0', borderBottom: i < ladder.length - 1 ? '1px solid var(--line-2)' : 'none',
                }}
              >
                <span className="num" style={{ fontSize: 15, fontWeight: 800, minWidth: 58 }}>{wset.weightKg} кг</span>
                <span style={{ fontSize: 13, color: 'var(--text-dim)' }}>× {wset.reps}</span>
                <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-mute)' }}>
                  {wset.percent === 0 ? 'гриф' : `${Math.round(wset.percent * 100)}%`}
                </span>
              </div>
            ))}
            <Button full variant="surface" style={{ marginTop: 12 }} onClick={addWarmup}>
              <Icon name="plus" size={16} /> Добавить разминку в тренировку
            </Button>
          </Card>
        </>
      )}
    </Sheet>
  );
}
