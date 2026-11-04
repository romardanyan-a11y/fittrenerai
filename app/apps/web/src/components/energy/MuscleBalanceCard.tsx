import { useMemo, useState } from 'react';
import { muscleBalance, pluralRu, volumeTarget, type MuscleBalanceRow } from '@fit/domain';
import { Card, LoadError, MoreButton, Skeleton } from '../ui.js';
import { fmtNum, toFormal, useInsights } from './insights.js';

const STATUS_WORD: Record<MuscleBalanceRow['status'], string> = { low: 'мало', ok: 'в норме', high: 'много' };
const NO_EMPHASIS: ReadonlySet<string> = new Set<string>();

const head = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/**
 * Баланс мышц за 4 недели: подходы против нормы и один совет. Сразу видно только то, что
 * требует внимания; все мышцы — по кнопке, иначе карточка занимает полтора экрана.
 */
export function MuscleBalanceCard({ clientId, forClient }: { clientId: string; forClient: boolean }) {
  const { data, isLoading, isError, error, refetch } = useInsights(clientId);
  const [all, setAll] = useState(false);
  const balance = useMemo(() => (data ? muscleBalance(data.muscleWeeks, { level: data.level }) : null), [data]);
  const activeWeeks = data?.muscleWeeks.filter((w) => Object.keys(w).length > 0).length ?? 0;

  const title = <div style={{ fontWeight: 650, fontSize: 16 }}>Баланс мышц</div>;
  if (isError) return <Card style={{ marginTop: 12 }}>{title}<LoadError compact what="баланс мышц" error={error} onRetry={() => void refetch()} /></Card>;
  if (isLoading || !balance || !data) return <Skeleton height={120} radius={22} style={{ marginTop: 12 }} />;
  if (!balance.rows.length) {
    return (
      <Card style={{ marginTop: 12 }}>
        {title}
        <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.45, marginTop: 4 }}>
          {forClient
            ? 'Заверши тренировку с отмеченными подходами: здесь будет видно, каким мышцам не хватает работы.'
            : 'После первой завершённой тренировки здесь будет видно, каким мышцам не хватает работы.'}
        </div>
      </Card>
    );
  }

  const off = balance.rows.filter((r) => r.status !== 'ok');
  const sorted = [...off.filter((r) => r.status === 'low'), ...off.filter((r) => r.status === 'high')];
  const shown = all ? balance.rows : sorted.slice(0, 3);
  const showPush = balance.pushPullOff || (all && balance.pushPull != null);
  const showQuad = balance.quadHamOff || (all && balance.quadHam != null);
  const scale = Math.max(...balance.rows.map((r) => Math.max(r.setsPerWeek, volumeTarget(r.muscle, data.level, NO_EMPHASIS)[1])), 1);

  return (
    <Card style={{ marginTop: 12 }}>
      {title}
      <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2 }}>
        {off.length ? `Подходов в неделю, в среднем за ${pluralRu(activeWeeks, 'неделю', 'недели', 'недель')}` : `Все мышцы в норме, в среднем за ${pluralRu(activeWeeks, 'неделю', 'недели', 'недель')}`}
      </div>
      {activeWeeks === 1 && (
        <div style={{ fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.45, marginTop: 4 }}>Пока одна неделя: вывод станет точнее через пару тренировок.</div>
      )}
      {shown.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
          {shown.map((r) => <Row key={r.muscle} row={r} scale={scale} />)}
        </div>
      )}
      {/* сразу — только перекос; ровные отношения видны вместе со всеми мышцами */}
      {showPush || showQuad ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 12, fontSize: 14, color: 'var(--text-dim)' }}>
          {showPush && <Ratio label="Жимы и тяги" value={balance.pushPull} off={balance.pushPullOff} />}
          {showQuad && <Ratio label="Перед и зад бедра" value={balance.quadHam} off={balance.quadHamOff} />}
        </div>
      ) : null}
      {balance.advice && (
        <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 14, background: 'var(--surface-2)', fontSize: 14, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
          {forClient ? balance.advice : toFormal(balance.advice)}
        </div>
      )}
      <MoreButton full open={all} onClick={() => setAll((v) => !v)} style={{ marginTop: 10 }}>
        {all ? 'Свернуть' : `Все мышцы · ${balance.rows.length}`}
      </MoreButton>
    </Card>
  );
}

function Row({ row, scale }: { row: MuscleBalanceRow; scale: number }) {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 14 }}>
        <span style={{ flex: 1, minWidth: 0, fontWeight: 600, overflowWrap: 'anywhere' }}>{head(row.name)}</span>
        <span className="mono" style={{ flexShrink: 0, fontWeight: 650 }}>{fmtNum(row.setsPerWeek)}</span>
        <span style={{ flexShrink: 0, width: 56, textAlign: 'right', color: row.status === 'high' ? 'var(--fatigued)' : row.status === 'low' ? 'var(--text)' : 'var(--text-mute)', fontWeight: row.status === 'ok' ? 500 : 600 }}>{STATUS_WORD[row.status]}</span>
      </div>
      <div aria-hidden style={{ height: 4, borderRadius: 2, marginTop: 5, background: 'var(--surface-2)', overflow: 'hidden' }}>
        <div style={{ height: '100%', borderRadius: 2, background: row.status === 'high' ? 'var(--fatigued)' : 'var(--text)', transform: `scaleX(${Math.min(1, row.setsPerWeek / scale)})`, transformOrigin: '0 50%' }} />
      </div>
    </div>
  );
}

function Ratio({ label, value, off }: { label: string; value: number | null; off: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
      <span>{label}</span>
      <span className="mono" style={{ flexShrink: 0, color: off ? 'var(--text)' : 'var(--text-mute)', fontWeight: off ? 650 : 500 }}>
        {value != null ? `${fmtNum(value)} к 1` : 'одной стороны нет'}{off ? ' · перекос' : ''}
      </span>
    </div>
  );
}
