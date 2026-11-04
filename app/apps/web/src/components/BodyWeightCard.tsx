import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { bodyWeightTrend, dayNumber, pluralRu, weeklyRateKg, weightDirection, weightTrendLine, type WeightTrendPoint } from '@fit/domain';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';
import { Card, LoadError, SectionTitle, Skeleton, textFieldStyle } from './ui.js';
import { Icon } from './Icon.js';
import { signed, weighInsOf } from './energy/insights.js';

const fmt = (n: number) => String(n).replace('.', ',');
const localDay = (d: Date) => d.toLocaleDateString('en-CA');
/** На графике — последние 8 недель: дальше линия уже ничего не подскажет. */
const CHART_DAYS = 56;

/** Вес с линией тренда: то, что есть, и скорость. Одно место расчёта для обеих карточек. */
function useWeightLine(clientId: string) {
  const query = useQuery({ queryKey: ['measurements', clientId], queryFn: () => api.getMeasurements(clientId) });
  const today = localDay(new Date());
  const { line, rate } = useMemo(() => {
    const l = weightTrendLine(weighInsOf(query.data ?? []));
    return { line: l, rate: weeklyRateKg(l, { today }) };
  }, [query.data, today]);
  return { ...query, line, rate, today };
}

/** Точки за последние 8 недель; истории свежее нет — последние записи, какие есть. */
function recentLine(line: WeightTrendPoint[], today: string): WeightTrendPoint[] {
  const now = dayNumber(today);
  const recent = now == null ? line : line.filter((p) => now - (dayNumber(p.date) ?? 0) <= CHART_DAYS);
  return recent.length >= 2 ? recent : line.slice(-12);
}

/** Скорость словами и цветом: в сторону цели — зелёным; не в сторону цели — тушью, без упрёка. */
function rateTone(rate: number | null, dir: number): string {
  return rate != null && rate !== 0 && dir !== 0 && Math.sign(rate) === dir ? 'var(--c-green-text)' : 'var(--text)';
}

/**
 * Вес для первого экрана «Прогресса»: где он сейчас без скачков воды и куда идёт.
 * Запись и подробности — во вкладке «Тело», туда ведёт касание.
 */
export function WeightTrendCard({ clientId, onOpen }: { clientId: string; onOpen: () => void }) {
  const { line, rate, today, isLoading, isError, error, refetch } = useWeightLine(clientId);
  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId) });
  const forClient = useApp((s) => s.viewRole === 'client');
  const title = <div style={{ fontWeight: 650, fontSize: 16 }}>Вес без скачков воды</div>;
  if (isError) return <Card style={{ marginTop: 12 }}>{title}<LoadError compact what="вес" error={error} onRetry={() => void refetch()} /></Card>;
  if (isLoading) return <Skeleton height={110} radius={22} style={{ marginTop: 12 }} />;
  const last = line[line.length - 1];
  return (
    <Card style={{ marginTop: 12 }} onClick={onOpen} ariaLabel={last ? `Вес ${fmt(Math.round(last.trend * 10) / 10)} килограмма, открыть вкладку «Тело»` : 'Записать вес'}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        {title}
        <Icon name="chevron" size={16} color="var(--text-mute)" />
      </div>
      {!last ? (
        <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.45, marginTop: 4 }}>
          {forClient ? 'Запиши вес утром: с четырёх взвешиваний за две недели будет видно, куда он идёт.' : 'С четырёх взвешиваний за две недели здесь будет видно, куда идёт вес.'}
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 10, marginTop: 4 }}>
            <b className="mono" style={{ fontSize: 24, fontWeight: 650, lineHeight: 1.15 }}>{fmt(Math.round(last.trend * 10) / 10)} кг</b>
            {rate != null && <span className="mono" style={{ fontSize: 15, fontWeight: 650, color: rateTone(rate, weightDirection(client?.primaryGoal)) }}>{signed(rate)} кг в неделю</span>}
          </div>
          {rate == null && <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.45, marginTop: 2 }}>Скорость появится с четырёх взвешиваний за две недели.</div>}
          {line.length > 1 && <WeightChart line={recentLine(line, today)} height={56} />}
        </>
      )}
    </Card>
  );
}

