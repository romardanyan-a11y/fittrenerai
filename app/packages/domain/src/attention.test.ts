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
    expect(rows[0]!.reasons.map((x) => [x.text, x.tone])).toEqual([['день рождения сегодня · 29 лет', 'blue'], ['пакет: осталось 1 из 10', 'yellow']]);
  });

  it('пусто — пусто', () => {
    expect(attentionRows({})).toEqual([]);
    expect(attentionRows({ feel: [feel('Вера', 3, 3, 3, '   ')] })).toEqual([]);
  });
});
