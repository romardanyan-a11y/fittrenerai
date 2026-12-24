import { useState } from 'react';
import { platesFor, nearestAchievable, warmupLadder, BAR_WEIGHTS, DEFAULT_PLATES, e1rmFromSet, roundToPlate, pluralRu } from '@fit/domain';
import { useOverlay } from '../../store/ui.js';
import { useWorkout } from '../../store/workout.js';
import { useApp } from '../../store/app.js';
import { Sheet, Card, Button, Pill, Segmented, Stepper } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';
import { Odometer } from '../../components/Odometer.js';
import { NumText } from '../../components/NumText.js';
import { haptics } from '../../platform/telegram.js';
import { playSound } from '../../lib/sound.js';

const fmt = (n: number) => String(n).replace('.', ',');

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
  // 25 кг — тот самый красный блина, от которого взят акцент мира
  25: '#d92827', 20: '#3d7bef', 15: '#f0b429', 10: '#3fa96a', 5: '#d8dbe2', 2.5: '#9aa1ae', 1.25: '#6b7180', 0.5: '#4b505c',
};
const PICKER_PLATES = [...DEFAULT_PLATES, 0.5];

/** Запоминаем любимую сборку блинов для конкретного веса (например 20:100 → [20, 20]). */
const PLATES_PREF_KEY = 'fit.plates.byWeight';
function loadSavedPlates(bar: number, weight: number): number[] | null {
  try {
    const map = JSON.parse(localStorage.getItem(PLATES_PREF_KEY) ?? '{}') as Record<string, number[]>;
    const list = map[`${bar}:${weight}`];
    return Array.isArray(list) && list.every((x) => typeof x === 'number' && x > 0) ? list : null;
  } catch {
    return null;
  }
}
function savePlatesPref(bar: number, weight: number, list: number[]) {
  try {
    const map = JSON.parse(localStorage.getItem(PLATES_PREF_KEY) ?? '{}') as Record<string, number[]>;
    map[`${bar}:${weight}`] = list;
    localStorage.setItem(PLATES_PREF_KEY, JSON.stringify(map));
  } catch { /* ignore */ }
}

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
  const setId = ctx.setId ? String(ctx.setId) : '';
  const initialTarget = Number(ctx.weight ?? 0);
  const prevWeight = ctx.prevWeight != null ? Number(ctx.prevWeight) : null;

  const [bar, setBar] = useState<number>(barForExercise(exerciseId));
  // null = авто-раскладка под исходный вес подхода; массив = конкретные блины (своя сборка или сохранённая)
  const [customPlates, setCustomPlates] = useState<number[] | null>(() => loadSavedPlates(barForExercise(exerciseId), initialTarget));
  const [customOpen, setCustomOpen] = useState(false);
  const [customVal, setCustomVal] = useState('');
  const [tab, setTab] = useState<'plates' | 'orm'>('plates');
  const autoSetup = platesFor(initialTarget, bar);
  const perSide = customPlates ?? autoSetup.perSide;
  const total = customPlates != null
    ? Math.round((bar + customPlates.reduce((s, p) => s + p * 2, 0)) * 100) / 100
    : autoSetup.total;
  const approximate = customPlates == null && autoSetup.approximate;
  const target = customPlates != null ? total : initialTarget;
  const near = nearestAchievable(target, bar);
  const ladder = warmupLadder(target, bar);
  const prevSetup = prevWeight != null && prevWeight !== total ? platesFor(prevWeight, bar) : null;

  function addPlate(p: number) {
    if (!Number.isFinite(p) || p <= 0 || p > 100) return;
    const next = [...perSide, Math.round(p * 100) / 100].sort((a, b) => b - a);
    const nextTotal = Math.round((bar + next.reduce((s, x) => s + x * 2, 0)) * 100) / 100;
    if (nextTotal > 500) return;
    setCustomPlates(next);
    savePlatesPref(bar, nextTotal, next);
    haptics.medium();
    playSound('plate');
  }
  function removePlateAt(idx: number) {
    const next = perSide.filter((_, i) => i !== idx);
    const nextTotal = Math.round((bar + next.reduce((s, x) => s + x * 2, 0)) * 100) / 100;
    setCustomPlates(next);
    if (next.length) savePlatesPref(bar, nextTotal, next);
    haptics.light();
    playSound('plate');
  }
  function clearPlates() {
    setCustomPlates([]);
    haptics.light();
    playSound('tap');
  }
  function addCustomPlate() {
    const v = Number(customVal.trim().replace(',', '.'));
    if (!Number.isFinite(v) || v <= 0 || v > 100) { toast('Укажите вес блина от 0,25 до 100 кг'); return; }
    addPlate(v);
    setCustomVal('');
    setCustomOpen(false);
  }
  function applyWeight() {
    if (!exId || !setId) return;
    if (customPlates) savePlatesPref(bar, total, customPlates);
    useWorkout.getState().setSetWeight(exId, setId, total);
    haptics.success();
    playSound('set');
    toast(`В подход поставлено ${fmt(total)} кг`);
    close();
  }

  /** Что доложить/снять относительно прошлого подхода — считаем по одной стороне. */
  const delta = (() => {
    if (!prevSetup) return null;
    const count = (list: number[]) => {
      const m = new Map<number, number>();
      for (const p of list) m.set(p, (m.get(p) ?? 0) + 1);
      return m;
    };
    const now = count(perSide);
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
    toast(`Разминка добавлена: ${pluralRu(ladder.length, 'подход', 'подхода', 'подходов')}`);
    close();
  }

  const tabs = (
    <div style={{ marginBottom: 12 }}>
      <Segmented<'plates' | 'orm'>
        value={tab}
        onChange={setTab}
        options={[{ value: 'plates', label: 'Блины и разминка' }, { value: 'orm', label: 'Максимум на раз' }]}
      />
    </div>
  );

  if (tab === 'orm') {
    return (
      <Sheet open onClose={close} title="Калькулятор максимума">
        {tabs}
        <OneRmCalc
          initialWeight={target > 0 ? target : 60}
          initialReps={Number(ctx.reps ?? 5) || 5}
          onPick={exId && ctx.setId ? (w) => {
            useWorkout.getState().setSetWeight(exId, String(ctx.setId), w);
            toast(`В подход поставлено ${String(w).replace('.', ',')} кг`);
            close();
          } : undefined}
        />
      </Sheet>
    );
  }

  return (
    <Sheet open onClose={close} title={`Штанга · ${fmt(target)} кг`}>
      {tabs}
      {/* интерактивный гриф: тап по блину на грифе — снять, кнопки ниже — накинуть */}
      <Card style={{ padding: '18px 14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3, minHeight: 76 }}>
          <div style={{ width: 30, height: 8, borderRadius: 3, background: 'var(--text-mute)' }} />
          {perSide.length === 0 && (
            <span style={{ fontSize: 13, color: 'var(--text-mute)', marginLeft: 8 }}>только гриф</span>
          )}
          {perSide.map((p, i) => (
            <button
              key={`${p}-${i}`}
              type="button"
              onClick={() => removePlateAt(i)}
              title={`Снять ${fmt(p)} кг с каждой стороны`}
              aria-label={`Снять блин ${fmt(p)} кг`}
              style={{
                border: 'none',
                padding: 0,
                cursor: 'pointer',
                width: p >= 20 ? 18 : p >= 10 ? 14 : 11,
                height: p >= 20 ? 74 : p >= 10 ? 58 : p >= 5 ? 44 : 32,
                borderRadius: 4,
                background: PLATE_COLOR[p] ?? 'var(--text-mute)',
                display: 'grid',
                placeItems: 'center',
                transition: 'transform 0.18s cubic-bezier(0.22, 1.2, 0.36, 1)',
              }}
            >
              <span style={{ fontSize: 8, fontWeight: 700, color: p === 5 ? '#15161a' : '#fff', transform: 'rotate(-90deg)' }}>{fmt(p)}</span>
            </button>
          ))}
        </div>
        <div style={{ textAlign: 'center', marginTop: 12 }}>
          <div className="num" style={{ fontSize: 28, fontWeight: 700 }}>
            <Odometer value={fmt(total)} /> кг
          </div>
          <div className="mono" style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 4 }}>
            {perSide.length
              ? `${bar > 0 ? `${fmt(bar)} + ` : ''}(${perSide.map(fmt).join(' + ')}) × 2 = ${fmt(total)} кг`
              : bar > 0 ? `только гриф ${fmt(bar)} кг` : 'без блинов'}
          </div>
        </div>

        {/* интерактивный набор блинов пальцем: компактная сетка 2×4 + скрытый ввод своего блина */}
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-mute)' }}>Накинуть на сторону · тап по грифу снимает</span>
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                onClick={() => { haptics.selection(); setCustomOpen((o) => !o); }}
                style={{ background: 'none', border: 'none', padding: '2px 4px', fontSize: 12, fontWeight: 600, color: 'var(--text-dim)', cursor: 'pointer' }}
              >
                {customOpen ? 'Скрыть' : '+ Свой'}
              </button>
              {perSide.length > 0 && (
                <button
                  type="button"
                  onClick={clearPlates}
                  style={{ background: 'none', border: 'none', padding: '2px 4px', fontSize: 12, fontWeight: 600, color: 'var(--text-dim)', cursor: 'pointer' }}
                >
                  Снять все
                </button>
              )}
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
            {PICKER_PLATES.map((p) => {
              const bg = PLATE_COLOR[p] ?? 'var(--surface-2)';
              const darkText = p === 5 || p === 15;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => addPlate(p)}
                  style={{
                    minHeight: 40,
                    borderRadius: 11,
                    border: 'none',
                    background: bg,
                    color: darkText ? '#15161a' : '#ffffff',
                    fontWeight: 750,
                    fontSize: 13,
                    cursor: 'pointer',
                    display: 'grid',
                    placeItems: 'center',
                    boxShadow: 'inset 0 -2px 0 rgba(0,0,0,0.16)',
                  }}
                >
                  +{fmt(p)}
                </button>
              );
            })}
          </div>
          {customOpen && (
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
              <input
                type="text"
                inputMode="decimal"
                placeholder="Вес блина, кг (напр. 3 или 7,5)"
                value={customVal}
                onChange={(e) => setCustomVal(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') addCustomPlate(); }}
                style={{
                  flex: 1, minHeight: 40, padding: '0 12px', borderRadius: 11,
                  border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)', fontSize: 14,
                }}
              />
              <Button onClick={addCustomPlate}>Накинуть</Button>
            </div>
          )}
          {exId && setId && total !== initialTarget && (
            <div style={{ marginTop: 12 }}>
              <Button full onClick={applyWeight}>
                Поставить {fmt(total)} кг в подход
              </Button>
            </div>
          )}
        </div>

        {approximate && (
          <Card style={{ marginTop: 12, padding: 12 }}>
            <div style={{ fontSize: 14, fontWeight: 600 }}>{fmt(target)} кг блинами не набирается</div>
            <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 4 }}>
              Ближайшие достижимые: {fmt(near.down)} кг или {fmt(near.up)} кг.
            </div>
          </Card>
        )}
      </Card>

      {/* что доложить относительно прошлого подхода */}
      {delta && (delta.add.length > 0 || delta.remove.length > 0) && (
        <Card style={{ marginTop: 10, padding: 12 }}>
          <div style={{ fontSize: 13, color: 'var(--text-mute)', marginBottom: 6 }}>
            Относительно прошлого подхода ({fmt(prevWeight ?? 0)} кг)
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {delta.add.map((p, i) => (
              <Pill key={`a${i}`} color="var(--ready)" bg="var(--volt-soft)">+ {fmt(p)} кг на сторону</Pill>
            ))}
            {delta.remove.map((p, i) => (
              <Pill key={`r${i}`} color="var(--fatigued)">− {fmt(p)} кг на сторону</Pill>
            ))}
          </div>
        </Card>
      )}

      {/* гриф — запоминается на упражнение */}
      <div style={{ fontSize: 13, color: 'var(--text-mute)', margin: '16px 0 8px' }}>Гриф</div>
      <div style={{ display: 'flex', gap: 6 }}>
        {BAR_WEIGHTS.map((b) => (
          <button
            key={b}
            onClick={() => { setBar(b); if (exerciseId) saveBar(exerciseId, b); }}
            style={{
              flex: 1, minHeight: 40, borderRadius: 10, fontSize: 14, fontWeight: 600,
              border: `1px solid ${bar === b ? 'var(--text)' : 'var(--line)'}`,
              background: bar === b ? 'var(--volt-soft)' : 'var(--surface)',
              color: bar === b ? 'var(--text)' : 'var(--text-dim)',
            }}
          >
            {b === 0 ? 'без' : `${fmt(b)} кг`}
          </button>
        ))}
      </div>

      {/* разминочная лесенка */}
      {ladder.length > 0 && (
        <>
          <div style={{ fontSize: 13, color: 'var(--text-mute)', margin: '18px 0 8px' }}>
            Разминка до {fmt(target)} кг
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
                <span className="num" style={{ fontSize: 15, fontWeight: 650, minWidth: 58 }}><NumText value={wset.weightKg} /> кг</span>
                <span style={{ fontSize: 14, color: 'var(--text-dim)' }}>× {wset.reps}</span>
                <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--text-mute)' }}>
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

const PERCENTS = [100, 95, 90, 85, 80, 75, 70, 65, 60, 50];

/**
 * 1ПМ по подходу и таблица рабочих весов. Тренер спрашивает «сколько он пожмёт
 * на раз?» и «какой вес на 5 по 80 %?» — оба ответа на одном экране, с весом,
 * округлённым до блинов. Тап по строке ставит вес в текущий подход.
 */
function OneRmCalc({ initialWeight, initialReps, onPick }: { initialWeight: number; initialReps: number; onPick?: (w: number) => void }) {
  const [weight, setWeight] = useState(initialWeight);
  const [reps, setReps] = useState(Math.min(15, Math.max(1, initialReps)));
  const orm = Math.round(e1rmFromSet(weight, reps) * 2) / 2;
  return (
    <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Card style={{ padding: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 10 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', fontWeight: 600 }}>Вес, кг</span>
            <input
              inputMode="decimal"
              defaultValue={String(initialWeight)}
              onChange={(e) => { const v = Number(e.target.value.replace(',', '.')); if (Number.isFinite(v) && v >= 0 && v <= 600) setWeight(v); }}
              className="mono"
              style={{ minHeight: 44, borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)', fontSize: 18, fontWeight: 650, textAlign: 'center' }}
            />
          </label>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', fontWeight: 600 }}>Повторов</span>
            <Stepper value={reps} width={40} onStep={(d) => setReps((r) => Math.min(15, Math.max(1, r + d)))} />
          </div>
        </div>
        <div style={{ textAlign: 'center', marginTop: 14 }}>
          <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', fontWeight: 600 }}>Максимум на раз</div>
          <div key={orm} className="display mono" style={{ fontSize: 40, fontWeight: 650, color: 'var(--text)', animation: 'count-pop .35s var(--ease-quick)' }}>
            {String(orm).replace('.', ',')} <span style={{ fontSize: 18 }}>кг</span>
          </div>
          <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>по формуле Эпли · точнее всего до 10 повторов</div>
        </div>
      </Card>
      <Card style={{ padding: 4 }}>
        {PERCENTS.map((p, i) => {
          const w = roundToPlate((orm * p) / 100);
          const r = p === 100 ? 1 : Math.max(1, Math.round(30 * (100 / p - 1)));
          const row = (
            <>
              <span className="mono" style={{ width: 52, fontWeight: 650, color: p >= 85 ? 'var(--fatigued)' : p >= 70 ? 'var(--partial)' : 'var(--ready)' }}>{p}%</span>
              <span className="mono" style={{ flex: 1, fontWeight: 650, fontSize: 'var(--t-md)' }}>{String(w).replace('.', ',')} кг</span>
              <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>~{r} повт.</span>
            </>
          );
          const style: React.CSSProperties = {
            display: 'flex', alignItems: 'center', gap: 8, width: '100%', minHeight: 44, padding: '0 10px',
            borderTop: i === 0 ? 'none' : '1px solid var(--line)', background: 'transparent', color: 'var(--text)', textAlign: 'left',
          };
          return onPick ? (
            <button key={p} onClick={() => onPick(w)} style={{ ...style, border: 0, borderTop: style.borderTop }}>{row}</button>
          ) : (
            <div key={p} style={style}>{row}</div>
          );
        })}
      </Card>
      {onPick && <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', textAlign: 'center' }}>Тап по строке — поставить вес в подход</div>}
    </div>
  );
}
