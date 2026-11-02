import { ExerciseFilters, ExerciseNotFound, useExerciseFilters } from './ExerciseFilters.js';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Exercise, ProgramExercise } from '@fit/shared';
import { isCommonExercise } from '@fit/shared/data';
import { pluralRu } from '@fit/domain';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { equipmentRu, muscleRu } from '../lib/exerciseLabels.js';
import { Sheet, Segmented, Skeleton, SearchField, ScrollRow, Chip, MoreButton } from './ui.js';
import { TechniqueThumb } from './TechniqueThumb.js';
import { Icon } from './Icon.js';

/**
 * Добавить упражнение в день готовой программы.
 *
 * Раньше в программе упражнение можно было только убрать, а добавить — лишь запустив
 * день как тренировку: тогда оно попадало в одну тренировку, а не в программу (вопрос
 * владельца, 01.10.2026). Здесь — поиск по базе; тап — упражнение встаёт в этот день, а
 * подходы, повторы и вес сервер расписывает на каждую неделю по образцу подсобных
 * упражнений дня (разгрузка остаётся разгрузкой). Шторка не закрывается — можно добавить
 * несколько.
 */

export interface AddTarget {
  week: number;
  /** номер дня в неделе, с 1 */
  day: number;
  dayTitle: string;
  focus: string[];
  /** что уже есть в дне — второй раз не добавляем */
  existing: string[];
  /** сколько недель программы идёт после этой (0 — выбор «во всех/в этой» не нужен) */
  laterWeeks: number;
  /** раздел базы сразу (добрать мышце объём: «Плечи», «Руки»…); без него — по фокусу дня */
  category?: string;
}

