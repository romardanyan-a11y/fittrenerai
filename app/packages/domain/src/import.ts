/**
 * Перенос тренировок из чужих источников — заметок, дневника, Excel и Google Таблиц,
 * выгрузок Strong и Hevy. Просьба владельца: «раньше пользовался дневником, записывал
 * всё туда… или было в эксель таблице, или в другом приложении — надо дать перенести».
 *
 * Здесь — разбор без ИИ: ровные таблицы и известные выгрузки (им модель не нужна
 * вовсе) и простой текст вида «Присед 3х10 60 кг». Свободный текст и фото разбирает
 * модель на сервере; этот разбор — её запасной путь, когда ключа нет или лимит исчерпан.
 * Сопоставление названий с каталогом — тоже здесь, одно на сервер и демо; сам каталог
 * передаёт вызывающий.
 */

import { periodize, percentOf1RM, type TrainingLevel, type WeekPhase } from './strength.js';
import { roundToPlate } from './units.js';

export interface ImportedExercise {
  name: string;
  sets: number;
  repsMin: number | null;
  repsMax: number | null;
  weightKg: number | null;
  /** упражнение на время: секунды вместо повторов */
  seconds: number | null;
  restSeconds: number | null;
  note: string | null;
}
export interface ImportedDay {
  title: string;
  /** неделя источника, если в нём расписано несколько недель */
  week: number | null;
  exercises: ImportedExercise[];
}
export interface ImportedSet {
  weightKg: number | null;
  reps: number | null;
  seconds: number | null;
}
export interface ImportedWorkout {
  /** YYYY-MM-DD или null, если даты в источнике нет */
  date: string | null;
  title: string;
  exercises: Array<{ name: string; sets: ImportedSet[] }>;
}
export interface ImportParsed {
  /** программа — что делать; история — что уже сделано (с датами) */
  kind: 'program' | 'history';
  title: string | null;
  days: ImportedDay[];
  workouts: ImportedWorkout[];
  warnings: string[];
}

/* ------------------------------- названия ------------------------------- */

/** «Жим лёжа (штанга)» → «жим лежа штанга»: регистр, ё, скобки и знаки не мешают сравнению. */
export function normalizeExerciseName(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
}

const STOP = new Set(['на', 'с', 'со', 'в', 'во', 'и', 'для', 'по', 'к', 'от', 'из', 'the', 'a', 'with', 'on', 'of', 'to', 'and']);

/**
 * Основа слова — грубо: первые 5 букв (у коротких — без падежного окончания) и без
 * хвостовых гласных. «Приседания» и «присед» → «прис», «блока» и «блоке» → «блок»,
 * «мостик» и «мост» → «мост», «ноги» и «ногой» → «ног», «узким» и «узкий» → «узк».
 */
function stem(t: string): string {
  // «на наклонной» (скамья под углом) и «в наклоне» (корпус наклонён) — разные упражнения
  if (t.startsWith('наклонн')) return 'инкл';
  let s = t.length > 5 ? t.slice(0, 5) : t.replace(/(ами|ями|ой|ей|ом|ем|ым|им|ый|ий|ую|юю|ая|яя|ое|ее|ые|ие|ых|их|ам|ям|ах|ях)$/, (m, _e, i: number) => (i >= 3 ? '' : m));
  while (s.length > 3 && /[аеиоуыэюяйь]$/.test(s)) s = s.slice(0, -1);
  return s;
}
/** Само собой разумеется и только мешает сравнению: «жим на наклонной скамье» = «жим на наклонной». */
const NOISE = new Set(['скамье'].map(stem));
/** Основы слов названия; служебные слова — мимо. */
function stems(s: string): string[] {
  return normalizeExerciseName(s).split(' ').filter((t) => t && !STOP.has(t)).map(stem).filter((t) => !NOISE.has(t));
}

/**
 * Похожесть названий 0…1 — коэффициент Дайса по основам слов: «жим гантелей лёжа»
 * и «жим лежа с гантелями» — 1, «присед» и «приседания со штангой» — 0,67.
 */
export function nameSimilarity(a: string, b: string): number {
  return stemSimilarity(stemSet(a), stemSet(b));
}

/** Основы слов названия — посчитать один раз для каталога и сравнивать много раз. */
export function stemSet(s: string): Set<string> {
  return new Set(stems(s));
}
export function stemSimilarity(A: ReadonlySet<string>, B: ReadonlySet<string>): number {
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const t of A) if (B.has(t)) common += 1;
  return (2 * common) / (A.size + B.size);
}

/* ------------------------- сопоставление с каталогом ------------------------- */

/** Инвентарь каталога — как его пишут в названии: «со штангой», «на блоке». */
const EQUIPMENT_WORD: Record<string, string> = {
  barbell: 'штангой', dumbbells: 'гантелями', kettlebell: 'гирей', cable: 'блоке', machine: 'тренажёре',
  smith_machine: 'смите', resistance_band: 'резинкой', pull_up_bar: 'турнике',
};
/**
 * Инвентарь в названии из каталога, которого нет в записи, — скорее другое упражнение:
 * «Сгибание ног лёжа» в зале — тренажёр, а не «…с гантелью»; «Мёртвая тяга» — не «…с резинкой».
 * Тренажёр и блок не штрафуем: их в дневниках обычно не пишут.
 */
