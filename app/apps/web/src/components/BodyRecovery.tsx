import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { MuscleReadiness, MuscleSlug, Sex } from '@fit/shared';
import { MUSCLE_GROUPS } from '@fit/shared/data';
import { averageReadiness, projectReadiness, readinessStatus } from '@fit/domain';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { haptics } from '../platform/telegram.js';
import { Icon } from './Icon.js';
import { MoreButton } from './ui.js';
import { Board } from './Board.js';
import { MuscleFigure, ReadinessLegend, readinessColor } from './MuscleMap.js';

/**
 * Восстановление мышц по образцу «Ромы» владельца (06.10.2026): мини-карта на главной,
 * а по касанию — экран «Тело» с большой фигурой. Вместо «восстановится через 1 день / через
 * 2 дня» — ползунок времени: двигаешь и видишь, как мышцы зеленеют к нужному часу
 * (прогноз без новой нагрузки — та же модель, что считает готовность на сервере).
 */

/** Мышцы списком — без «родителей» (спина, плечи), у которых есть свои части. */
const LIST_MUSCLES: MuscleSlug[] = [
  'chest', 'front_delts', 'side_delts', 'rear_delts', 'biceps', 'triceps', 'forearms',
  'lats', 'traps', 'lower_back', 'abs', 'glutes', 'quads', 'hamstrings', 'calves',
];
export const muscleRu = (slug: string) => MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;

/** Готовность всех мышц через `hours` часов без новой нагрузки. */
export function projectAll(readiness: MuscleReadiness[], hours: number): MuscleReadiness[] {
  if (hours <= 0) return readiness;
  const mult = readiness[0]?.recoveryMultiplier ?? 1;
  return readiness.map((r) => {
    if (r.score == null) return r;
    const score = projectReadiness(r.muscle, r.score, hours / 24, mult);
    return { ...r, score, status: readinessStatus(score) };
  });
}

/**
 * Через сколько часов мышца будет готова к нагрузке (75 %, как «готова» в светофоре) без
 * новой нагрузки. Шаг 3 часа, как у ползунка; null — данных нет; 0 — уже готова;
 * дальше трёх суток — 96 (на шкале «больше трёх дней»).
 * Владелец 15.10.2026: «чтобы клиент тоже видел, когда восстановится».
 */
export function readyInHours(r: MuscleReadiness, mult = 1): number | null {
  if (r.score == null) return null;
  if (r.score >= 75) return 0;
  for (let h = 3; h <= 96; h += 3) if (projectReadiness(r.muscle, r.score, h / 24, mult) >= 75) return h;
  return 96;
}

/** «завтра в 13:00» — когда мышца будет готова; «готова» — уже. */
export function readyWhen(h: number | null): string | null {
  if (h == null) return null;
  if (h === 0) return 'готова';
  if (h >= 96) return 'больше трёх дней';
  return whenLabel(h).replace(/^./, (c) => c.toLowerCase());
}

const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
/** «Сейчас», «сегодня в 22:00», «завтра в 13:00», «в чт в 09:00». */
export function whenLabel(hours: number, now = new Date()): string {
  if (hours <= 0) return 'Сейчас';
  const t = new Date(now.getTime() + hours * 3_600_000);
  const time = `${String(t.getHours()).padStart(2, '0')}:00`;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(t) - day(now)) / 86_400_000);
  if (diff === 0) return `Сегодня в ${time}`;
  if (diff === 1) return `Завтра в ${time}`;
  return `В ${WD[t.getDay()]} в ${time}`;
}

const STATUS_RU: Record<string, string> = { ready: 'готова к нагрузке', partial: 'частично восстановилась', fatigued: 'утомлена' };

/**
 * Ползунок времени: 0–72 часа шагом 3 часа. Сверху — к какому часу прогноз, снизу — метки
 * «Сейчас · Завтра · 2 дня · 3 дня». Фигура и список перекрашиваются плавно (fill .4s).
 */
export function RecoverySlider({ hours, onChange }: { hours: number; onChange: (h: number) => void }) {
  const last = useRef(hours);
  return (
    <div className="rec-slider">
      <div className="rec-slider-head">
        <b>{whenLabel(hours)}</b>
        <span>{hours === 0 ? 'ползунок покажет, как восстановятся мышцы' : `через ${hours} ч, если не тренироваться`}</span>
      </div>
      <input
        type="range"
        min={0}
        max={72}
        step={3}
        value={hours}
        aria-label="Прогноз восстановления, часов вперёд"
        aria-valuetext={whenLabel(hours)}
        onChange={(e) => {
          const v = Number(e.target.value);
          // лёгкий щелчок на каждые сутки — чувствуешь, где «завтра»
          if (Math.floor(v / 24) !== Math.floor(last.current / 24)) haptics.selection();
          last.current = v;
          onChange(v);
        }}
        style={{ ['--p' as string]: `${(hours / 72) * 100}%` }}
      />
      <div className="rec-slider-ticks" aria-hidden>
        <span>Сейчас</span><span>Завтра</span><span>2 дня</span><span>3 дня</span>
      </div>
    </div>
  );
}

