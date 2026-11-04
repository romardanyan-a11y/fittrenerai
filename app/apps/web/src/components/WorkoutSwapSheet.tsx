import { useEffect, useRef, useState } from 'react';
import { storageGet, storageSet } from '../lib/storage.js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { MuscleSlug, WorkoutExercise } from '@fit/shared';
import { resolveMuscleSplit } from '@fit/shared/data';
import { api } from '../api/index.js';
import type { ExerciseAlternative } from '../api/types.js';
import { useWorkout } from '../store/workout.js';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { equipmentRu } from '../lib/exerciseLabels.js';
import { haptics } from '../platform/telegram.js';
import { Sheet, Segmented, Skeleton, Button } from './ui.js';
import { TechniqueThumb } from './TechniqueThumb.js';
import { Icon } from './Icon.js';
import { swappedSets, topSet } from '../lib/swapSets.js';

const fmtKg = (n: number) => String(n).replace('.', ',');

/** Подпись под заменой: откуда вес (своя история показывается «в прошлый раз …»). */
function sourceLabel(alt: ExerciseAlternative): string | null {
  // о пересчёте говорит шапка шторки: эта строка стояла у каждой замены одним и тем же текстом
  if (alt.weightSource === 'transfer') return null;
  if (alt.weightSource === 'program') return 'вес — по силовым из программы';
  if (alt.weightKg == null) return alt.equipment.length && !alt.equipment.every((e) => e === 'bodyweight') ? 'вес подбери по ощущениям' : 'со своим весом';
  return 'стартовый вес';
}

/**
 * Замена упражнения прямо в тренировке: нет тренажёра, занят стенд, болит плечо.
 * Сразу — чем заменить (те же мышцы, сперва то же движение) и с каким весом:
 * вес пересчитан с текущего упражнения, а не «угадай сам». «Только сегодня» меняет
 * эту тренировку, «Навсегда» — ещё и программу (везде, где упражнение встречается).
 *
 * Раньше «Заменить» открывал базу упражнений, но экран тренировки лежит поверх
 * панелей — база открывалась под ним, и кнопка выглядела мёртвой.
 */
