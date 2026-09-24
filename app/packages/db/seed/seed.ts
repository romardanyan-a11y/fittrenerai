/**
 * Seed: muscle groups, exercises (+aliases, +muscle links, +technique media),
 * billing plans/entitlements, and a demo tenant/coach/clients with readiness.
 * Run: pnpm --filter @fit/db seed  (requires DATABASE_URL).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PrismaClient, type Prisma } from '@prisma/client';
import {
  MUSCLE_GROUPS, EXERCISES, EXERCISE_ALIASES, PLANS,
  DEMO_CLIENTS, DEMO_CONSTRAINTS, DEMO_READINESS, resolveMuscleSplit, CURATED_TECHNIQUE,
} from '@fit/shared/data';
import { fatigueStatusBand } from '@fit/domain';
import { translateName, MUSCLE_MAP, EQUIPMENT_MAP } from './translate.js';
import { syncCatalogExtras } from '../src/catalog-extra.js';

const prisma = new PrismaClient();
const HERE = dirname(fileURLToPath(import.meta.url));

/** Текст-полотно → шаги по предложениям. Датасет пишет их аккуратно («. » — граница). */
function splitSteps(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 0);
}

// Гифки: зеркало ExerciseDB-медиа (файлы закоммичены в bootstrapping-lab/exercisedb-api).
// ⚠ правовой статус медиа спорный — для белого продакшна замените на свой бакет.
const MEDIA_BASE = process.env.EXERCISE_MEDIA_BASE_URL
  ?? 'https://cdn.jsdelivr.net/gh/bootstrapping-lab/exercisedb-api@main/media';

// таксономия ExerciseDB target → наши слаги
const XDB_MUSCLE: Record<string, string> = {
  abs: 'abs', pectorals: 'chest', biceps: 'biceps', glutes: 'glutes', delts: 'shoulders',
  triceps: 'triceps', 'upper back': 'back', lats: 'lats', calves: 'calves', quads: 'quads',
  forearms: 'forearms', hamstrings: 'hamstrings', spine: 'lower_back', traps: 'traps',
  adductors: 'adductors', abductors: 'abductors', 'serratus anterior': 'chest',
  'levator scapulae': 'traps', 'lower back': 'lower_back', 'hip flexors': 'abs',
  obliques: 'obliques', shoulders: 'shoulders',
};
const XDB_EQUIPMENT: Record<string, string> = {
  'body weight': 'bodyweight', dumbbell: 'dumbbells', cable: 'cable', barbell: 'barbell',
  'leverage machine': 'machine', band: 'resistance_band', 'smith machine': 'smith_machine',
  kettlebell: 'kettlebell', weighted: 'bodyweight', 'stability ball': 'medicine_ball',
  'ez barbell': 'barbell', assisted: 'machine', 'sled machine': 'machine',
  'medicine ball': 'medicine_ball', rope: 'cable', 'wheel roller': 'bodyweight',
  hammer: 'machine', 'trap bar': 'barbell', 'olympic barbell': 'barbell',
  'bosu ball': 'medicine_ball', 'resistance band': 'resistance_band', 'skierg machine': 'cardio_machine',
  'upper body ergometer': 'cardio_machine', 'elliptical machine': 'cardio_machine',
  'stationary bike': 'cardio_machine', 'stepmill machine': 'cardio_machine', tire: 'bodyweight',
};

/**
 * Пишет ExerciseMuscle честной разбивкой (см. @fit/shared/data/muscle-splits) вместо
 * плоских 1.0 у первичных / 0.5 у вторичных. Порядок — по убыванию доли: от него
 * зависит categoryOf() на API (смотрит на primaryMuscles[0]), поэтому самая
 * нагруженная мышца всегда идёт первой и involvement='primary'.
 */
async function writeMuscleLinks(
  exerciseId: string,
  nameEn: string,
  primary: string[],
  secondary: string[],
  muscleBySlug: Map<string, { id: string; slug: string }>,
) {
  await prisma.exerciseMuscle.deleteMany({ where: { exerciseId } });
  const split = resolveMuscleSplit(nameEn, primary, secondary);
  const entries = Object.entries(split).sort((a, b) => b[1] - a[1]);
  for (const [i, [slug, contribution]] of entries.entries()) {
    const mg = muscleBySlug.get(slug);
    if (!mg) continue;
    const involvement = i === 0 || contribution >= 0.3 ? 'primary' : 'secondary';
    await prisma.exerciseMuscle.create({ data: { exerciseId, muscleGroupId: mg.id, involvement, contribution } });
  }
}

interface XdbExercise {
  id: string;
  name: string;
  target: string;
  secondary: string[];
  equipment: string | null;
  media_id: string;
  instructions_ru: string;
}

