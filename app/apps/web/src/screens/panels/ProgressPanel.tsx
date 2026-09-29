import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useOverlay } from '../../store/ui.js';
import { useApp } from '../../store/app.js';
import { LIFTS, LIFT_RU, BASELINE_SOURCE_RU, strengthLevel, STRENGTH_LEVELS, type Lift } from '@fit/domain';
import type { BaselineInput, StrengthInfo } from '@fit/shared';
import { Panel, Card, Segmented, SectionTitle, EmptyState, Button, ListCard, ListRow } from '../../components/ui.js';
import { TrendChart } from '../../components/TrendChart.js';
import { StrengthEditor } from '../../components/StrengthEditor.js';
import { LiftTiles } from '../../components/LiftTiles.js';
import { BodyWeightCard } from '../../components/BodyWeightCard.js';
import { SleepInsightCard } from '../../components/SleepInsightCard.js';
import { Icon } from '../../components/Icon.js';
import { errorText } from '../../lib/errors.js';

const fmt = (n: number) => String(n).replace('.', ',');

/**
 * Прогресс клиента: сперва плитки «старт → сейчас» по частым упражнениям, силовые
 * для тренера (1ПМ в пяти базовых движениях и уровень относительно веса тела),
 * потом динамика по неделям и личные рекорды.
 *
 * Раньше здесь был только график и список рекордов — экран не отвечал на главный
 * вопрос клиента «а я вообще сильный?». Уровень по нормативам отвечает на него
 * одной строкой и даёт цель: «до продвинутого — 12,5 кг».
 */
