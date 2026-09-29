import { describe, expect, it } from 'vitest';
import { mealSlotAt, normalizeFoodItems, scaleFoodItem, sumFood, kcalFromMacros } from './food.js';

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
