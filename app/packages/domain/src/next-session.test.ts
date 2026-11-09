import { describe, expect, it } from 'vitest';
import { nextSessionLoad, UNANSWERED_RPE } from './next-session.js';

const s = (weight: number, reps: number, rpe: number | null = null, done = true) => ({ weight, reps, rpe, done });
const ex = (sets: ReturnType<typeof s>[], targetReps = 8, targetRpe: number | null = 8, equipment?: string[]) => ({ name: 'Жим лёжа', sets, targetReps, targetRpe, ...(equipment ? { equipment } : {}) });

describe('nextSessionLoad: прибавка', () => {
  it('все подходы с верхом повторов и запасом не меньше плана — шаг снаряда', () => {
    const r = nextSessionLoad(ex([s(60, 8, 8), s(60, 8, 8), s(60, 8, 7)]))!;
    expect(r.kind).toBe('up');
    expect(r.weight).toBe(62.5);
    expect(r.reps).toBe(8);
    expect(r.why).toMatch(/2,5 кг/);
  });

  it('шаг зависит от снаряда', () => {
    expect(nextSessionLoad(ex([s(20, 8), s(20, 8)], 8, 8, ['dumbbell']))!.weight).toBe(22);
    expect(nextSessionLoad(ex([s(16, 8), s(16, 8)], 8, 8, ['kettlebell']))!.weight).toBe(20);
  });

  it('запас не отмечен — смотрим только на повторы; повторов больше плана — тоже прибавка', () => {
    expect(nextSessionLoad(ex([s(60, 8), s(60, 9), s(60, 10)]))!.kind).toBe('up');
  });

  it('после прибавки начинаем с низа диапазона, если он задан', () => {
    const r = nextSessionLoad({ ...ex([s(60, 10), s(60, 10)], 10), targetRepsMin: 8 })!;
    expect(r.kind).toBe('up');
    expect(r.reps).toBe(8);
  });

  it('разминка в расчёт не идёт', () => {
    const r = nextSessionLoad(ex([s(20, 10), s(40, 6), s(60, 8), s(60, 8)]))!;
    expect(r.kind).toBe('up');
    expect(r.weight).toBe(62.5);
  });
});

describe('nextSessionLoad: тот же вес', () => {
  it('запаса меньше плана — вес не прибавляем', () => {
    const r = nextSessionLoad(ex([s(60, 8, 9), s(60, 8, 9)]))!;
    expect(r.kind).toBe('same');
    expect(r.weight).toBe(60);
  });

  it('на один повтор меньше плана — добрать', () => {
    const r = nextSessionLoad(ex([s(60, 7), s(60, 7), s(60, 7)]))!;
    expect(r.kind).toBe('same');
    expect(r.weight).toBe(60);
    expect(r.reps).toBe(8);
    expect(r.why).toMatch(/8/);
  });

  it('один просевший подход в конце — не повод снижать вес', () => {
    expect(nextSessionLoad(ex([s(60, 8), s(60, 8), s(60, 5)]))!.kind).toBe('same');
  });

  it('сделаны не все подходы — без прибавки', () => {
    const r = nextSessionLoad(ex([s(60, 8), s(60, 8), s(60, 8, null, false)]))!;
    expect(r.kind).toBe('same');
    expect(r.why).toMatch(/не все/i);
  });

  it('несделанный подход без веса — тоже не сделан, а несделанная разминка не мешает', () => {
    expect(nextSessionLoad(ex([s(60, 8), s(60, 8), s(0, 8, null, false)]))!.kind).toBe('same');
    expect(nextSessionLoad(ex([s(20, 10, null, false), s(60, 8), s(60, 8)]))!.kind).toBe('up');
  });

  it('повторы внутри диапазона — тот же вес, даже если до верха 2', () => {
    const r = nextSessionLoad({ ...ex([s(60, 8), s(60, 8), s(60, 8)], 10), targetRepsMin: 8 })!;
    expect(r.kind).toBe('same');
    expect(r.reps).toBe(10);
  });

  it('отказ при плане с запасом 1 — вес тот же, а не ниже', () => {
    expect(nextSessionLoad(ex([s(60, 8, 10), s(60, 8, 10)], 8, 9))!.kind).toBe('same');
  });

  it('плана по запасу нет: отказ не даёт прибавки, но и снижения нет', () => {
    expect(nextSessionLoad(ex([s(60, 8, 10), s(60, 8, 10)], 8, null))!.kind).toBe('same');
  });

  it('повторов намного больше плана, но на пределе — снижать незачем', () => {
    expect(nextSessionLoad(ex([s(60, 12, 10), s(60, 12, 10)]))!.kind).toBe('same');
  });
});

