import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { estimate1rm, liftTrend, pluralRu, repMaxTable, searchByName, type LiftTrendReading } from '@fit/domain';
import { fmtSeconds } from '@fit/shared';
import { api } from '../api/index.js';
import type { ExerciseProgressItem } from '../api/types.js';
import { haptics } from '../platform/telegram.js';
import { useOverlay } from '../store/ui.js';
import { useApp } from '../store/app.js';
import { Button, Card, LoadError, Sheet, Skeleton, SearchField, Stepper, EmptyState, MoreButton } from './ui.js';
import { toFormal } from './energy/insights.js';
import { TrendChart } from './TrendChart.js';
import { TechniqueThumb } from './TechniqueThumb.js';
import { Icon } from './Icon.js';

/*
 * Прогресс по КАЖДОМУ упражнению (просьба владельца): раньше «Прогресс» показывал
 * несколько частых упражнений и пять базовых движений, остальное пропадало. Здесь —
 * всё, что человек делал, с мини-графиком и ростом за месяц. Значение тренировки —
 * лучший подход, переведённый в максимум на раз (1ПМ): «80 × 8» и «85 × 6» сравнимы.
 */

const kg = (n: number) => `${String(Math.round(n * 10) / 10).replace('.', ',')} кг`;

/** Значение тренировки: «около 101 кг» клиенту, «≈ 101 кг» тренеру, «12 повт.», «1:30». */
export function progressValue(item: Pick<ExerciseProgressItem, 'kind'>, v: number, forClient: boolean): string {
  if (item.kind === 'time') return fmtSeconds(v);
  if (item.kind === 'reps') return `${v} повт.`;
  return `${forClient ? 'около' : '≈'} ${kg(v)}`;
}

/** Рост словами и цветом: за месяц, а если истории меньше — с начала. */
function TrendBadge({ item }: { item: ExerciseProgressItem }) {
  const pct = item.monthPct ?? item.changePct;
  if (pct == null) return <span style={{ fontSize: 13, color: 'var(--text-mute)', fontWeight: 600 }}>первые разы</span>;
  // период словами: рядом на других экранах «темп в месяц» и «с начала» — числа разные, и это не спор
  const period = item.monthPct != null ? 'за месяц' : 'с начала';
  const up = pct > 0.4;
  const down = pct < -0.4;
  const color = up ? 'var(--c-green-text)' : down ? 'var(--c-red)' : 'var(--text-mute)';
  return (
    <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
      <span className="mono" style={{
        display: 'inline-flex', alignItems: 'center', gap: 3, padding: '3px 8px', borderRadius: 999, fontSize: 13, fontWeight: 650,
        // статус — тоном подписи на лунке, без цветной заливки (Quiet Status)
        color, background: 'var(--surface-2)',
      }}>
        {up ? '▲' : down ? '▼' : '='} {pct > 0 ? '+' : ''}{String(pct).replace('.', ',')}%
      </span>
      <span style={{ fontSize: 12, color: 'var(--text-mute)' }}>{period}</span>
    </span>
  );
}

/** Мини-график по тренировкам: линия без осей, последняя точка — кружком. */
export function Sparkline({ values, width = 64, height = 26 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2) return <span style={{ width, height, display: 'inline-block' }} />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * (width - 4) + 2, height - 3 - ((v - min) / span) * (height - 6)] as const);
  const up = values[values.length - 1]! >= values[0]!;
  const color = up ? 'var(--c-green)' : 'var(--c-red)';
  const last = pts[pts.length - 1]!;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden style={{ flexShrink: 0 }}>
      {/* линия дорисовывается мелом при появлении (Strava Year in Sport: линия = усилие) */}
      <polyline className="spark-draw" pathLength={1} points={pts.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke={color} strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" />
      <circle className="spark-dot" cx={last[0]} cy={last[1]} r={2.8} fill={color} />
    </svg>
  );
}

const VERDICT_WORD: Record<'up' | 'flat' | 'down', string> = { up: 'растёт', flat: 'стоит', down: 'падает' };
const VERDICT_ORDER = { up: 0, flat: 1, down: 2, few: 3 } as const;
const VERDICT_SHOWN = 4;

/**
 * «Расту ли я»: какие упражнения растут, а какие стоят, — наклоном максимума по последним
 * тренировкам. Сначала рост, потом то, с чем делать: один совет, чтобы не читать лекцию.
 */
