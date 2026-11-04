import type React from 'react';
import type { WorkoutPrintData } from '@fit/shared';
import { pluralRu } from '@fit/domain';
import { prefersReducedMotion } from '../lib/motion.js';

/**
 * Отпечаток тренировки: столбик на подход, высота — поднятое за подход, между упражнениями
 * зазор, рекорд жёлтый. Форму даёт сама тренировка, поэтому её можно узнать в истории.
 *
 * Столбики вырастают по порядку: весь рост укладывается в секунду, сколько бы их ни было.
 */
const STAGGER_MS = 18;
const STAGGER_TOTAL_MS = 1000;

export function WorkoutPrint({ print, height = 96, animate = false, mini = false, className, style }: {
  print: WorkoutPrintData | null | undefined;
  height?: number;
  animate?: boolean;
  /** миниатюра строки истории: тоньше и без подписи для диктора (подпись есть у строки) */
  mini?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const bars = print?.bars ?? [];
  if (!bars.length) return null;
  const grow = animate && !prefersReducedMotion();
  const step = Math.min(STAGGER_MS, STAGGER_TOTAL_MS / bars.length);
  const exercises = new Set(bars.map((b) => b.exercise)).size;
  const records = bars.filter((b) => b.record).length;
  const label = `Отпечаток тренировки: ${pluralRu(bars.length, 'подход', 'подхода', 'подходов')}, ${pluralRu(exercises, 'упражнение', 'упражнения', 'упражнений')}${records ? `, ${pluralRu(records, 'рекорд', 'рекорда', 'рекордов')}` : ''}`;
  return (
    <div
      className={['wprint', mini ? 'mini' : '', bars.length > 28 ? 'dense' : '', grow ? 'grow' : '', className ?? ''].filter(Boolean).join(' ')}
      style={{ height, ...style }}
      {...(mini ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}
    >
      {bars.map((b, i) => (
        <i
          key={i}
          className={[b.record ? 'rec' : '', i > 0 && bars[i - 1]!.exercise !== b.exercise ? 'next' : ''].filter(Boolean).join(' ') || undefined}
          style={{ height: `${Math.round(b.h * 1000) / 10}%`, ...(grow ? { animationDelay: `${Math.round(i * step)}ms` } : {}) }}
        />
      ))}
    </div>
  );
}
