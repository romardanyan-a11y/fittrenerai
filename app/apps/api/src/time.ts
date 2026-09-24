/**
 * Время «по часам тренера»: один часовой пояс на всё приложение (APP_TIMEZONE,
 * по умолчанию Москва). В базе — абсолютные моменты, а «сегодня», «завтра»,
 * «в 19:00» и «воскресенье вечером» считаются здесь.
 */
/**
 * Часовой пояс для человеческой подписи времени. Тренер вводит время в своём
 * часовом поясе, в базе лежит абсолютный момент; чтобы написать клиенту «в 19:00»,
 * нужен пояс. Отдельного поля у тенанта нет, поэтому берём один на всё приложение.
 */
export const TZ = process.env.APP_TIMEZONE?.trim() || 'Europe/Moscow';

/** Дата «YYYY-MM-DD» в часовом поясе приложения — «сегодня/завтра» считаем по ней. */
export function localDate(d: Date, timeZone = TZ): string {
  return d.toLocaleDateString('en-CA', { timeZone });
}
/** Час (0–23) в часовом поясе приложения. */
export function localHour(d: Date, timeZone = TZ): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(d));
}
/** Сдвиг часового пояса относительно UTC в момент d (мс), без внешних библиотек. */
function tzOffsetMs(d: Date, timeZone = TZ): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - d.getTime();
}
/** Границы местного дня «YYYY-MM-DD» как абсолютные моменты [начало, начало следующего). */
export function localDayRange(date: string, timeZone = TZ): { gte: Date; lt: Date } {
  const guess = new Date(`${date}T00:00:00Z`);
  const start = new Date(guess.getTime() - tzOffsetMs(guess, timeZone));
  const nextGuess = new Date(guess.getTime() + 24 * 60 * 60 * 1000);
  const next = new Date(nextGuess.getTime() - tzOffsetMs(nextGuess, timeZone));
  return { gte: start, lt: next };
}

/** Момент «YYYY-MM-DD ЧЧ:ММ» по часам приложения. */
export function localInstant(date: string, time: string, timeZone = TZ): Date {
  const guess = new Date(`${date}T${time}:00Z`);
  const first = new Date(guess.getTime() - tzOffsetMs(guess, timeZone));
  // в день перевода часов сдвиг в самой точке может отличаться от сдвига в «догадке»
  return new Date(guess.getTime() - tzOffsetMs(first, timeZone));
}

/** День недели календарной даты «YYYY-MM-DD»: 0 — воскресенье … 6 — суббота. */
export function dateWeekday(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

/** «10:00» в часовом поясе приложения. */
export function localTime(d: Date, timeZone = TZ): string {
  return d.toLocaleTimeString('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit' });
}

/** День недели в часовом поясе приложения: 0 — воскресенье … 6 — суббота. */
export function localWeekday(d: Date, timeZone = TZ): number {
  const w = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(d);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(w);
}

/** Сдвиг даты «YYYY-MM-DD» на n дней (календарно, без часовых поясов). */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
