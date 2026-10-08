import { pluralRu } from './analysis.js';

/**
 * Абонемент на срок (владелец 08.10.2026: «у меня не пакет занятий, а на срок человек ко мне
 * приходит — платит за месяц, год или другой промежуток»). Срок — месяцами (календарными:
 * с 8 октября до 8 ноября) или днями. Продление идёт с конца текущего срока, а не с сегодня:
 * человек не теряет оплаченные дни.
 */
export interface PackagePeriod { months?: number | null; days?: number | null }

export function isPeriod(p: PackagePeriod | null | undefined): boolean {
  return !!p && ((p.months ?? 0) > 0 || (p.days ?? 0) > 0);
}

/** Конец срока от даты старта: + месяцы календарно (31-е → последнее число месяца), + дни. */
export function periodEnd(start: Date, p: PackagePeriod): Date {
  const d = new Date(start.getTime());
  const months = p.months ?? 0;
  if (months > 0) {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + months);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  if ((p.days ?? 0) > 0) d.setUTCDate(d.getUTCDate() + (p.days ?? 0));
  return d;
}

/** «1 месяц», «3 месяца», «1 год», «2 года», «45 дней». */
export function periodLabel(p: PackagePeriod): string {
  const m = p.months ?? 0;
  if (m > 0 && m % 12 === 0) return pluralRu(m / 12, 'год', 'года', 'лет');
  if (m > 0) return pluralRu(m, 'месяц', 'месяца', 'месяцев');
  return pluralRu(p.days ?? 0, 'день', 'дня', 'дней');
}

/** Сколько полных дней осталось до конца срока (0 — сегодня последний, отрицательное — закончился). */
export function periodDaysLeft(endsAt: Date | string, now = new Date()): number {
  const end = typeof endsAt === 'string' ? new Date(endsAt) : endsAt;
  return Math.ceil((end.getTime() - now.getTime()) / 86_400_000);
}
