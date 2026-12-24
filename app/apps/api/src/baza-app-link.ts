import type { prisma } from '@fit/db';
import { planAppButton } from './baza-plan-app.js';

type PlanRow = Awaited<ReturnType<typeof prisma.bazaPlan.findUniqueOrThrow>>;

/**
 * Кнопка «сделать эту тренировку в приложении» сразу после бесплатной первой недели (24.12.2026, Рома: «перейди по
 * ссылке и тренировка ставится сразу в приложение»). null — кнопки нет, и сообщение с ней не уходит.
 */
export async function appButton(order: PlanRow): Promise<Record<string, unknown> | null> {
  return planAppButton(order);
}
