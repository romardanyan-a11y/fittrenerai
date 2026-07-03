/**
 * Чистка каталога от записей старого датасета free-exercise-db (id вида '3_4_Sit-Up'),
 * оставшихся после перехода на ExerciseDB (id 'xdb_*'). Upsert их не удаляет → дубли.
 * Удаляем только те, на которые НЕ ссылаются тренировки (история важнее чистоты).
 *   DATABASE_URL=<url> pnpm --filter @fit/db exec tsx scripts/cleanup-freedb.ts
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const stale = await prisma.exercise.findMany({
    where: { AND: [{ id: { not: { startsWith: 'ex_' } } }, { id: { not: { startsWith: 'xdb_' } } }] },
    select: { id: true, _count: { select: { workoutExercises: true } } },
  });
  const deletable = stale.filter((e) => e._count.workoutExercises === 0).map((e) => e.id);
  const kept = stale.length - deletable.length;
  console.log(`старых записей: ${stale.length} | удалим: ${deletable.length} | оставим (есть тренировки): ${kept}`);

  for (let i = 0; i < deletable.length; i += 100) {
    const batch = deletable.slice(i, i + 100);
    await prisma.exerciseTechniqueMedia.deleteMany({ where: { exerciseId: { in: batch } } });
    await prisma.exerciseAlias.deleteMany({ where: { exerciseId: { in: batch } } });
    await prisma.exerciseMuscle.deleteMany({ where: { exerciseId: { in: batch } } });
    await prisma.exercise.deleteMany({ where: { id: { in: batch } } });
    console.log(`  …${Math.min(i + 100, deletable.length)}/${deletable.length}`);
  }
  console.log('✅ done');
}

main().finally(() => prisma.$disconnect());
