import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * Своя очередь соединений с базой. Экран шлёт до 14 запросов разом, а база в другом
 * регионе (~150 мс на обмен). Очередь по умолчанию Prisma считает по ядрам машины, и
 * на слабом сервере запросы ждали друг друга: замер (apps/api/scripts/profile-screens.ts)
 * — главная клиента 1,75 с при 3 соединениях и ~1 с при 10. Заданное в DATABASE_URL
 * (connection_limit=…) не трогаем; DB_POOL меняет число без правки адреса.
 */
function withPool(url: string | undefined): string | undefined {
  if (!url) return url;
  try {
    const u = new URL(url);
    if (!u.searchParams.has('connection_limit')) u.searchParams.set('connection_limit', process.env.DB_POOL ?? '10');
    return u.toString();
  } catch {
    return url;
  }
}

const url = withPool(process.env.DATABASE_URL);

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(url ? { datasources: { db: { url } } } : {}),
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

export * from '@prisma/client';
export { syncCatalogExtras, loadCatalogExtras, type ExtraExercise } from './catalog-extra.js';
