import { describe, it, expect } from 'vitest';
import { attentionRows } from './attention.js';

const feel = (clientId: string, sleep: number, soreness: number, energy: number, note: string | null = null) =>
  ({ clientId, clientName: clientId, sleep, soreness, energy, note });

describe('«Нужно внимание» на «Сегодня»', () => {
  it('самочувствие — только жалобы и слова клиента; жалобы — одной строкой', () => {
    const rows = attentionRows({ feel: [feel('Вера', 4, 4, 5), feel('Михаил', 2, 3, 1), feel('Анна', 4, 3, 4, '  колено ноет ')] });
    expect(rows.map((r) => r.clientId)).toEqual(['Михаил', 'Анна']);
    expect(rows[0]!.reasons.map((x) => x.text)).toEqual(['сон 2/5 · энергия 1/5']);
    expect([rows[0]!.badFeel, rows[0]!.act]).toEqual([true, null]);
    expect([rows[1]!.reasons, rows[1]!.note, rows[1]!.badFeel]).toEqual([[], 'колено ноет', false]);
  });

  it('один клиент — одна строка со всеми поводами; кнопка — по самому срочному', () => {
    const rows = attentionRows({
      feel: [feel('Михаил', 2, 3, 3)],
      ending: [{ clientId: 'Михаил', clientName: 'Михаил', left: 2 }],
      expiring: [{ clientId: 'Анна', clientName: 'Анна', left: 0, total: 10 }],
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]!.reasons.map((x) => x.text)).toEqual(['сон 2/5', 'программа: осталось 2 тренировки']);
    expect(rows[0]!.act).toBe('program');
    expect(rows[1]!.reasons.map((x) => x.text)).toEqual(['пакет закончился']);
  });

  it('порядок: жалоба → пропал → закончилось → кончается; при равенстве — у кого поводов больше', () => {
    const rows = attentionRows({
      expiring: [{ clientId: 'Пакет', clientName: 'Пакет', left: 1, total: 8 }, { clientId: 'Оба', clientName: 'Оба', left: 2, total: 10 }],
      ending: [{ clientId: 'Пройдена', clientName: 'Пройдена', left: 0 }, { clientId: 'Оба', clientName: 'Оба', left: 3 }],
      atRisk: [{ clientId: 'Пропал', clientName: 'Пропал', daysSinceVisit: 21 }],
      feel: [feel('Устал', 3, 1, 3)],
    });
    expect(rows.map((r) => r.clientId)).toEqual(['Устал', 'Пропал', 'Пройдена', 'Оба', 'Пакет']);
    expect(rows.find((r) => r.clientId === 'Пропал')!.reasons[0]!.text).toBe('21 день без тренировок');
    // пакет и программа кончаются одновременно — сначала пакет: это деньги и записи
    expect(rows.find((r) => r.clientId === 'Оба')!.act).toBe('package');
  });

  it('закончившееся важнее кончающегося, пропавшему — «Напомнить»', () => {
    const [a, b] = attentionRows({
      expiring: [{ clientId: 'Нина', clientName: 'Нина', left: 2, total: 10 }],
      ending: [{ clientId: 'Нина', clientName: 'Нина', left: 0 }],
      atRisk: [{ clientId: 'Олег', clientName: 'Олег', daysSinceVisit: 14 }],
    });
    expect([a!.clientId, a!.act, b!.clientId, b!.act]).toEqual(['Олег', 'nudge', 'Нина', 'program']);
    expect(attentionRows({ ending: [{ clientId: 'x', clientName: 'x', left: 1 }] })[0]!.reasons[0]!.text).toBe('программа: осталось 1 тренировка');
  });

  it('день рождения сегодня — в том же списке, с кнопкой «поздравить», выше пропавших', () => {
    const rows = attentionRows({
      atRisk: [{ clientId: 'Олег', clientName: 'Олег', daysSinceVisit: 20 }],
      birthdays: [{ clientId: 'Анна', clientName: 'Анна', turns: 29 }],
      expiring: [{ clientId: 'Анна', clientName: 'Анна', left: 1, total: 10 }],
    });
    expect(rows.map((r) => [r.clientId, r.act])).toEqual([['Анна', 'congratulate'], ['Олег', 'nudge']]);
    // поздравил — на месте кнопки следующее дело
    expect(rows[0]!.acts).toEqual(['congratulate', 'package']);
    expect(rows[0]!.reasons.map((x) => [x.text, x.tone])).toEqual([['день рождения сегодня · 29 лет', 'blue'], ['пакет: осталось 1 из 10', 'yellow']]);
  });

  it('отчёт за неделю без ответа — «Прочитать отчёт», самый свежий из нескольких', () => {
    const rows = attentionRows({
      reports: [{ clientId: 'Анна', clientName: 'Анна', reportId: 'r2', summary: 'сон 2 из 5 · вопрос тренеру' }, { clientId: 'Анна', clientName: 'Анна', reportId: 'r1' }],
      expiring: [{ clientId: 'Анна', clientName: 'Анна', left: 0, total: 10 }],
      atRisk: [{ clientId: 'Олег', clientName: 'Олег', daysSinceVisit: 12 }],
    });
    expect(rows.map((r) => [r.clientId, r.act, r.reportId])).toEqual([['Олег', 'nudge', null], ['Анна', 'report', 'r2']]);
    expect(rows[1]!.acts).toEqual(['report', 'package']);
    expect(rows[1]!.reasons.map((x) => x.text)).toEqual(['отчёт за неделю: сон 2 из 5 · вопрос тренеру', 'пакет закончился']);
    expect(attentionRows({ reports: [{ clientId: 'x', clientName: 'x', reportId: 'r' }] })[0]!.reasons[0]!.text).toBe('отчёт за неделю ждёт ответа');
  });

  it('питание — только поводы, ниже пакетов и программ; «в норме» строки не даёт', () => {
    const food = (clientId: string, flag: 'silent' | 'lowProtein' | 'over' | 'under' | 'ok', extra: Partial<{ kcalPct: number; proteinPct: number; daysSinceLast: number }> = {}) =>
      ({ clientId, clientName: clientId, flag, kcalPct: 100, proteinPct: 100, daysSinceLast: 0, ...extra });
    const rows = attentionRows({
      food: [food('Вера', 'ok'), food('Белок', 'lowProtein', { proteinPct: 68 }), food('Молчит', 'silent', { daysSinceLast: 3 }), food('Мало', 'under', { kcalPct: 61 })],
      ending: [{ clientId: 'Программа', clientName: 'Программа', left: 2 }],
    });
    expect(rows.map((r) => r.clientId)).toEqual(['Программа', 'Мало', 'Молчит', 'Белок']);
    expect(rows.slice(1).map((r) => [r.reasons[0]!.text, r.reasons[0]!.tone, r.act])).toEqual([
      ['ест мало: 61% нормы калорий', 'yellow', null],
      ['3 дня не записывает еду', 'yellow', null],
      ['белок — 68% нормы', 'blue', null],
    ]);
  });

  it('день рождения на днях — тихой строкой в конце, без кнопки; поводы в строке — от срочного', () => {
    const rows = attentionRows({
      birthdaysSoon: [{ clientId: 'Михаил', clientName: 'Михаил', daysUntil: 3 }, { clientId: 'Нина', clientName: 'Нина', daysUntil: 1 }, { clientId: 'Позже', clientName: 'Позже', daysUntil: 6 }],
      ending: [{ clientId: 'Михаил', clientName: 'Михаил', left: 2 }],
      feel: [feel('Анна', 4, 4, 4, 'колено ноет')],
    });
    expect(rows.map((r) => r.clientId)).toEqual(['Михаил', 'Анна', 'Нина']);
    expect(rows[0]!.reasons.map((x) => x.text)).toEqual(['программа: осталось 2 тренировки', 'день рождения через 3 дня']);
    expect([rows[2]!.reasons[0]!.text, rows[2]!.act]).toEqual(['день рождения завтра', null]);
  });

  it('пусто — пусто', () => {
    expect(attentionRows({})).toEqual([]);
    expect(attentionRows({ feel: [feel('Вера', 3, 3, 3, '   ')] })).toEqual([]);
  });
});