const UNSAID_EQUIPMENT = new Set(['штангой', 'гантелями', 'гирей', 'резинкой', 'смите', 'фитболе', 'петлях', 'trx', 'медболом'].map(stem));
/** Слова, которые делают из упражнения другое: «на наклонной», «узким», «обратные». */
const MODIFIERS = new Set(['наклонной', 'узким', 'широким', 'обратным', 'сумо', 'одной'].map(stem));
/** Положение — если записано, должно совпасть; не записано — не важно («сведение ног» и так сидя). */
const POSTURE = new Set(['сидя', 'стоя'].map(stem));

export interface CatalogEntry {
  id: string;
  nameRu: string;
  mediaId: string | null;
  /** названия: русское, английское */
  names: string[];
  /** синонимы и зальный сленг; из одного слова («сведение», «махи») — только точным совпадением */
  aliases?: string[];
  equipment?: readonly string[];
  /** выше — предпочтительнее при равной похожести: ядро каталога, есть картинка техники */
  rank?: number;
}
export type CatalogIndexed<T extends CatalogEntry> = T & {
  normNames: string[];
  /** основы имён — и с инвентарём: «Присед» со штангой ≈ «присед со штангой» */
  variants: Array<Set<string>>;
};
export interface CatalogMatch {
  exerciseId: string | null;
  name: string | null;
  mediaId: string | null;
  /** 1 — точно; ниже 0,8 — поставили, но просим проверить */
  confidence: number;
  suggestions: Array<{ exerciseId: string; name: string; mediaId: string | null }>;
}

/** Каталог → индекс для сопоставления (один раз, сравнений потом много). */
export function indexCatalog<T extends CatalogEntry>(list: T[]): Array<CatalogIndexed<T>> {
  return list.map((e) => {
    const own = e.names.map(normalizeExerciseName).filter(Boolean);
    const aliases = (e.aliases ?? []).map(normalizeExerciseName).filter(Boolean);
    const normNames = [...new Set([...own, ...aliases])];
    // «сведение» у кроссовера похоже на любое «сведение …» — для похожести только многословные синонимы
    const plain = [...new Set([...own, ...aliases.filter((a) => a.includes(' '))])].map(stemSet);
    const extra = (e.equipment ?? []).map((q) => EQUIPMENT_WORD[q]).filter((w): w is string => !!w).map(stem);
    const variants = [...plain, ...plain.flatMap((s) => extra.filter((x) => !s.has(x)).map((x) => new Set([...s, x])))];
    return { ...e, normNames, variants };
  });
}

/**
 * Похожесть записи на упражнение: лучшее из его имён, минус расхождения, которые меняют
 * упражнение: у него инвентарь или уточнение, которых нет в записи («…с резинкой»,
 * «обратная…»), или в записи то, чего нет у него («гантелями», «на наклонной»).
 */
function catalogScore(q: ReadonlySet<string>, variants: Array<Set<string>>): number {
  let best = 0;
  for (const v of variants) {
    let s = stemSimilarity(q, v);
    for (const t of v) if ((UNSAID_EQUIPMENT.has(t) || MODIFIERS.has(t)) && !q.has(t)) s -= 0.1;
    for (const t of q) if ((UNSAID_EQUIPMENT.has(t) || MODIFIERS.has(t) || POSTURE.has(t)) && !v.has(t)) s -= 0.1;
    if (s > best) best = s;
  }
  return best;
}

/** Зальный сленг → [нормализованное название, id упражнения] для matchCatalog. */
export function slangList(map: Record<string, string>): Array<readonly [string, string]> {
  return Object.entries(map).map(([k, id]) => [normalizeExerciseName(k), id] as const);
}

/**
 * Название из источника → упражнение каталога. По порядку: точное имя или синоним;
 * зальный сленг («горизонталка»); почти то же название; сленг из нескольких слов внутри
 * названия («жим лежа узким хватом»); похоже, но не уверены — ставим с «проверьте»;
 * совсем не похоже — выбор за человеком (с подсказками).
 */
export function matchCatalog<T extends CatalogEntry>(raw: string, rows: Array<CatalogIndexed<T>>, slang: ReadonlyArray<readonly [string, string]>): CatalogMatch {
  const norm = normalizeExerciseName(raw);
  if (!norm) return { exerciseId: null, name: null, mediaId: null, confidence: 0, suggestions: [] };
  const byId = new Map(rows.map((r) => [r.id, r]));
  const q = stemSet(norm);
  const scored = rows
    .map((r) => ({ r, s: catalogScore(q, r.variants) + (r.rank ?? 0) * 0.01 }))
    .filter((x) => x.s >= 0.3)
    .sort((a, b) => b.s - a.s);
  const top = scored.slice(0, 4).map((x) => x.r);
  const sugg = (r: CatalogIndexed<T>) => ({ exerciseId: r.id, name: r.nameRu, mediaId: r.mediaId });
  const pack = (r: CatalogIndexed<T>, confidence: number): CatalogMatch => ({
    exerciseId: r.id, name: r.nameRu, mediaId: r.mediaId, confidence: Math.round(Math.min(1, confidence) * 100) / 100,
    suggestions: top.filter((x) => x.id !== r.id).slice(0, 3).map(sugg),
  });

  const exact = rows.filter((r) => r.normNames.includes(norm)).sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0))[0];
  if (exact) return pack(exact, 1);
  const sl = slang.find(([k, id]) => k === norm && byId.has(id));
  if (sl) return pack(byId.get(sl[1])!, 0.95);
  const best = scored[0];
  if (best && best.s >= 0.8) return pack(best.r, best.s);
  // одно слово сленга внутри названия не берём: «сведение» в «сведение ног» — не кроссовер на грудь
  const padded = ` ${norm} `;
  const inside = slang
    .filter(([k, id]) => k.includes(' ') && padded.includes(` ${k} `) && byId.has(id))
    .sort((a, b) => b[0].length - a[0].length)[0];
  if (inside) return pack(byId.get(inside[1])!, 0.75);
  if (best && best.s >= 0.6) return pack(best.r, best.s);
  return { exerciseId: null, name: null, mediaId: null, confidence: 0, suggestions: top.slice(0, 3).map(sugg) };
}