describe('nextSessionLoad: снижение', () => {
  it('повторы ниже плана на 2 — минус 5 % с округлением до шага', () => {
    const r = nextSessionLoad(ex([s(60, 6), s(60, 6), s(60, 6)]))!; // 57 → 57,5
    expect(r.kind).toBe('down');
    expect(r.weight).toBe(57.5);
    expect(r.reps).toBe(8);
    expect(r.why).toMatch(/5 %/);
  });

  it('запас 0 при плане 2 — минус 5 %', () => {
    const r = nextSessionLoad(ex([s(60, 8, 10), s(60, 8, 10), s(60, 8, 10)]))!;
    expect(r.kind).toBe('down');
    expect(r.weight).toBe(57.5);
  });

  it('шаг снаряда больше 5 % — вес всё равно снижается на шаг', () => {
    expect(nextSessionLoad(ex([s(20, 6), s(20, 6)], 8, 8, ['dumbbell']))!.weight).toBe(18); // 19 округлилось бы к 20
  });

  it('ниже шага снизить нельзя — остаётся тот же вес', () => {
    const r = nextSessionLoad(ex([s(2, 6), s(2, 6)], 8, 8, ['dumbbell']))!;
    expect(r.kind).toBe('same');
    expect(r.weight).toBe(2);
  });
});

describe('nextSessionLoad: устойчивость', () => {
  it('нечего считать — null', () => {
    expect(nextSessionLoad(ex([]))).toBeNull();
    expect(nextSessionLoad(ex([s(60, 8, 8, false)]))).toBeNull();
    expect(nextSessionLoad(ex([s(0, 12), s(0, 12)]))).toBeNull(); // своё тело
    expect(nextSessionLoad(ex([s(60, 8)], Number.NaN))).toBeNull();
    expect(nextSessionLoad(ex([s(60, 8)], 0))).toBeNull();
  });

  it('мусор в подходах не мешает', () => {
    const r = nextSessionLoad(ex([s(60, 8), s(60, 8), s(Number.NaN, 8), s(-60, 8), s(60, Number.NaN), s(60, -3)]))!;
    expect(r.kind).toBe('up');
    expect(r.weight).toBe(62.5);
  });

  it('тексты на «ты», без рода, жаргона и восклицаний', () => {
    const whys = [
      nextSessionLoad(ex([s(60, 8), s(60, 8)])),
      nextSessionLoad(ex([s(60, 7), s(60, 7)])),
      nextSessionLoad(ex([s(60, 8, 9), s(60, 8, 9)])),
      nextSessionLoad(ex([s(60, 6), s(60, 6)])),
      nextSessionLoad(ex([s(60, 8, 10), s(60, 8, 10)])),
      nextSessionLoad(ex([s(60, 8), s(60, 8, null, false)])),
      nextSessionLoad(ex([s(2, 6), s(2, 6)], 8, 8, ['dumbbell'])),
    ].map((r) => r!.why);
    for (const w of whys) {
      expect(w).not.toMatch(/!|RPE|RIR|1ПМ|(^|[^а-яё])(вы|сделал|сделала)([^а-яё]|$)/i);
    }
  });
});

// С телефона каждый отмеченный подход без ответа приходит с тяжестью 8 (store/workout.ts): это не
// «заявленный запас 2», а отсутствие ответа. Значения ниже — те, что реально лежат в базе.
describe('nextSessionLoad: подход без ответа считается плановым', () => {
  const planned = (targetRpe: number) => ex([s(60, 8, UNANSWERED_RPE), s(60, 8, UNANSWERED_RPE), s(60, 8, UNANSWERED_RPE)], 8, targetRpe);

  it('план 3×8, запас по плану 3: все повторы есть, ответов нет — прибавка', () => {
    const r = nextSessionLoad(planned(7))!;
    expect(r.kind).toBe('up');
    expect(r.weight).toBe(62.5);
  });

  it('то же при плане с запасом 4 и 2,5', () => {
    expect(nextSessionLoad(planned(6))!.kind).toBe('up');
    expect(nextSessionLoad(planned(7.5))!.kind).toBe('up');
  });

  it('ответ «как надо» на первый подход, остальные без ответа — прибавка', () => {
    expect(nextSessionLoad(ex([s(60, 8, 7), s(60, 8, UNANSWERED_RPE), s(60, 8, UNANSWERED_RPE)], 8, 7))!.kind).toBe('up');
  });

  it('настоящий ответ «тяжело» на первый подход держит вес, но не снижает его', () => {
    for (const plan of [6, 7, 7.5]) {
      const r = nextSessionLoad(ex([s(60, 8, 10), s(60, 8, UNANSWERED_RPE), s(60, 8, UNANSWERED_RPE)], 8, plan))!;
      expect(r.kind).toBe('same');
      expect(r.weight).toBe(60);
    }
  });

  it('«тяжело» на всех подходах — по-прежнему минус 5 %', () => {
    expect(nextSessionLoad(ex([s(60, 8, 10), s(60, 8, 10), s(60, 8, 10)], 8, 7))!.kind).toBe('down');
  });

  it('без ответа повторов мало — прибавки нет', () => {
    expect(nextSessionLoad(ex([s(60, 7, UNANSWERED_RPE), s(60, 7, UNANSWERED_RPE)], 8, 7))!.kind).toBe('same');
  });
});

