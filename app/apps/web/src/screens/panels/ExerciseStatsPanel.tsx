import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { repRecords, toInformal } from '@fit/domain';
import { fmtSeconds } from '@fit/shared';
import { api } from '../../api/index.js';
import type { ExerciseProgressItem } from '../../api/types.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Skeleton, EmptyState, MoreButton, LoadError } from '../../components/ui.js';
import { TrendChart } from '../../components/TrendChart.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';
import { Icon } from '../../components/Icon.js';

/**
 * Страница упражнения (таск 08, R11.1; владелец 03.11.2026: «новые алгоритмы там, где они нужны»).
 * Один экран про одно упражнение: график максимума на раз, рекорды на 1, 3, 5, 8 и 10 повторов,
 * лучший день, вся история и техника. Открывается из «Прогресса» и из шторки техники.
 *
 * Данные — `getExerciseProgress`: по каждой тренировке сервер отдаёт её лучший подход, а не все.
 * Поэтому рекорды считаются по лучшим подходам тренировок; настоящий рекорд на 5 повторов,
 * сделанный не лучшим подходом дня, сюда не попадёт (ограничение API, не расчёта).
 */

const kg = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
const day = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
const dayYear = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const repsWord = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'повтор' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'повтора' : 'повторов');

const HISTORY_SHOWN = 8;

export function ExerciseStatsPanel() {
  const { ctx, close } = useOverlay();
  const forClient = useApp((s) => s.viewRole === 'client');
  const say = (t: string) => (forClient ? toInformal(t) : t);
  const clientId = typeof ctx.clientId === 'string' ? ctx.clientId : '';
  const exerciseId = typeof ctx.exerciseId === 'string' ? ctx.exerciseId : '';
  const nameCtx = typeof ctx.name === 'string' ? ctx.name : '';

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['exercise-progress', clientId],
    queryFn: () => api.getExerciseProgress(clientId),
    enabled: !!clientId,
  });
  const item = data?.exercises.find((x) => x.exerciseId === exerciseId) ?? null;
  const title = item?.name || nameCtx || 'Упражнение';

  return (
    <Panel open onClose={close} title={title} subtitle={forClient ? 'моя статистика' : 'статистика клиента'}>
      {isLoading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-busy="true">
          <Skeleton height={64} radius={16} /><Skeleton height={170} radius={16} /><Skeleton height={120} radius={16} />
        </div>
      ) : isError ? (
        <LoadError error={error} what="упражнение" onRetry={() => void refetch()} />
      ) : !item ? (
        <>
          <EmptyState
            icon="chart"
            title="Пока нет подходов"
            description={say('Сделайте это упражнение хотя бы раз и отметьте подходы: здесь появятся график, рекорды и вся история.')}
          />
          <TechniqueBlock exerciseId={exerciseId} say={say} />
        </>
      ) : (
        <Stats item={item} say={say} forClient={forClient} />
      )}
    </Panel>
  );
}

