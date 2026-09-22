import type React from 'react';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { MUSCLE_GROUPS, BASE_WEIGHTS, resolveMuscleSplit } from '@fit/shared/data';
import { STYLE_SCHEME } from '@fit/domain';
import type { Exercise, Equipment, MuscleSlug, WorkoutExercise } from '@fit/shared';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { useWorkout } from '../../store/workout.js';
import { useBuilder } from '../../store/builder.js';
import { useGroup } from '../../store/group.js';
import { Panel, Card, Chip, Pill, Skeleton, SearchField, ScrollRow } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';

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

const EQUIPMENT_RU: Record<Equipment, string> = {
  barbell: 'штанга',
  dumbbells: 'гантели',
  kettlebell: 'гиря',
  machine: 'тренажёр',
  cable: 'блок',
  smith_machine: 'Смит',
  bench: 'скамья',
  pull_up_bar: 'турник',
  bodyweight: 'свой вес',
  resistance_band: 'резина',
  trx: 'TRX',
  medicine_ball: 'мяч',
  cardio_machine: 'кардио',
};

function muscleRu(slug: MuscleSlug | undefined): string {
  if (!slug) return '—';
  return MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
}

function equipmentRu(eq: readonly Equipment[]): string {
  if (eq.length === 0) return 'свой вес';
  return EQUIPMENT_RU[eq[0]!];
}