export function WorkoutSwapSheet({ clientId, exercise, otherExerciseIds, canForever, onPickFromDb, onClose }: {
  clientId: string;
  exercise: WorkoutExercise | null;
  otherExerciseIds: string[];
  /** программу меняет тот, кто её ведёт: тренер или занимающийся сам */
  canForever: boolean;
  onPickFromDb: () => void;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  // выбор запоминается: кто меняет упражнение во всей программе, обычно делает так и дальше
  // (раньше сбрасывался на «Только сегодня», и владелец решил, что замены во всей программе нет)
  const remembered = (): 'today' | 'forever' => (storageGet('fit.swap.scope') === 'forever' ? 'forever' : 'today');
  const [scope, setScopeRaw] = useState<'today' | 'forever'>(remembered);
  const setScope = (v: 'today' | 'forever') => { setScopeRaw(v); storageSet('fit.swap.scope', v); };
  const [busy, setBusy] = useState<string | null>(null);
  // шторка доигрывает уход — держим последнее упражнение
  const last = useRef<WorkoutExercise | null>(exercise);
  if (exercise) last.current = exercise;
  const shown = exercise ?? last.current;
  useEffect(() => { if (exercise) setScopeRaw(remembered()); }, [exercise]);

  // рабочий вес и повторы — по самому тяжёлому подходу: разминка не должна занижать замену
  const top = shown ? topSet(shown.sets) : null;
  const work = top ? { w: top.weight, r: top.reps } : null;
  const { data, isLoading, isError } = useQuery({
    queryKey: ['workout-alts', clientId, shown?.exerciseId, otherExerciseIds.join(','), work?.w, work?.r],
    queryFn: () => api.getWorkoutAlternatives(clientId, shown!.exerciseId, {
      exclude: otherExerciseIds, reps: work?.r || 10, weightKg: work?.w || null,
    }),
    enabled: Boolean(exercise),
    staleTime: 0,
  });

  async function pick(alt: ExerciseAlternative) {
    const ex = shown;
    if (!ex || busy) return;
    if (ex.sets.some((s) => s.done)) {
      // кнопка называется по действию: это замена, а не удаление (разбор 03.11.2026, №14)
      const ok = await confirm({ title: `Заменить «${ex.name}»?`, message: 'Отметки сделанных подходов этого упражнения сбросятся, вес пересчитаем под новое.', confirmLabel: 'Заменить', danger: false });
      if (!ok) return;
    }
    setBusy(alt.exerciseId);
    try {
      // полная карточка — ради мышц: без них карта нагрузки и готовность считались бы криво
      const full = await api.getExercise(alt.exerciseId).catch(() => null);
      const we: WorkoutExercise = {
        id: ex.id,
        exerciseId: alt.exerciseId,
        name: alt.name,
        muscles: (full?.primaryMuscles ?? alt.primaryMuscles) as MuscleSlug[],
        muscleLoad: Object.entries(resolveMuscleSplit(full?.nameEn ?? alt.name, (full?.primaryMuscles ?? alt.primaryMuscles) as MuscleSlug[], full?.secondaryMuscles ?? []))
          .map(([slug, contribution]) => ({ slug: slug as MuscleSlug, contribution })),
        mediaId: alt.mediaId ?? null,
        orderIndex: ex.orderIndex,
        supersetGroup: ex.supersetGroup ?? null,
        // «в прошлый раз» — по своей истории нового упражнения: подсказки веса работают сразу
        prev: alt.last ? { weight: alt.last.weightKg, reps: alt.last.reps } : null,
        // подходы те же; рабочие — пересчитанным весом, разминка — в той же доле; без веса — без веса
        sets: swappedSets(ex.sets, alt.weightKg ?? null, alt.equipment),
      };
      useWorkout.getState().replaceExercise(ex.id, we);
      if (scope === 'forever') {
        try {
          await api.swapProgramExercise(clientId, { fromExerciseId: ex.exerciseId, toExerciseId: alt.exerciseId, day: 1, scope: 'all' });
          await qc.invalidateQueries({ queryKey: ['program', clientId] });
          toast(`«${alt.name}» — сегодня и дальше в программе ✓`);
        } catch (e) {
          const code = e instanceof Error ? e.message : '';
          toast(code === 'NOTHING_TO_SWAP' || code === 'PROGRAM_NOT_FOUND'
            ? 'В программе этого упражнения нет — заменил только сегодня'
            : errorText(e, 'Сегодня заменено, а программу изменить не удалось'));
        }
      } else {
        toast(alt.weightKg == null && alt.weightSource === 'none' && alt.equipment.some((e) => e !== 'bodyweight')
          ? `Сегодня — «${alt.name}». Вес подбери по ощущениям`
          : `Сегодня — «${alt.name}» ✓`);
      }
      haptics.success();
      onClose();
    } finally {
      setBusy(null);
    }
  }

  const list = data?.list ?? [];
  return (
    <Sheet local open={!!exercise} onClose={onClose} title={shown ? `Заменить «${shown.name}»` : 'Заменить'}>
      {canForever && (
        <div style={{ marginBottom: 12 }}>
          <Segmented
            options={[{ value: 'today', label: 'Только сегодня' }, { value: 'forever', label: 'Во всей программе' }]}
            value={scope}
            onChange={setScope}
          />
          <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.4 }}>
            {scope === 'today' ? 'Программа не изменится — в следующий раз будет прежнее упражнение.' : 'Заменю и сегодня, и во всех следующих тренировках программы.'}
          </div>
        </div>
      )}

      <div style={{ fontSize: 14, fontWeight: 600, margin: '4px 2px 8px' }}>Те же мышцы · вес под твои {work?.r ?? 10} повторов</div>
      {isLoading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {[0, 1, 2].map((i) => <Skeleton key={i} height={68} radius={14} />)}
        </div>
      )}
      {isError && <div style={{ fontSize: 14, color: 'var(--text-dim)', padding: '8px 2px' }}>Не удалось подобрать замену — выбери в базе.</div>}
      {!isLoading && !isError && list.length === 0 && (
        <div style={{ fontSize: 14, color: 'var(--text-dim)', padding: '8px 2px' }}>Похожих упражнений не нашлось — выбери в базе.</div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {list.slice(0, 8).map((alt) => (
          <button
            key={alt.exerciseId}
            onClick={() => void pick(alt)}
            disabled={!!busy}
            style={{
              display: 'flex', alignItems: 'center', gap: 12, padding: 8, borderRadius: 16, border: '1px solid var(--line)',
              background: 'var(--surface-2)', color: 'var(--text)', textAlign: 'left', opacity: busy && busy !== alt.exerciseId ? 0.5 : 1,
            }}
          >
            <TechniqueThumb mediaId={alt.mediaId} exerciseId={alt.exerciseId} size={56} radius={12} bordered={false} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 14, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{alt.name}</div>
              <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 3 }}>
                {[alt.sameLift ? 'то же движение' : null, equipmentRu(alt.equipment) || null].filter(Boolean).join(' · ')}
              </div>
              {/* откуда вес — чтобы ему можно было верить */}
              {(alt.last || sourceLabel(alt)) && (
                <div style={{ fontSize: 13, color: alt.weightSource === 'history' ? 'var(--c-green-text)' : 'var(--text-mute)', marginTop: 2, fontWeight: alt.weightSource === 'history' ? 700 : 500 }}>
                  {alt.last ? `в прошлый раз ${fmtKg(alt.last.weightKg)} × ${alt.last.reps}` : sourceLabel(alt)}
                </div>
              )}
            </div>
            {alt.weightKg != null && alt.weightKg > 0 && (
              <span className="mono" style={{ fontSize: 14, fontWeight: 650, flexShrink: 0, textAlign: 'right' }}>
                {fmtKg(alt.weightKg)} кг
                {alt.equipment.includes('dumbbell') || alt.equipment.includes('dumbbells') ? <small style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-mute)' }}>на гантель</small> : null}
              </span>
            )}
            {busy === alt.exerciseId && <span style={{ fontSize: 13, color: 'var(--text-mute)' }}>…</span>}
          </button>
        ))}
      </div>

      <Button full variant="surface" style={{ marginTop: 12 }} onClick={onPickFromDb}>
        <Icon name="search" size={16} />
        Найти в базе упражнений
      </Button>
    </Sheet>
  );
}
