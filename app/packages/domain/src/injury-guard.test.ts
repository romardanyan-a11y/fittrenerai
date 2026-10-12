import { describe, it, expect } from 'vitest';
import { guardedParts, riskyForParts } from './injury-guard.js';

describe('беречь суставы', () => {
  it('части тела — из текста анкеты', () => {
    expect(guardedParts(['Беречь: колени, поясница. Болит после бега'])).toEqual(['knee', 'lowback']);
    expect(guardedParts(['Боль в правом плече при жиме над головой'])).toEqual(['shoulder']);
    expect(guardedParts(['Беречь: шея.'])).toEqual(['neck']);
    expect(guardedParts(['Пью протеин из шейкера'])).toEqual([]);
    expect(guardedParts(['Ничего, всё в порядке', null])).toEqual([]);
  });
  it('колени: без приседаний, выпадов и разгибаний ног; мост и сгибания остаются', () => {
    const knee = ['knee' as const];
    for (const n of ['Приседания со штангой', 'Выпады с гантелями', 'Разгибание ног в тренажёре', 'Болгарские сплит-приседания']) expect(riskyForParts({ nameRu: n }, knee)).toBe('knee');
    for (const n of ['Ягодичный мост', 'Сгибания ног', 'Жим ногами', 'Жим лёжа', 'Подъёмы на носки']) expect(riskyForParts({ nameRu: n }, knee)).toBeNull();
  });
  it('поясница и плечи', () => {
    expect(riskyForParts({ nameRu: 'Становая тяга' }, ['lowback'])).toBe('lowback');
    expect(riskyForParts({ nameRu: 'Румынская тяга', nameEn: 'romanian deadlift' }, ['lowback'])).toBe('lowback');
    expect(riskyForParts({ nameRu: 'Тяга верхнего блока' }, ['lowback'])).toBeNull();
    expect(riskyForParts({ nameRu: 'Жим гантелей сидя', nameEn: 'dumbbell seated shoulder press' }, ['shoulder'])).toBe('shoulder');
    expect(riskyForParts({ nameRu: 'Жим лёжа', nameEn: 'bench press' }, ['shoulder'])).toBeNull();
  });
  it('ничего не бережём — ничего не убираем', () => {
    expect(riskyForParts({ nameRu: 'Приседания со штангой' }, [])).toBeNull();
  });
});
