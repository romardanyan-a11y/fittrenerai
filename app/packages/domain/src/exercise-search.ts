/**
 * Поиск упражнений, который прощает (владелец 02.11.2026: «случайно букву перепутал — уже не
 * найдёшь, да и не все знают, как всё называется»). Понимает:
 *   опечатки     — «пресед», «жим лежя», «бецепс»;
 *   раскладку    — «ghbctl» → «присед», «иутср» → bench;
 *   транслит     — «prised», «zhim»;
 *   падежи       — «гантелями», «приседы», «на бицепс»;
 *   народное     — «бабочка», «турник», «попа», «крылья», «бицуха»;
 *   описание     — мышца и снаряд вместо названия: «бицепс гантели», «ноги в тренажёре».
 * Всё считается в памяти: каталог — около 1300 строк и почти не меняется.
 */

export interface SearchableExercise {
  id: string;
  nameRu: string;
  nameEn?: string | null;
  equipment?: readonly string[] | null;
  primaryMuscles?: readonly string[] | null;
  aliases?: readonly string[] | null;
}

/** Как человек называет мышцу. Только основные мышцы: «бицепс» не должен находить все тяги. */
const MUSCLE_WORDS: Record<string, string> = {
  chest: 'грудь грудные грудак chest',
  back: 'спина back',
  lats: 'широчайшие крылья спина lats',
  traps: 'трапеции трапы спина traps',
  shoulders: 'плечи дельты shoulders',
  front_delts: 'плечи дельты передняя shoulders',
  side_delts: 'плечи дельты средняя shoulders',
  rear_delts: 'плечи дельты задняя shoulders',
  biceps: 'бицепс бицуха руки biceps',
  triceps: 'трицепс трицуха руки triceps',
  forearms: 'предплечья руки хват forearms',
  quads: 'квадрицепс квадры бедро ноги quads legs',
  hamstrings: 'бедра бедро задняя ноги hamstrings legs',
  glutes: 'ягодицы ягодичные попа булки ноги glutes',
  calves: 'икры голень ноги calves',
  abs: 'пресс живот кубики кор abs',
  obliques: 'косые бока пресс живот кор obliques',
  lower_back: 'поясница спина',
  adductors: 'приводящие внутренняя бедро ноги',
  abductors: 'отводящие внешняя бедро ноги попа',
};

const EQUIPMENT_WORDS: Record<string, string> = {
  barbell: 'штанга гриф barbell',
  dumbbells: 'гантели гантель dumbbell',
  kettlebell: 'гиря kettlebell',
  machine: 'тренажер machine',
  cable: 'блок трос кроссовер cable',
  smith_machine: 'смит тренажер smith',
  bench: 'скамья лавка bench',
  pull_up_bar: 'турник перекладина',
  bodyweight: 'вес тела свой дома без инвентаря bodyweight',
  resistance_band: 'резинка лента эспандер резина band',
  trx: 'петли trx',
  medicine_ball: 'медбол мяч',
  cardio_machine: 'кардио тренажер',
};

/** Народные названия: у кого в названии это — того находят и по этим словам. */
const FOLK: Array<[RegExp, string]> = [
  [/свед|pec.?deck|butterfly/i, 'бабочка пекдек'],
  [/подтягив|pull.?up|chin.?up/i, 'турник перекладина'],
  [/брус|\bdips?\b/i, 'брусья'],
  [/станов|deadlift/i, 'становая мертвая'],
  [/румынск|romanian/i, 'мертвая становая'],
  [/болгарск|bulgarian/i, 'болгарские выпады сплит'],
  [/молот|hammer/i, 'молотки'],
  [/французск|skull/i, 'француз'],
  [/кроссовер|crossover/i, 'кроссовер'],
  [/гиперэкстенз|hyperext/i, 'гипер'],
  [/верхн.*блок|pulldown/i, 'вертикальная верхний'],
  [/горизонтальн|нижн.*блок|seated.?row/i, 'горизонталка нижний'],
  [/жим.*ног|leg.?press/i, 'платформа'],
  [/шраг|shrug/i, 'шраги трапы'],
  [/мост|hip.?thrust/i, 'мостик'],
  [/планк|plank/i, 'стойка статика'],
  [/скручив|crunch/i, 'качать'],
  [/лицу|face.?pull/i, 'фейспул'],
  [/гакк?|hack/i, 'гакк'],
  [/бег|run|treadmill|велосипед|bike|эллипс|скакал/i, 'кардио'],
];

const STOP = new Set(['на', 'в', 'во', 'с', 'со', 'к', 'по', 'для', 'и', 'от', 'до', 'из', 'за', 'под', 'над', 'чтобы', 'упражнение', 'упражнения', 'как', 'что']);

const LAT = "qwertyuiop[]asdfghjkl;'zxcvbnm,.";
const CYR = 'йцукенгшщзхъфывапролджэячсмитьбю';
const toCyr = new Map([...LAT].map((c, i) => [c, CYR[i]!]));
const toLat = new Map([...CYR].map((c, i) => [c, LAT[i]!]));
const swap = (s: string, map: Map<string, string>) => [...s].map((c) => map.get(c) ?? c).join('');

