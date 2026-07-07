import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import type { BodyMeasurement } from '@fit/shared';
import { errorText } from '../../lib/errors.js';
import { fmtDateShort } from '../../lib/dates.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Stepper, SectionTitle } from '../../components/ui.js';
import { TrendChart } from '../../components/TrendChart.js';
import { SwipeToDelete } from '../../components/SwipeToDelete.js';

interface Field {
  key: 'weightKg' | 'chestCm' | 'waistCm' | 'armCm' | 'thighCm';
  label: string;
  icon: string;
  unit: string;
  step: number;
}

const FIELDS: Field[] = [
  { key: 'weightKg', label: 'Вес', icon: '⚖', unit: 'кг', step: 1 },
  { key: 'chestCm', label: 'Грудь', icon: '🫁', unit: 'см', step: 1 },
  { key: 'waistCm', label: 'Талия', icon: '📏', unit: 'см', step: 1 },
  { key: 'armCm', label: 'Рука', icon: '💪', unit: 'см', step: 1 },
  { key: 'thighCm', label: 'Бедро', icon: '🦵', unit: 'см', step: 1 },
];

type Form = Record<Field['key'], number>;

export function MeasurePanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();

  const [form, setForm] = useState<Form>({ weightKg: 80, chestCm: 100, waistCm: 80, armCm: 38, thighCm: 58 });
  const [saving, setSaving] = useState(false);
  const seeded = useRef(false);

  const { data: history = [] } = useQuery({
    queryKey: ['measurements', clientId],
    queryFn: () => api.getMeasurements(clientId),
  });

  // подставляем последний замер один раз при загрузке — иначе форма каждый раз
  // стартует с 80/100/80/38/58, и тренер вручную крутит степперы к реальным цифрам
  useEffect(() => {
    if (seeded.current || history.length === 0) return;
    seeded.current = true;
    const last = history[0]!;
    setForm({
      weightKg: last.weightKg ?? 80,
      chestCm: last.chestCm ?? 100,
      waistCm: last.waistCm ?? 80,
      armCm: last.armCm ?? 38,
      thighCm: last.thighCm ?? 58,
    });
  }, [history]);

  function step(key: Field['key'], dir: 1 | -1, amount: number) {
    setForm((f) => ({ ...f, [key]: Math.max(0, Math.round((f[key] + dir * amount) * 10) / 10) }));
  }

  async function save() {
    if (saving) return; // защита от двойного тапа
    setSaving(true);
    try {
      await api.addMeasurement(clientId, {
        measuredAt: new Date().toISOString().slice(0, 10),
        weightKg: form.weightKg,
        chestCm: form.chestCm,
        waistCm: form.waistCm,
        armCm: form.armCm,
        thighCm: form.thighCm,
      });
      await qc.invalidateQueries({ queryKey: ['measurements', clientId] });
      toast('Замер сохранён ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить замер'));
    } finally {
      setSaving(false);
    }
  }

  async function removeMeasurement(measurementId: string) {
    try {
      await api.deleteMeasurement(measurementId);
      await qc.invalidateQueries({ queryKey: ['measurements', clientId] });
      toast('Замер удалён');
    } catch (e) {
      toast(errorText(e, 'Не удалось удалить замер'));
    }
  }

  return (
    <Panel open onClose={close} title="Замеры тела" subtitle="новый замер + история">
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {FIELDS.map((f) => (
            <div key={f.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 14, fontWeight: 600 }}>
                <span style={{ marginRight: 6 }}>{f.icon}</span>
                {f.label}
              </span>
              <Stepper
                value={form[f.key]}
                onStep={(dir) => step(f.key, dir, f.step)}
                format={(v) => `${v} ${f.unit}`}
                width={68}
              />
            </div>
          ))}
        </div>
        <Button full disabled={saving} style={{ marginTop: 14 }} onClick={save}>
          {saving ? 'Сохраняю…' : 'Сохранить замер'}
        </Button>
      </Card>

      <SectionTitle>Динамика</SectionTitle>
      <MeasureTrends history={history} />

      <SectionTitle>История <span style={{ fontWeight: 400, textTransform: 'none', fontSize: 11, color: 'var(--text-mute)' }}>· свайп влево — удалить</span></SectionTitle>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {history.map((m, i) => (
          <MeasureRow key={m.id} m={m} prev={history[i + 1]} onDelete={() => removeMeasurement(m.id)} />
        ))}
        {history.length === 0 && (
          <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Замеров пока нет.</div>
        )}
      </div>
    </Panel>
  );
}

