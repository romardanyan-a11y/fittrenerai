import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { ExerciseAlternative } from '../api/types.js';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { equipmentRu, muscleRu } from '../lib/exerciseLabels.js';
import { Sheet, Segmented, Skeleton } from './ui.js';
import { TechniqueThumb } from './TechniqueThumb.js';
import { Icon } from './Icon.js';

/**
 * Замена упражнения программы в один тап.
 *
 * Раньше, чтобы поменять жим штанги на жим гантелей (нет стойки, болит плечо,
 * клиенту неудобно), тренеру приходилось править каждую неделю руками или
 * составлять программу заново. Здесь — список того, что бьёт в те же мышцы
 * (сперва то же базовое движение), с картинкой техники и уже пересчитанным
 * весом; тап — и упражнение заменено во всех неделях.
 */

export interface SwapTarget { exerciseId: string; name: string; week: number; day: number }

const fmtKg = (n: number) => String(n).replace('.', ',');

export function SwapExerciseSheet({ clientId, target, onClose }: { clientId: string; target: SwapTarget | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const [scope, setScope] = useState<'day' | 'all'>('day');
  const [busy, setBusy] = useState<string | null>(null);
  // пока шторка уезжает, заголовок и список не должны пропасть раньше неё
  const last = useRef<SwapTarget | null>(target);
  if (target) last.current = target;
  const shown = target ?? last.current;
  useEffect(() => { if (target) setScope('day'); }, [target]);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['program-alts', clientId, target?.exerciseId, target?.week, target?.day],
    queryFn: () => api.getProgramAlternatives(clientId, target!.exerciseId, target!.week, target!.day),
    enabled: Boolean(target),
    // варианты зависят от текущего дня (что в нём уже есть) — всегда свежие, без кэша
    staleTime: 0,
    gcTime: 0,
  });

  async function pick(alt: ExerciseAlternative) {
    if (!target || busy) return;
    setBusy(alt.exerciseId);
    try {
      const r = await api.swapProgramExercise(clientId, {
        fromExerciseId: target.exerciseId, toExerciseId: alt.exerciseId, day: target.day, scope,
      });
      qc.setQueryData(['program', clientId], (prev: unknown) => (prev && typeof prev === 'object' ? { ...(prev as object), ...r } : r));
      await qc.invalidateQueries({ queryKey: ['program', clientId] });
      toast(`«${alt.name}» вместо «${target.name}» — ${r.replaced} ${r.replaced === 1 ? 'замена' : r.replaced < 5 ? 'замены' : 'замен'} ✓`);
      onClose();
    } catch (e) {
      toast(errorText(e, 'Не удалось заменить'));
    } finally {
      setBusy(null);
    }
  }

  const others = data?.otherDays ?? [];
  return createPortal(
    <Sheet local open={Boolean(target)} onClose={onClose} title={shown ? `Заменить «${shown.name}»` : undefined}>
      <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', lineHeight: 1.45, margin: '-6px 0 10px' }}>
        Те же мышцы, сначала то же движение. Подходы и повторы останутся, вес пересчитан на каждую неделю.
      </div>
      {others.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <Segmented
            value={scope}
            onChange={setScope}
            options={[
              { value: 'day', label: 'В этом дне' },
              { value: 'all', label: `Везде (+${others.length} ${others.length === 1 ? 'день' : 'дня'})` },
            ]}
          />
        </div>
      )}

      {isLoading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={60} radius={14} />)}
        </div>
      )}
      {isError && (
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', padding: '12px 2px' }}>Не удалось загрузить варианты — проверьте соединение.</div>
      )}
      {data && data.list.length === 0 && (
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', padding: '12px 2px', lineHeight: 1.45 }}>
          Нечем заменить: нет упражнений на те же мышцы с доступным клиенту оборудованием.
        </div>
      )}
      <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {data?.list.map((a) => (
          <button
            key={a.exerciseId}
            onClick={() => void pick(a)}
            disabled={busy != null}
            style={{
              display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left', padding: 10,
              borderRadius: 14, border: '1px solid', borderColor: a.sameLift ? 'var(--text)' : 'var(--line)',
              background: a.sameLift ? 'var(--volt-soft)' : 'var(--surface-2)', color: 'var(--text)',
              opacity: busy && busy !== a.exerciseId ? 0.5 : 1, transition: 'opacity .2s ease',
            }}
          >
            <TechniqueThumb mediaId={a.mediaId} exerciseId={a.exerciseId} size={48} radius={11} animate={false} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</div>
              <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {a.sameLift ? 'то же движение · ' : ''}{muscleRu(a.primaryMuscles[0])} · {equipmentRu(a.equipment)}
              </div>
            </div>
            <span style={{ flexShrink: 0, textAlign: 'right' }}>
              {busy === a.exerciseId ? (
                <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', fontWeight: 700 }}>…</span>
              ) : a.weightKg ? (
                <span className="mono" style={{ fontSize: 'var(--t-sm)', fontWeight: 800, color: 'var(--text-dim)' }}>{fmtKg(a.weightKg)} кг</span>
              ) : (
                <Icon name="refresh" size={15} style={{ color: 'var(--text-mute)' }} />
              )}
            </span>
          </button>
        ))}
      </div>
    </Sheet>,
    document.body,
  );
}
