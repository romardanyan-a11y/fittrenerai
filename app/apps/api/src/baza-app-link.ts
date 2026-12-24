import type { prisma } from '@fit/db';

type PlanRow = Awaited<ReturnType<typeof prisma.bazaPlan.findUniqueOrThrow>>;

/**
 * Кнопка «сделать эту тренировку в приложении» сразу после бесплатной первой недели (24.12.2026, Рома: «перейди по
 * ссылке и тренировка ставится сразу в приложение»). null — кнопки нет, и сообщение с ней не уходит.
 * Включается, когда переход в приложение заработает на рабочем сервере.
 */
export async function appButton(_order: PlanRow): Promise<Record<string, unknown> | null> {
  return null;
}