/* ---------------------------- схема подходов ---------------------------- */

const WORD_NUM: Record<string, number> = { один: 1, одна: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10 };
const n = (s: string | undefined): number | null => {
  if (!s) return null;
  const v = Number(s.replace(',', '.'));
  return Number.isFinite(v) ? v : WORD_NUM[s.toLowerCase()] ?? null;
};
const X = '(?:х|x|×|\\*)';
const NUM = '(\\d+(?:[.,]\\d+)?)';

export interface SchemeParse {
  sets: number | null;
  repsMin: number | null;
  repsMax: number | null;
  weightKg: number | null;
  seconds: number | null;
  /** подходы по отдельности («60×10, 70×8») — для истории */
  perSet: ImportedSet[] | null;
  /** что осталось от строки без чисел — название упражнения */
  rest: string;
}

/**
 * Схема подходов из строки, как её пишут в заметках:
 * «3х10», «3x8-12», «4 по 8», «4 подхода по 10», «3х10 60 кг», «100х8х3» (вес × повторы × подходы),
 * «10-10-8» (повторы по подходам), «60×10, 70×8, 80×6» (вес × повторы по подходам), «3×30 сек».
 */
export function parseScheme(line: string): SchemeParse {
  let s = ` ${line.replace(/[–—]/g, '-').replace(/\s+/g, ' ')} `;
  const out: SchemeParse = { sets: null, repsMin: null, repsMax: null, weightKg: null, seconds: null, perSet: null, rest: '' };
  const cut = (re: RegExp) => { s = s.replace(re, ' '); };

  // вес отдельно: «60 кг», «60kg», «@60», «вес 60». Граница — юникодная: \\b после
  // русских букв в JS не срабатывает
  const END = '(?![\\p{L}\\d])';
  const kg = s.match(new RegExp(`(?:@\\s*|вес\\s*)?${NUM}\\s*(?:кг|kg)${END}`, 'iu')) ?? s.match(new RegExp(`@\\s*${NUM}`, 'iu')) ?? s.match(new RegExp(`вес\\s*${NUM}`, 'iu'));
  if (kg) { out.weightKg = n(kg[1]); cut(new RegExp(kg[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))); }
  // время: «30 сек», «45с», «1 мин», «60 sec»
  // «3х45 сек» — подходы × секунды (планка); иначе время отдельно
  const setsTime = s.match(new RegExp(`(\\d+)\\s*${X}\\s*${NUM}\\s*(сек|с|sec|s|мин|min)\\p{L}*${END}`, 'iu'));
  if (setsTime) {
    out.sets = n(setsTime[1]);
    const v = n(setsTime[2]) ?? 0;
    out.seconds = /мин|min/i.test(setsTime[3]!) ? Math.round(v * 60) : Math.round(v);
    cut(new RegExp(setsTime[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  const tm = setsTime ? null : s.match(new RegExp(`${NUM}\\s*(сек|с|sec|s|мин|min)\\p{L}*${END}`, 'iu'));
  if (tm) {
    const v = n(tm[1]) ?? 0;
    out.seconds = /мин|min/i.test(tm[2]!) ? Math.round(v * 60) : Math.round(v);
    cut(new RegExp(tm[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  // подходы по отдельности: «60×10, 70×8, 80×6» (вес > 20 — значит, вес)
  const pairs = [...s.matchAll(new RegExp(`${NUM}\\s*${X}\\s*(\\d+)(?!\\s*${X})`, 'gi'))];
  if (pairs.length >= 2 && pairs.every((p) => (n(p[1]) ?? 0) > 20)) {
    out.perSet = pairs.map((p) => ({ weightKg: n(p[1]), reps: n(p[2]), seconds: null }));
    out.sets = pairs.length;
    const reps = out.perSet.map((p) => p.reps ?? 0);
    out.repsMin = Math.min(...reps);
    out.repsMax = Math.max(...reps);
    out.weightKg = Math.max(...out.perSet.map((p) => p.weightKg ?? 0));
    for (const p of pairs) cut(new RegExp(p[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  if (out.sets == null) {
    // три числа: «100х8х3» — вес × повторы × подходы; «3х8х100» — то же, если первое маленькое
    const tri = s.match(new RegExp(`${NUM}\\s*${X}\\s*${NUM}\\s*${X}\\s*${NUM}`, 'i'));
    if (tri) {
      const [a, b, c] = [n(tri[1])!, n(tri[2])!, n(tri[3])!];
      const w = Math.max(a, b, c);
      if (a === w) { out.weightKg ??= a; out.repsMin = out.repsMax = b; out.sets = c; }
      else if (c === w) { out.sets = a; out.repsMin = out.repsMax = b; out.weightKg ??= c; }
      else { out.sets = a; out.repsMin = out.repsMax = c; out.weightKg ??= b; }
      cut(new RegExp(tri[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
  }
  if (out.sets == null) {
    // «3х10», «3x8-12», «4 по 8», «4 подхода по 10»
    const sr = s.match(new RegExp(`(\\d+)\\s*(?:${X}|подход\\p{L}*\\s*по|по)\\s*(\\d+)(?:\\s*-\\s*(\\d+))?(?!\\s*(?:кг|kg)|\\d)`, 'iu'));
    if (sr) {
      const a = n(sr[1])!;
      const b = n(sr[2])!;
      const c = n(sr[3]);
      if (a > 12 && !c) {
        // «60х10» — вес × повторы одного подхода
        out.weightKg ??= a; out.repsMin = out.repsMax = b; out.sets = 1;
      } else {
        out.sets = a; out.repsMin = b; out.repsMax = c ?? b;
      }
      cut(new RegExp(sr[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
  }
  if (out.sets == null) {
    // «10-10-8-8», «12/10/8» — повторы по подходам
    const seq = s.match(/(?:^|\s)(\d{1,2}(?:\s*[-/]\s*\d{1,2}){1,7})(?=\s|$)/);
    if (seq) {
      const reps = seq[1]!.split(/[-/]/).map((x) => Number(x.trim()));
      out.sets = reps.length; out.repsMin = Math.min(...reps); out.repsMax = Math.max(...reps);
      cut(new RegExp(seq[1]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
  }
  if (out.sets == null) {
    const setsOnly = s.match(/(\d+|один|два|три|четыре|пять|шесть)\s*подход/i);
    if (setsOnly) { out.sets = n(setsOnly[1]); cut(/(\d+|один|два|три|четыре|пять|шесть)\s*подход\p{L}*/iu); }
    const repsOnly = s.match(/(\d+)\s*(?:раз|повтор\p{L}*|reps?)(?![\p{L}\d])/iu);
    if (repsOnly) { out.repsMin = out.repsMax = n(repsOnly[1]); cut(/(\d+)\s*(?:раз|повтор\p{L}*|reps?)(?![\p{L}\d])/iu); }
  }
  // «Жим лёжа 3х8 40», «Тяга 3х12 по 35», «Подтягивания 3х8 +10» — в дневниках вес часто без «кг»:
  // единственное отдельное число рядом со схемой — вес (не «под 45°»)
  if (out.weightKg == null && out.sets != null && out.repsMin != null && out.seconds == null) {
    // без «взгляда назад» (lookbehind): на iOS до 16.4 он ломает разбор всего бандла — белый
    // экран. Символ перед числом ловим группой 1, само «по 35» — группа 2, число — группа 3
    const bare = [...s.matchAll(/(^|[^\p{L}\d.,])((?:по\s+)?(\d+(?:[.,]\d+)?))(?![\p{L}\d.,°%])(?!\s*(?:°|град))/gu)];
    const w = bare.length === 1 ? n(bare[0]![3]) : null;
    if (w != null && w > 0 && w <= 400) { out.weightKg = w; cut(new RegExp(bare[0]![2]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))); }
  }
  if (out.seconds != null && out.sets != null && out.repsMin != null && out.repsMin === out.seconds) { out.repsMin = out.repsMax = null; }
  out.rest = s.replace(/(^|[^\p{L}])(подход\p{L}*|повтор\p{L}*|раз|по|reps?|sets?|кг|kg|сек|мин)(?![\p{L}])/giu, '$1 ').replace(/[\d.,:;()@+]+/g, ' ').replace(/\s+-\s+|^\s*[-–•*]+\s*|\s+/g, ' ').trim();
  return out;
}

/* ------------------------------ текст ------------------------------ */

const WEEKDAY = /^(понедельник|вторник|среда|четверг|пятница|суббота|воскресенье|пн|вт|ср|чт|пт|сб|вс|mon|tue|wed|thu|fri|sat|sun)\b/i;
const DAY_HEAD = /^(день|day|тренировка|workout|треня|занятие)\s*(\S{0,3})/i;
const WEEK_HEAD = /^(неделя|week)\s*(\d+)/i;
const MONTHS: Record<string, number> = {
  январ: 1, феврал: 2, март: 3, апрел: 4, ма: 5, июн: 6, июл: 7, август: 8, сентябр: 9, октябр: 10, ноябр: 11, декабр: 12,
  // выгрузка Hevy пишет «1 Sep 2026, 18:00»
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** Дата в строке: «01.09.2026», «1.09», «2026-09-01», «1 сентября». Без года — текущий (или прошлый, если дата в будущем). */
export function parseDate(line: string, today = new Date()): string | null {
  const pad = (x: number) => String(x).padStart(2, '0');
  const fix = (y: number, m: number, d: number) => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    return `${y}-${pad(m)}-${pad(d)}`;
  };
  const iso = line.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})/);
  if (iso) return fix(+iso[1]!, +iso[2]!, +iso[3]!);
  const dm = line.match(/\b(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?\b/);
  if (dm && !/[хx×*]/i.test(line.slice(Math.max(0, (dm.index ?? 0) - 2), (dm.index ?? 0) + dm[0].length + 2))) {
    const d = +dm[1]!; const m = +dm[2]!;
    let y = dm[3] ? +dm[3] : today.getFullYear();
    if (y < 100) y += 2000;
    if (!dm[3] && new Date(y, m - 1, d) > today) y -= 1;
    return fix(y, m, d);
  }
  const word = line.toLowerCase().match(/\b(\d{1,2})\s+(январ|феврал|март|апрел|ма|июн|июл|август|сентябр|октябр|ноябр|декабр|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\p{L}*,?(?:\s+(\d{4}))?/u);
  if (word) {
    const d = +word[1]!; const m = MONTHS[word[2]!]!;
    let y = word[3] ? +word[3] : today.getFullYear();
    if (!word[3] && new Date(y, m - 1, d) > today) y -= 1;
    return fix(y, m, d);
  }
  return null;
}

/** Строка — упражнение? Есть буквы и схема подходов, или это строка под заголовком дня. */
function isExerciseLine(scheme: SchemeParse, raw: string): boolean {
  return /\p{L}{3,}/u.test(scheme.rest) && (scheme.sets != null || scheme.repsMin != null || scheme.weightKg != null || scheme.seconds != null || /^\s*[-–•*\d]+[.)]?\s+\p{L}/u.test(raw));
}

/**
 * Свободный текст → дни программы или тренировки по датам. Заголовки дней — «День 1»,
 * «Тренировка А», «Понедельник», «Ноги:»; даты — «01.09», «1 сентября»; недели — «Неделя 2».
 * Если дат больше одной — это история (дневник), иначе программа.
 */
export function parseImportText(text: string, today = new Date()): ImportParsed {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim());
  const warnings: string[] = [];
  const days: ImportedDay[] = [];
  const workouts: ImportedWorkout[] = [];
  let week: number | null = null;
  let curDay: ImportedDay | null = null;
  let curWorkout: ImportedWorkout | null = null;
  let dated = 0;
  let title: string | null = null;
  const unparsed: string[] = [];

  const startDay = (t: string) => {
    curDay = { title: t.replace(/[:：]\s*$/, '').trim() || `День ${days.length + 1}`, week, exercises: [] };
    days.push(curDay);
  };
  for (const raw of lines) {
    if (!raw) continue;
    const line = raw.replace(/^[#>*•\-–\s]+(?=\S)/, (m) => (/^\s*[-–•*]\s*$/.test(m) || m.includes('#') ? '' : m));
    const wk = line.match(WEEK_HEAD);
    if (wk && line.length <= 30) { week = Number(wk[2]); continue; }
    const date = parseDate(line, today);
    const scheme = parseScheme(line);
    const exercise = isExerciseLine(scheme, raw);
    // дата в начале строки — новая тренировка дневника
    if (date && (!exercise || /^\s*\d{1,2}[./]\d{1,2}|^\s*20\d{2}-|^\s*\d{1,2}\s+\p{L}+/u.test(line))) {
      dated += 1;
      const rest = line.replace(/\b\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?\b|\b20\d{2}-\d{1,2}-\d{1,2}\b|\b\d{1,2}\s+\p{L}+(\s+\d{4})?/u, '').replace(/^[\s,.:—–-]+/, '').trim();
      curWorkout = { date, title: rest || 'Тренировка', exercises: [] };
      workouts.push(curWorkout);
      startDay(rest || `Тренировка ${date.slice(8, 10)}.${date.slice(5, 7)}`);
      continue;
    }
    const isHead = !exercise && line.length <= 48 && (DAY_HEAD.test(line) || WEEKDAY.test(line) || /[:：]\s*$/.test(line) || /^[A-ZА-Я]\)?$/.test(line));
    if (isHead) { startDay(line); continue; }
    if (!exercise) {
      if (!title && !days.length && line.length <= 60) title = line;
      else unparsed.push(line);
      continue;
    }
    if (!curDay) startDay(`День ${days.length + 1}`);
    const name = scheme.rest.replace(/^[\d.)\s]+/, '').trim();
    const ex: ImportedExercise = {
      name,
      sets: Math.max(1, Math.min(12, Math.round(scheme.sets ?? scheme.perSet?.length ?? 3))),
      repsMin: scheme.repsMin != null ? Math.round(scheme.repsMin) : null,
      repsMax: scheme.repsMax != null ? Math.round(scheme.repsMax) : null,
      weightKg: scheme.weightKg,
      seconds: scheme.seconds,
      restSeconds: null,
      note: null,
    };
    curDay!.exercises.push(ex);
    if (curWorkout) {
      const sets: ImportedSet[] = scheme.perSet ?? Array.from({ length: ex.sets }, () => ({ weightKg: ex.weightKg, reps: ex.repsMax, seconds: ex.seconds }));
      (curWorkout as ImportedWorkout).exercises.push({ name, sets });
    }
  }
  if (unparsed.length) warnings.push(`Не разобрано строк: ${unparsed.length} (например, «${unparsed[0]!.slice(0, 40)}»)`);
  const kind = dated >= 2 ? 'history' : 'program';
  return {
    kind,
    title,
    days: days.filter((d) => d.exercises.length),
    workouts: kind === 'history' ? workouts.filter((w) => w.exercises.length) : [],
    warnings,
  };
}

/* ------------------------------ таблицы ------------------------------ */

/** CSV/TSV → строки ячеек: разделитель угадываем (таб, «;», «,»), кавычки — по RFC 4180. */
export function parseDelimited(text: string): string[][] {
  const first = text.split('\n').slice(0, 5).join('\n');
  const delim = (first.match(/\t/g)?.length ?? 0) >= 2 ? '\t' : (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim()); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some((c) => c));
}

const COLS: Record<string, RegExp> = {
  name: /^(упражнени\p{L}*|exercise( name)?|exercise_title|название|movement)$/iu,
  day: /^(день|day|тренировка|workout( name)?|title|занятие)$/iu,
  date: /^(дата|date|start_time|start time|когда)$/iu,
  sets: /^(подход\p{L}*|sets?|кол-во подходов)$/iu,
  reps: /^(повтор\p{L}*|reps?|раз)$/iu,
  weight: /^(вес|weight|weight_kg|кг|kg|вес,? кг|weight \(kg\)|weight_lbs|lbs?|weight \(lbs?\)|фунт\p{L}*)$/iu,
  // Strong пишет единицы отдельной колонкой: «Weight Unit» = kg / lbs
  unit: /^(weight unit|weight_unit|единиц\p{L}* веса)$/iu,
  setOrder: /^(set order|set_index|№ подхода|подход №|set)$/iu,
  seconds: /^(секунд\p{L}*|seconds|duration_seconds|время|time)$/iu,
  rest: /^(отдых|rest)$/iu,
  note: /^(заметк\p{L}*|notes?|exercise_notes|комментари\p{L}*)$/iu,
  week: /^(неделя|week)$/iu,
};

/** Похоже ли это на таблицу: в первых строках есть разделители и заголовок «упражнение». */
export function looksLikeTable(text: string): boolean {
  const rows = parseDelimited(text.split('\n').slice(0, 6).join('\n'));
  return rows.length >= 2 && rows[0]!.length >= 2 && rows[0]!.some((c) => COLS.name!.test(c.trim()));
}

/**
 * Таблица → программа или история. Понимает свои таблицы тренеров («День | Упражнение |
 * Подходы | Повторы | Вес») и выгрузки Strong и Hevy (подход строкой, с датой).
 */
export function parseImportTable(text: string, today = new Date()): ImportParsed {
  const rows = parseDelimited(text);
  const head = rows[0] ?? [];
  const col = (key: string) => head.findIndex((h) => COLS[key]!.test(h.trim()));
  const c = { name: col('name'), day: col('day'), date: col('date'), sets: col('sets'), reps: col('reps'), weight: col('weight'), unit: col('unit'), setOrder: col('setOrder'), seconds: col('seconds'), rest: col('rest'), note: col('note'), week: col('week') };
  if (c.name < 0) return parseImportText(text, today);
  const num = (v: string | undefined) => {
    const x = Number((v ?? '').replace(',', '.').replace(/[^\d.]/g, ''));
    return v && Number.isFinite(x) && x > 0 ? x : null;
  };
  // вес в фунтах (Hevy: weight_lbs; Strong: колонка единиц) → кг с точностью 0,5
  const lbsColumn = c.weight >= 0 && /lb|фунт/i.test(head[c.weight] ?? '');
  const kg = (r: string[]) => {
    const w = num(c.weight >= 0 ? r[c.weight] : undefined);
    const lbs = lbsColumn || (c.unit >= 0 && /lb|фунт/i.test(r[c.unit] ?? ''));
    return w != null && lbs ? Math.round(w * 0.4536 * 2) / 2 : w;
  };
  const body = rows.slice(1);
  const warnings: string[] = [];

  // подход строкой и дата — это выгрузка дневника (Strong, Hevy) → история
  if (c.date >= 0 && (c.setOrder >= 0 || c.sets < 0)) {
    const byWorkout = new Map<string, ImportedWorkout>();
    for (const r of body) {
      const name = r[c.name]?.trim();
      if (!name) continue;
      const date = parseDate(r[c.date] ?? '', today);
      const title = (c.day >= 0 ? r[c.day] : '')?.trim() || 'Тренировка';
      const key = `${date ?? '?'}|${title}`;
      let w = byWorkout.get(key);
      if (!w) { w = { date, title, exercises: [] }; byWorkout.set(key, w); }
      let ex = w.exercises.find((e) => e.name === name);
      if (!ex) { ex = { name, sets: [] }; w.exercises.push(ex); }
      ex.sets.push({ weightKg: kg(r), reps: num(r[c.reps]), seconds: num(r[c.seconds]) });
    }
    const workouts = [...byWorkout.values()].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
    if (workouts.some((w) => !w.date)) warnings.push('У части тренировок не нашлась дата — они встанут на сегодня.');
    return { kind: 'history', title: null, days: [], workouts, warnings };
  }

  // программа: строка — упражнение; день — колонкой, пустой строкой или строкой-заголовком
  const days: ImportedDay[] = [];
  let cur: ImportedDay | null = null;
  for (const r of body) {
    const name = r[c.name]?.trim() ?? '';
    const dayCell = c.day >= 0 ? r[c.day]?.trim() ?? '' : '';
    const week = c.week >= 0 ? num(r[c.week]) : null;
    const onlyFirst = r.filter((x) => x.trim()).length === 1 && r[0]?.trim();
    if (!name && onlyFirst) { cur = { title: r[0]!.trim(), week, exercises: [] }; days.push(cur); continue; }
    if (!name) continue;
    if (dayCell && (!cur || cur.title !== dayCell || cur.week !== week)) { cur = days.find((d) => d.title === dayCell && d.week === week) ?? null; if (!cur) { cur = { title: dayCell, week, exercises: [] }; days.push(cur); } }
    if (!cur) { cur = { title: 'День 1', week, exercises: [] }; days.push(cur); }
    const repsCell = c.reps >= 0 ? r[c.reps] ?? '' : '';
    const range = repsCell.replace(/[–—]/g, '-').match(/(\d+)\s*-\s*(\d+)/);
    const reps = num(repsCell);
    cur.exercises.push({
      name,
      sets: Math.max(1, Math.min(12, Math.round(num(c.sets >= 0 ? r[c.sets] : undefined) ?? 3))),
      repsMin: range ? +range[1]! : reps,
      repsMax: range ? +range[2]! : reps,
      weightKg: kg(r),
      seconds: num(c.seconds >= 0 ? r[c.seconds] : undefined),
      restSeconds: num(c.rest >= 0 ? r[c.rest] : undefined),
      note: c.note >= 0 ? r[c.note]?.trim() || null : null,
    });
  }
  return { kind: 'program', title: null, days: days.filter((d) => d.exercises.length), workouts: [], warnings };
}

/** Текст или таблица — сами решаем, чем разбирать. */
export function parseImport(text: string, today = new Date()): ImportParsed {
  return looksLikeTable(text) ? parseImportTable(text, today) : parseImportText(text, today);
}

/* --------------------------- сборка своей программы --------------------------- */


/** Упражнение своей программы после сопоставления с каталогом. */
export interface ImportProgramExercise {
  exerciseId: string;
  name: string;
  mediaId: string | null;
  role: 'main' | 'secondary' | 'accessory' | 'core';
  sets: number;
  repsMin: number | null;
  repsMax: number | null;
  weightKg: number | null;
  seconds: number | null;
  restSeconds: number | null;
  note: string | null;
}
export interface ImportProgramDay {
  title: string;
  focus: string[];
  week: number | null;
  exercises: ImportProgramExercise[];
}
export interface BuiltWeek {
  week: number;
  label: string;
  phase: WeekPhase;
  block: number;
  days: Array<{
    title: string;
    focus: string[];
    exercises: Array<{
      exerciseId: string; name: string; mediaId: string | null; scheme: 'strength' | 'hyper' | 'endurance' | 'core';
      sets: number; reps: number; repsMin?: number; repsMax?: number; weightKg: number | null; restSeconds: number;
      targetRpe: number | null; role: ImportProgramExercise['role']; note?: string;
    }>;
  }>;
}

const DEFAULT_REST: Record<ImportProgramExercise['role'], number> = { main: 150, secondary: 120, accessory: 75, core: 60 };

/**
 * Своя программа из источника → недели.
 *  - «как в источнике»: недели источника как есть (одна неделя — повторяется), без фаз;
 *  - «с прогрессией»: упражнения и схема — ваши, а нагрузка идёт нашей волной: вес из
 *    источника — это рабочая неделя (запас ~2 повтора); вход чуть легче, интенсив тяжелее,
 *    разгрузка — меньше подходов и легче, и неделя за неделей — рост силы.
 *    Так прогрессия работает и для тренажёров, у которых нет связи с 1ПМ базовых.
 */
export function buildImportedProgram(days: ImportProgramDay[], opts: { weeks: number; mode: 'as_is' | 'progressive'; level?: TrainingLevel }): BuiltWeek[] {
  const level = opts.level ?? 'intermediate';
  const weeksInSource = [...new Set(days.map((d) => d.week ?? 1))].sort((a, b) => a - b);
  const byWeek = (w: number) => days.filter((d) => (d.week ?? 1) === w);
  const template = byWeek(weeksInSource[0] ?? 1);
  const total = Math.max(1, Math.min(16, Math.round(opts.weeks)));
  const exOut = (e: ImportProgramExercise, weightKg: number | null, sets: number, rpe: number | null) => {
    const timed = e.seconds != null && e.seconds > 0;
    const reps = timed ? e.seconds! : e.repsMax ?? e.repsMin ?? 10;
    const range = !timed && e.repsMin != null && e.repsMax != null && e.repsMin !== e.repsMax ? { repsMin: e.repsMin, repsMax: e.repsMax } : {};
    return {
      exerciseId: e.exerciseId, name: e.name, mediaId: e.mediaId,
      scheme: (e.role === 'core' || timed ? 'core' : reps <= 6 ? 'strength' : 'hyper') as 'strength' | 'hyper' | 'core',
      sets, reps, ...range, weightKg, restSeconds: e.restSeconds ?? DEFAULT_REST[e.role], targetRpe: rpe, role: e.role,
      ...(e.note ? { note: e.note } : {}),
    };
  };

  if (opts.mode === 'as_is') {
    return Array.from({ length: total }, (_, i) => {
      // неделя источника по кругу: 4 недели источника на 8 недель программы — дважды
      const src = weeksInSource.length > 1 ? byWeek(weeksInSource[i % weeksInSource.length]!) : template;
      return {
        week: i + 1, label: `Неделя ${i + 1}`, phase: 'build' as WeekPhase, block: 0,
        days: src.map((d) => ({ title: d.title, focus: d.focus, exercises: d.exercises.map((e) => exOut(e, e.weightKg, e.sets, null)) })),
      };
    });
  }

  const specs = periodize(total, level);
  return specs.map((spec) => {
    const deload = spec.phase === 'deload';
    return {
      week: spec.week, label: spec.label, phase: spec.phase, block: spec.block,
      days: template.map((d) => ({
        title: d.title,
        focus: d.focus,
        exercises: d.exercises.map((e) => {
          const reps = e.repsMax ?? e.repsMin ?? 10;
          const rpe = e.role === 'core' ? null : spec.rpe;
          // вес источника — рабочий подход с запасом ~2 повтора (RPE 8)
          const k = e.weightKg != null && rpe != null ? (percentOf1RM(reps, rpe) / percentOf1RM(reps, 8)) * spec.growth : 1;
          // шаг — как у веса в источнике: 50 кг → блины по 2,5; гантели 12 или 22 кг → по 1 (не 12,5)
          const src = e.weightKg ?? 0;
          const step = src < 12 || src % 2.5 !== 0 ? 1 : 2.5;
          const w = e.weightKg != null ? Math.max(step, roundToPlate(e.weightKg * k, step)) : null;
          const sets = deload ? Math.max(1, Math.round(e.sets * 0.6)) : e.sets;
          return exOut(e, w, sets, rpe);
        }),
      })),
    };
  });
}

/* ------------------------- дневник → программа ------------------------- */

/** «Тренировка», «День 3», «Workout» — название ни о чём не говорит, сравниваем по упражнениям. */
const GENERIC_TITLE = /^(тренировка|треня|занятие|workout|день|day)?\s*\d*$/i;

/**
 * Дневник → программа: последний круг тренировок становится днями программы.
 * Просьба владельца: «раньше пользовался дневником, записывал всё туда — надо дать
 * перенести программу оттуда сюда». Идём от последней тренировки назад, пока день
 * не повторится («Ноги» уже был — круг замкнулся; не больше 6 дней); безымянные
 * сравниваем по набору упражнений. Подходы — рабочие (разминку легче 85 % от лучшего веса не считаем),
 * вес — лучший, повторы — от и до; как было в дневнике — в пометке.
 */
export function historyToProgram(p: ImportParsed): ImportParsed {
  const workouts = p.workouts
    .map((w, i) => ({ w, i }))
    .sort((a, b) => (a.w.date && b.w.date ? a.w.date.localeCompare(b.w.date) : 0) || a.i - b.i)
    .map((x) => x.w)
    .filter((w) => w.exercises.length);
  const named = (w: ImportedWorkout) => !GENERIC_TITLE.test(w.title.trim());
  const sig = (w: ImportedWorkout) => (named(w) ? `t:${normalizeExerciseName(w.title)}` : `e:${w.exercises.map((e) => normalizeExerciseName(e.name)).sort().join('|')}`);
  const cycle: ImportedWorkout[] = [];
  const seen = new Set<string>();
  for (let i = workouts.length - 1; i >= 0 && cycle.length < 6; i--) {
    const s = sig(workouts[i]!);
    if (seen.has(s)) break;
    seen.add(s);
    cycle.unshift(workouts[i]!);
  }
  const fmt = (x: number) => String(x).replace('.', ',');
  const days: ImportedDay[] = cycle.map((w, i) => ({
    title: named(w) ? w.title : `День ${i + 1}`,
    week: null,
    exercises: w.exercises.map((e): ImportedExercise => {
      const done = e.sets.filter((s) => (s.reps ?? 0) > 0 || (s.seconds ?? 0) > 0);
      const top = Math.max(0, ...done.map((s) => s.weightKg ?? 0));
      const work = top > 0 ? done.filter((s) => (s.weightKg ?? 0) >= top * 0.85) : done;
      const reps = work.map((s) => s.reps ?? 0).filter((r) => r > 0);
      const secs = work.map((s) => s.seconds ?? 0).filter((t) => t > 0);
      const varied = work.length !== done.length || new Set(work.map((s) => `${s.weightKg}×${s.reps}`)).size > 1;
      return {
        name: e.name,
        sets: Math.max(1, work.length || e.sets.length),
        repsMin: reps.length ? Math.min(...reps) : null,
        repsMax: reps.length ? Math.max(...reps) : null,
        weightKg: top > 0 ? top : null,
        seconds: !reps.length && secs.length ? Math.max(...secs) : null,
        restSeconds: null,
        note: varied ? `в дневнике: ${done.map((s) => (s.weightKg ? `${fmt(s.weightKg)}×${s.reps ?? s.seconds ?? ''}` : String(s.reps ?? `${s.seconds} с`))).join(', ')}`.slice(0, 300) : null,
      };
    }),
  }));
  return {
    kind: 'program',
    title: p.title,
    days,
    workouts: [],
    warnings: p.warnings,
  };
}
