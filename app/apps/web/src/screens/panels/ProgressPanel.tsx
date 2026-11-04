import { ResultPathAuto } from '../../components/ResultPath.js';
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useOverlay } from '../../store/ui.js';
import { useApp } from '../../store/app.js';
import { LIFTS, LIFT_RU, BASELINE_SOURCE_RU, strengthLevel, STRENGTH_LEVELS, pluralRu, type Lift, type Momentum } from '@fit/domain';

/** Базовое движение → упражнение ядра каталога (рост за месяц берём по нему). */
const LIFT_EXERCISE: Record<Lift, string> = { bench: 'ex_bench_press', squat: 'ex_squat', deadlift: 'ex_deadlift', ohp: 'ex_ohp', row: 'ex_barbell_row' };
/** «декабрь» → «декабрю»: дата цели — «к декабрю» */
const MONTH_GEN: Record<string, string> = { январь: 'январю', февраль: 'февралю', март: 'марту', апрель: 'апрелю', май: 'маю', июнь: 'июню', июль: 'июлю', август: 'августу', сентябрь: 'сентябрю', октябрь: 'октябрю', ноябрь: 'ноябрю', декабрь: 'декабрю' };
import type { BaselineInput, StrengthInfo } from '@fit/shared';
import { Panel, Card, Segmented, SectionTitle, Button, Sheet, ListCard, ListRow } from '../../components/ui.js';
import { ExerciseProgressList, LiftVerdictCard, RepMaxCalculator } from '../../components/ExerciseProgress.js';
import { MeasurePanel } from './MeasurePanel.js';
import { ProgressPhotosPanel } from './ProgressPhotosPanel.js';
import { haptics } from '../../platform/telegram.js';
import { StrengthEditor } from '../../components/StrengthEditor.js';
import { BodyWeightCard, WeightTrendCard } from '../../components/BodyWeightCard.js';
import { MuscleBalanceCard } from '../../components/energy/MuscleBalanceCard.js';
import { SleepInsightCard } from '../../components/SleepInsightCard.js';
import { Icon, type IconName } from '../../components/Icon.js';
import { ActivityCalendar } from '../../components/ActivityCalendar.js';
import { VolumeLandmarks } from '../../components/LoadHeatmap.js';
import { errorText } from '../../lib/errors.js';
import { StrengthIndexCard } from '../../components/StrengthIndexCard.js';
import { RewardsSection } from '../../components/Rewards.js';
import { BodyRecoveryView } from '../../components/BodyRecovery.js';
import { ProgressMomentumCard } from '../../components/Momentum.js';
import { LoadCorridorCard } from '../../components/LoadCorridor.js';
import { DynamicsCard, ExtraLifts } from '../../components/ProgressPickers.js';
import { ShareStrengthRow } from '../../components/ShareStrength.js';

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
export function ProgressPanel({ asTab, embedded, clientId: ownId }: { asTab?: boolean; embedded?: boolean; clientId?: string } = {}) {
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
  // своя вкладка «Прогресс» — клиенту и занимающемуся сам: на «ты»; из карточки клиента — тренеру
  const forClient = !!asTab || !isCoach;
  const { data: strength } = useQuery({
    queryKey: ['strength', clientId],
    queryFn: () => api.getStrength(clientId),
    retry: false,
    enabled: isCoach,
  });

  // календарь постоянства — из «импульса» (тот же запрос, что на главной клиента)
  const { data: momentum } = useQuery({ queryKey: ['momentum', clientId], queryFn: () => api.getMomentum(clientId) });
  // своя карточка (пол для фигуры) — только во вкладке самого клиента: у тренера её нет
  const { data: myCard } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient(), enabled: !!asTab });
  // подходы на мышцу за 7 дней против нормы MEV–MRV (как недельный объём в Liftosaur) —
  // тот же запрос, что у «Карты нагрузки» в тренировке
  const { data: muscleWeek } = useQuery({ queryKey: ['muscle-week', clientId], queryFn: () => api.getMuscleWeek(clientId) });
  const hasWeekSets = !!muscleWeek && Object.values(muscleWeek.sets).some((v) => v > 0.05);

  // «Подробнее» во вкладке «Сила»: раскрыл — остаётся раскрытым, пока панель открыта
  const [moreStrength, setMoreStrength] = useState(false);
  // Сила · Тело · Фото — всё про прогресс в одном месте: замеры и фото раньше были
  // отдельными кнопками рядом с «Прогрессом», и человек терялся, куда нажать
  // «Награды» (уровень, лига, достижения) — у самого клиента: переехали сюда с главной.
  // Тренеру в карточке клиента они ни к чему — там три вкладки, как раньше.
  const [tab, setTab] = useState<'strength' | 'body' | 'photos' | 'rewards'>('strength');
  const [calc, setCalc] = useState(false);

  const body = (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <Segmented
        value={tab}
        onChange={(t) => { haptics.selection(); setTab(t); }}
        options={[
          { value: 'strength', label: 'Главное' },
          { value: 'body', label: 'Тело' },
          { value: 'photos', label: 'Фото' },
          ...(asTab ? [{ value: 'rewards' as const, label: 'Награды' }] : []),
        ]}
      />
      <div key={tab} className="stagger-in" style={{ display: 'flex', flexDirection: 'column', marginTop: 12 }}>
        {tab === 'strength' && (
          <>
            {/* Первый экран отвечает на один вопрос: расту ли я (BRAND: «Цифры — сколько», одно табло).
                Рост за месяц → что растёт и стоит → баланс мышц → вес. Остальное за «Подробнее»:
                ничего не убрано, только порядок (04.11.2026). */}
            {momentum && momentum.progress.length > 0 && <ProgressMomentumCard m={{ ...momentum, progress: momentum.progress.slice(0, 1) }} />}
            <LiftVerdictCard clientId={clientId} forClient={forClient} />
            <MuscleBalanceCard clientId={clientId} forClient={forClient} />
            <WeightTrendCard clientId={clientId} onOpen={() => { haptics.selection(); setTab('body'); }} />
            {/* силовые картинкой — показать другу без скриншотов (владелец 15.10.2026) */}
            {asTab && <ShareStrengthRow clientId={clientId} name={myCard?.fullName ?? 'Мои силовые'} momentum={momentum} />}
            {!moreStrength && (
              <button type="button" className="more-toggle" onClick={() => setMoreStrength(true)} aria-expanded={false}>
                <span>
                  <b>Подробнее</b>
                  <small>все упражнения, нагрузка, индекс силы, графики</small>
                </span>
                <Icon name="chevron" size={18} style={{ transform: 'rotate(90deg)' }} />
              </button>
            )}
            {moreStrength && (
            <>
            {momentum && momentum.progress.length > 1 && <MonthGrowthRows progress={momentum.progress.slice(1)} />}
            <SectionTitle icon="chart">Упражнения</SectionTitle>
            <ExerciseProgressList clientId={clientId} />
            {/* коридор нагрузки — ровно, перебор или недобор одной картинкой (09.10.2026) */}
            <LoadCorridorCard clientId={clientId} forClient={forClient} />
            {/* индекс силы и баланс мышц — главный ответ на «а я сильный?» (как у Caliber) */}
            <div style={{ marginTop: 12 }}><StrengthIndexCard clientId={clientId} /></div>
            {/* своя вкладка «Прогресс» (клиент и занимающийся сам) — подпись без упрёка, как клиенту;
                занимающийся сам формально владелец, и раньше видел тренерскую «5 из 18 недель» */}
            {momentum?.history && <div style={{ marginBottom: 12 }}><ActivityCalendar history={momentum.history} forClient={forClient} /></div>}
            {strength && <StrengthCard clientId={clientId} info={strength} />}
            {/* график: максимум любого упражнения, объём по неделям или вес тела — на выбор */}
            <DynamicsCard clientId={clientId} series={series} />
            {hasWeekSets && (
              <>
                <SectionTitle icon="muscle">Подходы на мышцы · 7 дней</SectionTitle>
                <Card>
                  <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.4 }}>
                    «Норма» — рабочий объём для роста мышцы за неделю: меньше — мало стимула, больше — не успеть восстановиться.
                  </div>
                  <VolumeLandmarks sets={muscleWeek!.sets} />
                </Card>
              </>
            )}
            {/* инструменты — строками одного списка в конце, а не плиткой посреди прогресса
                (чёрная плитка калькулятора спорила с лунками) */}
            <SectionTitle icon="bolt">Инструменты</SectionTitle>
            <ListCard>
              <ListRow first onClick={() => setCalc(true)}>
                <ToolIcon name="bolt" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Калькулятор максимума</div>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>{forClient ? '60 × 8 — около 76 кг на раз, и вес на любые повторы' : '60 × 8 ≈ 76 на раз — и вес на любые повторы'}</div>
                </div>
                <Icon name="chevron" size={16} color="var(--text-mute)" />
              </ListRow>
              {/* прошлые тренировки из дневника, Excel, Strong или Hevy — чтобы прогресс
                  и рекорды начинались не с нуля, а с того, что уже сделано */}
              <ListRow onClick={() => show('import', { clientId, canProgram: isCoach })}>
                <ToolIcon name="note" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Перенести прошлые тренировки</div>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>из дневника, Excel или другого приложения</div>
                </div>
                <Icon name="chevron" size={16} color="var(--text-mute)" />
              </ListRow>
            </ListCard>
            </>
            )}
            {!isLoading && series.length === 0 && null}
          </>
        )}
        {tab === 'body' && (
          <>
            {/* восстановление мышц — у самого клиента (раньше на главной); тренер видит его в карточке */}
            {asTab && <BodyRecoveryView clientId={clientId} sex={myCard?.sex ?? null} />}
            {/* вес — средним за неделю, как в «Роме»: разовое взвешивание врёт из-за воды */}
            <BodyWeightCard clientId={clientId} />
            <SleepInsightCard clientId={clientId} />
            <SectionTitle icon="ruler">Замеры</SectionTitle>
            <MeasurePanel clientId={clientId} embedded />
          </>
        )}
        {tab === 'photos' && <ProgressPhotosPanel clientId={clientId} embedded />}
        {tab === 'rewards' && (
          <>
            {/* «Потренируйся ещё N раз» — переехала сюда с главной (облик «Воздух», 19.10.2026) */}
            {asTab && <ResultPathAuto clientId={clientId} />}
            <RewardsSection clientId={clientId} />
          </>
        )}
      </div>
      <Sheet local open={calc} onClose={() => setCalc(false)} title="Калькулятор максимума">
        <RepMaxCalculator />
      </Sheet>
    </div>
  );
  // в карточке клиента у тренера — вкладкой, без своей шапки
  if (embedded) return body;
  return (
    <Panel open onClose={close} title="Прогресс" subtitle={asTab ? undefined : 'главное · тело · фото'} variant={asTab ? 'tab' : 'overlay'}>
      {body}
    </Panel>
  );
}