export function LiftVerdictCard({ clientId, forClient }: { clientId: string; forClient: boolean }) {
  const { data, isLoading, isError, error, refetch } = useQuery({ queryKey: ['exercise-progress', clientId], queryFn: () => api.getExerciseProgress(clientId) });
  const [all, setAll] = useState(false);
  const rows = useMemo(() => {
    const today = new Date().toLocaleDateString('en-CA');
    return (data?.exercises ?? [])
      .filter((e) => e.kind === 'weight')
      .map((item) => ({ item, trend: liftTrend(item.sessions.map((x) => ({ at: x.date, e1rm: x.value })), { today }) }));
  }, [data]);

  const title = 'Что растёт, а что стоит';
  const head = <div style={{ fontWeight: 650, fontSize: 16 }}>{title}</div>;
  if (isError) return <Card style={{ marginTop: 12 }}>{head}<LoadError compact what="рост упражнений" error={error} onRetry={() => void refetch()} /></Card>;
  if (isLoading) return <Skeleton height={140} radius={22} style={{ marginTop: 12 }} />;

  const known = rows
    .filter((r): r is { item: ExerciseProgressItem; trend: LiftTrendReading & { verdict: 'up' | 'flat' | 'down' } } => r.trend.verdict !== 'few')
    .sort((a, b) => VERDICT_ORDER[a.trend.verdict] - VERDICT_ORDER[b.trend.verdict] || Math.abs(b.trend.pctPerMonth ?? 0) - Math.abs(a.trend.pctPerMonth ?? 0));
  const few = rows.length - known.length;
  if (!known.length) {
    return (
      <Card style={{ marginTop: 12 }}>
        {head}
        <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.45, marginTop: 4 }}>
          {rows.length
            ? 'Для вывода нужно три тренировки одного упражнения за неделю или дольше.'
            : forClient
              ? 'Заверши три тренировки с одним упражнением и весом: здесь появится, что растёт, а что стоит.'
              : 'После трёх тренировок с одним упражнением и весом здесь появится, что растёт, а что стоит.'}
        </div>
      </Card>
    );
  }

  const up = known.filter((r) => r.trend.verdict === 'up');
  // сверху не только победы: то, с чем можно что-то сделать, тоже должно быть видно сразу
  const shown = all || known.length <= VERDICT_SHOWN
    ? known
    : [...up.slice(0, 2), ...known.filter((r) => r.trend.verdict !== 'up').slice(0, 2)].concat(up.slice(2)).slice(0, VERDICT_SHOWN);
  const advice = known.find((r) => r.trend.advice);

  return (
    <Card style={{ marginTop: 12, paddingBottom: 8 }}>
      {head}
      <div style={{ fontSize: 14, color: 'var(--text-dim)', marginTop: 2 }}>
        {up.length
          ? `${up.length % 10 === 1 && up.length % 100 !== 11 ? 'Растёт' : 'Растут'} ${up.length} из ${pluralRu(known.length, 'упражнения', 'упражнений', 'упражнений')}`
          : `Пока без роста: ${pluralRu(known.length, 'упражнение', 'упражнения', 'упражнений')}`}
      </div>
      <div style={{ marginTop: 6 }}>
        {shown.map(({ item, trend }, i) => (
          <button
            key={item.exerciseId}
            type="button"
            onClick={() => useOverlay.getState().show('exercise-stats', { clientId, exerciseId: item.exerciseId, name: item.name })}
            style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 52, padding: '6px 0', border: 0, borderTop: i ? '1px solid var(--line)' : 'none', background: 'none', color: 'var(--text)', textAlign: 'left' }}
          >
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 'var(--t-md)', fontWeight: 600, overflowWrap: 'anywhere' }}>{item.name}</span>
              <span style={{ display: 'block', fontSize: 'var(--t-sm)', color: trend.verdict === 'up' ? 'var(--c-green-text)' : 'var(--text-mute)', marginTop: 1 }}>{VERDICT_WORD[trend.verdict]}</span>
            </span>
            <span className="mono" style={{ flexShrink: 0, fontSize: 'var(--t-sm)', fontWeight: 650, color: trend.verdict === 'up' ? 'var(--c-green-text)' : 'var(--text)', textAlign: 'right' }}>
              {pct(trend.pctPerMonth)}
              <span style={{ display: 'block', fontWeight: 500, color: 'var(--text-mute)', fontFamily: 'var(--font-ui)' }}>темп в месяц</span>
            </span>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </button>
        ))}
      </div>
      {known.length > VERDICT_SHOWN && (
        <MoreButton full open={all} onClick={() => setAll((v) => !v)} style={{ marginTop: 4 }}>
          {all ? 'Свернуть' : `Показать все · ${known.length}`}
        </MoreButton>
      )}
      {advice && (
        <div style={{ margin: '8px 0 6px', padding: '10px 12px', borderRadius: 14, background: 'var(--surface-2)', fontSize: 14, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
          <b style={{ fontWeight: 650 }}>{advice.item.name}.</b> {forClient ? advice.trend.advice : toFormal(advice.trend.advice!)}
        </div>
      )}
      {few > 0 && (
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', margin: '6px 0 6px', lineHeight: 1.4 }}>
          Ещё {pluralRu(few, 'упражнение', 'упражнения', 'упражнений')}: пока мало тренировок для вывода.
        </div>
      )}
    </Card>
  );
}

