/**
 * Журнал тренировок таблицей — по «Роме» владельца (06.10.2026: «можно сохранить журнал в
 * виде таблицы красивой»). Три листа:
 * - «Журнал» — строка на подход, свежие тренировки сверху; дата и название повторяются в
 *   каждой строке (фильтр и сортировка не теряют, к чему строка), но у повторов они
 *   бледные, а тренировки чередуются подложкой — глаз видит группы;
 * - «Тренировки» — строка на тренировку: упражнения, подходы, тоннаж, длительность;
 * - «Лучшее» — по упражнению лучший подход и расчётный максимум.
 */
import { e1rmFromSet } from './strength.js';
import type { XlsxCell, XlsxSheet } from './xlsx.js';

export interface JournalSet {
  weightKg: number | null;
  reps: number | null;
  seconds?: number | null;
  rpe?: number | null;
  note?: string | null;
  warmup?: boolean;
}
export interface JournalExercise {
  name: string;
  /** комментарий к упражнению («сиденье на 4») */
  note?: string | null;
  sets: JournalSet[];
}
export interface JournalWorkout {
  /** календарный день тренировки (в поясе человека) */
  date: Date;
  title: string | null;
  programWeek?: number | null;
  programDay?: number | null;
  minutes?: number | null;
  note?: string | null;
  exercises: JournalExercise[];
}

const dayLetter = (d: number) => String.fromCharCode(64 + d);
const programLabel = (w: JournalWorkout) => (w.programWeek && w.programDay ? `${w.programWeek} · ${dayLetter(w.programDay)}` : null);
const round1 = (x: number) => Math.round(x * 10) / 10;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Подход засчитан, если в нём есть хоть что-то: повторы, вес или время. */
const counted = (s: JournalSet) => (s.reps ?? 0) > 0 || (s.weightKg ?? 0) > 0 || (s.seconds ?? 0) > 0;
const tonnageOf = (sets: JournalSet[]) => sets.reduce((t, s) => t + (s.warmup ? 0 : (s.weightKg ?? 0) * (s.reps ?? 0)), 0);

