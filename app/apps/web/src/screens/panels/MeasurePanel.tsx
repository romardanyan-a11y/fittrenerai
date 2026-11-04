import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import type { BodyMeasurement, MeasurementZone } from '@fit/shared';
import { DEFAULT_MEASUREMENT_ZONES, STANDARD_ZONE_KEYS } from '@fit/shared';
import { errorText } from '../../lib/errors.js';
import { fmtDateShort } from '../../lib/dates.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Stepper, SectionTitle, ListCard, ListRow } from '../../components/ui.js';
import { TrendChart } from '../../components/TrendChart.js';
import { SwipeToDelete } from '../../components/SwipeToDelete.js';
import { Icon, type IconName } from '../../components/Icon.js';
import { QuickWeight } from '../../components/BodyWeightCard.js';

/** Иконки для стандартных зон; у своих зон — общая линейка. */
const ZONE_ICONS: Record<string, IconName> = { weightKg: 'scale' };
const zoneIcon = (key: string): IconName => ZONE_ICONS[key] ?? 'ruler';

/** Стартовые значения степперов, чтобы не крутить от нуля. */
const ZONE_DEFAULTS: Record<string, number> = {
  weightKg: 80, chestCm: 100, waistCm: 80, armCm: 38, thighCm: 58,
};
const zoneDefault = (key: string) => ZONE_DEFAULTS[key] ?? 40;

/** Готовые варианты для быстрого добавления — самые частые запросы тренеров. */
const ZONE_PRESETS: Array<{ label: string; key: string }> = [
  { label: 'Плечи', key: 'z_shoulders' },
  { label: 'Ягодицы', key: 'z_glutes' },
  { label: 'Икра', key: 'z_calf' },
  { label: 'Шея', key: 'z_neck' },
  { label: 'Предплечье', key: 'z_forearm' },
  { label: 'Под грудью', key: 'z_underbust' },
];

type Form = Record<string, number>;

