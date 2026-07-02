/**
 * Seed: muscle groups, exercises (+aliases, +muscle links, +technique media),
 * billing plans/entitlements, and a demo tenant/coach/clients with readiness.
 * Run: pnpm --filter @fit/db seed  (requires DATABASE_URL).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import {
  MUSCLE_GROUPS, EXERCISES, EXERCISE_ALIASES, PLANS,
  DEMO_CLIENTS, DEMO_CONSTRAINTS, DEMO_READINESS,
} from '@fit/shared/data';
import { fatigueStatusBand } from '@fit/domain';
import { translateName, MUSCLE_MAP, EQUIPMENT_MAP } from './translate.js';

const prisma = new PrismaClient();
const HERE = dirname(fileURLToPath(import.meta.url));

// free-exercise-db media (PUBLIC DOMAIN). Можно переопределить своим бакетом.
const MEDIA_BASE = process.env.EXERCISE_MEDIA_BASE_URL
  ?? 'https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@main/exercises';

interface FreeExercise {
  id: string;
  name: string;
  force: string | null;
  equipment: string | null;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  images: string[];
  category: string;
}

/** Полный каталог: 873 упражнения free-exercise-db с RU-названиями и медиа. */
async function seedFullCatalog(muscleBySlug: Map<string, { id: string; slug: string }>) {
  const raw = JSON.parse(readFileSync(join(HERE, 'data/free-exercise-db.json'), 'utf8')) as FreeExercise[];
  // кураторские 40 уже замаплены на эти id — не дублируем их в каталоге
  const curatedMediaIds = new Set(EXERCISES.map((e) => e.mediaId).filter(Boolean));
  const list = raw.filter((e) => !curatedMediaIds.has(e.id) && e.category !== 'stretching');
  console.log(`Seeding full catalog: ${list.length} exercises from free-exercise-db…`);

  let done = 0;
  for (const fx of list) {
    const nameRu = translateName(fx.name);
    const primary = [...new Set(fx.primaryMuscles.map((m) => MUSCLE_MAP[m]).filter(Boolean))];
    const secondary = [...new Set(fx.secondaryMuscles.map((m) => MUSCLE_MAP[m]).filter(Boolean))]
      .filter((s) => !primary.includes(s));
    if (primary.length === 0) continue; // без целевой мышцы упражнение бесполезно для движка

    const created = await prisma.exercise.upsert({
      where: { slug: fx.id },
      update: { nameRu, nameEn: fx.name },
      create: {
        id: fx.id, slug: fx.id, nameRu, nameEn: fx.name,
        movementType: fx.force === 'push' || fx.force === 'pull' ? fx.force : null,
        equipment: [EQUIPMENT_MAP[fx.equipment ?? 'other'] ?? 'bodyweight'],
        isBodyweight: (fx.equipment ?? '') === 'body only',
      },
    });

    await prisma.exerciseMuscle.deleteMany({ where: { exerciseId: created.id } });
    for (const slug of primary) {
      const mg = muscleBySlug.get(slug);
      if (mg) await prisma.exerciseMuscle.create({ data: { exerciseId: created.id, muscleGroupId: mg.id, involvement: 'primary', contribution: 1.0 } });
    }
    for (const slug of secondary) {
      const mg = muscleBySlug.get(slug);
      if (mg) await prisma.exerciseMuscle.create({ data: { exerciseId: created.id, muscleGroupId: mg.id, involvement: 'secondary', contribution: 0.5 } });
    }

    // алиасы для текстового парсера: RU + EN в нижнем регистре
    await prisma.exerciseAlias.deleteMany({ where: { exerciseId: created.id } });
    const aliases = new Set([nameRu.toLowerCase(), fx.name.toLowerCase()]);
    for (const alias of aliases) {
      await prisma.exerciseAlias.create({ data: { exerciseId: created.id, alias, language: 'ru' } });
    }

    await prisma.exerciseTechniqueMedia.deleteMany({ where: { exerciseId: created.id } });
    if (fx.images.length > 0) {
      await prisma.exerciseTechniqueMedia.create({
        data: {
          exerciseId: created.id, source: 'dataset', status: 'published', isPrimary: true,
          externalUrl: `${MEDIA_BASE}/${fx.id}/0.jpg`,
          storageProvider: 'telegram_only', mimeType: 'image/jpeg',
        },
      });
    }
    done += 1;
    if (done % 150 === 0) console.log(`  …${done}/${list.length}`);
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
    await prisma.exerciseMuscle.deleteMany({ where: { exerciseId: created.id } });
    for (const slug of ex.primaryMuscles) {
      const mg = muscleBySlug.get(slug);
      if (mg) await prisma.exerciseMuscle.create({ data: { exerciseId: created.id, muscleGroupId: mg.id, involvement: 'primary', contribution: 1.0 } });
    }
    for (const slug of ex.secondaryMuscles) {
      const mg = muscleBySlug.get(slug);
      if (mg) await prisma.exerciseMuscle.create({ data: { exerciseId: created.id, muscleGroupId: mg.id, involvement: 'secondary', contribution: 0.5 } });
    }

    // aliases
    await prisma.exerciseAlias.deleteMany({ where: { exerciseId: created.id } });
    for (const alias of aliasesByExercise.get(ex.id) ?? []) {
      await prisma.exerciseAlias.create({ data: { exerciseId: created.id, alias, language: 'ru' } });
    }

    // technique media — free-exercise-db (yuhonas), PUBLIC DOMAIN (Unlicense):
    // легально для коммерческого использования. mediaId = id упражнения в датасете,
    // кадры техники: <base>/<mediaId>/0.jpg и /1.jpg.
    await prisma.exerciseTechniqueMedia.deleteMany({ where: { exerciseId: created.id } });
    if (ex.mediaId) {
      await prisma.exerciseTechniqueMedia.create({
        data: {
          exerciseId: created.id, source: 'dataset', status: 'published', isPrimary: true,
          externalUrl: `${MEDIA_BASE}/${ex.mediaId}/0.jpg`,
          storageProvider: 'telegram_only', mimeType: 'image/jpeg',
        },
      });
    }
  }

  await seedFullCatalog(muscleBySlug);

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
