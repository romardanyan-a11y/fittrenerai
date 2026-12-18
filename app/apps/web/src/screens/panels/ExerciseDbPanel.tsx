import { ExerciseFilters, ExerciseNotFound, useExerciseFilters } from '../../components/ExerciseFilters.js';
import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { BASE_WEIGHTS, resolveMuscleSplit } from '@fit/shared/data';
import { DEFAULT_SET_SCHEME } from '@fit/domain';
import type { Exercise, MuscleSlug, WorkoutExercise } from '@fit/shared';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { useWorkout } from '../../store/workout.js';
import { useBuilder } from '../../store/builder.js';
import { useGroup } from '../../store/group.js';
import { Panel, Card, Chip, Pill, Skeleton, SearchField, ScrollRow, Button, Sheet } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';
import { swappedSets, topSet } from '../../lib/swapSets.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';
import { muscleRu, equipmentRu } from '../../lib/exerciseLabels.js';

/** Debounce строки поиска — иначе каждый набранный символ бьёт по сети. */
function useDebounced(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

type Mode = 'view' | 'add' | 'pick' | 'group' | 'replace';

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

export function ExerciseDbPanel({ asTab }: { asTab?: boolean } = {}) {
  const { ctx, close } = useOverlay();
  const show = useOverlay((s) => s.show);
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();

  const mode = (ctx.mode as Mode | undefined) ?? 'view';
  const workoutId = ctx.workoutId as string | undefined;
  const replaceExerciseId = ctx.replaceExerciseId as string | undefined;
  // чей вес пересчитывать при замене (клиент тренировки)
  const clientId = ctx.clientId as string | undefined;
  const replaceCategory = ctx.replaceCategory as string | undefined;

  const [q, setQ] = useState('');
  const debouncedQ = useDebounced(q, 300);
  // при замене сразу фильтруем на категорию заменяемого — так похожие варианты видно
  // без лишнего тапа, но выбор остаётся за тренером, не автоматический топ-3
  const [category, setCategory] = useState(mode === 'replace' ? (replaceCategory ?? '') : '');
  const builderExercises = useBuilder((s) => s.exercises);
  const groupExercises = useGroup((s) => s.exercises);
  const workoutExercises = useWorkout((s) => s.workout?.exercises);
  const addedIds = new Set<string>(
    mode === 'pick' ? builderExercises.map((e) => e.exerciseId)
    : mode === 'group' ? groupExercises.map((e) => e.exerciseId)
    : mode === 'add' ? (workoutExercises ?? []).map((e) => e.exerciseId)
    // при замене само заменяемое не считаем «уже добавленным» — иначе тап по нему
    // читался бы как «убрать», а не как «оставить как есть»
    : mode === 'replace' ? (workoutExercises ?? []).filter((e) => e.id !== replaceExerciseId).map((e) => e.exerciseId)
    : [],
  );
  // Показываем порциями: 200 карточек с анимированными гифками разом вешают webview
  // (и на телефоне съедают трафик) — остальное подгружаем по кнопке.
  const PAGE = 30;
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => { setLimit(PAGE); }, [debouncedQ, category]);

  // создание своего упражнения прямо из поиска (редкий тренажёр / вариация)
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCat, setNewCat] = useState<'Грудь' | 'Спина' | 'Ноги' | 'Плечи' | 'Руки' | 'Кор'>('Грудь');
  const [newEquip, setNewEquip] = useState<'machine' | 'barbell' | 'dumbbell' | 'cable' | 'bodyweight' | 'kettlebell'>('machine');
  const [creating, setCreating] = useState(false);
  function openCreate() {
    setNewName(q.trim());
    if (category && ['Грудь', 'Спина', 'Ноги', 'Плечи', 'Руки', 'Кор'].includes(category)) {
      setNewCat(category as typeof newCat);
    }
    setCreateOpen(true);
  }
  async function submitCreate() {
    const trimmed = newName.trim();
    if (trimmed.length < 2 || creating) return;
    setCreating(true);
    try {
      const created = await api.createExercise({ nameRu: trimmed, category: newCat, equipment: newEquip });
      await qc.invalidateQueries({ queryKey: ['exercises'] });
      setCreateOpen(false);
      toast(`«${created.nameRu}» создано ✓`);
      if (mode !== 'view') onTap(created);
    } catch {
      toast('Не удалось создать упражнение');
    } finally {
      setCreating(false);
    }
  }

  // сколько добавлено за этот заход — на кнопке «Готово» внизу, под большим пальцем
  const [addedAtOpen] = useState(addedIds.size);
  const addedNow = Math.max(0, addedIds.size - addedAtOpen);
  const favoritesOnly = category === '★';
  const { data: rawExercises = [], isLoading } = useQuery({
    queryKey: ['exercises', debouncedQ, favoritesOnly ? '' : category],
    queryFn: () => api.searchExercises(debouncedQ || undefined, favoritesOnly ? undefined : category || undefined),
  });
  const { data: favoriteIds = [] } = useQuery({ queryKey: ['favoriteExercises'], queryFn: () => api.getFavoriteExerciseIds() });
  const favoriteSet = new Set(favoriteIds);
  const filters = useExerciseFilters(category);
  const exercises = filters.apply(favoritesOnly ? rawExercises.filter((e) => favoriteSet.has(e.id)) : rawExercises);
  useEffect(() => { setLimit(PAGE); }, [filters.muscle, filters.gear]);

  async function toggleFavorite(e: React.MouseEvent, exerciseId: string) {
    e.stopPropagation();
    const nowFav = !favoriteSet.has(exerciseId);
    try {
      await api.setFavoriteExercise(exerciseId, nowFav);
      await qc.invalidateQueries({ queryKey: ['favoriteExercises'] });
    } catch {
      toast('Не удалось обновить избранное');
    }
  }

  const title = mode === 'view' ? 'База упражнений' : mode === 'replace' ? 'Заменить упражнение' : 'Добавить упражнение';
  const subtitle = mode === 'view' ? 'тап — техника выполнения'
    : mode === 'pick' ? 'тап — добавить в конструктор'
    : mode === 'group' ? 'тап — добавить всем участникам'
    : mode === 'replace' ? 'тап — заменить, вес пересчитаю' : 'тап — добавить в тренировку';

  function onTap(ex: Exercise) {
    // повторный тап по уже добавленному — убрать (промахнулся, передумал).
    // При замене это ветка не подходит: тап по уже занятому кем-то другим
    // упражнению должен всё равно предложить заменить именно ИМ, а не молча
    // тыкнуться в чужое «убрать» без всякого эффекта.
    if (addedIds.has(ex.id) && mode !== 'replace') {
      if (mode === 'group') {
        const g = useGroup.getState().exercises.find((e) => e.exerciseId === ex.id);
        if (g) useGroup.getState().removeExercise(g.id);
      } else if (mode === 'pick') {
        const idx = useBuilder.getState().exercises.findIndex((e) => e.exerciseId === ex.id);
        if (idx >= 0) useBuilder.getState().removeExercise(idx);
      } else if (mode === 'add') {
        const we = useWorkout.getState().workout?.exercises.find((e) => e.exerciseId === ex.id);
        if (we) useWorkout.getState().removeExercise(we.id);
      }
      if (mode !== 'view') { toast(`${ex.nameRu} убрано`); return; }
    }
    if (mode === 'group') {
      const scheme = DEFAULT_SET_SCHEME;
      useGroup.getState().addExercise({
        exerciseId: ex.id, name: ex.nameRu, mediaId: ex.mediaId ?? null,
        sets: scheme.sets, reps: scheme.reps, weight: BASE_WEIGHTS[ex.id] ?? 0,
      });
      toast(`${ex.nameRu} добавлено ✓`);
      return;
    }
    if (mode === 'pick') {
      // конструктор: кладём упражнение в стор с плановой схемой — правки в самой панели
      const scheme = DEFAULT_SET_SCHEME;
      useBuilder.getState().addExercise({
        exerciseId: ex.id,
        name: ex.nameRu,
        mediaId: ex.mediaId ?? null,
        sets: scheme.sets,
        reps: scheme.reps,
        weightKg: BASE_WEIGHTS[ex.id] ?? null,
      });
      toast(`${ex.nameRu} добавлено ✓`);
      return;
    }
    if (mode === 'add') {
      void addToWorkout(ex);
      return;
    }
    if (mode === 'replace' && replaceExerciseId) {
      void replaceWith(ex);
      return;
    }
    show('tech', { exercise: ex });
  }

  /**
   * Добавить в идущую тренировку (клиентски, в стор): упражнение сразу видно на экране и попадёт
   * в сохранение при завершении (saveWorkout шлёт снимок стора). Вес и «в прошлый раз» — из
   * истории этого человека (разбор 03.11.2026, №4: присед вставал 90×10 из общей таблицы
   * у того, кто жмёт 42,5); истории нет — вес пустой, подберёт сам.
   */
  const adding = useRef(new Set<string>());
  async function addToWorkout(ex: Exercise) {
    if (adding.current.has(ex.id)) return;
    adding.current.add(ex.id);
    try {
      const cid = useWorkout.getState().workout?.clientId ?? clientId;
      let last: { weightKg: number; reps: number } | null = null;
      let kind: 'weight' | 'reps' | 'time' = 'weight';
      if (cid) {
        // история уже в кэше «Прогресса» — чаще всего ждать не придётся; сеть не отвечает — идём без неё
        const data = await Promise.race([
          qc.fetchQuery({ queryKey: ['exercise-progress', cid], queryFn: () => api.getExerciseProgress(cid), staleTime: 5 * 60_000 }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1800)),
        ]).catch(() => null);
        const item = data?.exercises.find((x) => x.exerciseId === ex.id);
        const session = item?.sessions[item.sessions.length - 1];
        if (item && session) { last = { weightKg: session.weightKg, reps: session.reps }; kind = item.kind; }
      }
      // могли убрать, пока ждали ответ
      if (useWorkout.getState().workout?.exercises.some((e) => e.exerciseId === ex.id)) return;
      const scheme = DEFAULT_SET_SCHEME;
      const base = kind === 'weight' && last ? last.weightKg : 0;
      const reps = kind === 'time' && last ? last.reps : scheme.reps;
      const rnd = () => Math.random().toString(36).slice(2, 8);
      const we: WorkoutExercise = {
        id: `we_${rnd()}`,
        exerciseId: ex.id,
        name: ex.nameRu,
        muscles: ex.primaryMuscles,
        // тот же resolveMuscleSplit, что на сервере при сидинге каталога — тут
        // упражнение локальное (добавлено прямо в сторе), взять готовую долю неоткуда
        muscleLoad: Object.entries(resolveMuscleSplit(ex.nameEn, ex.primaryMuscles, ex.secondaryMuscles))
          .map(([slug, contribution]) => ({ slug: slug as MuscleSlug, contribution })),
        mediaId: ex.mediaId ?? null,
        orderIndex: (useWorkout.getState().workout?.exercises.length ?? 0) + 1,
        prev: last ? { weight: kind === 'weight' ? last.weightKg : 0, reps: last.reps } : null,
        sets: Array.from({ length: scheme.sets }, (_, i) => ({
          id: `set_${rnd()}`, setIndex: i + 1, weight: base, reps, rpe: null, done: false,
        })),
      };
      useWorkout.getState().addExercise(we);
      toast(`${ex.nameRu} добавлено`);
    } finally {
      adding.current.delete(ex.id);
    }
  }

  /**
   * Замена из базы: подходы те же, вес — пересчитанный под новое упражнение (своя история,
   * иначе перенос с текущего веса). Раньше вес копировался как есть: присед 100 → «гоблет 100».
   */
  async function replaceWith(ex: Exercise) {
    if (!replaceExerciseId) return;
    {
      const old = useWorkout.getState().workout?.exercises.find((e) => e.id === replaceExerciseId);
      // отметки сделанных подходов при замене сбросятся — предупреждаем, как в шторке замены (№14)
      if (old?.sets.some((s) => s.done)) {
        const ok = await useApp.getState().confirm({ title: `Заменить «${old.name}»?`, message: 'Отметки сделанных подходов этого упражнения сбросятся, вес пересчитаем под новое.', confirmLabel: 'Заменить', danger: false });
        if (!ok) return;
      }
      const top = old ? topSet(old.sets) : null;
      const sw = clientId
        ? await api.getSwapWeight(clientId, { from: old?.exerciseId ?? null, to: ex.id, reps: top?.reps || 10, weightKg: top?.weight || null }).catch(() => null)
        : null;
      const we: WorkoutExercise = {
        id: replaceExerciseId,
        exerciseId: ex.id,
        name: ex.nameRu,
        muscles: ex.primaryMuscles,
        muscleLoad: Object.entries(resolveMuscleSplit(ex.nameEn, ex.primaryMuscles, ex.secondaryMuscles))
          .map(([slug, contribution]) => ({ slug: slug as MuscleSlug, contribution })),
        mediaId: ex.mediaId ?? null,
        orderIndex: old?.orderIndex ?? 1,
        supersetGroup: old?.supersetGroup ?? null,
        prev: sw?.last ? { weight: sw.last.weightKg, reps: sw.last.reps } : null,
        // не дозвонились до сервера — прежние веса, как раньше; иначе пересчитанные
        sets: old ? (sw ? swappedSets(old.sets, sw.weightKg ?? null, ex.equipment) : old.sets.map((s) => ({ ...s, done: false }))) : [],
      };
      useWorkout.getState().replaceExercise(replaceExerciseId, we);
      toast(sw && sw.weightKg == null && sw.weightSource === 'none' && ex.equipment.some((e) => e !== 'bodyweight') ? `Заменено на «${ex.nameRu}» — вес подбери по ощущениям` : `Заменено на «${ex.nameRu}» ✓`);
      close();
    }
  }

  return (
    <Panel
      open
      onClose={close}
      title={title}
      subtitle={subtitle}
      variant={asTab ? 'tab' : 'overlay'}
      footer={addedNow > 0 && mode !== 'view' && mode !== 'replace' ? (
        <Button full style={{ minHeight: 52 }} onClick={mode === 'pick' ? () => show('builder') : close}>
          Готово · добавлено {addedNow}
        </Button>
      ) : undefined}
      right={mode === 'pick' ? (
        <button onClick={() => show('builder')} style={{ fontSize: 14, fontWeight: 650, color: 'var(--volt-text)', background: 'none' }}>
          Готово
        </button>
      ) : mode === 'group' ? (
        <button onClick={close} style={{ fontSize: 14, fontWeight: 650, color: 'var(--volt-text)', background: 'none' }}>
          Готово
        </button>
      ) : undefined}
    >
      <SearchField value={q} onChange={setQ} placeholder="Название, мышца или снаряд" style={{ marginBottom: 10 }} />

      <ScrollRow style={{ marginBottom: 8 }}>
        {CATEGORIES.map((c) => (
          <Chip key={c.label} label={c.label} active={category === c.key} onClick={() => setCategory(c.key)} />
        ))}
      </ScrollRow>
      <ExerciseFilters f={filters} />

      {isLoading && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {[1, 2, 3, 4].map((i) => <Skeleton key={i} height={196} radius={14} />)}
        </div>
      )}

      {/* списком (облик «Монохром», референс — Onlyfits): в сетке на экране было 4 упражнения и
          крутились гифки, в списке — 8–9, а значит найти быстрее и меньше трафика на слабой связи */}
      {!isLoading && (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {exercises.slice(0, limit).map((ex) => {
          const isAdded = addedIds.has(ex.id);
          const isFav = favoriteSet.has(ex.id);
          return (
            <Card key={ex.id} onClick={() => onTap(ex)} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 6px 8px 8px' }}>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); show('tech', { exercise: ex }); }}
                aria-label={`Техника: ${ex.nameRu}`}
                style={{ flexShrink: 0, width: 52, height: 52, padding: 0, border: 0, borderRadius: 999, overflow: 'hidden', background: 'var(--surface-2)' }}
              >
                <TechniqueThumb mediaId={ex.mediaId ?? null} exerciseId={ex.id} size={52} radius={0} bordered={false} />
              </button>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{ex.nameRu}</div>
                <div className="cat-meta" style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 2 }}>
                  {muscleRu(ex.primaryMuscles[0])} · {equipmentRu(ex.equipment)}
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => toggleFavorite(e, ex.id)}
                aria-label={isFav ? `Убрать из избранного: ${ex.nameRu}` : `В избранное: ${ex.nameRu}`}
                style={{ flexShrink: 0, width: 40, height: 44, padding: 0, border: 0, background: 'none', display: 'grid', placeItems: 'center', color: isFav ? 'var(--text)' : 'var(--text-mute)' }}
              >
                <Icon name="star" size={17} strokeWidth={1.8} style={isFav ? { fill: 'currentColor' } : undefined} />
              </button>
              {mode !== 'view' && (
                <span
                  aria-hidden
                  style={{
                    flexShrink: 0, width: 30, height: 30, marginRight: 4, borderRadius: 999, display: 'grid', placeItems: 'center',
                    background: isAdded ? 'var(--text)' : 'transparent', color: isAdded ? 'var(--bg)' : 'var(--text)',
                    boxShadow: isAdded ? 'none' : 'inset 0 0 0 1.5px var(--line)',
                  }}
                >
                  <Icon name={isAdded ? 'check' : mode === 'replace' ? 'refresh' : 'plus'} size={15} strokeWidth={2.4} />
                </span>
              )}
            </Card>
          );
        })}
      </div>
      )}

      {!isLoading && exercises.length > limit && (
        <button
          onClick={() => setLimit((n) => n + PAGE)}
          style={{
            width: '100%', minHeight: 46, marginTop: 12, borderRadius: 12,
            border: '1px solid var(--line)', background: 'var(--surface)',
            color: 'var(--text-dim)', fontWeight: 600, fontSize: 14,
          }}
        >
          Показать ещё · осталось {exercises.length - limit}
        </button>
      )}

      {!isLoading && exercises.length === 0 && (favoritesOnly && !q && !filters.active ? (
        <div style={{ textAlign: 'center', padding: '20px 0' }}><Pill>Пока нет избранных упражнений</Pill></div>
      ) : (
        <ExerciseNotFound
          q={q.trim()}
          filtered={filters.active || !!category}
          onReset={() => { setQ(''); setCategory(''); filters.setMuscle(null); filters.setGear(null); }}
          sections={(key) => { setQ(''); setCategory(key); }}
        />
      ))}

      {!isLoading && (q.trim().length >= 2 || exercises.length === 0) && (
        <button
          type="button"
          onClick={openCreate}
          style={{
            width: '100%', minHeight: 48, marginTop: 12, padding: '10px 14px', borderRadius: 14,
            border: '1px dashed var(--line)', background: 'var(--surface-2)',
            color: 'var(--text)', fontWeight: 650, fontSize: 14,
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: 'pointer',
          }}
        >
          <Icon name="plus" size={16} strokeWidth={2.4} />
          {q.trim().length >= 2 ? `Создать своё: «${q.trim()}»` : 'Создать своё упражнение'}
        </button>
      )}

      <Sheet local open={createOpen} onClose={() => setCreateOpen(false)} title="Своё упражнение">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Например: Жим в Хаммере сидя"
            maxLength={120}
            style={{
              width: '100%', minHeight: 44, padding: '0 12px', borderRadius: 12,
              border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text)', fontSize: 15,
            }}
          />
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-mute)', marginBottom: 6 }}>Группа мышц</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {(['Грудь', 'Спина', 'Ноги', 'Плечи', 'Руки', 'Кор'] as const).map((cat) => (
                <Chip key={cat} label={cat} active={newCat === cat} onClick={() => setNewCat(cat)} />
              ))}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-mute)', marginBottom: 6 }}>Снаряд</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {([
                ['machine', 'Тренажёр'],
                ['barbell', 'Штанга'],
                ['dumbbell', 'Гантели'],
                ['cable', 'Блок'],
                ['bodyweight', 'Свой вес'],
              ] as const).map(([eq, label]) => (
                <Chip key={eq} label={label} active={newEquip === eq} onClick={() => setNewEquip(eq)} />
              ))}
            </div>
          </div>
          <Button variant="primary" fullWidth disabled={newName.trim().length < 2 || creating} onClick={() => void submitCreate()}>
            {creating ? 'Создаём…' : mode === 'view' ? 'Создать упражнение' : 'Создать и добавить'}
          </Button>
        </div>
      </Sheet>
      {/* откуда анимации — там, где их видно (раньше строка жила внизу «Я») */}
      <div style={{ fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.5, textAlign: 'center', margin: '18px 8px 0' }}>
        Анимации упражнений — ExerciseDB / Gym Visual, с разрешения правообладателя
      </div>
    </Panel>
  );
}
