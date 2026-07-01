/**
 * Seed: muscle groups, exercises (+aliases, +muscle links, +technique media),
 * billing plans/entitlements, and a demo tenant/coach/clients with readiness.
 * Run: pnpm --filter @fit/db seed  (requires DATABASE_URL).
 */
import { PrismaClient } from '@prisma/client';
import {
  MUSCLE_GROUPS, EXERCISES, EXERCISE_ALIASES, PLANS,
  DEMO_CLIENTS, DEMO_CONSTRAINTS, DEMO_READINESS,
} from '@fit/shared/data';
import { fatigueStatusBand } from '@fit/domain';

const prisma = new PrismaClient();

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

    // technique media. The public dataset mirror (hasaneyldrm/exercises-dataset) is
    // NON-COMMERCIAL — it may only be used in dev. For production, set
    // EXERCISE_MEDIA_BASE_URL to your own licensed storage (S3/R2); otherwise media is skipped.
    const mediaBase = process.env.EXERCISE_MEDIA_BASE_URL
      ?? (process.env.NODE_ENV !== 'production'
        ? 'https://cdn.jsdelivr.net/gh/hasaneyldrm/exercises-dataset@main/videos'
        : null);
    if (ex.mediaId && mediaBase) {
      await prisma.exerciseTechniqueMedia.create({
        data: {
          exerciseId: created.id, source: 'dataset', status: 'published', isPrimary: true,
          externalUrl: `${mediaBase}/${ex.mediaId}.gif`,
          storageProvider: 'telegram_only', mimeType: 'image/gif',
        },
      });
    } else if (ex.mediaId) {
      console.log(`  media skipped for ${ex.slug} (set EXERCISE_MEDIA_BASE_URL for production media)`);
    }
  }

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