const pct = (v: number | null) => {
  if (v == null) return '';
  const n = String(Math.abs(Math.round(v * 10) / 10)).replace('.', ',');
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${n}\u00a0%`;
};

/** Все упражнения из истории: поиск, мини-график, рост; тап — подробно и калькулятор. */
const SHOWN = 5;

export function ExerciseProgressList({ clientId }: { clientId: string }) {
  const { data, isLoading } = useQuery({ queryKey: ['exercise-progress', clientId], queryFn: () => api.getExerciseProgress(clientId) });
  const forClient = useApp((s) => s.viewRole === 'client');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<ExerciseProgressItem | null>(null);
  // сначала пять — остальное по кнопке: длинный список карточек делал «Прогресс» трёхэкранным
  const [expanded, setExpanded] = useState(false);
  const list = useMemo(() => {
    const all = data?.exercises ?? [];
    const needle = q.trim().toLowerCase();
    return needle ? searchByName(all, needle, (x) => x.name) : all;
  }, [data, q]);
  const all = data?.exercises ?? [];
  const growing = all.filter((x) => (x.monthPct ?? x.changePct ?? 0) > 0.4).length;

  if (isLoading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {[0, 1, 2].map((i) => <Skeleton key={i} height={64} radius={16} />)}
      </div>
    );
  }
  if (!all.length) {
    return (
      <EmptyState
        icon="chart"
        title="Прогресс появится после тренировок"
        description="Каждое упражнение получит свой график: лучший подход каждой тренировки, переведённый в максимум на раз."
      />
    );
  }
  return (
    <>
      <div style={{ fontSize: 14, color: 'var(--text-mute)', margin: '0 2px 10px', lineHeight: 1.45 }}>
        {all.length} {plural(all.length, 'упражнение', 'упражнения', 'упражнений')} в истории
        {growing ? ` · ${growing === all.length ? (all.length === 1 ? 'растёт' : 'растут все') : `растут ${growing}`}` : ''}
      </div>
      {all.length > 7 && <SearchField value={q} onChange={setQ} placeholder="Найти упражнение" style={{ marginBottom: 10 }} />}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {(expanded || q.trim() || list.length <= SHOWN + 2 ? list : list.slice(0, SHOWN)).map((item) => {
          const lastSess = item.sessions[item.sessions.length - 1];
          return (
            <button
              key={item.exerciseId}
              onClick={() => { haptics.selection(); setOpen(item); }}
              style={{
                display: 'flex', alignItems: 'center', gap: 12, padding: 10, borderRadius: 18, border: 0, textAlign: 'left',
                background: 'var(--surface)', boxShadow: 'var(--card-shadow)', color: 'var(--text)', width: '100%',
              }}
            >
              <TechniqueThumb mediaId={item.mediaId} exerciseId={item.exerciseId} size={46} radius={12} bordered={false} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{item.name}</div>
                <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 3 }}>
                  {item.kind === 'weight' && lastSess ? `${kg(lastSess.weightKg).replace(' кг', '')} × ${lastSess.reps} · ${progressValue(item, item.last, forClient)}` : progressValue(item, item.last, forClient)}
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 5, flexShrink: 0 }}>
                <Sparkline values={item.sessions.map((x) => x.value)} />
                <TrendBadge item={item} />
              </div>
            </button>
          );
        })}
        {!list.length && <div style={{ fontSize: 14, color: 'var(--text-mute)', padding: '6px 2px' }}>Ничего не нашлось</div>}
        {/* прятать одно-два упражнения за кнопкой нет смысла — сворачиваем от восьми */}
        {!expanded && !q.trim() && list.length > SHOWN + 2 && (
          <MoreButton full onClick={() => setExpanded(true)}>Показать все · {list.length}</MoreButton>
        )}
      </div>
      <ExerciseProgressSheet item={open} clientId={clientId} onClose={() => setOpen(null)} />
    </>
  );
}

/** Одно упражнение: график по тренировкам, старт / лучшее / сейчас, лучшие подходы, калькулятор. */
function ExerciseProgressSheet({ item, clientId, onClose }: { item: ExerciseProgressItem | null; clientId: string; onClose: () => void }) {
  const forClient = useApp((s) => s.viewRole === 'client');
  // шторка доигрывает уход — держим последнее упражнение
  const kept = useRef<ExerciseProgressItem | null>(item);
  if (item) kept.current = item;
  const it = item ?? kept.current;
  const last = it?.sessions[it.sessions.length - 1];
  return (
    <Sheet local open={!!item} onClose={onClose} title={it?.name ?? ''}>
      {it && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginBottom: 12 }}>
            <Stat label="старт" value={progressValue(it, it.first, forClient)} />
            <Stat label="лучшее" value={progressValue(it, it.best, forClient)} />
            <Stat label="сейчас" value={progressValue(it, it.last, forClient)} accent />
          </div>
          <Button full variant="surface" style={{ marginBottom: 12 }} onClick={() => { onClose(); useOverlay.getState().show('exercise-stats', { clientId, exerciseId: it.exerciseId, name: it.name }); }}>
            Страница упражнения
          </Button>
          {it.sessions.length >= 2 && (
            <Card style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 14, color: 'var(--text-mute)', marginBottom: 6 }}>
                {it.kind === 'weight' ? 'Максимум на раз по тренировкам' : it.kind === 'time' ? 'Лучшее время по тренировкам' : 'Лучшие повторы по тренировкам'}
              </div>
              <TrendChart points={it.sessions.map((x) => ({ label: x.date.slice(5).split('-').reverse().join('.'), value: x.value }))} unit={it.kind === 'weight' ? ' кг' : it.kind === 'time' ? ' с' : ''} height={140} headline deltaNote="с начала" />
            </Card>
          )}
          {it.kind === 'weight' && <RepRecords sessions={it.sessions} />}
          <div style={{ fontSize: 14, fontWeight: 650, margin: '4px 2px 8px' }}>Лучший подход тренировки</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 14 }}>
            {[...it.sessions].reverse().slice(0, 8).map((x, i) => (
              <div key={`${x.date}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 14, padding: '7px 10px', borderRadius: 12, background: 'var(--surface-2)' }}>
                <span style={{ color: 'var(--text-mute)' }}>{x.date.split('-').reverse().join('.')}</span>
                <b className="mono">{it.kind === 'weight' ? `${kg(x.weightKg).replace(' кг', '')} × ${x.reps}` : it.kind === 'time' ? fmtSeconds(x.reps) : `${x.reps} повт.`}</b>
              </div>
            ))}
          </div>
          {it.kind === 'weight' && last && <RepMaxCalculator weight={last.weightKg} reps={last.reps} />}
        </>
      )}
    </Sheet>
  );
}