export function MeasurePanel({ clientId: ownId, embedded }: { clientId?: string; embedded?: boolean } = {}) {
  const { ctx, close } = useOverlay();
  const show = useOverlay((st) => st.show);
  const clientId = ownId ?? (ctx.clientId as string);
  const toast = useApp((s) => s.toast);
  // клиент и занимающийся сам меряют себя сами — у них свои тексты и своя камера
  const forClient = useApp((s) => s.viewRole === 'client');
  const qc = useQueryClient();

  const [form, setForm] = useState<Form>({});
  const [saving, setSaving] = useState(false);
  const [editingZones, setEditingZones] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const seeded = useRef(false);

  const { data: history = [], isFetched: historyReady } = useQuery({
    queryKey: ['measurements', clientId],
    queryFn: () => api.getMeasurements(clientId),
  });
  const { data: photos = [] } = useQuery({
    queryKey: ['progress-photos', clientId],
    queryFn: () => api.getProgressPhotos(clientId),
  });
  const { data: zones = DEFAULT_MEASUREMENT_ZONES } = useQuery({
    queryKey: ['measurement-zones', clientId],
    queryFn: () => api.getMeasurementZones(clientId),
  });

  /** Значение зоны в замере: стандартные — колонки, свои — из extra. */
  const zoneValue = (m: BodyMeasurement, key: string): number | null => {
    const std = (m as unknown as Record<string, number | null | undefined>)[key];
    if (typeof std === 'number') return std;
    return m.extra?.[key] ?? null;
  };

  // подставляем последний замер один раз при загрузке — иначе форма каждый раз
  // стартует с дефолтов, и тренер вручную крутит степперы к реальным цифрам
  // Ждём ответа с историей: зоны есть сразу (набор по умолчанию), и раньше форма засевалась
  // до прихода замеров — стартовала с 80 кг вместо последних 61,5 и больше не обновлялась,
  // а «Сохранить замер» записал бы 80 (разбор Impeccable 05.10)
  useEffect(() => {
    if (seeded.current || zones.length === 0 || !historyReady) return;
    seeded.current = true;
    // по каждой зоне — её последнее значение: запись одного веса не должна сбросить обхваты
    // к заглушкам, иначе «Сохранить замер» записал бы грудь 100 см
    setForm(Object.fromEntries(zones.map((z) => {
      const last = history.find((m) => zoneValue(m, z.key) != null);
      return [z.key, (last ? zoneValue(last, z.key) : null) ?? zoneDefault(z.key)];
    })));
  }, [history, zones, historyReady]);

  // новая зона появилась в наборе — сразу даём ей стартовое значение
  useEffect(() => {
    setForm((f) => {
      const missing = zones.filter((z) => f[z.key] == null);
      if (!missing.length) return f;
      return { ...f, ...Object.fromEntries(missing.map((z) => [z.key, zoneDefault(z.key)])) };
    });
  }, [zones]);

  function step(key: string, dir: 1 | -1, amount: number) {
    setForm((f) => ({ ...f, [key]: Math.max(0, Math.round(((f[key] ?? zoneDefault(key)) + dir * amount) * 10) / 10) }));
  }

  async function save() {
    if (saving) return; // защита от двойного тапа
    setSaving(true);
    try {
      const std: Record<string, number> = {};
      const extra: Record<string, number> = {};
      for (const z of zones) {
        const v = form[z.key];
        if (v == null) continue;
        if ((STANDARD_ZONE_KEYS as readonly string[]).includes(z.key)) std[z.key] = v;
        else extra[z.key] = v;
      }
      await api.addMeasurement(clientId, {
        measuredAt: new Date().toISOString().slice(0, 10),
        weightKg: std.weightKg ?? null,
        ...std,
        extra: Object.keys(extra).length ? extra : null,
      } as never);
      await qc.invalidateQueries({ queryKey: ['measurements', clientId] });
      toast('Замер сохранён ✓');
      // Тренеру фото и замер — про одно и то же: предлагаем снять сразу, пока
      // клиент рядом. Сам себе человек меряется не для фото: камера, открывшаяся
      // без спроса, выглядела как сбой — у него она только по кнопке 📷.
      if (!forClient) photoInputRef.current?.click();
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

  async function onPickPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoUploading(true);
    try {
      await api.uploadProgressPhoto(clientId, file);
      await qc.invalidateQueries({ queryKey: ['progress-photos', clientId] });
      toast('Фото добавлено к прогрессу ✓');
    } catch (err) {
      toast(errorText(err, 'Не удалось загрузить фото'));
    } finally {
      setPhotoUploading(false);
    }
  }

  const body = (
    <>
      <input ref={photoInputRef} type="file" accept="image/*" capture="environment" hidden onChange={onPickPhoto} />
      {/* вес пишут чаще обхватов: прошлое значение уже в поле, одно касание. Внутри «Прогресса»
          та же строка стоит в карточке «Вес тела» прямо над замерами */}
      {!embedded && (
        <Card style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-dim)', marginBottom: 10 }}>Вес сегодня</div>
          <QuickWeight clientId={clientId} onSaved={(kg) => setForm((f) => ({ ...f, weightKg: kg }))} />
        </Card>
      )}
      <Card>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-dim)' }}>
            Новый замер
          </span>
          <button
            onClick={() => setEditingZones((v) => !v)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13, fontWeight: 600, color: 'var(--text)', background: 'none' }}
          >
            {editingZones ? 'Готово' : (
              <>
                <Icon name="edit" size={13} />
                Зоны
              </>
            )}
          </button>
        </div>

        {editingZones ? (
          <ZoneEditor clientId={clientId} zones={zones} onDone={() => setEditingZones(false)} />
        ) : (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {zones.map((z) => (
                <div key={z.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 14, fontWeight: 600 }}>
                    <Icon name={zoneIcon(z.key)} size={16} style={{ color: 'var(--text-dim)' }} />
                    {z.label}
                  </span>
                  <Stepper
                    value={form[z.key] ?? zoneDefault(z.key)}
                    onStep={(dir) => step(z.key, dir, z.step)}
                    format={(v) => `${String(v).replace('.', ',')} ${z.unit}`}
                    width={68}
                  />
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <Button
                variant="surface"
                disabled={photoUploading}
                onClick={() => photoInputRef.current?.click()}
                style={{ width: 52, padding: 0 }}
                aria-label="Добавить фото"
              >
                <Icon name="camera" size={19} />
              </Button>
              <Button full disabled={saving} onClick={save}>
                {saving ? 'Сохраняю…' : 'Сохранить замер'}
              </Button>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 8, textAlign: 'center' }}>
              {forClient
                ? 'Фото к замеру — кнопкой с камерой: снимок встанет на ту же дату'
                : 'После сохранения предложим сделать фото — так замер и снимок будут за одну дату'}
            </div>
          </>
        )}
      </Card>

      {/* Сами фото — в разделе «Фото»; здесь раньше была их полоска-дубль.
          Осталась одна строка-переход, чтобы не держать снимки в двух местах. */}
      <ListCard style={{ marginTop: 12 }}>
        <ListRow first onClick={() => show('photos', { clientId })}>
          <Icon name="camera" size={17} style={{ color: 'var(--text-dim)', flexShrink: 0 }} />
          <span style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 'var(--t-md)' }}>Фото прогресса</span>
          <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>{photos.length > 0 ? `${photos.length} фото` : 'пока нет'}</span>
          <Icon name="chevron" size={16} color="var(--text-mute)" />
        </ListRow>
      </ListCard>

      <SectionTitle>Динамика</SectionTitle>
      <MeasureTrends history={history} zones={zones} />

      <SectionTitle>История <span style={{ fontWeight: 400, textTransform: 'none', fontSize: 12, color: 'var(--text-mute)' }}>· свайп влево — удалить</span></SectionTitle>
      <ListCard>
        {history.map((m, i) => (
          <MeasureRow key={m.id} m={m} prev={history[i + 1]} zones={zones} first={i === 0} onDelete={() => removeMeasurement(m.id)} />
        ))}
        {history.length === 0 && (
          <ListRow first>
            <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>Замеров пока нет.</span>
          </ListRow>
        )}
      </ListCard>
    </>
  );
  // во вкладке «Прогресс» (карточка клиента, свой «Прогресс») — без своей шапки
  if (embedded) return body;
  return (
    <Panel open onClose={close} title="Замеры тела" subtitle="новый замер + история">
      {body}
    </Panel>
  );
}

