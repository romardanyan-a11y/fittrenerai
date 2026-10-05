import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProgramExercise } from '@fit/shared';
import { isCommonExercise } from '@fit/shared/data';
import { api } from '../api/index.js';
import type { ExerciseAlternative } from '../api/types.js';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { equipmentRu, muscleRu } from '../lib/exerciseLabels.js';
import { Sheet, Segmented, Skeleton, SearchField, ScrollRow, Chip } from './ui.js';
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
 *
 * «Похожие» — не единственный путь: поиском и разделами можно взять любое упражнение
 * базы, на другие мышцы тоже (владелец 05.10.2026: «менять на вообще любые, а не только
 * на ту категорию мышц, что стояла»). Ходовые — первыми, редкие — под «Реже используют».
 */

export interface SwapTarget {
  exerciseId: string;
  name: string;
  week: number;
  day: number;
  /** что уже есть в дне — в поиске по базе это не предлагаем */
  existing?: string[];
}

const fmtKg = (n: number) => String(n).replace('.', ',');

/** «Похожие» — подбор сервера; остальные — разделы базы ('' — вся база). */
const MODES: { key: string; label: string }[] = [
  { key: 'similar', label: 'Похожие' },
  { key: '', label: 'Все' },
  { key: 'Грудь', label: 'Грудь' },
  { key: 'Спина', label: 'Спина' },
  { key: 'Ноги', label: 'Ноги' },
  { key: 'Плечи', label: 'Плечи' },
  { key: 'Руки', label: 'Руки' },
  { key: 'Кор', label: 'Кор' },
];
/** Что программа не расписывает (растяжка, кардио, плиометрика…) — как NOT_FOR_PROGRAMS на сервере. */
const NOT_FOR_PROGRAMS = new Set(['stretch', 'smr', 'cardio', 'plyo', 'olympic', 'strongman']);
const PAGE = 30;

function useDebounced(value: string, ms: number): string {
  const [v, setV] = useState(value);
  useEffect(() => { const t = window.setTimeout(() => setV(value), ms); return () => window.clearTimeout(t); }, [value, ms]);
  return v;
}

/** Строка выбора — общая для «Похожих» и базы. */
interface Option {
  exerciseId: string;
  name: string;
  mediaId: string | null;
  sub: string;
  weightKg: number | null;
  sameLift: boolean;
  common: boolean;
}