const TRANSLIT: Array<[RegExp, string]> = [
  [/shch/g, 'щ'], [/sch/g, 'щ'], [/zh/g, 'ж'], [/ch/g, 'ч'], [/sh/g, 'ш'], [/ya/g, 'я'], [/yu/g, 'ю'], [/yo/g, 'е'], [/ts/g, 'ц'], [/kh/g, 'х'],
  [/a/g, 'а'], [/b/g, 'б'], [/v/g, 'в'], [/g/g, 'г'], [/d/g, 'д'], [/e/g, 'е'], [/z/g, 'з'], [/i/g, 'и'], [/y/g, 'ы'], [/k/g, 'к'], [/l/g, 'л'], [/m/g, 'м'],
  [/n/g, 'н'], [/o/g, 'о'], [/p/g, 'п'], [/r/g, 'р'], [/s/g, 'с'], [/t/g, 'т'], [/u/g, 'у'], [/f/g, 'ф'], [/h/g, 'х'], [/c/g, 'к'], [/w/g, 'в'], [/x/g, 'кс'], [/j/g, 'й'],
];
const translit = (s: string) => TRANSLIT.reduce((acc, [re, to]) => acc.replace(re, to), s);

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9\s-]/g, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();

/** Окончание — долой: «гантелями», «гантели» и «гантель» — одно слово. */
const ENDINGS = /(ями|ами|ого|его|ому|ему|ыми|ими|ах|ях|ой|ей|ый|ий|ая|яя|ое|ее|ую|юю|ом|ем|ам|ям|ов|ев|ие|ия|ию|ии|ь|ы|и|а|я|у|ю|е|о|й)$/;
const stem = (w: string) => {
  if (/[a-z]/.test(w)) return w.length > 4 ? w.replace(/(es|s)$/, '') : w;
  const t = w.replace(ENDINGS, '');
  return t.length >= 3 ? t : w;
};
const tokens = (s: string) => norm(s).split(' ').filter(Boolean);

/** Расстояние Дамерау — Левенштейна: перепутанные местами соседние буквы — одна ошибка. */
export function editDistance(a: string, b: string, limit = 3): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      cur[j] = v;
      if (v < best) best = v;
    }
    if (best > limit) return limit + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length]!;
}

type QueryWord = { stem: string; loose: boolean };

/**
 * Слово запроса. Начало слова считаем совпадением, только если человек, похоже, ещё печатает
 * (окончания нет) или основа длинная: иначе «попа» → «поп» находила «Попеременную тягу»
 * (проверка на настоящем каталоге, 02.11.2026).
 */
const queryWord = (w: string): QueryWord => {
  const st = stem(w);
  return { stem: st, loose: st === w || st.length >= 5 };
};

/** Насколько слово запроса похоже на слово из упражнения: 0 — никак, 1 — то же самое. */
function wordScore(word: QueryWord, d: string): number {
  const q = word.stem;
  if (q === d) return 1;
  if (word.loose) {
    if (d.startsWith(q)) return q.length >= 2 ? 0.92 : 0;
    if (q.length >= 3 && d.includes(q)) return 0.7;
  }
  if (q.startsWith(d) && d.length >= 3) return 0.85;
  // ошибок прощаем по длине: короткое слово с двумя ошибками — уже другое слово
  const allowed = q.length <= 3 ? 0 : q.length <= 6 ? 1 : 2;
  if (!allowed) return 0;
  const whole = editDistance(q, d, allowed);
  if (whole <= allowed) return 0.8 - whole * 0.1;
  // ещё допечатывает: «пресед» к «приседания»
  if (d.length > q.length) {
    const head = editDistance(q, d.slice(0, q.length), allowed);
    if (head <= allowed) return 0.72 - head * 0.1;
  }
  return 0;
}

type Doc = { name: string; offTopic: boolean; fields: Array<[string[], number, number?]> };
// народное название весит как настоящее: «бабочка» — это тренажёр, а не поза из йоги
const WEIGHT = { name: 1, alias: 0.9, folk: 1, muscle: 0.6, equipment: 0.55 };
/** Точно названная мышца важнее случайного слова в названии: «пресс» — скручивания, а не «бент-пресс». */
const MUSCLE_EXACT = 0.99;
/** Йога и растяжка не обгоняют силовые, пока о них не спросили прямо. */
const OFF_TOPIC = /йога|растяжк|поза/i;

