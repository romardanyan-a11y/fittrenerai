import { readFileSync } from 'node:fs';
import type { PrismaClient, Prisma } from '@prisma/client';
import { resolveMuscleSplit } from '@fit/shared/data';

/**
 * Расширение каталога: ~300 упражнений из Everkinetic (CC BY-SA 4.0) и
 * free-exercise-db (public domain), которых не было в базе, — с русскими
 * названиями, шагами техники и частыми ошибками. Картинки: у ek_* — рисунок
 * Everkinetic (EK_MEDIA_MAP в @fit/shared), у pd_* — кадры free-exercise-db
 * (externalUrl ниже, id кадров берётся из пути).
 *
 * Прод-базу руками не сидят, поэтому API при старте само досоздаёт то, чего
 * не хватает (syncCatalogExtras). Идемпотентно: существующие не трогает.
 */
export interface ExtraExercise {
  id: string;
  nameRu: string;
  nameEn: string;
  /** strength | stretch | plyo | olympic | strongman | smr | cardio */
  kind: string;
  muscle: string;
  secondary: string[];
  equipment: string[];
  steps: string[];
  mistakes: string[];
  /** id упражнения во free-exercise-db — для кадров. */
  pd?: string;
}

const FREE_DB = 'https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@main/exercises';

export function loadCatalogExtras(): ExtraExercise[] {
  return JSON.parse(readFileSync(new URL('../seed/data/catalog-extra.json', import.meta.url), 'utf8')) as ExtraExercise[];
}

/** Ключ advisory-блокировки: два экземпляра API на старте не должны досоздавать одно и то же. */
const SYNC_LOCK = 48_151_623;

/** Досоздаёт недостающие упражнения расширения. Возвращает, сколько добавлено. */
export async function syncCatalogExtras(prisma: PrismaClient): Promise<number> {
  const extras = loadCatalogExtras();
  const ids = extras.map((e) => e.id);
  // быстрый путь без блокировки: всё уже на месте — обычный случай каждого старта
  const have = await prisma.exercise.count({ where: { id: { in: ids } } });
  if (have === extras.length) return 0;
  const muscles = new Map((await prisma.muscleGroup.findMany()).map((m) => [m.slug, m.id]));
  if (muscles.size === 0) return 0; // пустая база — сначала сид с группами мышц

  return prisma.$transaction(async (tx) => {
    // под блокировкой перечитываем, что уже есть: у алиасов и строк техники нет
    // уникального ключа, и второй параллельный старт задвоил бы их
    await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${SYNC_LOCK})`);
    const existing = new Set((await tx.exercise.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((e) => e.id));
    const todo = extras.filter((e) => !existing.has(e.id));
    if (todo.length === 0) return 0;
    return insertExtras(tx, todo, muscles);
  }, { timeout: 60_000 });
}

async function insertExtras(tx: Prisma.TransactionClient, todo: ExtraExercise[], muscles: Map<string, string>): Promise<number> {

  const exercises: Prisma.ExerciseCreateManyInput[] = [];
  const links: Prisma.ExerciseMuscleCreateManyInput[] = [];
  const aliases: Prisma.ExerciseAliasCreateManyInput[] = [];
  const media: Prisma.ExerciseTechniqueMediaCreateManyInput[] = [];
  for (const e of todo) {
    exercises.push({
      id: e.id, slug: e.id, nameRu: e.nameRu, nameEn: e.nameEn,
      // силовые — как упражнения внешней базы (без типа); остальное помечаем,
      // чтобы генератор программ не подсовывал растяжку и рывки в силовой день
      movementType: e.kind === 'strength' ? null : e.kind,
      equipment: e.equipment,
      isBodyweight: e.equipment.length === 1 && e.equipment[0] === 'bodyweight',
    });
    const split = Object.entries(resolveMuscleSplit(e.nameEn, [e.muscle], e.secondary)).sort((a, b) => b[1] - a[1]);
    split.forEach(([slug, contribution], i) => {
      const muscleGroupId = muscles.get(slug);
      if (!muscleGroupId) return;
      links.push({ exerciseId: e.id, muscleGroupId, involvement: i === 0 || contribution >= 0.3 ? 'primary' : 'secondary', contribution });
    });
    for (const alias of new Set([e.nameRu.toLowerCase(), e.nameEn.toLowerCase()])) {
      aliases.push({ exerciseId: e.id, alias, language: 'ru' });
    }
    media.push({
      exerciseId: e.id, source: 'dataset', status: 'published', isPrimary: true,
      externalUrl: e.pd ? `${FREE_DB}/${e.pd}/0.jpg` : null,
      description: e.steps.join(' '),
      techniqueJson: { steps: e.steps, mistakes: e.mistakes, tips: [] },
      storageProvider: 'telegram_only', mimeType: e.pd ? 'image/jpeg' : null,
    });
  }
  // в той же транзакции: либо упражнение целиком (мышцы, алиасы, техника), либо ничего
  await tx.exercise.createMany({ data: exercises, skipDuplicates: true });
  await tx.exerciseMuscle.createMany({ data: links, skipDuplicates: true });
  await tx.exerciseAlias.createMany({ data: aliases });
  await tx.exerciseTechniqueMedia.createMany({ data: media });
  return todo.length;
}