/**
 * Запись веса: прошлое значение уже в поле, совпало — одно касание. Поле заполнено само,
 * поэтому при вводе число выделяется целиком и заменяется, а не дописывается.
 */
export function QuickWeight({ clientId, onSaved }: { clientId: string; onSaved?: (kg: number) => void }) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const forClient = useApp((s) => s.viewRole === 'client');
  const { data: list = [] } = useQuery({ queryKey: ['measurements', clientId], queryFn: () => api.getMeasurements(clientId) });
  // пока человек не правил поле, в нём последний вес; после записи — снова последний
  const [edited, setEdited] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const today = localDay(new Date());
  const last = useMemo(() => bodyWeightTrend(weighInsOf(list), today).last, [list, today]);
  const value = edited ?? (last ? fmt(last.kg) : '');
  const loggedToday = last?.date === today;
  const sameAsToday = loggedToday && value === fmt(last!.kg);

  async function save() {
    if (lock.current) return;
    const kg = Number(value.replace(',', '.'));
    if (!Number.isFinite(kg) || kg < 20 || kg > 400) {
      toast(forClient ? 'Введи вес в килограммах, например 72,4' : 'Введите вес в килограммах, например 72,4');
      return;
    }
    lock.current = true;
    setSaving(true);
    try {
      const rounded = Math.round(kg * 10) / 10;
      await api.addMeasurement(clientId, { measuredAt: new Date().toISOString(), weightKg: rounded });
      haptics.success();
      // вес в карточке клиента меняет и нормы белка и воды в «Режиме дня»
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['measurements', clientId] }),
        qc.invalidateQueries({ queryKey: ['progress', clientId] }),
        qc.invalidateQueries({ queryKey: ['client', clientId] }),
        qc.invalidateQueries({ queryKey: ['me-client'] }),
      ]);
      setEdited(null);
      toast(`Вес ${fmt(rounded)} кг записан`);
      onSaved?.(rounded);
    } catch (e) {
      toast(errorText(e));
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          inputMode="decimal"
          value={value}
          onChange={(e) => setEdited(e.target.value.replace(/[^\d.,]/g, '').slice(0, 5))}
          onFocus={(e) => { try { e.target.select(); } catch { /* выделение не везде доступно */ } }}
          placeholder="вес утром, кг"
          aria-label="Вес сегодня, кг"
          style={{ ...textFieldStyle, flex: 1, minWidth: 0 }}
        />
        <button
          type="submit"
          disabled={saving || !value || sameAsToday}
          style={{ flex: '0 0 auto', border: 0, borderRadius: 14, padding: '0 16px', height: 48, fontWeight: 600, fontSize: 15, background: 'var(--text)', color: 'var(--bg)', opacity: saving || !value || sameAsToday ? 0.45 : 1 }}
        >
          {loggedToday ? 'Обновить' : 'Записать'}
        </button>
      </div>
      {last && edited == null && (
        <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 6 }}>
          {loggedToday ? 'Сегодня уже записан' : `В поле вес ${last.date === localDay(new Date(Date.now() - 86_400_000)) ? 'со вчера' : 'с прошлого раза'}: поправь, если изменился`}
        </div>
      )}
    </form>
  );
}

/**
 * Вес на главной: поле уже с прошлым весом, одно касание — записано (R05.3). Сегодня записан —
 * блока нет: повторно на главной его делать нечего, поправить можно в «Прогрессе».
 */
export function HomeWeightBlock({ clientId }: { clientId: string }) {
  const { data: list } = useQuery({ queryKey: ['measurements', clientId], queryFn: () => api.getMeasurements(clientId) });
  if (!list) return null;
  const today = localDay(new Date());
  if (bodyWeightTrend(weighInsOf(list), today).last?.date === today) return null;
  return (
    <Card style={{ padding: '12px 14px' }}>
      <div style={{ fontWeight: 650, fontSize: 15, marginBottom: 8 }}>Вес сегодня</div>
      <QuickWeight clientId={clientId} />
    </Card>
  );
}