/** Полный каталог: 1324 упражнения ExerciseDB (RU-названия, RU-инструкции, гифки). */
async function seedFullCatalog(muscleBySlug: Map<string, { id: string; slug: string }>) {
  const raw = JSON.parse(readFileSync(join(HERE, 'data/exercisedb.json'), 'utf8')) as XdbExercise[];
  // кураторские 40 уже несут эти же гифки — не дублируем
  const curatedGifIds = new Set(
    EXERCISES.map((e) => e.mediaId).filter((m): m is string => Boolean(m?.startsWith('g:'))).map((m) => m.slice(2)),
  );
  const list = raw.filter((e) => !curatedGifIds.has(e.media_id));
  console.log(`Seeding full catalog: ${list.length} exercises from ExerciseDB dataset…`);

  let done = 0;
  for (const fx of list) {
    const primarySlug = XDB_MUSCLE[fx.target];
    if (!primarySlug) continue; // кардио и пр. без целевой мышцы — мимо движка
    const nameRu = translateName(fx.name);
    const secondary = [...new Set(fx.secondary.map((m) => XDB_MUSCLE[m]).filter((s): s is string => Boolean(s)))]
      .filter((s) => s !== primarySlug);

    const xid = `xdb_${fx.id}`;
    const created = await prisma.exercise.upsert({
      where: { slug: xid },
      update: { nameRu, nameEn: fx.name },
      create: {
        id: xid, slug: xid, nameRu, nameEn: fx.name,
        movementType: null,
        equipment: [XDB_EQUIPMENT[fx.equipment ?? ''] ?? 'bodyweight'],
        isBodyweight: (fx.equipment ?? '') === 'body weight',
      },
    });

    await writeMuscleLinks(created.id, fx.name, [primarySlug], secondary, muscleBySlug);

    // алиасы для текстового парсера: RU + EN в нижнем регистре
    await prisma.exerciseAlias.deleteMany({ where: { exerciseId: created.id } });
    for (const alias of new Set([nameRu.toLowerCase(), fx.name.toLowerCase()])) {
      await prisma.exerciseAlias.create({ data: { exerciseId: created.id, alias, language: 'ru' } });
    }

    await prisma.exerciseTechniqueMedia.deleteMany({ where: { exerciseId: created.id } });
    await prisma.exerciseTechniqueMedia.create({
      data: {
        exerciseId: created.id, source: 'dataset', status: 'published', isPrimary: true,
        externalUrl: `${MEDIA_BASE}/${fx.media_id}.gif`,
        description: fx.instructions_ru || null, // RU-техника выполнения (легаси-полотно)
        techniqueJson: fx.instructions_ru
          ? ({ steps: splitSteps(fx.instructions_ru) } as unknown as Prisma.InputJsonValue)
          : undefined,
        storageProvider: 'telegram_only', mimeType: 'image/gif',
      },
    });
    done += 1;
    if (done % 200 === 0) console.log(`  …${done}/${list.length}`);
  }
  console.log(`  full catalog done: ${done}`);
}

