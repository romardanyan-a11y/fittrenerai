import { describe, expect, it } from 'vitest';
import { mealSlotAt, normalizeFoodItems, scaleFoodItem, sumFood, kcalFromMacros, foodWeekSummary, frequentFoods, foodAttention } from './food.js';

describe('mealSlotAt', () => {
  it('раскладывает день на четыре приёма', () => {
    expect(mealSlotAt(7)).toBe('breakfast');
    expect(mealSlotAt(10)).toBe('breakfast');
    expect(mealSlotAt(11)).toBe('lunch');
    expect(mealSlotAt(15)).toBe('lunch');
    expect(mealSlotAt(16)).toBe('snack');
    expect(mealSlotAt(18)).toBe('dinner');
    expect(mealSlotAt(23)).toBe('dinner');
  });
  it('ночной перекус — это ужин, а не завтрак', () => {
    expect(mealSlotAt(1)).toBe('dinner');
    expect(mealSlotAt(3)).toBe('dinner');
    expect(mealSlotAt(4)).toBe('breakfast');
  });
});

describe('normalizeFoodItems', () => {
  it('округляет и чистит название', () => {
    const [i] = normalizeFoodItems([{ name: '  гречка   отварная ', grams: 182.4, kcal: 200.6, protein: 6.8, fat: 1.9, carbs: 39.2 }]);
    expect(i).toEqual({ name: 'Гречка отварная', grams: 182, kcal: 201, protein: 7, fat: 2, carbs: 39 });
  });
  it('выкидывает пустое и мусор', () => {
    expect(normalizeFoodItems([null, 'x', { name: '', grams: 100 }, { name: 'соль', grams: 0 }, { name: 'хлеб' }])).toEqual([]);
  });
  it('режет выбросы', () => {
    const [i] = normalizeFoodItems([{ name: 'торт', grams: 99999, kcal: 1e9, protein: -5, fat: 900, carbs: 5000 }]);
    expect(i!.grams).toBe(3000);
    expect(i!.protein).toBe(0);
    expect(i!.fat).toBe(500);
    expect(i!.carbs).toBe(1000);
    expect(i!.kcal).toBeLessThanOrEqual(5000);
  });
  it('при сильном споре калорий с БЖУ верит БЖУ', () => {
    // 30 г белка, 10 жира, 50 углеводов = 410 ккал, модель написала 1200
    const [i] = normalizeFoodItems([{ name: 'плов', grams: 250, kcal: 1200, protein: 30, fat: 10, carbs: 50 }]);
    expect(i!.kcal).toBe(410);
  });
  it('небольшое расхождение оставляет как есть', () => {
    const [i] = normalizeFoodItems([{ name: 'плов', grams: 250, kcal: 450, protein: 30, fat: 10, carbs: 50 }]);
    expect(i!.kcal).toBe(450);
  });
  it('без БЖУ калории не трогает', () => {
    const [i] = normalizeFoodItems([{ name: 'чай с сахаром', grams: 250, kcal: 40, protein: 0, fat: 0, carbs: 0 }]);
    expect(i!.kcal).toBe(40);
  });
  it('не больше заданного числа позиций', () => {
    const many = Array.from({ length: 20 }, (_, n) => ({ name: `еда ${n}`, grams: 10, kcal: 10, protein: 1, fat: 0, carbs: 1 }));
    expect(normalizeFoodItems(many, 8)).toHaveLength(8);
  });
});

describe('scaleFoodItem', () => {
  const rice = { name: 'Рис', grams: 200, kcal: 260, protein: 5, fat: 1, carbs: 57 };
  it('пересчитывает всё пропорционально граммам', () => {
    expect(scaleFoodItem(rice, 100)).toEqual({ name: 'Рис', grams: 100, kcal: 130, protein: 3, fat: 1, carbs: 29 });
    expect(scaleFoodItem(rice, 300).kcal).toBe(390);
  });
  it('ноль граммов не даёт деления на ноль', () => {
    expect(scaleFoodItem(rice, 0).grams).toBe(1);
    expect(scaleFoodItem({ ...rice, grams: 0 }, 100).kcal).toBe(260);
  });
});

describe('sumFood', () => {
  it('складывает калории и БЖУ', () => {
    expect(sumFood([
      { kcal: 100, protein: 10, fat: 2, carbs: 5 },
      { kcal: 50, protein: 1, fat: 1, carbs: 9 },
    ])).toEqual({ kcal: 150, protein: 11, fat: 3, carbs: 14 });
  });
  it('ккал по БЖУ', () => {
    expect(kcalFromMacros(10, 10, 10)).toBe(170);
  });
});