/** Остальной рост за месяц: первое упражнение уже на табло сверху. */
function MonthGrowthRows({ progress }: { progress: Momentum['progress'] }) {
  return (
    <Card style={{ marginTop: 12 }}>
      <div style={{ fontWeight: 650, fontSize: 16, marginBottom: 10 }}>Рост за месяц</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {progress.map((p) => (
          <div key={p.exerciseId} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ overflowWrap: 'break-word', fontWeight: 600, fontSize: 'var(--t-md)' }}>{p.name}</div>
              <div className="mono" style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 2 }}>
                {fmt(p.before.weight)}×{p.before.reps} → <b style={{ color: 'var(--text)' }}>{fmt(p.after.weight)}×{p.after.reps}</b>
              </div>
            </div>
            <span className="mono" style={{ flexShrink: 0, padding: '5px 9px', borderRadius: 999, fontWeight: 650, fontSize: 'var(--t-sm)', background: 'var(--surface-2)', color: 'var(--c-green-text)' }}>
              +{fmt(p.gainKg)} кг
            </span>
          </div>
        ))}
      </div>
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 10, lineHeight: 1.4 }}>
        «+ кг» — насколько выросла сила: расчётный максимум на один раз по лучшему подходу.
      </div>
    </Card>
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
  const { data: progressData } = useQuery({ queryKey: ['exercise-progress', clientId], queryFn: () => api.getExerciseProgress(clientId), staleTime: 5 * 60_000 });
  const progressItems = progressData?.exercises ?? [];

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
            style={{ minHeight: 44, margin: '-6px 0', padding: '0 4px', background: 'transparent', border: 0, color: 'var(--text)', fontSize: 'var(--t-sm)', fontWeight: 600 }}
          >
            {editing ? 'Отмена' : 'Изменить'}
          </button>
        }
      >
        Силовые · максимум на раз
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
                  <span style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 'var(--t-md)' }}>{LIFT_RU[l]}</span>
                  <span className="mono" style={{ fontSize: 'var(--t-lg)', fontWeight: 650, color: approx ? 'var(--text-mute)' : 'var(--text)' }}>
                    {/* клиенту — словом «около», а не знаком ≈ (свежий разбор 08.10.2026: язык человека) */}
                    {approx ? (forClient ? <span style={{ fontSize: 'var(--t-xs)', fontWeight: 600, marginRight: 4, fontFamily: 'var(--font-ui)' }}>около</span> : '≈') : ''}{fmt(r.kg)}
                  </span>
                  <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', fontWeight: 600 }}>кг</span>
                </div>
                {level ? (
                  <>
                    <LevelBar index={level.index} progress={level.progress} />
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 4, fontSize: 'var(--t-xs)' }}>
                      <span style={{ color: 'var(--text)', fontWeight: 600 }}>{level.label} · {forClient ? `${Math.round(level.ratio * 100)}% твоего веса` : `×${fmt(level.ratio)} веса`}</span>
                      <span style={{ color: 'var(--text-mute)' }}>
                        {level.toNextKg != null ? `до уровня «${STRENGTH_LEVELS[level.index + 1]}» ${fmt(level.toNextKg)} кг` : 'вершина таблицы'}
                      </span>
                    </div>
                    {/* «когда» — датой по нынешнему росту за месяц (15.10.2026): до года вперёд */}
                    {level.toNextKg != null && (() => {
                      const it = progressItems.find((x) => x.exerciseId === LIFT_EXERCISE[l] && x.kind === 'weight');
                      const perWeek = it?.monthPct && it.monthPct > 0.4 ? (it.best * it.monthPct) / 100 / 4.3 : 0;
                      const weeks = perWeek > 0 ? Math.ceil(level.toNextKg / perWeek) : null;
                      if (!weeks || weeks > 52) return null;
                      const at = new Date(Date.now() + weeks * 7 * 86_400_000).toLocaleDateString('ru-RU', { month: 'long', year: weeks > 30 ? 'numeric' : undefined });
                      return <div style={{ fontSize: 'var(--t-xs)', color: 'var(--c-green-text)', fontWeight: 600, marginTop: 3 }}>в нынешнем темпе — примерно через {pluralRu(weeks, 'неделю', 'недели', 'недель')}, к {at.replace(/^(\S+)/, (m) => MONTH_GEN[m] ?? m)}</div>;
                    })()}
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
      {/* к базовым движениям — любые свои (владелец 13.10.2026) */}
      {!editing && <ExtraLifts clientId={clientId} forClient={forClient} />}
      {!editing && confirmed.length < LIFTS.length && (
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', margin: '8px 4px 0', lineHeight: 1.45 }}>
          {forClient
            ? '«Около» — оценка: по тренировкам цифры посчитаются сами, а если знаешь реальные — впиши, и появится уровень силы.'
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
              // сила — жёлтым блином («рекорды»), как индекс силы
              position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, background: 'var(--plate-yellow)', transformOrigin: '0 50%',
              transform: `scaleX(${i < index ? 1 : i === index ? Math.max(0.06, progress) : 0})`,
              transition: 'transform .6s var(--ease-quick)',
            }}
          />
        </span>
      ))}
    </div>
  );
}

/** Значок строки списка — лунка 36 px со скруглением 12 px, значок серой тушью (DESIGN.md, Lists). */
function ToolIcon({ name }: { name: IconName }) {
  return (
    <span style={{ width: 36, height: 36, borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
      <Icon name={name} size={17} />
    </span>
  );
}