const CATEGORIES: { key: string; label: string }[] = [
  { key: '', label: 'Все' },
  { key: '★', label: 'Избранное' },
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

/** Раздел по фокусу дня: «Ноги · Ягодицы» → «Ноги». Не нашли — «Все». */
function categoryFor(focus: string[]): string {
  const text = focus.join(' ').toLowerCase();
  if (/ног|ягодиц|квадри|бицепс бедр|икр/.test(text)) return 'Ноги';
  if (/груд/.test(text)) return 'Грудь';
  if (/спин|тяг|широчайш/.test(text)) return 'Спина';
  if (/плеч|дельт/.test(text)) return 'Плечи';
  if (/рук|бицепс|трицепс/.test(text)) return 'Руки';
  if (/кор|пресс|живот/.test(text)) return 'Кор';
  return '';
}

function useDebounced(value: string, ms: number): string {
  const [v, setV] = useState(value);
  useEffect(() => { const t = window.setTimeout(() => setV(value), ms); return () => window.clearTimeout(t); }, [value, ms]);
  return v;
}

export function AddProgramExerciseSheet({ clientId, target, onClose, onAdded }: {
  clientId: string;
  target: AddTarget | null;
  onClose: () => void;
  /** как упражнение встало в эту неделю — чтобы режим правки дня сразу его показал */
  onAdded?: (ex: ProgramExercise) => void;
}) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  // пока шторка уезжает, заголовок и список не должны пропасть раньше неё
  const last = useRef<AddTarget | null>(target);
  if (target) last.current = target;
  const shown = target ?? last.current;

  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [scope, setScope] = useState<'forward' | 'week'>('forward');
  const [busy, setBusy] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => {
    if (!target) return;
    setQ('');
    setCategory(target.category ?? categoryFor(target.focus));
    setScope('forward');
    setAdded(new Set());
  }, [target]);
  const dq = useDebounced(q.trim(), 250);
  useEffect(() => { setLimit(PAGE); }, [dq, category]);

  const favoritesOnly = category === '★';
  const { data: raw = [], isLoading, isError } = useQuery({
    queryKey: ['exercises', dq, favoritesOnly ? '' : category],
    queryFn: () => api.searchExercises(dq || undefined, favoritesOnly ? undefined : category || undefined),
    enabled: Boolean(target),
  });
  const { data: favoriteIds = [] } = useQuery({ queryKey: ['favoriteExercises'], queryFn: () => api.getFavoriteExerciseIds(), enabled: Boolean(target) });
  const fav = new Set(favoriteIds);
  const filters = useExerciseFilters(category);
  const list = filters.apply(raw.filter((e) => !NOT_FOR_PROGRAMS.has(e.movementType ?? '') && (!favoritesOnly || fav.has(e.id))));
  const inDay = new Set([...(shown?.existing ?? []), ...added]);
  // ходовые идут первыми (так сортирует сервер) — над первым редким ставим подпись
  const firstRare = list.slice(0, limit).findIndex((e) => !isCommonExercise(e.slug));

  async function add(ex: Exercise) {
    if (!target || busy || inDay.has(ex.id)) return;
    setBusy(ex.id);
    try {
      const r = await api.addProgramExercise(clientId, { exerciseId: ex.id, week: target.week, day: target.day, scope: target.laterWeeks > 0 ? scope : 'week' });
      qc.setQueryData(['program', clientId], (prev: unknown) => (prev && typeof prev === 'object' ? { ...(prev as object), ...r } : r));
      await Promise.all([qc.invalidateQueries({ queryKey: ['program', clientId] }), qc.invalidateQueries({ queryKey: ['schedule'] })]);
      setAdded((s) => new Set(s).add(ex.id));
      if (r.exercise) onAdded?.(r.exercise);
      toast(r.added > 1 ? `«${ex.nameRu}» — в программе, ${pluralRu(r.added, 'неделя', 'недели', 'недель')} ✓` : `«${ex.nameRu}» — в программе ✓`);
    } catch (e) {
      toast(errorText(e, 'Не удалось добавить'));
    } finally {
      setBusy(null);
    }
  }

  return createPortal(
    <Sheet local open={Boolean(target)} onClose={onClose} title={shown ? `Добавить в «${shown.dayTitle}»` : undefined}>
      <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', lineHeight: 1.45, margin: '-6px 0 10px' }}>
        Подходы, повторы и отдых — как у подсобных упражнений этого дня, вес посчитан на каждую неделю. Потом их можно поправить карандашом.
      </div>
      {shown && shown.laterWeeks > 0 && (
        <div style={{ marginBottom: 10 }}>
          <Segmented
            value={scope}
            onChange={setScope}
            options={[
              { value: 'forward', label: `Во всех с ${shown.week}-й недели` },
              { value: 'week', label: `Только в ${shown.week}-й` },
            ]}
          />
        </div>
      )}
      <SearchField value={q} onChange={setQ} placeholder="Название, мышца или снаряд" style={{ marginBottom: 10 }} />
      <ScrollRow style={{ marginBottom: 8 }}>
        {CATEGORIES.map((c) => <Chip key={c.label} label={c.label} active={category === c.key} onClick={() => setCategory(c.key)} />)}
      </ScrollRow>
      <ExerciseFilters f={filters} />

      {isLoading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={60} radius={14} />)}
        </div>
      )}
      {isError && <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', padding: '12px 2px' }}>Не удалось загрузить базу — проверьте соединение.</div>}
      {!isLoading && !isError && list.length === 0 && (favoritesOnly && !q.trim() && !filters.active ? (
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', padding: '12px 2px', lineHeight: 1.45 }}>
          В избранном пока пусто — звёздочка ставится в базе упражнений.
        </div>
      ) : (
        <ExerciseNotFound
          q={q.trim()}
          filtered={filters.active || !!category}
          onReset={() => { setQ(''); setCategory(''); filters.setMuscle(null); filters.setGear(null); }}
        />
      ))}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {list.slice(0, limit).map((ex, i) => {
          const isIn = inDay.has(ex.id);
          const justAdded = added.has(ex.id);
          return (
            <div key={ex.id} style={{ display: 'contents' }}>
            {i === firstRare && (
              <div style={{ fontSize: 'var(--t-sm)', fontWeight: 600, color: 'var(--text-mute)', margin: i ? '8px 2px 0' : '0 2px' }}>Реже используют</div>
            )}
            <button
              onClick={() => void add(ex)}
              disabled={busy != null || isIn}
              aria-label={isIn ? `${ex.nameRu} — уже в дне` : `Добавить «${ex.nameRu}»`}
              style={{
                display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left', padding: 10,
                borderRadius: 14, border: '1px solid', borderColor: justAdded ? 'var(--text)' : 'var(--line)',
                background: justAdded ? 'var(--volt-soft)' : 'var(--surface-2)', color: 'var(--text)',
                opacity: (busy && busy !== ex.id) || (isIn && !justAdded) ? 0.55 : 1, transition: 'opacity .2s ease',
              }}
            >
              <TechniqueThumb mediaId={ex.mediaId ?? null} exerciseId={ex.id} size={48} radius={11} animate={false} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--t-md)', lineHeight: 1.3, overflowWrap: 'anywhere' }}>{ex.nameRu}</div>
                <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>
                  {[ex.primaryMuscles[0] ? muscleRu(ex.primaryMuscles[0]) : null, equipmentRu(ex.equipment)].filter(Boolean).join(' · ')}
                </div>
              </div>
              <span style={{ flexShrink: 0, fontSize: 'var(--t-xs)', fontWeight: 600, color: justAdded ? 'var(--text)' : 'var(--text-mute)' }}>
                {busy === ex.id ? '…' : justAdded ? 'добавлено' : isIn ? 'уже в дне' : <Icon name="plus" size={18} strokeWidth={2.2} style={{ color: 'var(--text-dim)' }} />}
              </span>
            </button>
            </div>
          );
        })}
      </div>
      {list.length > limit && (
        <MoreButton onClick={() => setLimit((l) => l + PAGE)}>Показать ещё · {list.length - limit}</MoreButton>
      )}
    </Sheet>,
    document.body,
  );
}