function useReadiness(clientId: string) {
  const { data: readiness = [] } = useQuery({ queryKey: ['readiness', clientId], queryFn: () => api.getReadiness(clientId), enabled: !!clientId });
  return readiness;
}

/** Главная: две мини-фигуры, средняя готовность и самые уставшие мышцы — касание открывает «Тело». */
export function MiniRecoveryCard({ clientId, sex }: { clientId: string; sex: Sex | null }) {
  const show = useOverlay((s) => s.show);
  const readiness = useReadiness(clientId);
  const avg = averageReadiness(readiness.map((r) => r.score));
  if (avg == null) return null;
  const scores = new Map<MuscleSlug, number | null>(readiness.map((r) => [r.muscle, r.score]));
  const tired = readiness
    .filter((r) => r.score != null && r.score < 80 && LIST_MUSCLES.includes(r.muscle))
    .sort((a, b) => a.score! - b.score!)
    .slice(0, 3);
  const boost = readiness[0]?.habitBoostPct ?? 0;
  // Табло (брендбук 14.10.2026): готовность одним большим числом на графите, мини-фигуры
  // остаются справа — владельцу они нравились на главной (06.10). Число мелом, цвет —
  // только у шкалы и у фигур; уставшие мышцы — словами под числом, а не таблетками.
  const verdict = avg >= 75 ? 'можно тяжело' : avg >= 50 ? 'лучше полегче' : 'день на восстановление';
  const tiredText = tired.length ? `устали: ${tired.slice(0, 2).map((r) => muscleRu(r.muscle).toLowerCase()).join(', ')}` : 'все мышцы свежие';
  // когда восстановятся все уставшие — самая поздняя из них
  const mult = readiness[0]?.recoveryMultiplier ?? 1;
  const allReady = tired.length ? Math.max(...tired.map((r) => readyInHours(r, mult) ?? 0)) : 0;
  return (
    <Board
      label="Готовность"
      aside={verdict}
      value={avg}
      unit="%"
      caption={<>{tiredText}{allReady > 0 ? <span className="board-good">{allReady >= 96 ? 'готовы — больше чем через 3 дня' : `готовы ${readyWhen(allReady)}`}</span> : boost > 0 && <span className="board-good">режим ускоряет на {boost}%</span>}</>}
      scale={{ filled: Math.round(avg / 10), color: readinessColor(avg, 'dark') }}
      side={(
        <>
          <MuscleFigure view="front" sex={sex ?? 'male'} scores={scores} theme="dark" height={92} />
          <MuscleFigure view="back" sex={sex ?? 'male'} scores={scores} theme="dark" height={92} />
        </>
      )}
      onClick={() => show('body', { clientId })}
      ariaLabel={`Готовность ${avg}%, ${verdict}. Открыть карту тела`}
    />
  );
}

/**
 * Экран «Тело» (и вкладка «Тело» в «Прогрессе»): готовность крупно, «Спереди / Сзади» с
 * поворотом фигуры, ползунок времени, выбранная мышца и все мышцы полосками — от самых
 * уставших. Касание мышцы на фигуре или в списке — выбрать её.
 */
