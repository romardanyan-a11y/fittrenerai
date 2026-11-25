import { estimate1RM } from '@fit/domain';
/**
 * «Напиши вес и жим — скажу, где ты» (серия роликов «Сколько — это сильно?», 10.11.2026).
 * Уровень считаем по той же таблице, что в роликах: StrengthLog, жим лёжа, мужчины, максимум на раз
 * (https://www.strengthlog.com/bench-press-strength-standards-kg/, открыто 10.11.2026).
 * Между строками веса тела — линейно; выше 110 — продолжаем наклон последних двух строк.
 */

const LEVELS = ['новичок', 'начинающий', 'средний', 'сильный', 'элита'] as const;
// вес тела → [5 %, 25 %, 50 %, 75 %, 95 %]
export const BENCH: Array<[number, number[]]> = [
  [60, [36, 52, 64, 76, 108]],
  [70, [46, 64, 78, 94, 127]],
  [80, [54, 74, 90, 109, 143]],
  [90, [62, 83, 101, 123, 158]],
  [100, [69, 91, 111, 135, 170]],
  [110, [75, 99, 120, 146, 182]],
];

/**
 * Девушки (13.11.2026: ролик «сколько жмут девушки», чтобы бот не мерил их мужской таблицей).
 * Та же страница StrengthLog, журналы 7 112 женщин, открыто 13.11.2026.
 */
export const BENCH_W: Array<[number, number[]]> = [
  [40, [17, 27, 35, 39, 53]], [45, [19, 29, 37, 43, 59]], [50, [20, 30, 39, 46, 65]], [55, [21, 32, 40, 49, 65]],
  [60, [22, 33, 42, 51, 75]], [65, [23, 34, 43, 54, 79]], [70, [24, 35, 45, 56, 83]], [75, [25, 36, 46, 58, 87]],
  [80, [26, 37, 47, 60, 91]], [85, [27, 38, 48, 62, 94]], [90, [27, 39, 49, 63, 97]], [95, [28, 40, 50, 65, 100]],
  [100, [29, 41, 51, 67, 103]], [105, [29, 42, 52, 68, 106]], [110, [30, 42, 53, 69, 108]], [115, [30, 43, 54, 71, 111]],
  [120, [31, 44, 54, 72, 113]],
];

export function benchStandards(bw: number, female = false): number[] {
  const T = female ? BENCH_W : BENCH;
  const first = T[0]!;
  const last = T[T.length - 1]!;
  if (bw <= first[0]) return first[1];
  let a = T[T.length - 2]!;
  let b = last;
  for (let i = 1; i < T.length; i++) {
    if (bw <= T[i]![0]) { a = T[i - 1]!; b = T[i]!; break; }
  }
  const k = (bw - a[0]) / (b[0] - a[0]);
  return a[1].map((v, i) => Math.round(v + (b[1][i]! - v) * k));
}

/** Максимум на раз: среднее Эпли и Бжицки, не больше 10 повторов (12.11.2026 — Эпли один завышал). */
export const oneRepMax = (weight: number, reps: number) => estimate1RM(weight, reps);

const num = (s: string) => Number(s.replace(',', '.'));
const fmt = (n: number) => (Math.round(n * 2) / 2).toString().replace('.', ',');

export interface BenchInput { bw: number; weight: number; reps: number; female?: boolean }

/**
 * Ищем в тексте вес тела и жим: «вес 80 жим 100», «80 и 120», «вешу 92, жму 110 на 5», «90кг 100х8».
 * Без подписей первое число — вес тела, второе — жим. null — не похоже на «вес и жим».
 */
export function parseBench(text: string): BenchInput | null {
  const t = text.toLowerCase().replace(/ё/g, 'е');
  if (t.length > 200) return null;
  const n = '(\\d{2,3}(?:[.,]\\d)?)';
  const bwM = t.match(new RegExp(`(?:вес|вешу|масса|сам)\\D{0,8}${n}`));
  const benchM = t.match(new RegExp(`(?:жим|жму|жал|пожал)\\D{0,8}${n}(?:\\s*(?:кг)?\\s*(?:на|x|х|×|\\*)\\s*(\\d{1,2}))?`));
  let bw = bwM ? num(bwM[1]!) : NaN;
  let weight = benchM ? num(benchM[1]!) : NaN;
  let reps = benchM?.[2] ? Number(benchM[2]) : 1;
  if (Number.isNaN(bw) || Number.isNaN(weight)) {
    const all = [...t.matchAll(new RegExp(`${n}(?:\\s*(?:кг)?\\s*(?:на|x|х|×|\\*)\\s*(\\d{1,2})(?!\\d))?`, 'g'))];
    if (all.length < 2 || all.length > 3) return null;
    if (Number.isNaN(bw)) bw = num(all[0]![1]!);
    if (Number.isNaN(weight)) {
      const m = all.find((x) => num(x[1]!) !== bw) ?? all[1]!;
      weight = num(m[1]!);
      reps = m[2] ? Number(m[2]) : 1;
      // Короткий ввод «80 100 5» или «80 100 10» без слова «на»
      if (!m[2]) {
        const tail = t.slice((m.index ?? 0) + m[0].length);
        const rm = /^\s*(?:кг)?\s*[,\s/;-]\s*(\d{1,2})(?!\d)/.exec(tail) ?? /^\s+(\d{1,2})(?!\d)/.exec(tail);
        if (rm) {
          const r = Number(rm[1]);
          if (r >= 1 && r <= 20) reps = r;
        }
      }
    }
  }
  if (!(bw >= 40 && bw <= 180) || !(weight >= 20 && weight <= 350) || !(reps >= 1 && reps <= 20)) return null;
  // \b в JS не работает для кириллицы, поэтому границы слова проверяем явно
  const female = /(?:девушк|женщин|девочк|(?:^|[^а-яa-z])(?:я\s+ж|жен)(?:[^а-яa-z]|$))/.test(t);
  return { bw, weight, reps, ...(female ? { female } : {}) };
}

