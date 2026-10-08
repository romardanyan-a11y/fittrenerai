import { useQuery } from '@tanstack/react-query';
import { STRENGTH_LEVELS } from '@fit/domain';
import { api } from '../api/index.js';
import { Card } from './ui.js';
import { Icon } from './Icon.js';

/**
 * «Индекс силы» и баланс мышц (как Strength Score у Caliber и Fitbod): одна цифра 0…100
 * по пяти базовым движениям с поправкой на вес тела и пол, рост за месяц, четыре группы
 * мышц и где перекос. Считаются только тренировки и цифры тренера — не оценки по анкете.
 */
export function StrengthIndexCard({ clientId }: { clientId: string }) {
  const { data } = useQuery({ queryKey: ['strength-index', clientId], queryFn: () => api.getStrengthIndex(clientId), staleTime: 5 * 60_000 });
  if (!data) return null;

  if (data.index == null) {
    return (
      <Card style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span aria-hidden style={{ width: 34, height: 34, borderRadius: 11, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-mute)' }}>
            <Icon name="bolt" size={17} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 'var(--t-sm)' }}>Индекс силы</div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.4, marginTop: 1 }}>
              Появится после тренировок с базовыми движениями — жимом, приседом, тягами: хватит двух из пяти.
            </div>
          </div>
        </div>
      </Card>
    );
  }

  const idx = data.index;
  return (
    <Card style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ fontWeight: 800, fontSize: 'var(--t-md)' }}>Индекс силы</span>
        <span style={{ fontSize: 11.5, color: 'var(--text-mute)', flexShrink: 0 }}>по {data.basedOn} из 5 движений</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
        <span className="mono" style={{ fontSize: 40, fontWeight: 800, lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>{idx}</span>
        <span style={{ fontSize: 13, color: 'var(--text-mute)' }}>из 100 · {data.level}</span>
        {data.trend != null && data.trend !== 0 && (
          <span style={{
            marginLeft: 'auto', fontSize: 12, fontWeight: 800, padding: '3px 9px', borderRadius: 999,
            background: 'var(--surface-2)', color: data.trend > 0 ? 'var(--c-green-text)' : 'var(--text-mute)',
          }}>
            {data.trend > 0 ? '▲ +' : '▼ −'}{Math.abs(data.trend)} за месяц
          </span>
        )}
      </div>

      {/* шкала уровней силы: четверти — начальный, базовый, средний, высокий; 100 — элита */}
      <div aria-hidden style={{ position: 'relative', height: 8, borderRadius: 999, marginTop: 12, overflow: 'visible', display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 3 }}>
        {[0, 1, 2, 3].map((q) => (
          <span key={q} style={{ borderRadius: 999, background: idx >= (q + 1) * 25 ? 'var(--plate-yellow)' : idx > q * 25 ? 'color-mix(in srgb, var(--plate-yellow) 45%, var(--surface-2))' : 'var(--surface-2)' }} />
        ))}
        <span style={{ position: 'absolute', top: -3, left: `calc(${Math.min(100, idx)}% - 7px)`, width: 14, height: 14, borderRadius: 999, background: 'var(--plate-yellow-text)', border: '3px solid var(--surface)' }} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', fontSize: 12, color: 'var(--text-mute)', marginTop: 5 }}>
        {STRENGTH_LEVELS.slice(0, 4).map((l, i) => <span key={l} style={{ textAlign: i === 0 ? 'left' : i === 3 ? 'right' : 'center' }}>{l}</span>)}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
        {data.groups.map((g) => (
          <div key={g.key} style={{ display: 'grid', gridTemplateColumns: '64px 1fr 28px', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 13, fontWeight: 700 }}>{g.label}</span>
            <span aria-hidden style={{ height: 6, borderRadius: 999, background: 'var(--surface-2)', overflow: 'hidden' }}>
              {g.score != null && <span style={{ display: 'block', height: '100%', width: `${Math.max(4, g.score)}%`, borderRadius: 999, background: 'var(--plate-yellow)' }} />}
            </span>
            <span className="mono" style={{ fontSize: 12.5, fontWeight: 800, textAlign: 'right', color: g.score == null ? 'var(--text-mute)' : 'var(--text)' }}>
              {g.score ?? '—'}
            </span>
          </div>
        ))}
      </div>

      {data.insights.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 12 }}>
          {data.insights.map((t) => (
            <div key={t} style={{ display: 'flex', gap: 8, fontSize: 12.5, lineHeight: 1.45, color: 'var(--text-dim)' }}>
              <Icon name="warning" size={14} style={{ color: 'var(--partial)', flexShrink: 0, marginTop: 2 }} />
              <span>{t}</span>
            </div>
          ))}
        </div>
      )}
      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 10, lineHeight: 1.4 }}>
        Нормативы — с учётом веса тела и пола; считаются записанные подходы и рабочие веса, а не оценки на глаз.
      </div>
    </Card>
  );
}