describe('foodWeekSummary', () => {
  const t = { kcal: 2000, protein: 130 };
  const d = (kcal: number, protein: number, i = 0) => ({ date: `2026-09-2${i}`, kcal, protein });
  it('меньше двух дней — итога нет', () => {
    expect(foodWeekSummary([d(1800, 100), d(0, 0)], t, 'maintain')).toBeNull();
  });
  it('средние — по дням с записями', () => {
    const s = foodWeekSummary([d(1800, 120), d(2200, 140), d(0, 0), d(2000, 130)], t, 'maintain')!;
    expect([s.loggedDays, s.avgKcal, s.avgProtein, s.inRangeDays]).toEqual([3, 2000, 130, 3]);
  });
  it('мало записей — совет записывать', () => {
    expect(foodWeekSummary([d(2000, 130), d(2000, 130), d(2000, 130)], t, 'maintain')!.tip).toContain('хотя бы 5 дней');
  });
  it('недобор белка важнее калорий', () => {
    const s = foodWeekSummary(Array.from({ length: 5 }, () => d(2600, 90)), t, 'loss')!;
    expect(s.tip).toContain('Белка не хватает ~40 г');
  });
  it('снижение веса и перебор', () => {
    expect(foodWeekSummary(Array.from({ length: 5 }, () => d(2400, 130)), t, 'loss')!.tip).toContain('держись ближе к норме');
  });
  it('набор и недобор калорий', () => {
    expect(foodWeekSummary(Array.from({ length: 5 }, () => d(1600, 130)), t, 'gain')!.tip).toContain('~400 ккал');
  });
  it('ровная неделя', () => {
    expect(foodWeekSummary(Array.from({ length: 5 }, () => d(1950, 125)), t, 'maintain')!.tip).toContain('Ровная неделя');
  });
});

describe('frequentFoods', () => {
  const e = (name: string, at: number, kcal = 100, meal = 'breakfast') => ({ name, grams: 100, kcal, protein: 1, fat: 1, carbs: 1, at, meal });
  it('одинаковые названия, от двух раз, по частоте', () => {
    const r = frequentFoods([e('Овсянка', 1), e('овсянка ', 3, 250), e('Кофе', 2), e('Кофе', 4), e('Кофе', 5), e('Торт', 6)]);
    expect(r.map((x) => [x.name, x.times])).toEqual([['Кофе', 3], ['Овсянка', 2]]);
  });
  it('образец — последняя порция, приём — самый частый', () => {
    const r = frequentFoods([e('Овсянка', 1, 200, 'breakfast'), e('Овсянка', 9, 260, 'breakfast'), e('Овсянка', 5, 210, 'snack')]);
    expect([r[0]!.kcal, r[0]!.meal]).toEqual([260, 'breakfast']);
  });
});

describe('foodAttention', () => {
  const t = { kcal: 2000, protein: 120 };
  const d = (kcal: number, protein: number) => ({ date: 'x', kcal, protein });
  const week = (kcal: number, protein: number, n = 5) => [...Array.from({ length: n }, () => d(kcal, protein)), ...Array.from({ length: 7 - n }, () => d(0, 0))];
  it('не вёл дневник — не в списке', () => {
    expect(foodAttention({ days: week(0, 0, 0), daysSinceLast: null, target: t, goal: 'maintain' })).toBeNull();
  });
  it('пропал на 3 дня', () => {
    expect(foodAttention({ days: week(2000, 120, 3), daysSinceLast: 3, target: t, goal: 'maintain' })!.flag).toBe('silent');
  });
  it('мало белка', () => {
    const a = foodAttention({ days: week(2000, 80), daysSinceLast: 0, target: t, goal: 'maintain' })!;
    expect([a.flag, a.proteinPct, a.loggedDays]).toEqual(['lowProtein', 67, 5]);
  });
  it('перебор при похудении строже', () => {
    expect(foodAttention({ days: week(2300, 120), daysSinceLast: 0, target: t, goal: 'loss' })!.flag).toBe('over');
    expect(foodAttention({ days: week(2300, 120), daysSinceLast: 0, target: t, goal: 'maintain' })!.flag).toBe('ok');
  });
  it('недобор при наборе', () => {
    expect(foodAttention({ days: week(1700, 120), daysSinceLast: 0, target: t, goal: 'gain' })!.flag).toBe('under');
  });
  it('по двум дням выводов нет', () => {
    expect(foodAttention({ days: week(900, 30, 2), daysSinceLast: 0, target: t, goal: 'maintain' })!.flag).toBe('ok');
  });
});
