/**
 * Одна идущая тренировка на двух устройствах (разбор 09.11.2026). Второе устройство продолжает
 * идущую (resumed): тренер нажал «Начать», пока клиент ведёт её у себя, или сайт рядом с телефоном.
 * Раньше каждое устройство отправляло свой снимок целиком, и сервер сохранял его как есть: старый
 * снимок снимал отметки, дошедшие с другого устройства, а удалённые там строки создавал заново.
 *
 * Теперь устройство помнит, что о тренировке знает сервер (снимок, полученный при старте или
 * подтверждённый последней отправкой), и вместе со снимком называет строки, которые изменило само:
 * подход, упражнение или саму тренировку (название, комментарий). Сервер в идущей тренировке
 * применяет только их, остальное оставляет как есть — там может быть свежее с другого устройства.
 *
 * Подпись строки — то, что сервер сохраняет: поменялось что-то из этого — строка «тронута».
 */

export interface DeltaSet {
  id?: string;
  setIndex: number;
  weight: number;
  reps: number;
  rpe?: number | null;
  done: boolean;
  note?: string | null;
  setType?: string | null;
}

export interface DeltaExercise {
  id: string;
  exerciseId: string;
  orderIndex: number;
  supersetGroup?: string | null;
  restSeconds?: number | null;
  note?: string | null;
  sets: readonly DeltaSet[];
}

export interface DeltaWorkout {
  id: string;
  title?: string | null;
  note?: string | null;
  exercises: readonly DeltaExercise[];
}

/** Подпись подхода; exId — подход переехал в другое упражнение, это тоже правка. */
export function setSig(exId: string, s: DeltaSet): string {
  return JSON.stringify([exId, s.setIndex, s.weight, s.reps, s.rpe ?? null, s.done, s.note ?? null, s.setType ?? null]);
}

/** Подписи всех строк: ключ — id тренировки, упражнения или подхода (подходы без id — новые, их нет). */
export function workoutSigs(w: DeltaWorkout): Record<string, string> {
  const out: Record<string, string> = { [w.id]: JSON.stringify([w.title ?? null, w.note ?? null]) };
  for (const e of w.exercises) {
    out[e.id] = JSON.stringify([e.exerciseId, e.orderIndex, e.supersetGroup ?? null, e.restSeconds ?? null, e.note ?? null]);
    for (const s of e.sets) if (s.id) out[s.id] = setSig(e.id, s);
  }
  return out;
}

/**
 * Что устройство изменило с того снимка, что знает сервер: новые и изменённые строки и те, что
 * оно удалило (были в снимке, а теперь их нет).
 */
export function touchedIds(base: Readonly<Record<string, string>>, now: Readonly<Record<string, string>>): string[] {
  const out: string[] = [];
  for (const [id, sig] of Object.entries(now)) if (base[id] !== sig) out.push(id);
  for (const id of Object.keys(base)) if (!(id in now)) out.push(id);
  return out;
}

/** Строка в отправке: применять её значения или оставить серверные (см. syncRowAction). */
export type SyncRowAction = 'apply' | 'keep' | 'skip';

/**
 * Что сервер делает со строкой из тела.
 * - Без списка тронутых (старое приложение, правка завершённой) — как раньше: снимок целиком.
 * - Тронутую устройством строку — применить (новую — создать).
 * - Нетронутую, которая есть на сервере, — оставить как на сервере: там может быть отметка с
 *   другого устройства, а у этого устройства просто старая копия.
 * - Нетронутую, которой на сервере нет, — пропустить: её удалили на другом устройстве, старая
 *   копия не должна её воскрешать.
 */
export function syncRowAction(a: { merge: boolean; touched: boolean; onServer: boolean }): SyncRowAction {
  if (!a.merge || a.touched) return 'apply';
  return a.onServer ? 'keep' : 'skip';
}

/** Строку, которой нет в теле, сервер удаляет только сам по снимку целиком или когда её удалило это устройство. */
export function syncRemoves(a: { merge: boolean; touched: boolean }): boolean {
  return !a.merge || a.touched;
}
