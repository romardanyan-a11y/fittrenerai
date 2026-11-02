import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildBookWeeks, bookPhaseOf } from './book-program.js';
import { BOOK_PROGRAMS, bookProgram } from '../../shared/src/data/book-programs.js';
import { EXERCISES } from '../../shared/src/data/exercises.js';

const curated = new Map(EXERCISES.map((e) => [e.id, e]));
const xdb = new Set(
  (JSON.parse(readFileSync(fileURLToPath(new URL('../../db/seed/data/exercisedb.json', import.meta.url)), 'utf8')) as Array<{ id: string }>)
    .map((e) => `xdb_${e.id}`),
);
const resolve = (id: string) => (curated.has(id) || xdb.has(id) ? { exerciseId: id, name: curated.get(id)?.nameRu ?? id, mediaId: null } : null);
const weightFor = (_id: string, reps: number, rpe: number, growth: number) => Math.round(100 * growth * (1 / (1 + (reps + 10 - rpe) / 30)) * 2) / 2;

describe('программы книги «РОСТ»', () => {
  it('ключ годится для ссылки t.me/…?startapp=', () => {
    for (const p of BOOK_PROGRAMS) {
      expect(p.key).toMatch(/^rost_[a-z0-9_]+$/);
      expect(p.key.length).toBeLessThanOrEqual(64);
      expect(p.title.length).toBeLessThanOrEqual(60);
      expect(bookProgram(p.key)).toBe(p);
    }
    expect(new Set(BOOK_PROGRAMS.map((p) => p.key)).size).toBe(BOOK_PROGRAMS.length);
  });

  it('все упражнения есть в каталоге, замены — кураторские', () => {
    for (const p of BOOK_PROGRAMS) {
      for (const d of p.days) {
        for (const x of d.exercises) {
          expect(curated.has(x.id) || xdb.has(x.id), `${p.key}: ${x.id}`).toBe(true);
          if (x.fb) expect(curated.has(x.fb), `${p.key}: замена ${x.fb}`).toBe(true);
          if (!curated.has(x.id)) expect(x.fb, `${p.key}: ${x.id} без кураторской замены`).toBeTruthy();
          expect(x.repsMin).toBeLessThanOrEqual(x.repsMax);
        }
      }
    }
  });

  it('тренировок в неделю — как обещано', () => {
    for (const p of BOOK_PROGRAMS) {
      const w = buildBookWeeks(p, { resolve, weightFor });
      expect(w).toHaveLength(p.weeks);
      expect(w[0]!.days).toHaveLength(p.daysPerWeek);
      expect(w.every((x) => x.days.every((d) => d.exercises.length === p.days.find((s) => s.title === d.title)!.exercises.length))).toBe(true);
    }
  });

  it('блок 12 недель: 2 освоения, 4 набора, 5 прогресса, лёгкая', () => {
    const phases = Array.from({ length: 12 }, (_, i) => bookPhaseOf(i + 1, 12, 'block').phase);
    expect(phases).toEqual(['intro', 'intro', 'build', 'build', 'build', 'build', 'peak', 'peak', 'peak', 'peak', 'peak', 'deload']);
  });

  it('освоение — на подход меньше, лёгкая — половина подходов и тот же вес', () => {
    const w = buildBookWeeks(bookProgram('rost_b2')!, { resolve, weightFor });
    const bench = (n: number) => w[n - 1]!.days[0]!.exercises.find((e) => e.exerciseId === 'ex_bench_press')!;
    expect(bench(1).sets).toBe(3);
    expect(bench(3).sets).toBe(4);
    expect(bench(12).sets).toBe(2);
    expect(bench(12).weightKg).toBe(bench(11).weightKg);
    expect(bench(7).weightKg!).toBeGreaterThan(bench(1).weightKg!);
    expect(bench(1).repsMin).toBe(6);
    expect(bench(1).repsMax).toBe(10);
  });

  it('блок 1 чередует А–Б–А и Б–А–Б', () => {
    const w = buildBookWeeks(bookProgram('rost_b1')!, { resolve, weightFor });
    expect(w[0]!.days.map((d) => d.title)).toEqual(['Тренировка А', 'Тренировка Б', 'Тренировка А']);
    expect(w[1]!.days.map((d) => d.title)).toEqual(['Тренировка Б', 'Тренировка А', 'Тренировка Б']);
  });

  it('версия на 2 дня — по 3 подхода везде', () => {
    const w = buildBookWeeks(bookProgram('rost_b1_2d')!, { resolve, weightFor });
    expect(w[3]!.days.flatMap((d) => d.exercises).every((e) => e.sets === 3)).toBe(true);
  });

  it('поддержка — без лёгкой недели, запас 1–2', () => {
    const w = buildBookWeeks(bookProgram('rost_keep')!, { resolve, weightFor });
    expect(w.every((x) => x.phase === 'build')).toBe(true);
    expect(w[0]!.days[0]!.exercises[0]!.targetRpe).toBe(8.5);
  });

  it('нет упражнения в каталоге — пропускаем, а не ломаем программу', () => {
    const w = buildBookWeeks(bookProgram('rost_min')!, { resolve: (id) => (id === 'ex_rdl' ? null : resolve(id)), weightFor });
    expect(w[0]!.days[1]!.exercises.some((e) => e.exerciseId === 'ex_rdl')).toBe(false);
  });
});
