import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { bodyWeightTrend, weightDirection } from '@fit/domain';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';
import { SectionTitle, textFieldStyle } from './ui.js';

const fmt = (n: number) => String(n).replace('.', ',');
const localDay = (d: Date) => d.toLocaleDateString('en-CA');

/**
 * «Вес тела» из «Ромы»: среднее за 7 дней, изменение к прошлой неделе, кривая за
 * три недели и запись веса в одно касание. Разовое взвешивание врёт на ±1 кг из-за
 * воды — решать по нему, идёт ли набор, нельзя; по средним за неделю — можно.
 */
export function BodyWeightCard({ clientId }: { clientId: string }) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const { data: list = [] } = useQuery({ queryKey: ['measurements', clientId], queryFn: () => api.getMeasurements(clientId) });
  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId) });
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);

  const today = localDay(new Date());
  const t = bodyWeightTrend(
    list.filter((m) => m.weightKg != null).map((m) => ({ date: localDay(new Date(m.measuredAt)), kg: m.weightKg! })),
    today,
  );
  const dir = weightDirection(client?.primaryGoal);
  // цвет разницы — по цели: при наборе рост хорош, при снижении — наоборот
  const deltaTone = t.delta == null || t.delta === 0 || dir === 0 ? 'var(--text)' : Math.sign(t.delta) === dir ? 'var(--c-green-text)' : 'var(--c-red)';
  const loggedToday = t.last?.date === today;

  async function save() {
    const kg = Number(value.replace(',', '.'));
    if (!Number.isFinite(kg) || kg < 20 || kg > 400) {
      toast('Введи вес в килограммах, например 72,4');
      return;
    }
    setSaving(true);
    try {
      await api.addMeasurement(clientId, { measuredAt: new Date().toISOString(), weightKg: Math.round(kg * 10) / 10 });
      haptics.success();
      setValue('');
      // вес в карточке клиента меняет и нормы белка и воды в «Режиме дня»
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['measurements', clientId] }),
        qc.invalidateQueries({ queryKey: ['progress', clientId] }),
        qc.invalidateQueries({ queryKey: ['client', clientId] }),
        qc.invalidateQueries({ queryKey: ['me-client'] }),
      ]);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  const hint = dir > 0
    // в процентах веса, как у снижения: девушке 58 кг «0,5 кг в неделю» — почти 1 %, это уже в жир
    ? `При наборе — плюс 0,25–0,5 % веса в неделю${t.avg7 ? `, около ${fmt(Math.round(t.avg7 * 0.0025 * 10) / 10)}–${fmt(Math.round(t.avg7 * 0.005 * 10) / 10)} кг` : ''}. Быстрее обычно уходит в жир.`
    : dir < 0
      ? `При снижении — минус 0,5–1 % веса в неделю${t.avg7 ? `, около ${fmt(Math.round(t.avg7 * 0.005 * 10) / 10)}–${fmt(Math.round(t.avg7 * 0.01 * 10) / 10)} кг` : ''}: так уходит жир, а не мышцы.`
      : 'Взвешивайся утром натощак 3–7 раз в неделю — среднее сгладит скачки воды.';

  return (
    <>
      <SectionTitle icon="scale">Вес тела</SectionTitle>
      <div style={{ background: 'var(--surface)', borderRadius: 22, padding: 16, boxShadow: 'var(--card-shadow)' }}>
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
        {t.points.length > 1 && <Spark points={t.points} />}
        {/* «когда будет результат» датой (15.10.2026): если неделя идёт в сторону цели —
            где вес будет через 4 недели в том же темпе. Только при 3+ взвешиваниях за неделю:
            по одному-двум разница — это вода, а не тренд */}
        {t.avg7 != null && t.delta != null && t.days7 >= 3 && dir !== 0 && Math.sign(t.delta) === dir && Math.abs(t.delta) >= 0.1 && Math.abs(t.delta) <= 1.5 && (() => {
          const at = new Date(Date.now() + 28 * 86_400_000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
          const kg = Math.round((t.avg7 + t.delta * 4) * 10) / 10;
          return (
            <p style={{ margin: '10px 0 0', padding: '10px 12px', borderRadius: 14, background: 'var(--surface-2)', fontSize: 13.5, lineHeight: 1.4, fontWeight: 700 }}>
              В том же темпе к {at} — около {fmt(kg)} кг
              <span style={{ display: 'block', fontSize: 12.5, fontWeight: 500, color: 'var(--text-mute)', marginTop: 2 }}>{t.delta > 0 ? '+' : '−'}{fmt(Math.abs(t.delta))} кг в неделю по средним — так держать</span>
            </p>
          );
        })()}
        <p style={{ margin: t.avg7 != null ? '10px 0 12px' : '0 0 12px', fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.45 }}>{hint}</p>
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} style={{ display: 'flex', gap: 8 }}>
          <input
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value.replace(/[^\d.,]/g, '').slice(0, 5))}
            placeholder={loggedToday ? `сегодня ${fmt(t.last!.kg)} кг` : t.last ? `прошлый раз ${fmt(t.last.kg)} кг` : 'вес утром, кг'}
            aria-label="Вес сегодня, кг"
            style={{ ...textFieldStyle, flex: 1, minWidth: 0 }}
          />
          <button
            type="submit"
            disabled={saving || !value}
            style={{ flex: '0 0 auto', border: 0, borderRadius: 14, padding: '0 16px', height: 48, fontWeight: 700, fontSize: 15, background: 'var(--text)', color: 'var(--bg)', opacity: saving || !value ? 0.45 : 1 }}
          >
            {loggedToday ? 'Обновить' : 'Записать'}
          </button>
        </form>
      </div>
    </>
  );
}

function Tile({ value, label, tone }: { value: string; label: string; tone?: string }) {
  return (
    <div style={{ background: 'var(--surface-2)', borderRadius: 16, padding: 12, minWidth: 0 }}>
      <b className="display" style={{ display: 'block', fontSize: 24, fontWeight: 700, lineHeight: 1.1, color: tone ?? 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>{value}</b>
      <span style={{ display: 'block', fontSize: 12.5, color: 'var(--text-mute)', lineHeight: 1.3, marginTop: 3 }}>{label}</span>
    </div>
  );
}

/** Кривая веса по дням: цвет нейтральный — хорошо ли вверх, решает цель, а не график. */
function Spark({ points }: { points: number[] }) {
  const mn = Math.min(...points);
  const range = Math.max(...points) - mn || 1;
  const d = points.map((v, i) => `${((i * 96) / (points.length - 1) + 2).toFixed(1)},${(40 - ((v - mn) / range) * 36).toFixed(1)}`).join(' ');
  return (
    <svg viewBox="0 0 100 44" preserveAspectRatio="none" aria-hidden style={{ display: 'block', width: '100%', height: 44 }}>
      <polyline points={d} fill="none" stroke="var(--c-blue)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