export function ProgressPanel({ asTab, clientId: ownId }: { asTab?: boolean; clientId?: string } = {}) {
  const { ctx, close, show } = useOverlay();
  // вкладка «Прогресс» у клиента передаёт свой id; из карточки клиента у тренера — через оверлей
  const clientId = ownId ?? (ctx.clientId as string);

  const { data: series = [], isLoading } = useQuery({
    queryKey: ['progress', clientId],
    queryFn: () => api.getProgress(clientId),
  });
  // силовые — данные тренера: клиенту ручка отвечает «нет доступа», и без этого
  // условия он видел бы тост об ошибке при каждом открытии «Прогресса»
  const isCoach = useApp((s) => s.session?.role === 'owner' || s.session?.role === 'coach');
  const { data: strength } = useQuery({
    queryKey: ['strength', clientId],
    queryFn: () => api.getStrength(clientId),
    retry: false,
    enabled: isCoach,
  });

  const [metric, setMetric] = useState<string>('');
  const active = series.find((s) => s.metric === metric) ?? series[0];

  return (
    <Panel open onClose={close} title="Прогресс" subtitle="сила · вес · динамика" variant={asTab ? 'tab' : 'overlay'}>
      <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column' }}>
        {/* первым — «старт → сейчас» по упражнениям, как в «Роме»: ответ «я расту?» без графиков */}
        <LiftTiles clientId={clientId} />
        {/* вес — средним за неделю, как в «Роме»: разовое взвешивание врёт из-за воды */}
        <BodyWeightCard clientId={clientId} />
        <SleepInsightCard clientId={clientId} />
        {strength && <StrengthCard clientId={clientId} info={strength} />}

        {series.length === 0 && !isLoading ? (
          <div style={{ marginTop: 12 }}>
            <EmptyState
              icon="chart"
              title="Графиков пока нет"
              description="Динамика появится, когда наберётся история подходов — после двух-трёх тренировок."
            />
          </div>
        ) : active ? (
          <>
            <SectionTitle icon="chart">Динамика · 8 недель</SectionTitle>
            <Segmented value={active.metric} onChange={setMetric} options={series.map((s) => ({ value: s.metric, label: s.metric }))} />
            <Card style={{ marginTop: 10 }}>
              {/* тот же компонент, что в замерах и восстановлении — один язык графиков */}
              <TrendChart points={active.points.map((p) => ({ label: p.label, value: p.value }))} height={150} headline />
            </Card>

            {active.records.length > 0 && (
              <>
                <SectionTitle icon="trophy">Личные рекорды</SectionTitle>
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 8 }}>
                  {active.records.map((r, i) => (
                    <Card key={`${r.label}-${r.date}`} style={{ padding: 12, position: 'relative', overflow: 'hidden' }}>
                      {i === 0 && (
                        <span aria-hidden style={{ position: 'absolute', right: 6, top: 6, color: 'var(--volt)', opacity: 0.16 }}>
                          <Icon name="trophy" size={40} />
                        </span>
                      )}
                      <div style={{ fontSize: 'var(--t-sm)', fontWeight: 700, color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</div>
                      <div className="mono" style={{ fontSize: 'var(--t-lg)', fontWeight: 800, color: 'var(--volt-text)', marginTop: 4 }}>{r.value}</div>
                      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>{r.date}</div>
                    </Card>
                  ))}
                </div>
              </>
            )}
          </>
        ) : null}

        {/* на вкладке клиента — всё про тело в одном месте: раньше замеры и фото
            лежали отдельными строками в «Я» рядом с «Динамикой» */}
        {asTab && (
          <>
            <SectionTitle icon="ruler">Тело</SectionTitle>
            <ListCard>
              {([
                ['measure', 'ruler', 'Замеры', 'вес и обхваты по датам'],
                ['photos', 'camera', 'Фото', 'как меняется тело'],
              ] as const).map(([panel, icon, title, hint], i) => (
                <ListRow key={panel} first={i === 0} onClick={() => show(panel, { clientId })}>
                  <span style={{ width: 34, height: 34, borderRadius: 'var(--r-md)', flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text-dim)' }}>
                    <Icon name={icon} size={17} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>{title}</div>
                    <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>{hint}</div>
                  </div>
                  <Icon name="chevron" size={16} color="var(--text-mute)" />
                </ListRow>
              ))}
            </ListCard>
          </>
        )}
      </div>
    </Panel>
  );
}

/** Силовые клиента: 1ПМ, откуда цифра, уровень относительно веса тела и сколько до следующего. */
function StrengthCard({ clientId, info }: { clientId: string; info: StrengthInfo }) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  // силовые видит и занимающийся сам (он себе тренер) — ему подсказка на «ты»
  const forClient = useApp((s) => s.viewRole === 'client');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Partial<Record<Lift, number>>>({});
  const [saving, setSaving] = useState(false);
  const rows = useMemo(() => {
    const out = {} as Record<Lift, { kg: number; source: 'coach' | 'note' | 'history' | 'derived' | 'estimate' }>;
    for (const l of LIFTS) {
      const b = info.baselines[l] ?? { kg: 0, source: 'estimate' as const };
      out[l] = draft[l] != null ? { kg: draft[l]!, source: 'coach' } : b;
    }
    return out;
  }, [info, draft]);
  const confirmed = LIFTS.filter((l) => rows[l].source !== 'derived' && rows[l].source !== 'estimate');

  async function save() {
    setSaving(true);
    try {
      const input: BaselineInput = {};
      for (const l of LIFTS) if (draft[l] != null) input[l] = draft[l];
      const next = await api.setStrength(clientId, input);
      qc.setQueryData(['strength', clientId], next);
      setDraft({});
      setEditing(false);
      toast('Силовые сохранены — генератор посчитает веса от них');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <SectionTitle
        icon="bolt"
        action={
          <button
            onClick={() => { setEditing((v) => !v); setDraft({}); }}
            aria-label={editing ? 'Отменить правку силовых' : 'Изменить силовые'}
            style={{ minHeight: 32, padding: '0 4px', background: 'transparent', border: 0, color: 'var(--volt-text)', fontSize: 'var(--t-sm)', fontWeight: 700 }}
          >
            {editing ? 'Отмена' : 'Изменить'}
          </button>
        }
      >
        Силовые · 1ПМ
      </SectionTitle>
      {editing ? (
        <Card style={{ padding: '2px 12px 12px' }}>
          <StrengthEditor rows={rows} history={info.history as Partial<Record<Lift, number>>} onEdit={(l, kg) => setDraft((p) => ({ ...p, [l]: kg ?? undefined }))} />
          <Button full onClick={save} disabled={saving || Object.keys(draft).length === 0} style={{ marginTop: 8 }}>
            {saving ? '…' : 'Сохранить'}
          </Button>
        </Card>
      ) : (
        <Card style={{ padding: 4 }}>
          {LIFTS.map((l, i) => {
            const r = rows[l];
            const approx = r.source === 'derived' || r.source === 'estimate';
            const level = approx ? null : strengthLevel(l, r.kg, info.bodyWeightKg, info.sex);
            return (
              <div key={l} style={{ padding: '10px 10px', borderTop: i === 0 ? 'none' : '1px solid var(--line)' }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                  <span style={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: 'var(--t-md)' }}>{LIFT_RU[l]}</span>
                  <span className="mono" style={{ fontSize: 'var(--t-lg)', fontWeight: 800, color: approx ? 'var(--text-mute)' : 'var(--text)' }}>
                    {approx ? '≈' : ''}{fmt(r.kg)}
                  </span>
                  <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', fontWeight: 700 }}>кг</span>
                </div>
                {level ? (
                  <>
                    <LevelBar index={level.index} progress={level.progress} />
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 4, fontSize: 'var(--t-xs)' }}>
                      <span style={{ color: 'var(--volt-text)', fontWeight: 700 }}>{level.label} · ×{fmt(level.ratio)} веса</span>
                      <span style={{ color: 'var(--text-mute)' }}>
                        {level.toNextKg != null ? `до «${STRENGTH_LEVELS[level.index + 1]}» ${fmt(level.toNextKg)} кг` : 'вершина таблицы'}
                      </span>
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 3 }}>
                    {BASELINE_SOURCE_RU[r.source]}{!approx && !info.bodyWeightKg ? ' · нет веса тела для уровня' : ''}
                  </div>
                )}
              </div>
            );
          })}
        </Card>
      )}
      {!editing && confirmed.length < LIFTS.length && (
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', margin: '8px 4px 0', lineHeight: 1.45 }}>
          {forClient
            ? '≈ — оценка: по тренировкам цифры посчитаются сами, а если знаешь реальные — впиши, и появится уровень силы.'
            : '≈ — оценка: по тренировкам цифры посчитаются сами, а если знаете реальные — впишите, и появится уровень силы.'}
        </div>
      )}
    </>
  );
}

/** Шкала уровней: 5 делений, пройденные — акцентом, текущее — заполнено на долю прогресса. */
function LevelBar({ index, progress }: { index: number; progress: number }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0,1fr))', gap: 3, marginTop: 8 }} aria-hidden>
      {STRENGTH_LEVELS.map((_, i) => (
        <span key={i} style={{ position: 'relative', height: 5, borderRadius: 3, background: 'var(--surface-2)', overflow: 'hidden' }}>
          <span
            style={{
              position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, background: 'var(--volt)', transformOrigin: '0 50%',
              transform: `scaleX(${i < index ? 1 : i === index ? Math.max(0.06, progress) : 0})`,
              transition: 'transform .6s var(--ease-spring)',
            }}
          />
        </span>
      ))}
    </div>
  );
}