function buildDoc(e: SearchableExercise): Doc {
  const names = [e.nameRu, e.nameEn ?? ''].join(' ');
  const words = (s: string) => [...new Set(tokens(s).map(stem))];
  return {
    name: norm(e.nameRu),
    offTopic: OFF_TOPIC.test(e.nameRu),
    fields: [
      [words(names), WEIGHT.name],
      [words((e.aliases ?? []).join(' ')), WEIGHT.alias],
      [words(FOLK.filter(([re]) => re.test(names)).map(([, w]) => w).join(' ')), WEIGHT.folk],
      [words((e.primaryMuscles ?? []).map((m) => MUSCLE_WORDS[m] ?? '').join(' ')), WEIGHT.muscle, MUSCLE_EXACT],
      [words((e.equipment ?? []).map((q) => EQUIPMENT_WORDS[q] ?? '').join(' ')), WEIGHT.equipment],
    ],
  };
}

const docs = new WeakMap<object, Doc>();
const docOf = (e: SearchableExercise) => {
  let d = docs.get(e);
  if (!d) { d = buildDoc(e); docs.set(e, d); }
  return d;
};

function tokenScore(q: QueryWord, doc: Doc): number {
  let best = 0;
  for (const [ws, weight, exact] of doc.fields) {
    for (const w of ws) {
      const raw = wordScore(q, w);
      const s = exact && raw === 1 ? exact : raw * weight;
      if (s > best) best = s;
    }
  }
  return best;
}

const MIN_WORD = 0.3;

/** Варианты того, что человек имел в виду: как набрал, другая раскладка, транслит. */
function queryVariants(query: string): Array<{ text: string; penalty: number }> {
  // «бицепс бедра» — другая мышца: иначе «бицепс гантели» находил выпады
  const raw = query.toLowerCase().replace(/ё/g, 'е').replace(/бицепс\w* бедр\w*/g, 'задняя бедра').trim();
  const out = [{ text: norm(raw), penalty: 1 }];
  if (/[a-z]/.test(raw)) {
    out.push({ text: norm(swap(raw, toCyr)), penalty: 0.95 }, { text: norm(translit(raw)), penalty: 0.9 });
  } else if (/[а-я]/.test(raw)) {
    out.push({ text: norm(swap(raw, toLat)), penalty: 0.95 });
  }
  return out.filter((v) => v.text);
}

function scoreDoc(words: QueryWord[], doc: Doc, phrase: string): { score: number; hits: number } {
  let sum = 0, hits = 0;
  for (const w of words) {
    const s = tokenScore(w, doc);
    if (s >= MIN_WORD) { sum += s; hits += 1; }
  }
  if (!hits) return { score: 0, hits: 0 };
  // название начинается с того, что набрано, — самое точное совпадение
  // короткое слово внутри названия — ещё не совпадение («пресс» в «бент-пресс»)
  const bonus = doc.name.startsWith(phrase) ? 0.5 : phrase.length >= 6 && doc.name.includes(phrase) ? 0.25 : 0;
  const score = sum / words.length + bonus;
  return { score: doc.offTopic && !OFF_TOPIC.test(phrase) ? score * 0.7 : score, hits };
}

/**
 * Упражнения по запросу, лучшие сверху; при равенстве — порядок входа (каталог уже отсортирован
 * по популярности). Все слова запроса должны найтись; если таких нет — покажем, где нашлась
 * хотя бы половина: лучше «почти то», чем пустой экран.
 */
export function searchExercises<T extends SearchableExercise>(items: readonly T[], query: string): T[] {
  const variants = queryVariants(query);
  if (!variants.length) return [...items];
  const full: Array<{ e: T; score: number; i: number }> = [];
  const partial: Array<{ e: T; score: number; i: number }> = [];
  const prepared = variants.map((v) => {
    const all = tokens(v.text);
    const content = all.filter((w) => !STOP.has(w));
    return { words: (content.length ? content : all).map(queryWord), phrase: v.text, penalty: v.penalty };
  });
  items.forEach((e, i) => {
    const doc = docOf(e);
    let bestFull = 0, bestPartial = 0;
    for (const p of prepared) {
      const r = scoreDoc(p.words, doc, p.phrase);
      if (!r.hits) continue;
      const s = r.score * p.penalty;
      if (r.hits === p.words.length) bestFull = Math.max(bestFull, s);
      else if (r.hits * 2 >= p.words.length) bestPartial = Math.max(bestPartial, s);
    }
    if (bestFull) full.push({ e, score: bestFull, i });
    else if (bestPartial) partial.push({ e, score: bestPartial, i });
  });
  const pool = full.length ? full : partial;
  // шаг 0,05: почти равные совпадения остаются в порядке каталога — популярные выше
  return pool
    .sort((a, b) => Math.round(b.score * 20) - Math.round(a.score * 20) || a.i - b.i)
    .map((x) => x.e);
}

/** То же для простых списков «по названию»: свои упражнения, история, рецепты подсказок. */
export function searchByName<T>(items: readonly T[], query: string, nameOf: (x: T) => string): T[] {
  if (!query.trim()) return [...items];
  const wrapped = items.map((x, i) => ({ id: String(i), nameRu: nameOf(x), x }));
  return searchExercises(wrapped, query).map((w) => w.x);
}