const TREND_METRICS: { key: Field['key']; label: string; unit: string; lowerIsBetter: boolean }[] = [
  { key: 'weightKg', label: 'Вес', unit: ' кг', lowerIsBetter: true },
  { key: 'waistCm', label: 'Талия', unit: ' см', lowerIsBetter: true },
  { key: 'chestCm', label: 'Грудь', unit: ' см', lowerIsBetter: false },
  { key: 'armCm', label: 'Рука', unit: ' см', lowerIsBetter: false },
  { key: 'thighCm', label: 'Бедро', unit: ' см', lowerIsBetter: false },
];

function MeasureTrends({ history }: { history: BodyMeasurement[] }) {
  const [metric, setMetric] = useState<Field['key']>('weightKg');
  // история приходит новыми-вперёд → для графика нужен хронологический порядок
  const asc = [...history].sort((a, b) => a.measuredAt.localeCompare(b.measuredAt));
  const active = TREND_METRICS.find((m) => m.key === metric)!;
  const points = asc
    .filter((m) => m[metric] != null)
    .map((m) => ({ label: fmtDateShort(m.measuredAt), value: Number(m[metric]) }));

  return (
    <Card>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {TREND_METRICS.map((m) => (
          <button
            key={m.key}
            onClick={() => setMetric(m.key)}
            style={{
              padding: '5px 11px', borderRadius: 9, fontSize: 12, fontWeight: 700,
              border: `1px solid ${metric === m.key ? 'var(--volt)' : 'var(--line)'}`,
              background: metric === m.key ? 'var(--volt-soft)' : 'var(--surface)',
              color: metric === m.key ? 'var(--volt)' : 'var(--text-dim)',
            }}
          >
            {m.label}
          </button>
        ))}
      </div>
      <TrendChart points={points} unit={active.unit} lowerIsBetter={active.lowerIsBetter} />
    </Card>
  );
}


function MeasureRow({ m, prev, onDelete }: { m: BodyMeasurement; prev: BodyMeasurement | undefined; onDelete: () => void }) {
  const w = m.weightKg;
  const pw = prev?.weightKg ?? null;
  const delta = w != null && pw != null ? Math.round((w - pw) * 10) / 10 : null;
  // weight-loss feel: lower weight = green (−), higher = red (+)
  const down = delta != null && delta < 0;
  const deltaColor = delta == null ? 'var(--text-mute)' : down ? 'var(--ready)' : delta > 0 ? 'var(--fatigued)' : 'var(--text-mute)';
  const deltaText = delta == null ? '—' : delta === 0 ? '0' : `${delta > 0 ? '+' : '−'}${Math.abs(delta)}`;

  return (
    <SwipeToDelete onDelete={onDelete}>
    <Card style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 13, fontWeight: 700 }}>{fmtDateShort(m.measuredAt)}</div>
        <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
          {[
            m.chestCm != null ? `грудь ${m.chestCm}` : null,
            m.waistCm != null ? `талия ${m.waistCm}` : null,
            m.armCm != null ? `рука ${m.armCm}` : null,
            m.thighCm != null ? `бедро ${m.thighCm}` : null,
          ]
            .filter(Boolean)
            .join(' · ') || '—'}
        </div>
      </div>
      <div style={{ textAlign: 'right' }}>
        <div className="mono display" style={{ fontSize: 17, fontWeight: 800 }}>
          {w != null ? `${w}` : '—'}
          <span style={{ fontSize: 11, color: 'var(--text-mute)', fontWeight: 600 }}> кг</span>
        </div>
        <div className="mono" style={{ fontSize: 12, fontWeight: 700, color: deltaColor }}>{deltaText} кг</div>
      </div>
    </Card>
    </SwipeToDelete>
  );
}