export function BodyRecoveryView({ clientId, sex }: { clientId: string; sex: Sex | null }) {
  const theme = useApp((s) => s.theme);
  const readiness = useReadiness(clientId);
  const [hours, setHours] = useState(0);
  const [how, setHow] = useState(false);
  const [view, setView] = useState<'front' | 'back'>('front');
  const [flip, setFlip] = useState(0);
  const [selected, setSelected] = useState<MuscleSlug | null>(null);
  const figRef = useRef<HTMLDivElement | null>(null);
  const shown = useMemo(() => projectAll(readiness, hours), [readiness, hours]);
  const scores = useMemo(() => new Map<MuscleSlug, number | null>(shown.map((r) => [r.muscle, r.score])), [shown]);
  const avg = averageReadiness(shown.map((r) => r.score));
  const boost = readiness[0]?.habitBoostPct ?? 0;
  const rows = LIST_MUSCLES
    .map((m) => ({ m, score: scores.get(m) ?? null }))
    .sort((a, b) => (a.score ?? 101) - (b.score ?? 101));
  const sel = selected ? rows.find((r) => r.m === selected) : null;
  // когда мышца готова к нагрузке — от сейчас (ползунок двигает только картинку)
  const mult = readiness[0]?.recoveryMultiplier ?? 1;
  const readyIn = new Map(readiness.map((r) => [r.muscle, readyInHours(r, mult)]));
  const allReadyH = Math.max(0, ...LIST_MUSCLES.map((m) => readyIn.get(m) ?? 0));

  function turn(v: 'front' | 'back') {
    if (v === view) return;
    haptics.selection();
    setView(v);
    setFlip((n) => n + 1);
  }
  function pick(m: MuscleSlug, scroll = false) {
    haptics.selection();
    setSelected((cur) => (cur === m ? null : m));
    // мышца сзади — повернуть фигуру к ней
    if (['rear_delts', 'lats', 'traps', 'lower_back', 'glutes', 'hamstrings', 'triceps', 'calves'].includes(m) && view === 'front') { setView('back'); setFlip((n) => n + 1); }
    if (['chest', 'front_delts', 'abs', 'quads', 'biceps'].includes(m) && view === 'back') { setView('front'); setFlip((n) => n + 1); }
    if (scroll) figRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  if (avg == null) {
    return (
      <div className="rec-card" style={{ fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.5 }}>
        Карта восстановления появится после первой тренировки: покажу, какие мышцы устали и когда они будут готовы.
      </div>
    );
  }
  return (
    <>
      <section className="rec-card" ref={figRef}>
        <div className="rec-top">
          <div>
            <b className="rec-big" style={{ color: readinessColor(avg, theme) }}>{avg}%</b>
            <span className="rec-big-label">готовность{hours ? ` · ${whenLabel(hours).toLowerCase()}` : ''}</span>
            {!hours && allReadyH > 0 && <span className="rec-big-when">все мышцы готовы {allReadyH >= 96 ? 'больше чем через 3 дня' : readyWhen(allReadyH)}</span>}
          </div>
          <div className="rec-seg" role="group" aria-label="Сторона">
            <button aria-pressed={view === 'front'} onClick={() => turn('front')}>Спереди</button>
            <button aria-pressed={view === 'back'} onClick={() => turn('back')}>Сзади</button>
          </div>
        </div>
        <div className="rec-stage">
          <div key={flip} className={flip ? 'rec-fig rec-flip' : 'rec-fig'}>
            <MuscleFigure view={view} sex={sex ?? 'male'} scores={scores} theme={theme} height="min(92vw, 400px)" onSelect={(m) => pick(m)} selected={selected} />
          </div>
        </div>
        <ReadinessLegend theme={theme} />
        <RecoverySlider hours={hours} onChange={setHours} />
        {boost > 0 && (
          <div className="rec-boost">
            <Icon name="sparkles" size={15} />
            Сон и режим сегодня ускоряют восстановление на {boost}%
          </div>
        )}
      </section>

      {sel && (
        <section className="rec-sel">
          <span className="rec-sel-kicker">Выбрана мышца</span>
          <div className="rec-sel-row">
            <b>{muscleRu(sel.m)}</b>
            <span className="rec-sel-pct" style={{ color: readinessColor(sel.score, theme) }}>{sel.score ?? '—'}%</span>
          </div>
          <div className="rec-bar big"><i style={{ width: `${sel.score ?? 0}%`, background: readinessColor(sel.score, theme) }} /></div>
          <span className="rec-sel-note">
            {sel.score == null ? 'нет данных — эта мышца пока не работала' : STATUS_RU[readinessStatus(sel.score) ?? ''] ?? ''}
            {(readyIn.get(sel.m) ?? 0) > 0 && ` · к нагрузке — ${readyWhen(readyIn.get(sel.m)!)}`}
          </span>
        </section>
      )}

      {/* откуда цифры: владелец 13.10.2026 — «действительно ли так восстанавливается?» */}
      <MoreButton open={how} onClick={() => setHow((v) => !v)}>Как это считается</MoreButton>
      {how && (
        <section className="rec-how">
          <p><b>По подходам.</b> Чем больше подходов на мышцу, чем ближе они к отказу и чем тяжелее вес — тем ниже готовность.</p>
          <p><b>Сколько нужно времени.</b> По исследованиям силы и скорости штанги: после подходов с запасом мышца готова уже к вечеру или назавтра, после обычной тяжёлой тренировки — через сутки-двое, после предельной до отказа — через три-четыре дня.</p>
          <p><b>Опыт.</b> Новичку в первые недели нужно раза в полтора больше: нагрузка непривычная. Со стажем срок почти не меняется.</p>
          <p><b>Режим.</b> Сон, белок и вода немного ускоряют; если мышцы болят — считаем медленнее.</p>
          <p className="rec-how-note">Это оценка, а не анализ: если по ощущениям мышца ещё болит или слабее обычного — верь ощущениям.</p>
        </section>
      )}

      <section className="rec-list" aria-label="Все мышцы">
        <h3>Все мышцы <span>{avg}% в среднем</span></h3>
        {rows.map((r) => (
          <button key={r.m} className={selected === r.m ? 'rec-row on' : 'rec-row'} onClick={() => pick(r.m, true)}>
            <i className="rec-dot" style={{ background: readinessColor(r.score, theme) }} />
            <span className="rec-row-name">
              {muscleRu(r.m)}
              <small>{r.score == null ? 'не работала' : (readyIn.get(r.m) ?? 0) > 0 ? `готова ${readyWhen(readyIn.get(r.m)!)}` : STATUS_RU[readinessStatus(r.score) ?? ''] ?? ''}</small>
            </span>
            <span className="rec-bar"><i style={{ width: `${r.score ?? 0}%`, background: readinessColor(r.score, theme) }} /></span>
            <b className="rec-row-pct">{r.score ?? '—'}%</b>
          </button>
        ))}
      </section>
    </>
  );
}