export function ExerciseDbPanel({ asTab }: { asTab?: boolean } = {}) {
  const { ctx, close } = useOverlay();
  const show = useOverlay((s) => s.show);
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();

  const mode = (ctx.mode as Mode | undefined) ?? 'view';
  const workoutId = ctx.workoutId as string | undefined;
  const replaceExerciseId = ctx.replaceExerciseId as string | undefined;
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

  const favoritesOnly = category === '★';
  const { data: rawExercises = [], isLoading } = useQuery({
    queryKey: ['exercises', debouncedQ, favoritesOnly ? '' : category],
    queryFn: () => api.searchExercises(debouncedQ || undefined, favoritesOnly ? undefined : category || undefined),
  });
  const { data: favoriteIds = [] } = useQuery({ queryKey: ['favoriteExercises'], queryFn: () => api.getFavoriteExerciseIds() });
  const favoriteSet = new Set(favoriteIds);
  const exercises = favoritesOnly ? rawExercises.filter((e) => favoriteSet.has(e.id)) : rawExercises;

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
    : mode === 'replace' ? 'тап — заменить, подходы и вес сохранятся' : 'тап — добавить в тренировку';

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
      const scheme = STYLE_SCHEME.hypertrophy;
      useGroup.getState().addExercise({
        exerciseId: ex.id, name: ex.nameRu, mediaId: ex.mediaId ?? null,
        sets: scheme.sets, reps: scheme.reps, weight: BASE_WEIGHTS[ex.id] ?? 0,
      });
      toast(`${ex.nameRu} добавлено ✓`);
      return;
    }
    if (mode === 'pick') {
      // конструктор: кладём упражнение в стор с плановой схемой — правки в самой панели
      const scheme = STYLE_SCHEME.hypertrophy;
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
      // добавляем в СТОР тренировки (клиентски) — так упражнение сразу видно на экране
      // и попадёт в сохранение при завершении (saveWorkout шлёт снимок стора)
      const scheme = STYLE_SCHEME.hypertrophy;
      const base = BASE_WEIGHTS[ex.id] ?? 0;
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
        prev: null,
        sets: Array.from({ length: scheme.sets }, (_, i) => ({
          id: `set_${rnd()}`, setIndex: i + 1, weight: base, reps: scheme.reps, rpe: null, done: false,
        })),
      };
      useWorkout.getState().addExercise(we);
      toast(`${ex.nameRu} добавлено ✓`);
      return;
    }
    if (mode === 'replace' && replaceExerciseId) {
      // тот же снаряд/подходы, что уже настроены, — меняем только само упражнение,
      // а не заставляем тренера заново вбивать вес и число подходов
      const old = useWorkout.getState().workout?.exercises.find((e) => e.id === replaceExerciseId);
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
        prev: null,
        sets: old?.sets.map((s) => ({ ...s, done: false })) ?? [],
      };
      useWorkout.getState().replaceExercise(replaceExerciseId, we);
      toast(`Заменено на «${ex.nameRu}» ✓`);
      close();
      return;
    }
    show('tech', { exercise: ex });
  }

  return (
    <Panel
      open
      onClose={close}
      title={title}
      subtitle={subtitle}
      variant={asTab ? 'tab' : 'overlay'}
      right={mode === 'pick' ? (
        <button onClick={() => show('builder')} style={{ fontSize: 13, fontWeight: 800, color: 'var(--volt-text)', background: 'none' }}>
          Готово
        </button>
      ) : mode === 'group' ? (
        <button onClick={close} style={{ fontSize: 13, fontWeight: 800, color: 'var(--volt-text)', background: 'none' }}>
          Готово
        </button>
      ) : undefined}
    >
      <SearchField value={q} onChange={setQ} placeholder="Поиск упражнения" style={{ marginBottom: 10 }} />

      <ScrollRow style={{ marginBottom: 12 }}>
        {CATEGORIES.map((c) => (
          <Chip key={c.label} label={c.label} active={category === c.key} onClick={() => setCategory(c.key)} />
        ))}
      </ScrollRow>

      {isLoading && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {[1, 2, 3, 4].map((i) => <Skeleton key={i} height={196} radius={14} />)}
        </div>
      )}

      {!isLoading && (
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        {exercises.slice(0, limit).map((ex) => {
          const hasMedia = Boolean(ex.mediaId);
          const isAdded = addedIds.has(ex.id);
          const isFav = favoriteSet.has(ex.id);
          return (
            <Card
              key={ex.id}
              onClick={() => onTap(ex)}
              style={{
                // Кадр упирается в края карточки: раньше вокруг него было 10px поля
                // и своя рамка — рамка в рамке, и сетка выглядела рябой.
                padding: 0,
                overflow: 'hidden',
                border: isAdded ? '1.5px solid var(--volt)' : '1px solid var(--line)',
                // карточки в ряду разной длины по названию — тянем на всю высоту ряда,
                // тогда плашка «Добавить» у соседей стоит на одной линии
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <div style={{ position: 'relative' }}>
                <button
                  onClick={(e) => toggleFavorite(e, ex.id)}
                  title={isFav ? 'Убрать из избранного' : 'В избранное'}
                  style={{
                    position: 'absolute', top: 4, left: 4, zIndex: 1, width: 32, height: 32, borderRadius: 9,
                    display: 'grid', placeItems: 'center', fontSize: 16, background: 'rgba(0,0,0,.45)', border: 'none',
                    color: isFav ? 'var(--volt)' : '#fff',
                  }}
                >
                  <Icon name="star" size={16} strokeWidth={1.8} style={isFav ? { fill: 'currentColor' } : undefined} />
                </button>
                {/* предпросмотр техники — посмотреть, что это за упражнение, НЕ добавляя его */}
                <button
                  onClick={(e) => { e.stopPropagation(); show('tech', { exercise: ex }); }}
                  title="Посмотреть технику"
                  style={{
                    position: 'absolute', top: 4, right: 4, zIndex: 1, width: 32, height: 32, borderRadius: 9,
                    display: 'grid', placeItems: 'center', background: 'rgba(0,0,0,.45)', border: 'none', color: '#fff',
                  }}
                >
                  <Icon name="play" size={15} strokeWidth={2} />
                </button>
                <TechniqueThumb
                  mediaId={ex.mediaId ?? null}
                  label={muscleRu(ex.primaryMuscles[0])}
                  fluid
                  // размер коробки в fluid-режиме задаёт колонка, а size остаётся
                  // подсказкой для запасной иконки, когда картинка не загрузилась
                  size={130}
                  radius={0}
                  bordered={false}
                  // Раньше на каждой карточке горел вольтовый бейдж «▶ ТЕХНИКА» — техника
                  // есть почти у всех, и сетка превращалась в рябь. Теперь отмечаем только
                  // исключение: у упражнения нет видео.
                  badge={
                    hasMedia ? undefined : (
                      <span
                        style={{
                          position: 'absolute',
                          left: 6,
                          bottom: 6,
                          padding: '3px 7px',
                          borderRadius: 7,
                          fontSize: 10,
                          fontWeight: 800,
                          background: 'var(--surface-2)',
                          color: 'var(--text-mute)',
                          border: '1px solid var(--line)',
                        }}
                      >
                        нет видео
                      </span>
                    )
                  }
                />
              </div>
              <div style={{ padding: '9px var(--s-3) var(--s-3)' }}>
                <div style={{ fontSize: 'var(--t-md)', fontWeight: 700, lineHeight: 1.25 }}>{ex.nameRu}</div>
                {/* Одна строка: раньше подпись переносилась на вторую у половины
                    карточек, и ряд превращался в лесенку разной высоты. Но резать
                    многоточием то, что сами же и написали, — плохой размен: в сетке
                    показываем ТОЛЬКО главную мышцу и снаряд, они помещаются целиком.
                    Полный список мышц есть в карточке техники, куда ведёт тап. */}
                <div className="cat-meta" style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 3 }}>
                  {muscleRu(ex.primaryMuscles[0])} · {equipmentRu(ex.equipment)}
                </div>
              </div>
              {mode !== 'view' && (
                <div
                  style={{
                    marginTop: 'auto', padding: '0 var(--s-3) var(--s-3)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5,
                      padding: '5px 0', borderRadius: 8, fontSize: 12, fontWeight: 800,
                      background: isAdded ? 'var(--volt)' : 'var(--surface-2)',
                      color: isAdded ? 'var(--volt-ink)' : 'var(--text-dim)',
                      border: isAdded ? 'none' : '1px solid var(--line)',
                    }}
                  >
                    <Icon name={isAdded ? 'check' : 'plus'} size={13} strokeWidth={2.4} />
                    {isAdded ? 'Добавлено' : 'Добавить'}
                  </div>
                </div>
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
            color: 'var(--text-dim)', fontWeight: 700, fontSize: 13,
          }}
        >
          Показать ещё · осталось {exercises.length - limit}
        </button>
      )}

      {!isLoading && exercises.length === 0 && (
        <div style={{ textAlign: 'center', padding: '40px 0' }}>
          <Pill>{favoritesOnly ? 'Пока нет избранных упражнений' : 'Ничего не найдено'}</Pill>
        </div>
      )}
    </Panel>
  );
}
