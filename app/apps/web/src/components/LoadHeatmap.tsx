import { useMemo, useState } from 'react';
import type { MuscleReadiness, MuscleSlug, Workout } from '@fit/shared';
import { MUSCLE_GROUPS, VOLUME_LANDMARKS, volumeLabel } from '@fit/shared/data';
import { rpeFactor, volumeFactor } from '@fit/domain';
import { useApp } from '../store/app.js';
import { MuscleMap, ReadinessLegend } from './MuscleMap.js';
import { Card } from './ui.js';

/**
 * Тепловая карта нагрузки прямо во время тренировки.
 *
 * У конкурентов такая карта показывает недельное распределение и обновляется
 * после сохранения. Здесь она живая: отмечаете подход — соответствующие мышцы
 * тут же окрашиваются охрой и кирпичом (светофор, как готовность), видно перекос ещё до конца тренировки. Переключатель рядом
 * показывает ту же картину за неделю, чтобы planировать следующий день.
 */
export function LoadHeatmap({
  workout,
  weekLoad,
}: {
  workout: Workout | null;
  /** load — условные единицы для карты, sets — «эффективные подходы» для MEV/MAV/MRV */
  weekLoad?: { load: Record<string, number>; sets: Record<string, number> } | null;
}) {
  const theme = useApp((s) => s.theme);
  const [mode, setMode] = useState<'session' | 'week'>('session');

  /** Доля работы на мышцу в текущей тренировке (по отмеченным подходам). */
  const sessionLoad = useMemo(() => {
    const acc: Record<string, number> = {};
    for (const ex of workout?.exercises ?? []) {
      const done = ex.sets.filter((s) => s.done && s.setType !== 'warmup');
      if (done.length === 0) continue;
      const effort = done.reduce((a, s) => a + rpeFactor(s.rpe ?? null) * volumeFactor(s.reps), 0);
      // Честная разбивка: жим лёжа — это не только грудь, но и трицепс с передней
      // дельтой, просто в разной мере (см. @fit/shared/data/muscle-splits). Раньше
      // весь effort прибавлялся КАЖДОЙ первичной мышце поровну и без учёта секонд.
      if (ex.muscleLoad && ex.muscleLoad.length > 0) {
        for (const m of ex.muscleLoad) acc[m.slug] = (acc[m.slug] ?? 0) + effort * m.contribution;
      } else {
        // старые сохранённые тренировки без muscleLoad — прежнее поведение
        for (const m of ex.muscles ?? []) acc[m] = (acc[m] ?? 0) + effort;
      }
    }
    return acc;
  }, [workout]);

  const source = mode === 'session' ? sessionLoad : (weekLoad?.load ?? {});
  const max = Math.max(0, ...Object.values(source));
  const readiness: MuscleReadiness[] = MUSCLE_GROUPS.map((g) => {
    const load = source[g.slug] ?? 0;
    // 0 = самая нагруженная мышца (кирпич), ближе к 100 — чуть задета (зелень); не тронута — силуэт
    const score = load <= 0 || max <= 0 ? null : Math.round(100 - (load / max) * 100);
    return { muscle: g.slug as MuscleSlug, score, status: null };
  });

  const top = Object.entries(source)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([slug, v]) => ({
      name: MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug,
      share: max > 0 ? Math.round((v / max) * 100) : 0,
    }));

  const empty = max <= 0;

  return (
    <Card style={{ padding: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: 14, fontWeight: 650, color: 'var(--text-dim)' }}>
          Нагрузка
        </span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
          {(['session', 'week'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              style={{
                minHeight: 30, padding: '0 10px', borderRadius: 9, fontSize: 13, fontWeight: 600,
                border: `1px solid ${mode === m ? 'var(--text)' : 'var(--line)'}`,
                background: mode === m ? 'var(--volt-soft)' : 'transparent',
                color: mode === m ? 'var(--text)' : 'var(--text-mute)',
              }}
            >
              {m === 'session' ? 'Сейчас' : 'Неделя'}
            </button>
          ))}
        </div>
      </div>

      {empty ? (
        <div style={{ fontSize: 13, color: 'var(--text-mute)', padding: '14px 2px', textAlign: 'center' }}>
          {mode === 'session'
            ? 'Отметьте первый подход — карта покажет, что нагружено'
            : 'За неделю пока нет завершённых тренировок'}
        </div>
      ) : (
        <>
          <MuscleMap readiness={readiness} sex={null} theme={theme} />
          <ReadinessLegend theme={theme} load />
          {mode === 'week' ? (
            <VolumeLandmarks sets={weekLoad?.sets ?? {}} />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 10 }}>
              {top.map((t) => (
                <div key={t.name} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 13, color: 'var(--text-dim)', minWidth: 84 }}>{t.name}</span>
                  <span
                    style={{
                      flex: 1, height: 6, borderRadius: 3, background: 'var(--surface-2)', overflow: 'hidden',
                    }}
                  >
                    <span
                      style={{
                        display: 'block', height: '100%', background: 'var(--text)',
                        transformOrigin: 'left', transform: `scaleX(${t.share / 100})`, transition: 'transform .4s ease',
                      }}
                    />
                  </span>
                  <span className="mono" style={{ fontSize: 12, color: 'var(--text-mute)', minWidth: 32, textAlign: 'right' }}>
                    {t.share}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/**
 * Ориентиры объёма (MEV/MAV/MRV) — только те мышцы, где вообще есть подходы за
 * неделю: показывать «0 из 20» по каждой из 20 групп было бы шумом, а не подсказкой.
 * Топ-6 по объёму хватает, чтобы увидеть явный перекос, не растягивая карточку.
 */
export function VolumeLandmarks({ sets }: { sets: Record<string, number> }) {
  const rows = Object.entries(sets)
    .filter(([, v]) => v > 0.05)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  if (rows.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: 10 }}>
      {rows.map(([slug, count]) => {
        const lm = VOLUME_LANDMARKS[slug as keyof typeof VOLUME_LANDMARKS];
        const name = MUSCLE_GROUPS.find((m) => m.slug === slug)?.nameRu ?? slug;
        // шкала до 1.3×MRV — если объёма нет в таблице, просто без цветной зоны
        const scaleMax = lm ? lm.mrv * 1.3 : Math.max(count, 1);
        const pct = (v: number) => Math.min(100, (v / scaleMax) * 100);
        // тушью, как всё в мире (DESIGN.md, The Ink Mark Rule): в норме — густо, мало — бледно;
        // тоном «устал» — только перебор, это предупреждение. Раньше — светофор «готов / устал»
        const barColor = !lm ? 'var(--text-mute)'
          : count < lm.mev ? 'var(--text-mute)'
          : count > lm.mrv ? 'var(--fatigued)'
          : 'var(--text)';
        return (
          <div key={slug}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 3 }}>
              <span style={{ fontSize: 13, color: 'var(--text-dim)', flex: 1, minWidth: 0 }}>{name}</span>
              <span className="mono" style={{ fontSize: 12, color: 'var(--text-mute)' }}>{volumeLabel(count, slug)}</span>
            </div>
            <div style={{ position: 'relative', height: 6, borderRadius: 3, background: 'var(--surface-2)', overflow: 'hidden' }}>
              {/* зона MEV..MRV — «норма» на всю шкалу, значение поверх — где мы реально */}
              {lm && (
                <span
                  style={{
                    position: 'absolute', left: `${pct(lm.mev)}%`, width: `${pct(lm.mrv) - pct(lm.mev)}%`,
                    top: 0, bottom: 0, background: 'var(--volt-soft)',
                  }}
                />
              )}
              <span style={{ display: 'block', height: '100%', background: barColor, transformOrigin: 'left', transform: `scaleX(${pct(count) / 100})`, transition: 'transform .4s ease' }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