/**
 * Лучший вес на каждое число повторов — как «Set Records» у Hevy: «на 5 — 85 кг» говорит
 * больше, чем один расчётный максимум. Строим по лучшим подходам тренировок.
 */
function RepRecords({ sessions }: { sessions: ExerciseProgressItem['sessions'] }) {
  const best = new Map<number, { kg: number; date: string }>();
  for (const x of sessions) {
    if (!(x.weightKg > 0) || !(x.reps > 0) || x.reps > 20) continue;
    const cur = best.get(x.reps);
    if (!cur || x.weightKg > cur.kg) best.set(x.reps, { kg: x.weightKg, date: x.date });
  }
  const rows = [...best].sort((a, b) => a[0] - b[0]).slice(0, 6);
  if (rows.length < 2) return null;
  return (
    <>
      <div style={{ fontSize: 14, fontWeight: 650, margin: '4px 2px 8px' }}>Лучший вес на N повторов</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 6, marginBottom: 14 }}>
        {rows.map(([reps, r]) => (
          <div key={reps} style={{ padding: '8px 10px', borderRadius: 12, background: 'var(--surface-2)' }}>
            <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>на {reps} {plural(reps, 'повтор', 'повтора', 'повторов')}</div>
            <b className="mono" style={{ fontSize: 15 }}>{kg(r.kg)}</b>
            <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 1 }}>{r.date.split('-').reverse().slice(0, 2).join('.')}</div>
          </div>
        ))}
      </div>
    </>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div style={{ background: 'var(--surface-2)', borderRadius: 14, padding: '10px 10px 9px', minWidth: 0 }}>
      <div className="display" style={{ fontSize: 16, fontWeight: 600, color: accent ? 'var(--text)' : 'var(--text-dim)', overflowWrap: 'anywhere' }}>{value}</div>
      <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 2 }}>{label}</div>
    </div>
  );
}

