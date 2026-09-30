import type { TrainingPause } from '@fit/domain';
export { activePause } from '@fit/domain';

/** Паузы клиента из JSON-поля — только корректные записи (битые молча пропускаем). */
export function pausesOf(raw: unknown): TrainingPause[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((p): p is TrainingPause =>
    !!p && typeof p === 'object'
    && typeof (p as TrainingPause).from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test((p as TrainingPause).from)
    && typeof (p as TrainingPause).until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test((p as TrainingPause).until)
    && ['sick', 'injury', 'vacation'].includes((p as TrainingPause).reason));
}
