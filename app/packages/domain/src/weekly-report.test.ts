import { describe, it, expect } from 'vitest';
import { weekStartOf, reportWindow, reportChanges, reportFlags, reportRulesDraft, type WeeklyReportAnswers } from './weekly-report.js';

const a = (o: Partial<WeeklyReportAnswers> = {}): WeeklyReportAnswers => ({ energy: 4, sleep: 4, mood: 4, nutrition: 4, weightKg: 62, wins: null, struggles: null, question: null, ...o });

describe('еженедельный отчёт', () => {
  it('неделя — с понедельника; окно отчёта — пт…пн, в понедельник — за прошлую', () => {
    expect(weekStartOf(new Date(2026, 9, 1))).toBe('2026-09-28'); // чт 1 окт
    expect(reportWindow(new Date(2026, 9, 1))).toBeNull(); // чт
    expect(reportWindow(new Date(2026, 9, 2))).toEqual({ weekStart: '2026-09-28' }); // пт
    expect(reportWindow(new Date(2026, 9, 4))).toEqual({ weekStart: '2026-09-28' }); // вс
    expect(reportWindow(new Date(2026, 9, 5))).toEqual({ weekStart: '2026-09-28' }); // пн — за прошлую
    expect(reportWindow(new Date(2026, 9, 6))).toBeNull(); // вт
  });
  it('что изменилось: шкалы на балл, вес на 0,3 кг; первая неделя — без сравнения', () => {
    expect(reportChanges(a({ sleep: 2, weightKg: 61.4 }), a()).map((c) => [c.key, c.from, c.to, c.tone])).toEqual([['sleep', 4, 2, 'down'], ['weight', 62, 61.4, 'neutral']]);
    expect(reportChanges(a(), null)).toEqual([]);
    expect(reportFlags(a({ sleep: 2, nutrition: 1 }))).toEqual(['сон 2 из 5', 'питание по плану 1 из 5']);
  });
  it('черновик без ИИ — по данным недели, с местом для ответа на вопрос', () => {
    const d = reportRulesDraft({ name: 'Анна Соколова', answers: a({ sleep: 2, question: 'Можно кофе до тренировки?' }), prev: a({ weightKg: 62.6 }), week: { workoutsDone: 3, workoutsPlanned: 4, records: 2 } });
    expect(d.startsWith('Анна, спасибо за отчёт!')).toBe(true);
    expect(d).toContain('3 из 4 тренировок');
    expect(d).toContain('2 новых рекорда');
    expect(d).toContain('Сон просел');
    expect(d).toContain('Вес −0,6 кг');
    expect(d.endsWith('На твой вопрос:')).toBe(true);
  });
});