/** Для веса и талии рост — это плохо, для мышечных обхватов — хорошо. */
const LOWER_IS_BETTER = new Set(['weightKg', 'waistCm', 'z_underbust']);

/** Значение зоны в замере: стандартные лежат колонками, свои — в extra. */
function valueOf(m: BodyMeasurement, key: string): number | null {
  const std = (m as unknown as Record<string, number | null | undefined>)[key];
  if (typeof std === 'number') return std;
  return m.extra?.[key] ?? null;
}

function MeasureTrends({ history, zones }: { history: BodyMeasurement[]; zones: MeasurementZone[] }) {
  const [metric, setMetric] = useState<string>(zones[0]?.key ?? 'weightKg');
  // история приходит новыми-вперёд → для графика нужен хронологический порядок
  const asc = [...history].sort((a, b) => a.measuredAt.localeCompare(b.measuredAt));
  const activeZone = zones.find((z) => z.key === metric) ?? zones[0];
  const active = {
    key: activeZone?.key ?? 'weightKg',
    label: activeZone?.label ?? 'Вес',
    unit: ` ${activeZone?.unit ?? 'кг'}`,
    lowerIsBetter: LOWER_IS_BETTER.has(activeZone?.key ?? 'weightKg'),
  };
  const points = asc
    .map((m) => ({ label: fmtDateShort(m.measuredAt), value: valueOf(m, active.key) }))
    .filter((p): p is { label: string; value: number } => p.value != null);

  return (
    <Card>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {zones.map((m) => (
          <button
            key={m.key}
            onClick={() => setMetric(m.key)}
            style={{
              padding: '5px 11px', borderRadius: 9, fontSize: 13, fontWeight: 600,
              border: `1px solid ${metric === m.key ? 'var(--text)' : 'var(--line)'}`,
              background: metric === m.key ? 'var(--volt-soft)' : 'var(--surface)',
              color: metric === m.key ? 'var(--text)' : 'var(--text-dim)',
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


function MeasureRow({ m, prev, zones, first, onDelete }: { m: BodyMeasurement; prev: BodyMeasurement | undefined; zones: MeasurementZone[]; first?: boolean; onDelete: () => void }) {
  const w = m.weightKg;
  const pw = prev?.weightKg ?? null;
  const delta = w != null && pw != null ? Math.round((w - pw) * 10) / 10 : null;
  // weight-loss feel: lower weight = green (−), higher = red (+)
  const down = delta != null && delta < 0;
  const deltaColor = delta == null ? 'var(--text-mute)' : down ? 'var(--ready)' : delta > 0 ? 'var(--fatigued)' : 'var(--text-mute)';
  const deltaText = delta == null ? '—' : delta === 0 ? '0' : `${delta > 0 ? '+' : '−'}${String(Math.abs(delta)).replace('.', ',')}`;

  return (
    <SwipeToDelete onDelete={onDelete}>
    <ListRow first={first}>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 14, fontWeight: 600 }}>{fmtDateShort(m.measuredAt)}</div>
        <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>
          {zones
            .filter((z) => z.key !== 'weightKg')
            .map((z) => { const v = valueOf(m, z.key); return v == null ? null : `${z.label.toLowerCase()} ${String(v).replace('.', ',')}`; })
            .filter(Boolean)
            .join(' · ') || '—'}
        </div>
      </div>
      <div style={{ textAlign: 'right' }}>
        <div className="mono display" style={{ fontSize: 17, fontWeight: 650 }}>
          {/* дробные — с запятой (Comma Rule): было «61.5 кг» */}
          {w != null ? String(w).replace('.', ',') : '—'}
          <span style={{ fontSize: 12, color: 'var(--text-mute)', fontWeight: 600 }}> кг</span>
        </div>
        <div className="mono" style={{ fontSize: 13, fontWeight: 600, color: deltaColor }}>{deltaText} кг</div>
      </div>
    </ListRow>
    </SwipeToDelete>
  );
}

/** Редактор набора зон: убрать лишнее, добавить своё (плечи, ягодицы, икра…). */
function ZoneEditor({ clientId, zones, onDone }: { clientId: string; zones: MeasurementZone[]; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const forClient = useApp((s) => s.viewRole === 'client');
  const [draft, setDraft] = useState<MeasurementZone[]>(zones);
  const [custom, setCustom] = useState('');
  const [saving, setSaving] = useState(false);
  const has = (key: string) => draft.some((z) => z.key === key);

  function addZone(label: string, key: string) {
    if (has(key)) return;
    setDraft((d) => [...d, { key, label, unit: 'см', step: 1 }]);
  }

  async function save() {
    if (draft.length === 0) { toast(forClient ? 'Оставь хотя бы одну зону' : 'Оставьте хотя бы одну зону'); return; }
    setSaving(true);
    try {
      await api.setMeasurementZones(clientId, draft);
      await qc.invalidateQueries({ queryKey: ['measurement-zones', clientId] });
      toast('Зоны обновлены ✓');
      onDone();
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить зоны'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {draft.map((z) => (
          <div key={z.key} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0' }}>
            <span style={{ color: 'var(--text-dim)', display: 'grid', placeItems: 'center' }}>
              <Icon name={zoneIcon(z.key)} size={16} />
            </span>
            <span style={{ flex: 1, fontSize: 14, fontWeight: 600 }}>{z.label}</span>
            <span style={{ fontSize: 12, color: 'var(--text-mute)' }}>{z.unit}</span>
            <button
              onClick={() => setDraft((d) => d.filter((x) => x.key !== z.key))}
              style={{
                width: 28, height: 28, borderRadius: 8, flexShrink: 0, display: 'grid', placeItems: 'center',
                border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--fatigued)',
              }}
            >
              <Icon name="close" size={15} strokeWidth={2.2} />
            </button>
          </div>
        ))}
      </div>

      <div style={{ fontSize: 12, color: 'var(--text-mute)', margin: '12px 0 6px' }}>Добавить зону</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {ZONE_PRESETS.filter((p) => !has(p.key)).map((p) => (
          <button
            key={p.key}
            onClick={() => addZone(p.label, p.key)}
            style={{
              padding: '7px 11px', minHeight: 38, borderRadius: 9, fontSize: 14, fontWeight: 600,
              border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-dim)',
              display: 'inline-flex', alignItems: 'center', gap: 5,
            }}
          >
            <Icon name="plus" size={13} strokeWidth={2.4} />
            {p.label}
          </button>
        ))}
        {DEFAULT_MEASUREMENT_ZONES.filter((z) => !has(z.key)).map((z) => (
          <button
            key={z.key}
            onClick={() => setDraft((d) => [...d, z])}
            style={{
              padding: '7px 11px', minHeight: 38, borderRadius: 9, fontSize: 14, fontWeight: 600,
              border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-dim)',
              display: 'inline-flex', alignItems: 'center', gap: 5,
            }}
          >
            <Icon name="plus" size={13} strokeWidth={2.4} />
            {z.label}
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <input
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          placeholder="Своя зона (например «Голень»)"
          style={{
            flex: 1, height: 42, borderRadius: 10, border: '1px solid var(--line)',
            background: 'var(--surface-2)', padding: '0 12px', fontSize: 14, outline: 'none',
          }}
        />
        <Button
          variant="surface"
          disabled={!custom.trim()}
          onClick={() => {
            const label = custom.trim().slice(0, 24);
            if (!label) return;
            addZone(label, `z_${Math.random().toString(36).slice(2, 8)}`);
            setCustom('');
          }}
        >
          <Icon name="plus" size={15} strokeWidth={2.2} />
        </Button>
      </div>

      <Button full style={{ marginTop: 12 }} disabled={saving} onClick={save}>
        {saving ? 'Сохраняю…' : 'Сохранить набор зон'}
      </Button>
    </div>
  );
}
