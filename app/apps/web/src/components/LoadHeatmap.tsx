import { useMemo, useState } from 'react';
import type { MuscleReadiness, MuscleSlug, Workout } from '@fit/shared';
import { MUSCLE_GROUPS } from '@fit/shared/data';
import { rpeFactor, volumeFactor } from '@fit/domain';
import { useApp } from '../store/app.js';
import { MuscleMap } from './MuscleMap.js';
import { Card } from './ui.js';

/**
 * Тепловая карта нагрузки прямо во время тренировки.
 *
 * У конкурентов такая карта показывает недельное распределение и обновляется
 * после сохранения. Здесь она живая: отмечаете подход — соответствующие мышцы
 * тут же краснеют, видно перекос ещё до конца тренировки. Переключатель рядом
 * показывает ту же картину за неделю, чтобы planировать следующий день.
 */
export function LoadHeatmap({
  workout,
  weekLoad,
}: {
  workout: Workout | null;
  /** нагрузка за неделю: slug → условные единицы работы */
  weekLoad?: Record<string, number> | null;
}) {
  const theme = useApp((s) => s.theme);
  const [mode, setMode] = useState<'session' | 'week'>('session');

  /** Доля работы на мышцу в текущей тренировке (по отмеченным подходам). */
  const sessionLoad = useMemo(() => {
    const acc: Record<string, number> = {};
    for (const ex of workout?.exercises ?? []) {
      const done = ex.sets.filter((s) => s.done);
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

  const source = mode === 'session' ? sessionLoad : (weekLoad ?? {});
  const max = Math.max(0, ...Object.values(source));
  const readiness: MuscleReadiness[] = MUSCLE_GROUPS.map((g) => {
    const load = source[g.slug] ?? 0;
    // 100 = не тронуто (зелёное), 0 = самая нагруженная мышца (красное)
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
        <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.8 }}>
          Нагрузка
        </span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
          {(['session', 'week'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              style={{
                minHeight: 30, padding: '0 10px', borderRadius: 9, fontSize: 11.5, fontWeight: 700,
                border: `1px solid ${mode === m ? 'var(--volt)' : 'var(--line)'}`,
                background: mode === m ? 'var(--volt-soft)' : 'transparent',
                // --volt как ТЕКСТ в светлой теме даёт 1.77:1 — для текста есть --volt-text
                color: mode === m ? 'var(--volt-text)' : 'var(--text-mute)',
              }}
            >
              {m === 'session' ? 'Сейчас' : 'Неделя'}
            </button>
          ))}
        </div>
      </div>

      {empty ? (
        <div style={{ fontSize: 12, color: 'var(--text-mute)', padding: '14px 2px', textAlign: 'center' }}>
          {mode === 'session'
            ? 'Отметьте первый подход — карта покажет, что нагружено'
            : 'За неделю пока нет завершённых тренировок'}
        </div>
      ) : (
        <>
          <MuscleMap readiness={readiness} sex={null} theme={theme} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 10 }}>
            {top.map((t) => (
              <div key={t.name} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--text-dim)', minWidth: 84 }}>{t.name}</span>
                <span
                  style={{
                    flex: 1, height: 6, borderRadius: 3, background: 'var(--surface-2)', overflow: 'hidden',
                  }}
                >
                  <span
                    style={{
                      display: 'block', height: '100%', width: `${t.share}%`,
                      background: 'var(--volt-grad)', transition: 'width .4s ease',
                    }}
                  />
                </span>
                <span className="mono" style={{ fontSize: 11, color: 'var(--text-mute)', minWidth: 32, textAlign: 'right' }}>
                  {t.share}%
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}