/**
 * «Вес тела» из «Ромы»: среднее за 7 дней, изменение к прошлой неделе, кривая за
 * три недели и запись веса в одно касание. Разовое взвешивание врёт на ±1 кг из-за
 * воды — решать по нему, идёт ли набор, нельзя; по средним за неделю — можно.
 */
export function BodyWeightCard({ clientId }: { clientId: string }) {
  const { data: list = [], line, rate, today: lineToday, isError, error, refetch } = useWeightLine(clientId);
  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId) });

  const today = localDay(new Date());
  const t = bodyWeightTrend(weighInsOf(list), today);
  const dir = weightDirection(client?.primaryGoal);
  // цвет разницы — по цели: при наборе рост хорош, при снижении — наоборот
  const deltaTone = t.delta == null || t.delta === 0 || dir === 0 ? 'var(--text)' : Math.sign(t.delta) === dir ? 'var(--c-green-text)' : 'var(--c-red)';

  const hint = dir > 0
    // в процентах веса, как у снижения: девушке 58 кг «0,5 кг в неделю» — почти 1 %, это уже в жир
    ? `При наборе — плюс 0,25–0,5 % веса в неделю${t.avg7 ? `, около ${fmt(Math.round(t.avg7 * 0.0025 * 10) / 10)}–${fmt(Math.round(t.avg7 * 0.005 * 10) / 10)} кг` : ''}. Быстрее обычно уходит в жир.`
    : dir < 0
      ? `При снижении — минус 0,5–1 % веса в неделю${t.avg7 ? `, около ${fmt(Math.round(t.avg7 * 0.005 * 10) / 10)}–${fmt(Math.round(t.avg7 * 0.01 * 10) / 10)} кг` : ''}: так уходит жир, а не мышцы.`
      : 'Взвешиваться лучше утром натощак 3–7 раз в неделю: среднее сгладит скачки воды.';

  return (
    <>
      <SectionTitle icon="scale">Вес тела</SectionTitle>
      <div style={{ background: 'var(--surface)', borderRadius: 22, padding: 16, boxShadow: 'var(--card-shadow)' }}>
        {isError && <LoadError compact what="вес" error={error} onRetry={() => void refetch()} />}
        {t.avg7 != null && (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 10, marginBottom: 12 }}>
            <Tile value={fmt(t.avg7)} label="среднее за 7 дней, кг" />
            <Tile
              value={t.delta == null ? '—' : `${t.delta > 0 ? '+' : t.delta < 0 ? '−' : ''}${fmt(Math.abs(t.delta))}`}
              tone={deltaTone}
              label="кг к прошлой неделе"
            />
          </div>
        )}
        {line.length > 1 && (
          <>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, fontSize: 14, marginBottom: 4 }}>
              <span style={{ color: 'var(--text-dim)' }}>Скорость</span>
              {rate != null
                ? <b className="mono" style={{ fontWeight: 650, color: rateTone(rate, dir) }}>{signed(rate)} кг в неделю</b>
                : <span style={{ color: 'var(--text-mute)', textAlign: 'right' }}>нужно {pluralRu(4, 'взвешивание', 'взвешивания', 'взвешиваний')} за 2 недели</span>}
            </div>
            <WeightChart line={recentLine(line, lineToday)} height={92} labels />
            <div style={{ display: 'flex', gap: 14, fontSize: 12, color: 'var(--text-mute)', marginTop: 4 }}>
              <span><i aria-hidden style={{ display: 'inline-block', width: 14, height: 2, borderRadius: 1, background: 'var(--text)', verticalAlign: 'middle', marginRight: 5 }} />тренд</span>
              <span><i aria-hidden style={{ display: 'inline-block', width: 6, height: 6, borderRadius: 3, background: 'var(--text-mute)', verticalAlign: 'middle', marginRight: 5 }} />взвешивания</span>
            </div>
          </>
        )}
        {/* «когда будет результат» датой (15.10.2026): если неделя идёт в сторону цели —
            где вес будет через 4 недели в том же темпе. Только при 3+ взвешиваниях за неделю:
            по одному-двум разница — это вода, а не тренд */}
        {t.avg7 != null && t.delta != null && t.days7 >= 3 && dir !== 0 && Math.sign(t.delta) === dir && Math.abs(t.delta) >= 0.1 && Math.abs(t.delta) <= 1.5 && (() => {
          const at = new Date(Date.now() + 28 * 86_400_000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
          const kg = Math.round((t.avg7 + t.delta * 4) * 10) / 10;
          return (
            <p style={{ margin: '10px 0 0', padding: '10px 12px', borderRadius: 14, background: 'var(--surface-2)', fontSize: 14, lineHeight: 1.4, fontWeight: 600 }}>
              В том же темпе к {at} — около {fmt(kg)} кг
              <span style={{ display: 'block', fontSize: 14, fontWeight: 500, color: 'var(--text-mute)', marginTop: 2 }}>{t.delta > 0 ? '+' : '−'}{fmt(Math.abs(t.delta))} кг в неделю по средним</span>
            </p>
          );
        })()}
        <p style={{ margin: t.avg7 != null ? '10px 0 12px' : '0 0 12px', fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.45 }}>{hint}</p>
        <QuickWeight clientId={clientId} />
      </div>
    </>
  );
}

