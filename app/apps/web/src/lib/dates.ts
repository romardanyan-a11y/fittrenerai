/** Единый форматтер дат — вместо разномастных сырых строк по всем панелям. */

export function fmtDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

export function fmtDateLong(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

export function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${fmtDateShort(iso)}, ${fmtTime(iso)}`;
}

/** «Сегодня» / «Вчера» / «N дн назад» / дата — для лент и списков. */
export function fmtRelativeDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const target = new Date(d); target.setHours(0, 0, 0, 0);
  const diffDays = Math.round((today.getTime() - target.getTime()) / 86400000);
  if (diffDays === 0) return 'Сегодня';
  if (diffDays === 1) return 'Вчера';
  if (diffDays > 1 && diffDays < 7) return `${diffDays} дн назад`;
  return fmtDateShort(iso);
}

const WEEKDAY_PREP_RU = ['в воскресенье', 'в понедельник', 'во вторник', 'в среду', 'в четверг', 'в пятницу', 'в субботу'];

/** «сегодня» / «завтра» / «в четверг» / дата — прогноз восстановления мышцы (daysUntilReadiness). */
export function fmtRecoveryEta(daysFromNow: number): string {
  const days = Math.ceil(daysFromNow);
  if (days <= 0) return 'сегодня';
  if (days === 1) return 'завтра';
  const target = new Date(); target.setHours(0, 0, 0, 0); target.setDate(target.getDate() + days);
  if (days <= 6) return WEEKDAY_PREP_RU[target.getDay()]!;
  return fmtDateShort(target.toISOString());
}
