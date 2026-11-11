/**
 * «Напиши вес и жим — скажу, где ты» (серия роликов «Сколько — это сильно?», 10.11.2026).
 * Уровень считаем по той же таблице, что в роликах: StrengthLog, жим лёжа, мужчины, максимум на раз
 * (https://www.strengthlog.com/bench-press-strength-standards-kg/, открыто 10.11.2026).
 * Между строками веса тела — линейно; выше 110 — продолжаем наклон последних двух строк.
 */

const LEVELS = ['новичок', 'начинающий', 'средний', 'сильный', 'элита'] as const;
// вес тела → [5 %, 25 %, 50 %, 75 %, 95 %]
const BENCH: Array<[number, number[]]> = [
  [60, [36, 52, 64, 76, 108]],
  [70, [46, 64, 78, 94, 127]],
  [80, [54, 74, 90, 109, 143]],
  [90, [62, 83, 101, 123, 158]],
  [100, [69, 91, 111, 135, 170]],
  [110, [75, 99, 120, 146, 182]],
];

export function benchStandards(bw: number): number[] {
  const first = BENCH[0]!;
  const last = BENCH[BENCH.length - 1]!;
  if (bw <= first[0]) return first[1];
  let a = BENCH[BENCH.length - 2]!;
  let b = last;
  for (let i = 1; i < BENCH.length; i++) {
    if (bw <= BENCH[i]![0]) { a = BENCH[i - 1]!; b = BENCH[i]!; break; }
  }
  const k = (bw - a[0]) / (b[0] - a[0]);
  return a[1].map((v, i) => Math.round(v + (b[1][i]! - v) * k));
}

/** Максимум на раз по Эпли; на 1 повтор — сам вес. */
export const oneRepMax = (weight: number, reps: number) => (reps <= 1 ? weight : weight * (1 + reps / 30));

const num = (s: string) => Number(s.replace(',', '.'));
const fmt = (n: number) => (Math.round(n * 2) / 2).toString().replace('.', ',');

export interface BenchInput { bw: number; weight: number; reps: number }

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
    }
  }
  if (!(bw >= 40 && bw <= 180) || !(weight >= 20 && weight <= 350) || !(reps >= 1 && reps <= 20)) return null;
  return { bw, weight, reps };
}

/** Ответ человеку: где он и сколько до следующего уровня. */
export function benchVerdict({ bw, weight, reps }: BenchInput): string {
  const max = oneRepMax(weight, reps);
  const st = benchStandards(bw);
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
    const pct = ['5', '25', '50', '75'][idx];
    where = `уровень «${name}», ты сильнее ${pct} % тех, кто записывает тренировки\nдо «${next}» ${fmt(Math.max(gap, 0.5))} кг 💪`;
  }
  return `${head}\n${where}\n\n${table}\nцифры по таблице StrengthLog, журналы 17 тысяч мужчин`;
}

/** Какой бесплатный файл подходит: ниже «среднего» — low, «средний» — mid, «сильный» и «элита» — high (11.11.2026). */
export function benchTier({ bw, weight, reps }: BenchInput): 'low' | 'mid' | 'high' {
  const max = oneRepMax(weight, reps);
  const st = benchStandards(bw);
  if (max >= st[3]!) return 'high';
  if (max >= st[2]!) return 'mid';
  return 'low';
}