/**
 * Сколько процентов «зала» слабее (12.11.2026, Рома: «чтобы уровень как-то отмечался — ничего себе,
 * сильнее 90% зала»). Зал — это люди, которые записывают тренировки в StrengthLog; между строками
 * таблицы (5, 25, 50, 75, 95 %) — линейно, поэтому число примерное. Выдуманных «0,001 % людей» нет:
 * выше 95 % таблица не различает.
 */
export const BENCH_PCT = [5, 25, 50, 75, 95] as const;
export function benchPercentile(bw: number, max: number, female = false): number {
  const st = benchStandards(bw, female);
  if (max < st[0]!) return Math.max(1, Math.min(4, Math.floor((5 * max) / st[0]!)));
  if (max >= st[4]!) return 95;
  for (let i = 0; i < 4; i++) {
    if (max < st[i + 1]!) return Math.floor(BENCH_PCT[i]! + ((BENCH_PCT[i + 1]! - BENCH_PCT[i]!) * (max - st[i]!)) / (st[i + 1]! - st[i]!));
  }
  return 95;
}

/** Название ступени: «новичок» … «элита», ниже первой — «старт». */
export function levelName(bw: number, max: number, female = false): string {
  const st = benchStandards(bw, female);
  let idx = -1;
  for (let i = 0; i < st.length; i++) if (max >= st[i]!) idx = i;
  return idx < 0 ? 'старт' : LEVELS[idx]!;
}

/** Реакция на уровень: [с какого процента, фразы]. {p} — процент. Одна и та же в боте и в виджете. */
export const LEVEL_REACTIONS: Array<[number, string[]]> = [
  [0, ['пора подкачаться 💪 первые месяцы вес растёт быстрее всего', 'всё только начинается 🌱 через пару месяцев себя не узнаешь']],
  [5, ['база есть 👊 дальше будет быстрее', 'неплохо для старта 💪 сильнее {p}% зала']],
  [25, ['уже сильнее {p}% зала 💪', 'крепко 👊 до середины зала рукой подать']],
  [50, ['ничего себе 🔥 сильнее {p}% зала', 'сильнее половины зала 💪 это уже уровень']],
  [75, ['вот это да 😳 сильнее {p}% зала', 'сильный жим 🔥 ты сильнее {p}% зала']],
  [90, ['ты в топ-10% зала 🏆', 'ого 😳 таких в зале один из десяти']],
  [95, ['ты крутой 🫡 сильнее 95% зала', 'это уже элита 🏆 сильнее 95% зала']],
];
export function levelReaction(p: number, max: number): string {
  let row = LEVEL_REACTIONS[0]!;
  for (const r of LEVEL_REACTIONS) if (p >= r[0]) row = r;
  const list = row[1];
  return list[Math.round(max) % list.length]!.replace('{p}', String(p));
}

/** Ответ человеку: где он и сколько до следующего уровня. */
export function benchVerdict({ bw, weight, reps, female = false }: BenchInput): string {
  const max = oneRepMax(weight, reps);
  const st = benchStandards(bw, female);
  let idx = -1;
  for (let i = 0; i < st.length; i++) if (max >= st[i]!) idx = i;
  const head = reps > 1
    ? `${fmt(weight)} на ${reps} — это около ${fmt(max)} на один раз`
    : `жим ${fmt(weight)}`;
  const table = `при весе ${fmt(bw)}: новичок ${st[0]}, средний ${st[2]}, сильный ${st[3]}, элита ${st[4]}`;
  let where: string;
  if (idx < 0) where = `пока ниже «новичка», до него ${fmt(st[0]! - max)} кг. это нормально для первых месяцев, главное записывать каждую тренировку`;
  else if (idx === st.length - 1) where = 'это элита, сильнее 95 % тех, кто записывает тренировки 🔥';
  else {
    const name = LEVELS[idx]!;
    const next = LEVELS[idx + 1]!;
    const gap = st[idx + 1]! - max;
    const pct = benchPercentile(bw, max, female);
    where = `уровень «${name}», ты сильнее примерно ${pct} % тех, кто записывает тренировки\nдо «${next}» ${fmt(Math.max(gap, 0.5))} кг 💪`;
  }
  const react = levelReaction(benchPercentile(bw, max, female), max);
  return `${react}\n\n${head}\n${where}\n\n${table}\nцифры по таблице StrengthLog, ${female ? 'журналы 7 тысяч девушек' : 'журналы 17 тысяч мужчин'}`;
}

/** Какой бесплатный файл подходит: ниже «среднего» — low, «средний» — mid, «сильный» и «элита» — high (11.11.2026). */
export function benchTier({ bw, weight, reps, female = false }: BenchInput): 'low' | 'mid' | 'high' {
  const max = oneRepMax(weight, reps);
  const st = benchStandards(bw, female);
  if (max >= st[3]!) return 'high';
  if (max >= st[2]!) return 'mid';
  return 'low';
}
