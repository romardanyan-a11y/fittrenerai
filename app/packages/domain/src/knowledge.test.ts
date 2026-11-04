/**
 * Справочные тексты: словарик, шесть новых материалов и справка о добавках.
 * Проверяем то, что обещано в таске: состав, объём 300–700 слов, никаких выдуманных
 * ссылок и медицинских обещаний, клиенту тексты переводятся на «ты» без поломок.
 */
import { describe, it, expect } from 'vitest';
import { ARTICLES, type Article } from '../../shared/src/data/articles.js';
import { GLOSSARY, glossaryTerm } from '../../shared/src/data/glossary.js';
import { SUPPLEMENT_INFO, HABIT_TEMPLATES, HABITS } from '../../shared/src/data/habits.js';
import { toInformal } from './informal.js';

const NEW_IDS = ['working-weight', 'reps-in-reserve', 'plateau', 'deload-why', 'pain-vs-fatigue', 'supplements'];
const GLOSSARY_IDS = [
  'reserve', 'working-set', 'warmup', 'failure', 'superset', 'deload', 'double-progression',
  'one-rep-max', 'set', 'rest', 'tonnage', 'volume', 'plateau', 'tempo', 'progression',
];
const SUPPLEMENT_IDS = ['creatine', 'custom_whey', 'custom_omega3', 'custom_vitd', 'custom_magnesium', 'custom_multivit'];

const textOf = (a: Article) => [a.title, a.lead, ...a.body.flatMap((b) => [b.text ?? '', ...(b.items ?? [])])].join('\n');
const words = (s: string) => s.split(/\s+/).filter((w) => /[A-Za-zА-Яа-яЁё0-9]/.test(w)).length;
const findNew = () => NEW_IDS.map((id) => ARTICLES.find((a) => a.id === id));

describe('словарик', () => {
  it('содержит все пятнадцать терминов с уникальными id и непустым пояснением', () => {
    expect(GLOSSARY.map((g) => g.id).sort()).toEqual([...GLOSSARY_IDS].sort());
    expect(new Set(GLOSSARY.map((g) => g.id)).size).toBe(GLOSSARY.length);
    for (const g of GLOSSARY) {
      expect(g.term.length).toBeGreaterThan(2);
      expect(g.text.length).toBeGreaterThan(60);
      expect(g.text.length).toBeLessThan(520);
    }
  });

  it('находит термин по id и по названию без учёта регистра', () => {
    expect(glossaryTerm('reserve')?.term).toBe('Запас повторов');
    expect(glossaryTerm('запас повторов')?.id).toBe('reserve');
    expect(glossaryTerm('нет такого')).toBeNull();
  });

  it('ссылки на статьи ведут на существующие материалы', () => {
    for (const g of GLOSSARY) if (g.article) expect(ARTICLES.some((a) => a.id === g.article)).toBe(true);
  });
});

describe('новые материалы', () => {
  it('все шесть на месте', () => {
    for (const a of findNew()) expect(a).toBeTruthy();
  });

  it('каждый — от 300 до 700 слов', () => {
    for (const a of findNew()) {
      const n = words(textOf(a!));
      expect(n, a!.id).toBeGreaterThanOrEqual(300);
      expect(n, a!.id).toBeLessThanOrEqual(700);
    }
  });

  it('без ссылок, ссылок на работы и обещаний лечения', () => {
    for (const a of findNew()) {
      const t = textOf(a!);
      expect(t, a!.id).not.toMatch(/https?:|www\.|doi|\.com|\.ru/i);
      // «(Morton, 2018)» и подобные: автор и год в скобках — в новых материалах не нужны
      expect(t, a!.id).not.toMatch(/\([A-Za-zА-Яа-я]+,? (19|20)\d\d\)/);
      expect(t, a!.id).not.toMatch(/вылеч|гарантир|излеч|без побочных/i);
      expect(t, a!.id).not.toMatch(/[!]|\p{Extended_Pictographic}/u);
    }
  });

  it('материал про боль отправляет к врачу, про добавки — советует сверяться с врачом', () => {
    expect(textOf(ARTICLES.find((a) => a.id === 'pain-vs-fatigue')!)).toMatch(/врач/);
    expect(textOf(ARTICLES.find((a) => a.id === 'supplements')!)).toMatch(/врач/);
  });

  it('клиенту переводятся на «ты»: «вы»-форм не остаётся, существительные не ломаются', () => {
    for (const a of findNew()) {
      const informal = toInformal(textOf(a!));
      expect(informal, a!.id).not.toMatch(/(^|[^А-Яа-яЁё])(вы|вас|вам|ваш[а-я]*)([^А-Яа-яЁё]|$)/i);
      // глагольные окончания второго лица появляются только у настоящих глаголов
      expect(informal, a!.id).not.toMatch(/диешь|плишь|натуршь/);
    }
  });
});

describe('справка о добавках', () => {
  it('у каждой из шести есть что это, что известно и как принимать', () => {
    for (const id of SUPPLEMENT_IDS) {
      const s = SUPPLEMENT_INFO[id];
      expect(s, id).toBeTruthy();
      expect(s!.why.length, id).toBeGreaterThan(60);
      expect(s!.known.length, id).toBeGreaterThan(60);
      expect(s!.how.length, id).toBeGreaterThan(40);
      expect(`${s!.why} ${s!.known} ${s!.how}`, id).not.toMatch(/вылеч|гарантир|излеч|обязательно поможет|без побочных/i);
    }
  });

  it('справка есть у каждого готового шаблона-добавки и у креатина', () => {
    const tplIds = HABIT_TEMPLATES.filter((t) => /omega3|vitd|magnesium|whey|multivit/.test(t.id)).map((t) => t.id);
    expect(tplIds).toHaveLength(5);
    for (const id of tplIds) expect(SUPPLEMENT_INFO[id], id).toBeTruthy();
    expect(HABITS.some((h) => h.id === 'creatine')).toBe(true);
    expect(SUPPLEMENT_INFO.creatine).toBeTruthy();
  });

  it('честно говорит, что для силы у большинства добавок нет заметного эффекта', () => {
    for (const id of ['custom_omega3', 'custom_vitd', 'custom_magnesium', 'custom_multivit']) {
      expect(SUPPLEMENT_INFO[id]!.known, id).toMatch(/нет заметного|заметного эффекта нет|заметно не|не доказ|не даёт|не нужн|обычно не/i);
    }
  });
});
