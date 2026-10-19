import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useOverlay } from '../store/ui.js';
import { Card, Button } from './ui.js';
import { Icon } from './Icon.js';
import { haptics } from '../platform/telegram.js';
import { storageGet, storageSet } from '../lib/storage.js';

/**
 * «Измерь талию — вес не показывает всего» (15.10.2026). На плато вес стоит, а объёмы
 * уходят: при силовых жир уходит, мышцы растут, и весы этого не видят. С 6-й тренировки:
 * если обхватов ещё не было или последние — 4 недели назад. «Позже» — через неделю снова.
 */
const AFTER_DAYS = 28;

export function MeasureNudge({ clientId, workouts }: { clientId: string; workouts: number }) {
  const show = useOverlay((s) => s.show);
  const key = `fit.measure.later.${clientId}`;
  const [later, setLater] = useState(() => Number(storageGet(key) ?? '0'));
  const { data: list } = useQuery({ queryKey: ['measurements', clientId], queryFn: () => api.getMeasurements(clientId), enabled: workouts >= 6 });
  if (workouts < 6 || !list || Date.now() < later) return null;
  const withSize = list.filter((m) => m.waistCm != null || m.chestCm != null || m.armCm != null || m.thighCm != null || (m.extra && Object.keys(m.extra).length > 0));
  const last = withSize.map((m) => Date.parse(m.measuredAt)).sort((a, b) => b - a)[0];
  const ago = last ? Math.floor((Date.now() - last) / 86_400_000) : null;
  if (ago != null && ago < AFTER_DAYS) return null;
  return (
    <Card style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <span aria-hidden style={{ width: 40, height: 40, borderRadius: 13, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}>
          <Icon name="ruler" size={19} />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 650, fontSize: 15, lineHeight: 1.3 }}>{ago != null ? `Замерам уже ${Math.round(ago / 7)} нед. — пора обновить` : 'Измерь талию и грудь'}</div>
          <div style={{ fontSize: 14, color: 'var(--text-dim)', marginTop: 3, lineHeight: 1.45 }}>Вес может стоять, а объёмы — уходить: жир меньше, мышц больше. Сантиметр это покажет, весы — нет.</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Button variant="surface" onClick={() => { haptics.selection(); show('measure', { clientId }); }} style={{ flex: 1, minHeight: 44 }}>Записать замеры</Button>
        <Button variant="ghost" onClick={() => { const t = Date.now() + 7 * 86_400_000; try { storageSet(key, String(t)); } catch { /* ok */ } setLater(t); }} style={{ minHeight: 44, padding: '0 16px' }}>Позже</Button>
      </div>
    </Card>
  );
}