function Tile({ value, label, tone }: { value: string; label: string; tone?: string }) {
  return (
    <div style={{ background: 'var(--surface-2)', borderRadius: 16, padding: 12, minWidth: 0 }}>
      <b className="display" style={{ display: 'block', fontSize: 24, fontWeight: 600, lineHeight: 1.1, color: tone ?? 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>{value}</b>
      <span style={{ display: 'block', fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.3, marginTop: 3 }}>{label}</span>
    </div>
  );
}

/**
 * Вес и линия тренда на одной оси времени: точки прыгают от воды и еды, линия показывает,
 * куда вес идёт на самом деле. Цвет нейтральный — хорошо ли вверх, решает цель, а не график.
 */
function WeightChart({ line, height, labels }: { line: WeightTrendPoint[]; height: number; labels?: boolean }) {
  const w = 320;
  const pad = 6;
  const bottom = labels ? 24 : 4;
  const days = line.map((p) => dayNumber(p.date) ?? 0);
  const values = line.flatMap((p) => [p.kg, p.trend]);
  const mn = Math.min(...values);
  const range = Math.max(Math.max(...values) - mn, 0.5);
  const span = Math.max(days[days.length - 1]! - days[0]!, 1);
  const x = (i: number) => pad + ((days[i]! - days[0]!) / span) * (w - pad * 2);
  const y = (v: number) => pad + (1 - (v - mn) / range) * (height - pad - bottom);
  const path = line.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.trend).toFixed(1)}`).join(' ');
  const last = line[line.length - 1]!;
  const dm = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
  return (
    <svg viewBox={`0 0 ${w} ${height}`} role="img" aria-label={`Линия тренда веса: с ${fmt(Math.round(line[0]!.trend * 10) / 10)} до ${fmt(Math.round(last.trend * 10) / 10)} кг`} style={{ display: 'block', width: '100%', height, marginTop: 6 }}>
      {line.map((p, i) => <circle key={p.date} cx={x(i)} cy={y(p.kg)} r={2.2} fill="var(--text-mute)" opacity={0.55} />)}
      <path d={path} fill="none" stroke="var(--text)" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(line.length - 1)} cy={y(last.trend)} r={3.6} fill="var(--text)" />
      {labels && (
        <>
          <text x={pad} y={height - 4} fontSize={12} fill="var(--text-mute)">{dm(line[0]!.date)}</text>
          <text x={w - pad} y={height - 4} fontSize={12} fill="var(--text-mute)" textAnchor="end">{dm(last.date)}</text>
        </>
      )}
    </svg>
  );
}