export function SwapExerciseSheet({ clientId, target, onClose, onSwapped }: {
  clientId: string;
  target: SwapTarget | null;
  onClose: () => void;
  /** чем заменено в этом дне — режим правки дня подставляет его в черновик */
  onSwapped?: (fromExerciseId: string, ex: ProgramExercise) => void;
}) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const [scope, setScope] = useState<'day' | 'all'>('day');
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState('similar');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  // пока шторка уезжает, заголовок и список не должны пропасть раньше неё
  const last = useRef<SwapTarget | null>(target);
  if (target) last.current = target;
  const shown = target ?? last.current;
  useEffect(() => {
    if (!target) return;
    setScope('day');
    setMode('similar');
    setQ('');
  }, [target]);
  const dq = useDebounced(q.trim(), 250);
  // набрал слово на «Похожих» — ищем по всей базе; раздел выбран — в нём
  const browsing = mode !== 'similar' || dq.length > 0;
  const category = mode === 'similar' ? '' : mode;
  useEffect(() => { setLimit(PAGE); }, [dq, mode]);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['program-alts', clientId, target?.exerciseId, target?.week, target?.day],
    queryFn: () => api.getProgramAlternatives(clientId, target!.exerciseId, target!.week, target!.day),
    enabled: Boolean(target),
    // варианты зависят от текущего дня (что в нём уже есть) — всегда свежие, без кэша
    staleTime: 0,
    gcTime: 0,
  });
  const { data: found = [], isLoading: searching, isError: searchFailed } = useQuery({
    queryKey: ['exercises', dq, category],
    queryFn: () => api.searchExercises(dq || undefined, category || undefined),
    enabled: Boolean(target) && browsing,
  });

  async function pick(o: Option) {
    if (!target || busy) return;
    setBusy(o.exerciseId);
    try {
      const r = await api.swapProgramExercise(clientId, {
        fromExerciseId: target.exerciseId, toExerciseId: o.exerciseId, day: target.day, scope,
      });
      qc.setQueryData(['program', clientId], (prev: unknown) => (prev && typeof prev === 'object' ? { ...(prev as object), ...r } : r));
      await qc.invalidateQueries({ queryKey: ['program', clientId] });
      const now = r.weeks.find((w) => w.week === target.week)?.days[target.day - 1]?.exercises.find((e) => e.exerciseId === o.exerciseId);
      if (now) onSwapped?.(target.exerciseId, now);
      toast(`«${o.name}» вместо «${target.name}» — ${r.replaced} ${r.replaced === 1 ? 'замена' : r.replaced < 5 ? 'замены' : 'замен'} ✓`);
      onClose();
    } catch (e) {
      toast(errorText(e, 'Не удалось заменить'));
    } finally {
      setBusy(null);
    }
  }

  const skip = new Set([shown?.exerciseId ?? '', ...(shown?.existing ?? [])]);
  const options: Option[] = browsing
    ? found
      .filter((e) => !NOT_FOR_PROGRAMS.has(e.movementType ?? '') && !skip.has(e.id))
      .map((e) => ({
        exerciseId: e.id, name: e.nameRu, mediaId: e.mediaId ?? null, weightKg: null, sameLift: false, common: isCommonExercise(e.slug),
        sub: [e.primaryMuscles[0] ? muscleRu(e.primaryMuscles[0]) : null, equipmentRu(e.equipment)].filter(Boolean).join(' · '),
      }))
    : (data?.list ?? []).map((a: ExerciseAlternative) => ({
      exerciseId: a.exerciseId, name: a.name, mediaId: a.mediaId, weightKg: a.weightKg, sameLift: a.sameLift, common: a.common ?? true,
      sub: `${a.sameLift ? 'то же движение · ' : ''}${muscleRu(a.primaryMuscles[0])} · ${equipmentRu(a.equipment)}`,
    }));
  const visible = browsing ? options.slice(0, limit) : options;
  // ходовые идут первыми (сервер так сортирует) — над первым редким ставим подпись
  const firstRare = visible.findIndex((o) => !o.common);
  const loading = browsing ? searching : isLoading;
  const failed = browsing ? searchFailed : isError;

  const others = data?.otherDays ?? [];
  return createPortal(
    <Sheet local open={Boolean(target)} onClose={onClose} title={shown ? `Заменить «${shown.name}»` : undefined}>
      <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', lineHeight: 1.45, margin: '-6px 0 10px' }}>
        {browsing
          ? 'Любое упражнение базы. Подходы и повторы останутся, вес посчитаем под новое упражнение на каждую неделю.'
          : 'Те же мышцы, сначала то же движение. Подходы и повторы останутся, вес пересчитан на каждую неделю.'}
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
      <SearchField value={q} onChange={setQ} placeholder="Найти любое упражнение" style={{ marginBottom: 10 }} />
      <ScrollRow style={{ marginBottom: 10 }}>
        {MODES.map((m) => <Chip key={m.label} label={m.label} active={mode === m.key && (m.key !== 'similar' || !dq)} onClick={() => setMode(m.key)} />)}
      </ScrollRow>

      {loading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={60} radius={14} />)}
        </div>
      )}
      {failed && (
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', padding: '12px 2px' }}>Не удалось загрузить варианты — проверьте соединение.</div>
      )}
      {!loading && !failed && options.length === 0 && (
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', padding: '12px 2px', lineHeight: 1.45 }}>
          {browsing
            ? 'Ничего не нашлось — попробуйте другое слово.'
            : 'Похожих нет: нет упражнений на те же мышцы с доступным оборудованием. Выберите раздел выше — там вся база.'}
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {visible.map((o, i) => (
          <div key={o.exerciseId} style={{ display: 'contents' }}>
            {i === firstRare && (
              <div style={{ fontSize: 'var(--t-sm)', fontWeight: 700, color: 'var(--text-mute)', margin: i ? '8px 2px 0' : '0 2px' }}>Реже используют</div>
            )}
            <button
              onClick={() => void pick(o)}
              disabled={busy != null}
              aria-label={`Заменить на «${o.name}»`}
              style={{
                display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left', padding: 10,
                borderRadius: 14, border: '1px solid', borderColor: o.sameLift ? 'var(--text)' : 'var(--line)',
                background: o.sameLift ? 'var(--volt-soft)' : 'var(--surface-2)', color: 'var(--text)',
                opacity: busy && busy !== o.exerciseId ? 0.5 : 1, transition: 'opacity .2s ease',
              }}
            >
              <TechniqueThumb mediaId={o.mediaId} exerciseId={o.exerciseId} size={48} radius={11} animate={false} />
              <div style={{ flex: 1, minWidth: 0 }}>
                {/* название переносится: в базе есть длинные («Жим гантелей на наклонной скамье…») */}
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', lineHeight: 1.3, overflowWrap: 'anywhere' }}>{o.name}</div>
                <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.sub}</div>
              </div>
              <span style={{ flexShrink: 0, textAlign: 'right' }}>
                {busy === o.exerciseId ? (
                  <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', fontWeight: 700 }}>…</span>
                ) : o.weightKg ? (
                  <span className="mono" style={{ fontSize: 'var(--t-sm)', fontWeight: 800, color: 'var(--text-dim)' }}>{fmtKg(o.weightKg)} кг</span>
                ) : (
                  <Icon name="refresh" size={15} style={{ color: 'var(--text-mute)' }} />
                )}
              </span>
            </button>
          </div>
        ))}
      </div>
      {browsing && options.length > limit && (
        <button onClick={() => setLimit((l) => l + PAGE)} style={{ display: 'block', margin: '10px auto 0', minHeight: 44, padding: '6px 12px', border: 0, background: 'none', color: 'var(--text-dim)', fontSize: 13, fontWeight: 700 }}>
          Показать ещё · {options.length - limit}
        </button>
      )}
    </Sheet>,
    document.body,
  );
}