describe('nextSessionLoad: диапазон повторов', () => {
  it('диапазон 8–12, сделано по 8 — тот же вес и добрать до 12, а не минус 5 %', () => {
    const r = nextSessionLoad({ ...ex([s(60, 8, UNANSWERED_RPE), s(60, 8, UNANSWERED_RPE), s(60, 8, UNANSWERED_RPE)], 12, 7), targetRepsMin: 8 })!;
    expect(r.kind).toBe('same');
    expect(r.reps).toBe(12);
    expect(r.why).toMatch(/до 12/);
  });
});

describe('nextSessionLoad: прибавка не говорит о запасе, о котором не спрашивали ответа', () => {
  it('ни одного ответа (значение 8 с телефона) — слова «запас» нет, числа те же', () => {
    const r = nextSessionLoad(ex([s(60, 8, 8), s(60, 8, 8), s(60, 8, 8)], 8, 7))!;
    expect(r.kind).toBe('up');
    expect(r.weight).toBe(62.5);
    expect(r.why).toBe('Все подходы по плану: можно прибавить 2,5 кг.');
  });

  it('тяжесть не записана вовсе — то же', () => {
    expect(nextSessionLoad(ex([s(60, 8), s(60, 8)], 8, 8))!.why).toBe('Все подходы по плану: можно прибавить 2,5 кг.');
  });

  it('настоящий ответ «Легко» — прежние слова о запасе', () => {
    const r = nextSessionLoad(ex([s(60, 8, 6), s(60, 8, 8), s(60, 8, 8)], 8, 7))!;
    expect(r.kind).toBe('up');
    expect(r.why).toBe('Все подходы по плану и с запасом: можно прибавить 2,5 кг.');
  });
});

describe('nextSessionLoad: тренировку сжимали «Мало времени»', () => {
  it('3 из 4 подходов по плану, четвёртый снят — тот же вес, без прибавки', () => {
    const r = nextSessionLoad({ ...ex([s(60, 8, 8), s(60, 8, 8), s(60, 8, 8)]), cutSets: 1 })!;
    expect(r.kind).toBe('same');
    expect(r.weight).toBe(60);
    expect(r.why).toMatch(/сжимали по времени/);
    expect(r.why).toMatch(/3 из 4/);
    expect(r.why).toMatch(/все 4/);
    expect(r.why).not.toMatch(/!/);
  });

  it('повторов заметно меньше плана — всё равно легче', () => {
    const r = nextSessionLoad({ ...ex([s(60, 5), s(60, 5), s(60, 5)]), cutSets: 1 })!;
    expect(r.kind).toBe('down');
  });

  it('ничего не снимали — прежняя прибавка', () => {
    expect(nextSessionLoad({ ...ex([s(60, 8), s(60, 8), s(60, 8)]), cutSets: 0 })!.kind).toBe('up');
    const r = nextSessionLoad(ex([s(60, 8), s(60, 8), s(60, 8)]))!;
    expect(r.kind).toBe('up');
    expect(r.why).toMatch(/Все подходы по плану/);
  });

  it('мусор вместо числа — как без сжатия', () => {
    for (const cutSets of [Number.NaN, -3, Number.POSITIVE_INFINITY, 0.2]) {
      expect(nextSessionLoad({ ...ex([s(60, 8), s(60, 8)]), cutSets })!.kind).toBe('up');
    }
  });

  it('и сняли, и не доделали — обычное «сделаны не все»', () => {
    const r = nextSessionLoad({ ...ex([s(60, 8), s(60, 8), s(60, 8, null, false)]), cutSets: 1 })!;
    expect(r.kind).toBe('same');
    expect(r.why).toMatch(/Сделаны не все подходы/);
  });
});