async function main() {
  console.log('Seeding muscle groups…');
  for (const m of MUSCLE_GROUPS) {
    await prisma.muscleGroup.upsert({
      where: { slug: m.slug },
      update: { nameRu: m.nameRu, nameEn: m.nameEn, parentSlug: m.parentSlug },
      create: { slug: m.slug, nameRu: m.nameRu, nameEn: m.nameEn, parentSlug: m.parentSlug },
    });
  }
  const muscleBySlug = new Map((await prisma.muscleGroup.findMany()).map((m) => [m.slug, m]));

  console.log('Seeding exercises…');
  const aliasesByExercise = new Map<string, string[]>();
  for (const [alias, exId] of Object.entries(EXERCISE_ALIASES)) {
    aliasesByExercise.set(exId, [...(aliasesByExercise.get(exId) ?? []), alias]);
  }

  for (const ex of EXERCISES) {
    const created = await prisma.exercise.upsert({
      where: { slug: ex.slug },
      update: {
        nameRu: ex.nameRu, nameEn: ex.nameEn, movementType: ex.movementType, equipment: ex.equipment,
        isBodyweight: ex.equipment.includes('bodyweight'),
      },
      create: {
        // stable id from shared data — BASE_WEIGHTS/aliases lookups must work in live mode too
        id: ex.id,
        slug: ex.slug, nameRu: ex.nameRu, nameEn: ex.nameEn, movementType: ex.movementType,
        equipment: ex.equipment, isBodyweight: ex.equipment.includes('bodyweight'),
      },
    });

    // muscle links
    await writeMuscleLinks(created.id, ex.nameEn, ex.primaryMuscles, ex.secondaryMuscles, muscleBySlug);

    // aliases
    await prisma.exerciseAlias.deleteMany({ where: { exerciseId: created.id } });
    for (const alias of aliasesByExercise.get(ex.id) ?? []) {
      await prisma.exerciseAlias.create({ data: { exerciseId: created.id, alias, language: 'ru' } });
    }

    // technique media: mediaId 'g:<id>' → гифка с MEDIA_BASE (см. ⚠ о правах выше).
    // Курированные 40 раньше вообще не получали строку techniqueJson, если их mediaId
    // не начинался с 'g:' (сейчас так у всех 40 — это плоские id free-exercise-db,
    // не гифки) — у них не было техники вообще. Теперь пишем строку всегда, когда
    // есть текст техники (CURATED_TECHNIQUE), даже без картинки.
    await prisma.exerciseTechniqueMedia.deleteMany({ where: { exerciseId: created.id } });
    const technique = CURATED_TECHNIQUE[ex.id];
    if (ex.mediaId?.startsWith('g:') || technique) {
      await prisma.exerciseTechniqueMedia.create({
        data: {
          exerciseId: created.id, source: 'dataset', status: 'published', isPrimary: true,
          externalUrl: ex.mediaId?.startsWith('g:') ? `${MEDIA_BASE}/${ex.mediaId.slice(2)}.gif` : null,
          description: technique ? technique.steps.join(' ') : null,
          techniqueJson: technique ? (technique as unknown as Prisma.InputJsonValue) : undefined,
          storageProvider: 'telegram_only', mimeType: ex.mediaId?.startsWith('g:') ? 'image/gif' : null,
        },
      });
    }
  }

  await seedFullCatalog(muscleBySlug);
  const extras = await syncCatalogExtras(prisma);
  console.log(`  catalog extras (Everkinetic + free-exercise-db): +${extras}`);

  console.log('Seeding billing plans…');
  // -1 => unlimited (entitlements.ts convention)
  const ENTITLEMENTS: Record<string, Record<string, number>> = {
    start: { ai_text_parse_monthly_limit: 5, ai_workout_generation_monthly_limit: 0 },
    pro: { ai_text_parse_monthly_limit: -1, ai_workout_generation_monthly_limit: -1 },
    studio: { ai_text_parse_monthly_limit: -1, ai_workout_generation_monthly_limit: -1 },
  };
  for (const p of PLANS) {
    const plan = await prisma.plan.upsert({
      where: { code: p.code },
      update: { name: p.name, priceMonthlyRub: p.priceMonthlyRub },
      create: { code: p.code, name: p.name, priceMonthlyRub: p.priceMonthlyRub },
    });
    const ents: Record<string, number> = { max_clients: p.maxClients, ...(ENTITLEMENTS[p.code] ?? {}) };
    for (const [key, value] of Object.entries(ents)) {
      await prisma.planEntitlement.upsert({
        where: { planId_key: { planId: plan.id, key } },
        update: { value },
        create: { planId: plan.id, key, value },
      });
    }
  }

  console.log('Seeding demo tenant + coach + clients…');
  const tenant = await prisma.tenant.upsert({
    where: { id: 't_demo' },
    update: {},
    create: { id: 't_demo', name: 'Илья · Персональный тренинг', type: 'solo_coach' },
  });
  // upsert by telegramUserId: the dev auth fallback may have already auto-created this user
  const user = await prisma.user.upsert({
    where: { telegramUserId: '100200300' },
    update: { displayName: 'Илья Тренер' },
    create: { id: 'u_demo', displayName: 'Илья Тренер', telegramUserId: '100200300' },
  });
  await prisma.tenantMembership.upsert({
    where: { tenantId_userId: { tenantId: tenant.id, userId: user.id } },
    update: { role: 'owner' },
    create: { tenantId: tenant.id, userId: user.id, role: 'owner', status: 'active' },
  });
  const coach = await prisma.coachProfile.upsert({
    where: { id: 'coach_demo' },
    update: {},
    create: { id: 'coach_demo', tenantId: tenant.id, userId: user.id, defaultLanguage: 'ru' },
  });

  await prisma.subscription.upsert({
    where: { id: 'sub_demo' },
    update: {},
    create: {
      id: 'sub_demo', tenantId: tenant.id, planCode: 'pro', status: 'active', provider: 'yookassa',
      currentPeriodStart: new Date('2026-06-28'), currentPeriodEnd: new Date('2026-07-28'),
    },
  });

  for (const c of DEMO_CLIENTS) {
    const client = await prisma.client.upsert({
      where: { id: c.id },
      update: {},
      create: {
        id: c.id, tenantId: tenant.id, coachId: coach.id, fullName: c.fullName, sex: c.sex,
        heightCm: c.heightCm ?? null, currentWeightKg: c.currentWeightKg ?? null,
        experienceLevel: c.experienceLevel, primaryGoal: c.primaryGoal, environment: c.environment,
        notes: c.notes ?? null, status: 'active',
      },
    });
    for (const con of DEMO_CONSTRAINTS[c.id] ?? []) {
      await prisma.clientConstraint.create({
        data: { tenantId: tenant.id, clientId: client.id, type: con.type, description: con.description, bodyPart: con.bodyPart ?? null },
      });
    }
    // readiness snapshot
    const raw = DEMO_READINESS[c.id] ?? {};
    await prisma.readinessScore.deleteMany({ where: { clientId: client.id } });
    for (const [slug, score] of Object.entries(raw)) {
      const mg = muscleBySlug.get(slug);
      if (mg && typeof score === 'number') {
        await prisma.readinessScore.create({
          data: { tenantId: tenant.id, clientId: client.id, muscleGroupId: mg.id, score, status: fatigueStatusBand(score) },
        });
      }
    }
  }

  console.log('✅ Seed complete.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
