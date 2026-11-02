import { searchExercises } from '@fit/domain';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { EXERCISES } from '@fit/shared/data';
import { api } from '../api/index.js';
import { AVOID } from '../screens/ClientOnboardingScreen.js';
import { Icon } from './Icon.js';
import { haptics } from '../platform/telegram.js';

/**
 * «Что учтём» в мастере программы (владелец 19.10.2026: «не было возможности отметить, какие
 * упражнения не будет делать; учитываются ли отмеченные в анкете — тренеру надо хотя бы увидеть»).
 * Сервер и так учитывает травмы (упражнения, грузящие больные суставы, не попадают в программу)
 * и «Не делать» из анкеты, — здесь это видно, и можно добавить своё: до 10 упражнений мимо программы.
 */
export function ClientLimitsField({ clientId, name, anketaAvoid, value, onChange }: {
  clientId: string;
  name: string | null;
  anketaAvoid: string[];
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const { data: constraints = [] } = useQuery({ queryKey: ['constraints', clientId], queryFn: () => api.getConstraints(clientId), enabled: !!clientId });
  const [q, setQ] = useState('');
  const limits = constraints.filter((c) => c.active !== false && c.type !== 'note' && c.type !== 'preference');
  const fromAnketa = AVOID.filter((x) => x.ids.some((id) => anketaAvoid.includes(id))).map((x) => x.label);
  const byId = useMemo(() => new Map(EXERCISES.map((e) => [e.id, e])), []);
  const found = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    return searchExercises(EXERCISES.filter((e) => !value.includes(e.id)), s).slice(0, 6);
  }, [q, value]);
  const add = (id: string) => { haptics.selection(); if (value.length < 10) onChange([...value, id]); setQ(''); };
  const remove = (id: string) => { haptics.selection(); onChange(value.filter((x) => x !== id)); };

  return (
    <section style={{ background: 'var(--surface)', borderRadius: 16, boxShadow: 'var(--card-shadow)', padding: 14, marginBottom: 14 }}>
      {/* без имени в заголовке: «для Михаил» без склонения резал глаз */}
      <div style={{ fontSize: 15, fontWeight: 650 }}>Что учтём{name ? <span style={{ fontWeight: 600, color: 'var(--text-mute)' }}> · {name}</span> : null}</div>
      {limits.length === 0 && fromAnketa.length === 0 ? (
        <p style={{ margin: '4px 0 0', fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.45 }}>Травм и ограничений не отмечено.</p>
      ) : (
        <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
          {limits.map((c) => (
            <div key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 14, lineHeight: 1.4 }}>
              <span aria-hidden style={{ color: 'var(--c-yellow)', flexShrink: 0, marginTop: 1 }}><Icon name="warning" size={15} /></span>
              <span>{c.description}</span>
            </div>
          ))}
          {fromAnketa.length > 0 && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 14, lineHeight: 1.4 }}>
              <span aria-hidden style={{ color: 'var(--text-mute)', flexShrink: 0, marginTop: 1 }}><Icon name="close" size={15} /></span>
              <span>Не делает (из анкеты): {fromAnketa.join(', ').toLowerCase()}</span>
            </div>
          )}
          {limits.length > 0 && (
            <p style={{ margin: 0, fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.45 }}>
              Упражнения, которые грузят больные суставы, в программу не попадут.
            </p>
          )}
        </div>
      )}

      <div style={{ fontSize: 14, fontWeight: 600, margin: '12px 0 6px' }}>Не включать в программу</div>
      {value.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
          {value.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => remove(id)}
              aria-label={`Вернуть «${byId.get(id)?.nameRu ?? id}» в программу`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 36, padding: '0 10px 0 12px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)', fontSize: 14, fontWeight: 600 }}
            >
              {byId.get(id)?.nameRu ?? id}
              <Icon name="close" size={14} />
            </button>
          ))}
        </div>
      )}
      {value.length < 10 && (
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Найти упражнение: становая, выпады…"
          aria-label="Найти упражнение, которое не включать"
          style={{ width: '100%', boxSizing: 'border-box', minHeight: 44, padding: '10px 14px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', fontSize: 14 }}
        />
      )}
      {found.length > 0 && (
        <div style={{ display: 'grid', marginTop: 6, borderRadius: 12, overflow: 'hidden', border: '1px solid var(--line-2)' }}>
          {found.map((e, i) => (
            <button
              key={e.id}
              type="button"
              onClick={() => add(e.id)}
              style={{ textAlign: 'left', minHeight: 44, padding: '10px 14px', border: 'none', borderTop: i ? '1px solid var(--line-2)' : 'none', background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}
            >
              <span style={{ flex: 1, minWidth: 0 }}>{e.nameRu}</span>
              <span style={{ fontSize: 14, color: 'var(--text-mute)' }}>не включать</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