export function journalSheets(input: JournalWorkout[]): XlsxSheet[] {
  const workouts = [...input]
    .map((w) => ({ ...w, exercises: w.exercises.map((e) => ({ ...e, sets: e.sets.filter(counted) })).filter((e) => e.sets.length) }))
    .filter((w) => w.exercises.length)
    .sort((a, b) => b.date.getTime() - a.date.getTime());
  const all = workouts.flatMap((w) => w.exercises.flatMap((e) => e.sets));
  const hasTime = all.some((s) => (s.seconds ?? 0) > 0);
  const hasRpe = all.some((s) => s.rpe != null);
  const hasProgram = workouts.some((w) => programLabel(w));

  /* ---- «Журнал»: строка на подход ---- */
  const head: string[] = ['Дата', 'Тренировка'];
  const cols: number[] = [12, 26];
  if (hasProgram) { head.push('Неделя · день'); cols.push(10); }
  head.push('Упражнение', 'Подход', 'Вес, кг', 'Повторы');
  cols.push(30, 8, 9, 9);
  if (hasTime) { head.push('Время'); cols.push(8); }
  if (hasRpe) { head.push('RPE'); cols.push(6); }
  head.push('Заметка');
  cols.push(32);
  const rows: XlsxCell[][] = [head.map((v) => ({ v, s: 'header' as const }))];
  const shaded: boolean[] = [false];
  workouts.forEach((w, wi) => {
    let first = true;
    for (const e of w.exercises) {
      let n = 0;
      e.sets.forEach((s, si) => {
        if (!s.warmup) n += 1;
        const row: XlsxCell[] = [
          { v: w.date, s: first ? 'boldDate' : 'mutedDate' },
          { v: w.title ?? 'Тренировка', s: first ? 'bold' : 'muted' },
        ];
        if (hasProgram) row.push({ v: programLabel(w), s: first ? 'text' : 'muted' });
        row.push(
          { v: e.name, s: si === 0 ? 'text' : 'muted' },
          { v: s.warmup ? 'разминка' : n, s: s.warmup ? 'muted' : 'num' },
          { v: s.weightKg ?? null, s: 'num' },
          { v: s.reps ?? null, s: 'num' },
        );
        if (hasTime) row.push({ v: s.seconds ? mmss(s.seconds) : null });
        if (hasRpe) row.push({ v: s.rpe ?? null, s: 'num' });
        // заметка тренировки — в её первой строке, упражнения — в его первой, подхода — в своей
        row.push({ v: [first ? w.note : null, si === 0 ? e.note : null, s.note].filter(Boolean).join(' · ') || null });
        rows.push(row);
        shaded.push(wi % 2 === 1);
        first = false;
      });
    }
  });

  /* ---- «Тренировки»: строка на тренировку ---- */
  const sumHead = ['Дата', 'Тренировка', ...(hasProgram ? ['Неделя · день'] : []), 'Упражнений', 'Подходов', 'Тоннаж, кг', 'Длительность, мин', 'Заметка'];
  const sumRows: XlsxCell[][] = [sumHead.map((v) => ({ v, s: 'header' as const }))];
  for (const w of workouts) {
    const sets = w.exercises.flatMap((e) => e.sets).filter((s) => !s.warmup);
    sumRows.push([
      { v: w.date, s: 'date' },
      { v: w.title ?? 'Тренировка', s: 'bold' },
      ...(hasProgram ? [{ v: programLabel(w) }] : []),
      { v: w.exercises.length, s: 'num' },
      { v: sets.length, s: 'num' },
      { v: Math.round(tonnageOf(sets)), s: 'num' },
      { v: w.minutes ?? null, s: 'num' },
      { v: w.note ?? null },
    ]);
  }

  /* ---- «Лучшее»: по упражнению ---- */
  type Best = { name: string; weight: number; reps: number; e1rm: number; date: Date; sets: number; tonnage: number };
  const best = new Map<string, Best>();
  for (const w of [...workouts].reverse()) {
    for (const e of w.exercises) {
      const b = best.get(e.name) ?? { name: e.name, weight: 0, reps: 0, e1rm: 0, date: w.date, sets: 0, tonnage: 0 };
      for (const s of e.sets) {
        if (s.warmup) continue;
        b.sets += 1;
        b.tonnage += (s.weightKg ?? 0) * (s.reps ?? 0);
        const kg = s.weightKg ?? 0;
        const reps = s.reps ?? 0;
        // с весом — по расчётному максимуму; без веса — по повторам
        const score = kg > 0 ? e1rmFromSet(kg, reps) : 0;
        const better = kg > 0 ? score > b.e1rm || (score === b.e1rm && kg > b.weight) : b.weight === 0 && reps > b.reps;
        if (better) Object.assign(b, { weight: kg, reps, e1rm: score, date: w.date });
      }
      best.set(e.name, b);
    }
  }
  const bestRows: XlsxCell[][] = [['Упражнение', 'Лучший подход', 'Расчётный максимум, кг', 'Когда', 'Подходов всего', 'Тоннаж, кг'].map((v) => ({ v, s: 'header' as const }))];
  for (const b of [...best.values()].sort((a, z) => z.sets - a.sets || a.name.localeCompare(z.name, 'ru'))) {
    bestRows.push([
      { v: b.name, s: 'bold' },
      { v: b.weight > 0 ? `${String(b.weight).replace('.', ',')} кг × ${b.reps}` : b.reps > 0 ? `× ${b.reps}` : null },
      { v: b.e1rm > 0 ? round1(b.e1rm) : null, s: 'num' },
      { v: b.date, s: 'date' },
      { v: b.sets, s: 'num' },
      { v: Math.round(b.tonnage), s: 'num' },
    ]);
  }

  return [
    { name: 'Журнал', cols, rows, shaded },
    { name: 'Тренировки', cols: [12, 26, ...(hasProgram ? [10] : []), 11, 10, 11, 11, 32], rows: sumRows },
    { name: 'Лучшее', cols: [32, 16, 14, 12, 10, 11], rows: bestRows },
  ];
}

/** «Журнал — Анна Соколова — 06.10.2026.xlsx» (без знаков, которые не любят файловые системы). */
export function journalFileName(name: string, now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const safe = name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'клиент';
  return `Журнал — ${safe} — ${p(now.getDate())}.${p(now.getMonth() + 1)}.${now.getFullYear()}.xlsx`;
}
