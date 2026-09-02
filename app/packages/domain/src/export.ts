/**
 * Выгрузка тренировки текстом.
 *
 * Зачем: тренеры ведут дневник в гугл-таблице ровно потому, что оттуда можно
 * выделить кусок, скопировать и отдать в ИИ или в переписку с клиентом. Пока
 * данные заперты внутри приложения, оно проигрывает таблице даже будучи умнее.
 *
 * Формат — TSV: он вставляется в гугл-таблицу и Excel уже разложенным по
 * столбцам (в отличие от запятых, которые ломаются о дробные веса вида «62,5»),
 * а в чат или в ИИ ложится читаемым текстом.
 */

export type ExportSet = {
  setIndex: number;
  weight: number;
  reps: number;
  rpe?: number | null;
  done?: boolean;
  note?: string | null;
};

export type ExportExercise = {
  name: string;
  sets: ExportSet[];
};

export type ExportWorkout = {
  title?: string | null;
  clientName?: string | null;
  /** дата тренировки; формат вывода — ДД.ММ.ГГГГ */
  date?: Date | null;
  exercises: ExportExercise[];
};

const COLUMNS = ['Упражнение', '№', 'Вес', 'Повторы', 'RPE', 'Отмечен', 'Заметка'] as const;

/** Табуляции и переводы строк внутри ячейки разъехались бы по столбцам. */
function cell(value: string): string {
  return value.replace(/[\t\r\n]+/g, ' ').trim();
}

function ddmmyyyy(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/**
 * Тренировка в TSV: строка заголовка, потом по строке на подход.
 *
 * Название упражнения повторяется в каждой строке, а не пишется один раз сверху
 * группы: так кусок можно отсортировать или отфильтровать в таблице, не потеряв,
 * к чему относится строка. Ради красоты в чате жертвовать этим не стоит —
 * копируют как раз чтобы обработать.
 */
export function workoutToTsv(w: ExportWorkout): string {
  const lines: string[] = [];
  const head = [w.clientName, w.title, w.date ? ddmmyyyy(w.date) : null].filter(Boolean).map(String);
  if (head.length > 0) lines.push(head.map(cell).join(' · '));
  lines.push(COLUMNS.join('\t'));

  for (const ex of w.exercises) {
    for (const s of ex.sets) {
      lines.push([
        cell(ex.name),
        String(s.setIndex),
        String(s.weight),
        String(s.reps),
        s.rpe == null ? '' : String(s.rpe),
        s.done ? 'да' : 'нет',
        cell(s.note ?? ''),
      ].join('\t'));
    }
  }
  return lines.join('\n');
}

/** Итоги под таблицей: их считает и сам ИИ, но с ними ответ получается точнее. */
export function workoutTotals(w: ExportWorkout): { sets: number; doneSets: number; tonnage: number } {
  let sets = 0;
  let doneSets = 0;
  let tonnage = 0;
  for (const ex of w.exercises) {
    for (const s of ex.sets) {
      sets += 1;
      if (s.done) {
        doneSets += 1;
        tonnage += s.weight * s.reps;
      }
    }
  }
  return { sets, doneSets, tonnage: Math.round(tonnage) };
}
