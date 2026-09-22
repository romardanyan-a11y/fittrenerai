/**
 * Регистрация своего видео техники (съёмка тренера или ИИ-генерация) — Ф4.3.
 *
 * Сам аплоад байтов в бакет — дело провайдера (веб-консоль Selectel/VK Cloud,
 * rclone, s3cmd — что удобнее прямо сейчас); этот скрипт только СВЯЗЫВАЕТ уже
 * загруженные файлы с упражнениями в БД. Предполагает, что файл <id>.mp4 уже
 * лежит в бакете по адресу <EXERCISE_MEDIA_BASE_URL>/<id>.mp4 — именно оттуда
 * его раздаёт воркер (worker.js, маршрут /exmedia/v/<id>, кэш на краю 30 дней).
 *
 * Запуск (после того как файлы реально загружены в бакет):
 *   DATABASE_URL=<url> pnpm --filter @fit/db exec tsx scripts/import-media.ts [папка=./media-import]
 *
 * Папка должна содержать файлы <id>.mp4 — имя файла без расширения ищется сперва
 * по Exercise.id, затем по Exercise.slug. Существующая строка ExerciseTechniqueMedia
 * (если есть — из сида PD-кадров или курируемой техники) обновляется на месте,
 * чтобы не плодить вторую строку и не зависеть от порядка media[] в ответе API.
 */
import { readdirSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const PROVIDER = process.env.MEDIA_STORAGE_PROVIDER ?? 'own_bucket';

async function main() {
  const dir = process.argv[2] ?? './media-import';
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.mp4'));
  } catch {
    console.error(`папка не найдена: ${dir}`);
    process.exit(1);
  }
  if (files.length === 0) {
    console.log(`в ${dir} нет .mp4 файлов`);
    return;
  }

  let updated = 0;
  let created = 0;
  let skipped = 0;
  for (const file of files) {
    const key = file.replace(/\.mp4$/, '');
    const exercise = await prisma.exercise.findFirst({ where: { OR: [{ id: key }, { slug: key }] } });
    if (!exercise) {
      console.warn(`⚠ нет упражнения для файла ${file} (искал по id/slug «${key}»)`);
      skipped++;
      continue;
    }
    const existing = await prisma.exerciseTechniqueMedia.findFirst({ where: { exerciseId: exercise.id } });
    if (existing) {
      await prisma.exerciseTechniqueMedia.update({
        where: { id: existing.id },
        data: { storageProvider: PROVIDER, storageKey: file, mimeType: 'video/mp4', isPrimary: true },
      });
      updated++;
    } else {
      await prisma.exerciseTechniqueMedia.create({
        data: {
          exerciseId: exercise.id, source: 'own_capture',
          storageProvider: PROVIDER, storageKey: file, mimeType: 'video/mp4', isPrimary: true,
        },
      });
      created++;
    }
    console.log(`✓ ${exercise.nameRu} (${exercise.id}) → v:${key}`);
  }
  console.log(`\nГотово: обновлено ${updated}, создано ${created}, пропущено ${skipped} из ${files.length}.`);
}

main().finally(() => prisma.$disconnect());