function Stats({ item, say, forClient }: { item: ExerciseProgressItem; say: (t: string) => string; forClient: boolean }) {
  const [all, setAll] = useState(false);
  const weighted = item.kind === 'weight';
  // клиенту — словом, тренеру — знаком
  const approx = !weighted ? null : forClient ? 'word' : 'sign';
  const unitValue = (v: number) => (item.kind === 'time' ? fmtSeconds(v) : item.kind === 'reps' ? `${v} повт.` : `${kg(v)} кг`);
  const records = weighted ? repRecords(item.sessions.map((s) => ({ at: s.date, weight: s.weightKg, reps: s.reps }))) : null;
  const bestSession = item.sessions.reduce<ExerciseProgressItem['sessions'][number] | null>((b, s) => (!b || s.value > b.value ? s : b), null);
  const history = [...item.sessions].reverse();
  const setText = (s: { weightKg: number; reps: number }) => (item.kind === 'time' ? fmtSeconds(s.reps) : item.kind === 'reps' ? `${s.reps} повт.` : `${kg(s.weightKg)} × ${s.reps}`);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
        <Tile label="старт" value={unitValue(item.first)} approx={approx} />
        <Tile label="лучшее" value={unitValue(item.best)} approx={approx} />
        <Tile label="сейчас" value={unitValue(item.last)} approx={approx} strong />
      </div>

      {item.sessions.length >= 2 ? (
        <Card>
          <div style={{ fontSize: 14, color: 'var(--text-mute)', marginBottom: 6 }}>
            {weighted ? 'Максимум на раз по тренировкам' : item.kind === 'time' ? 'Лучшее время по тренировкам' : 'Лучшие повторы по тренировкам'}
          </div>
          <TrendChart
            points={item.sessions.map((s) => ({ label: s.date.slice(5).split('-').reverse().join('.'), value: s.value }))}
            unit={weighted ? ' кг' : item.kind === 'time' ? ' с' : ''}
            height={150}
            headline
            deltaNote="с начала"
          />
        </Card>
      ) : (
        <Card>
          <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5 }}>
            {say('Одна тренировка — это точка отсчёта. График появится после второй: сделайте упражнение ещё раз, и будет видно, куда идёт сила.')}
          </div>
        </Card>
      )}

      {records && (
        <section aria-label="Рекорды по повторам">
          <h3 style={heading}>Рекорды по повторам</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))', gap: 6 }}>
            {records.byReps.map((r) => (
              <div key={r.reps} style={{ padding: '9px 10px', borderRadius: 14, background: 'var(--surface-2)', minWidth: 0 }}>
                <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>на {r.reps} {repsWord(r.reps)}</div>
                {r.weight == null ? (
                  <b style={{ fontSize: 16, color: 'var(--text-mute)' }}>нет</b>
                ) : (
                  <b className="mono" style={{ fontSize: 16, color: r.estimated ? 'var(--text-dim)' : 'var(--text)', fontWeight: r.estimated ? 600 : 700 }}>
                    {r.estimated && (forClient ? <span style={aboutWord}>около</span> : '≈ ')}{kg(r.weight)} кг
                  </b>
                )}
                <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 1 }}>
                  {r.weight == null ? 'ещё не было' : r.estimated ? 'расчёт' : r.at ? day(r.at) : ''}
                </div>
              </div>
            ))}
          </div>
          <p style={note}>
            Рекорд на N повторов — самый тяжёлый подход, где сделано не меньше N повторов. Строки с «{forClient ? 'около' : '≈'}» и подписью «расчёт» посчитаны из максимума на раз и рекордом не считаются. Учитывается лучший подход каждой тренировки.
          </p>
        </section>
      )}

      {bestSession && (
        <section aria-label="Лучший день">
          <h3 style={heading}>Лучший день</h3>
          <Card style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ width: 40, height: 40, borderRadius: 999, background: 'var(--plate-yellow)', color: 'var(--yellow-ink)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
              <Icon name="trophy" size={20} />
            </span>
            <div style={{ minWidth: 0 }}>
              <b className="mono" style={{ fontSize: 16 }}>{setText(bestSession)}</b>
              <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2 }}>
                {dayYear(bestSession.date)}{weighted ? ` · около ${kg(bestSession.value)} кг на раз` : ''}
              </div>
            </div>
          </Card>
        </section>
      )}

      <section aria-label="История">
        <h3 style={heading}>История · {item.sessions.length}</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {(all ? history : history.slice(0, HISTORY_SHOWN)).map((s, i) => (
            <div key={`${s.date}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 14, padding: '9px 12px', minHeight: 40, alignItems: 'center', borderRadius: 12, background: 'var(--surface-2)' }}>
              <span style={{ color: 'var(--text-mute)' }}>{day(s.date)}</span>
              <b className="mono">{setText(s)}</b>
            </div>
          ))}
        </div>
        {!all && history.length > HISTORY_SHOWN && (
          <div style={{ marginTop: 8 }}><MoreButton full onClick={() => setAll(true)}>Показать все · {history.length}</MoreButton></div>
        )}
      </section>

      <TechniqueBlock exerciseId={item.exerciseId} say={say} mediaId={item.mediaId} />
    </div>
  );
}

/** Техника: миниатюра и шаги из каталога — раскрывается, чтобы не удлинять страницу. */
function TechniqueBlock({ exerciseId, mediaId, say }: { exerciseId: string; mediaId?: string | null; say: (t: string) => string }) {
  const [open, setOpen] = useState(false);
  const { data: ex } = useQuery({ queryKey: ['exercise', exerciseId], queryFn: () => api.getExercise(exerciseId), enabled: !!exerciseId });
  const steps = ex?.techniqueJson?.steps ?? (ex?.techniqueRu ? [ex.techniqueRu] : []);
  const mistakes = ex?.techniqueJson?.mistakes ?? [];
  if (!ex || (!steps.length && !mistakes.length)) return null;
  return (
    <section aria-label="Техника" style={{ marginTop: 4 }}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', minHeight: 56, padding: '8px 12px', border: 0, borderRadius: 18, textAlign: 'left', background: 'var(--surface)', boxShadow: 'var(--card-shadow)', color: 'var(--text)' }}
      >
        <TechniqueThumb mediaId={mediaId ?? ex.mediaId ?? null} exerciseId={exerciseId} size={40} radius={999} bordered={false} />
        <span style={{ flex: 1, fontWeight: 600, fontSize: 15 }}>Как выполнять</span>
        <Icon name="chevron" size={16} color="var(--text-mute)" style={{ transform: open ? 'rotate(90deg)' : undefined }} />
      </button>
      {open && (
        <Card style={{ marginTop: 8 }}>
          {steps.length > 0 && (
            <ol style={{ margin: 0, padding: '0 0 0 20px', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {steps.map((s, i) => <li key={i} style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5 }}>{say(s)}</li>)}
            </ol>
          )}
          {mistakes.length > 0 && (
            <div style={{ marginTop: steps.length ? 12 : 0 }}>
              <div style={{ fontSize: 14, fontWeight: 650, color: 'var(--fatigued)', marginBottom: 5 }}>Частые ошибки</div>
              <ul style={{ margin: 0, padding: '0 0 0 20px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                {mistakes.map((m, i) => <li key={i} style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.5 }}>{say(m)}</li>)}
              </ul>
            </div>
          )}
        </Card>
      )}
    </section>
  );
}

function Tile({ label, value, approx, strong }: { label: string; value: string; approx?: 'word' | 'sign' | null; strong?: boolean }) {
  return (
    <div style={{ background: 'var(--surface-2)', borderRadius: 14, padding: '10px 10px 9px', minWidth: 0 }}>
      {/* плитка узкая: «около» — своей строкой, чтобы на 320 число не рвалось */}
      <div className="display" style={{ fontSize: 16, fontWeight: 600, color: strong ? 'var(--text)' : 'var(--text-dim)', overflowWrap: 'anywhere' }}>
        {approx === 'word' && <span style={aboutWord}>около</span>}
        {approx === 'sign' && '≈ '}
        {value}
      </div>
      <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 2 }}>{label}</div>
    </div>
  );
}

const aboutWord = { display: 'block', fontSize: 12, fontWeight: 600, fontFamily: 'var(--font-ui)', color: 'var(--text-mute)' } as const;
const heading = { fontSize: 15, fontWeight: 650, margin: '6px 2px 8px' } as const;
const note = { fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.5, margin: '8px 2px 0' } as const;