/**
 * Калькулятор максимума: «вес × повторы» → максимум на раз и тот же уровень силы на
 * любое число повторов. Запас (сколько ещё мог бы) учитывается: «8 с запасом 2» — как 10.
 */
export function RepMaxCalculator({ weight: w0 = 60, reps: r0 = 8 }: { weight?: number; reps?: number }) {
  const forClient = useApp((s) => s.viewRole === 'client');
  const [weight, setWeight] = useState(w0 || 60);
  const [reps, setReps] = useState(r0 || 8);
  const [rir, setRir] = useState(0);
  const one = estimate1rm(weight, reps, rir);
  // шаг снаряда: лёгкие веса — гантели по 1 кг, тяжёлые — штанга по 2,5
  const step = weight < 30 ? 1 : 2.5;
  const table = repMaxTable(weight, reps, { rir, step });
  return (
    <Card>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 650, fontSize: 15 }}>
        <Icon name="bolt" size={16} /> Калькулятор максимума
      </div>
      <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 4, lineHeight: 1.45 }}>
        Введи подход — покажу максимум на раз и тот же уровень силы на другое число повторов.
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 12 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>Вес</span>
        <Stepper value={weight} onStep={(d) => setWeight((x) => Math.max(1, Math.round((x + d * step) * 10) / 10))} format={(v) => kg(v)} width={84} />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 8 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>Повторы</span>
        <Stepper value={reps} onStep={(d) => setReps((x) => Math.min(20, Math.max(1, x + d)))} format={(v) => `${v}`} width={84} />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 8 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>Запас</span>
        <div style={{ display: 'flex', gap: 4 }}>
          {[0, 1, 2, 3].map((v) => (
            <button
              key={v}
              onClick={() => { haptics.selection(); setRir(v); }}
              style={{
                minWidth: 40, minHeight: 36, borderRadius: 10, border: '1px solid var(--line)', fontWeight: 600, fontSize: 14,
                background: rir === v ? 'var(--text)' : 'var(--surface-2)', color: rir === v ? 'var(--bg)' : 'var(--text-dim)',
              }}
            >
              {v === 0 ? 'отказ' : v}
            </button>
          ))}
        </div>
      </div>
      <div style={{ textAlign: 'center', margin: '16px 0 10px' }}>
        <div style={{ fontSize: 14, color: 'var(--text-mute)' }}>максимум на раз</div>
        <div className="display" style={{ fontSize: 34, fontWeight: 600, lineHeight: 1.1 }}>{forClient ? 'около' : '≈'} {kg(one)}</div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(88px, 1fr))', gap: 6 }}>
        {table.map((row) => (
          <div key={row.reps} style={{
            padding: '8px 10px', borderRadius: 12, textAlign: 'center',
            background: 'var(--surface-2)', boxShadow: row.reps === reps ? 'inset 0 0 0 1.5px var(--text)' : undefined,
          }}>
            <div className="mono" style={{ fontSize: 15, fontWeight: 650 }}>{kg(row.weightKg).replace(' кг', '')}</div>
            <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>× {row.reps}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
