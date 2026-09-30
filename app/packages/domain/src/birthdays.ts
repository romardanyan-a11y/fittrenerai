/**
 * Дни рождения клиентов. Тренер, который помнит про день рождения, — это
 * удержание, которое не стоит ничего; приложение просто напоминает вовремя.
 * Даты — строки YYYY-MM-DD (локальная дата тренера), без часовых поясов.
 */
export interface BirthdayInfo {
  /** 0 — сегодня, 1 — завтра … */
  daysUntil: number;
  /** Сколько исполнится (или исполнилось сегодня). */
  turns: number;
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

export function birthdayInfo(birthDate: string | null | undefined, today: string): BirthdayInfo | null {
  const b = birthDate?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const t = today.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!b || !t) return null;
  const [by, bm, bd] = [Number(b[1]), Number(b[2]), Number(b[3])];
  const [ty, tm, td] = [Number(t[1]), Number(t[2]), Number(t[3])];
  if (bm < 1 || bm > 12 || bd < 1 || bd > 31 || by > ty) return null;
  // «1 января» — почти всегда не день рождения, а возраст из анкеты первого входа
  // (там спрашивают возраст и пишут YYYY-01-01). Иначе 1 января тренер получил бы
  // «день рождения» у всех, кто указал возраст. Настоящую дату человек ставит в анкете.
  if (bm === 1 && bd === 1) return null;
  const todayUtc = Date.UTC(ty, tm - 1, td);
  const nextIn = (year: number) => {
    // 29 февраля в невисокосный год празднуют 28-го
    const day = bm === 2 && bd === 29 && !isLeap(year) ? 28 : bd;
    return Date.UTC(year, bm - 1, day);
  };
  let year = ty;
  if (nextIn(year) < todayUtc) year += 1;
  return { daysUntil: Math.round((nextIn(year) - todayUtc) / 86_400_000), turns: year - by };
}

/** «исполнится 30» / «исполнилось 30» с правильным словом «год/года/лет». */
export function yearsRu(n: number): string {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} год`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} года`;
  return `${n} лет`;
}
