/**
 * Посмотреть, какую программу составит генератор для заданного человека — без интерфейса.
 *
 * Зачем: качество программ — главное в приложении, а проверять его через мастер
 * долго. Скрипт заводит временного клиента, собирает черновик программы тем же
 * кодом, что и кнопка «Составить с ИИ», печатает сводку и удаляет клиента.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/try-program.ts [профиль] [модель]
 *
 * Профили: glutes (девушка 60 кг, ноги и ягодицы, 4 дня) — по умолчанию; general
 * (мужчина 80 кг, без акцента, 3 дня); upper (мужчина 75 кг, грудь и спина, 4 дня).
 * Ключ ИИ берётся из .env (только ANTHROPIC_* и AI_MODEL*); без него — правила без ИИ.
 * Модель можно подменить вторым аргументом (например, claude-sonnet-5-5).
 *
 * ⚠️ Создаёт и удаляет свои записи по точным id — не запускайте на боевой базе.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
delete process.env.MEDIA_CHAT_ID;
try {
  const env = readFileSync(fileURLToPath(new URL('../../../.env', import.meta.url)), 'utf8');
  for (const line of env.split('\n')) {
    const m = /^(ANTHROPIC_API_KEY|ANTHROPIC_BASE_URL|AI_MODEL|AI_MODEL_PARSE|AI_MODEL_PROGRAM)=(.*)$/.exec(line.trim());
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.trim();
  }
} catch { /* без .env — правила без ИИ */ }
const profile = process.argv[2] ?? 'glutes';
if (process.argv[3]) process.env.AI_MODEL_PROGRAM = process.argv[3];

const { prisma } = await import('@fit/db');
const { buildProgramDraft } = await import('../src/programs.js');
const { ProgramRequestSchema } = await import('@fit/shared');
const { weeklyMuscleSets, MUSCLE_RU } = await import('@fit/domain');

const PROFILES = {
  glutes: {
    client: { fullName: 'Проверка Ягодицы', sex: 'female', currentWeightKg: 60, heightCm: 166, experienceLevel: 'beginner', environment: 'gym', primaryGoal: 'Ягодицы и ноги' },
    req: { weeks: 12, daysPerWeek: 4, minutesPerSession: 60, focus: ['Ноги', 'Ягодицы'] },
  },
  general: {
    client: { fullName: 'Проверка Общая', sex: 'male', currentWeightKg: 80, heightCm: 180, experienceLevel: 'intermediate', environment: 'gym', primaryGoal: 'Здоровье' },
    req: { weeks: 12, daysPerWeek: 3, minutesPerSession: 60, focus: [] },
  },
  upper: {
    client: { fullName: 'Проверка Верх', sex: 'male', currentWeightKg: 75, heightCm: 178, experienceLevel: 'intermediate', environment: 'gym', primaryGoal: 'Масса' },
    req: { weeks: 12, daysPerWeek: 4, minutesPerSession: 75, focus: ['Грудь', 'Спина'] },
  },
} as const;
const p = PROFILES[profile as keyof typeof PROFILES] ?? PROFILES.glutes;

const tenant = await prisma.tenant.create({ data: { name: `Проверка программы ${profile}` } });
const user = await prisma.user.create({ data: { displayName: 'Тренер проверки' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: user.id } });
const client = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, ...p.client } });

try {
  const meta: { model?: string; usage?: { inputTokens: number; outputTokens: number }; fallback?: string } = {};
  const t0 = Date.now();
  const draft = await buildProgramDraft({ tenantId: tenant.id, userId: user.id, role: 'owner' }, client, ProgramRequestSchema.parse(p.req), meta);
  const sec = Math.round((Date.now() - t0) / 100) / 10;
  console.log(`\n=== ${profile}: ${draft.title}  (${draft.meta.source}, ${meta.model ?? 'без ИИ'}${meta.fallback && meta.fallback !== 'none' ? `, запасной путь: ${meta.fallback}` : ''}, ${sec} с${meta.usage ? `, токены ${meta.usage.inputTokens}/${meta.usage.outputTokens}` : ''})`);
  const fmt = (kg: number | null) => (kg == null ? '' : ` · ${String(kg).replace('.', ',')} кг`);
  const w1 = draft.weeks[0]!;
  w1.days.forEach((d, i) => {
    console.log(`\nДень ${i + 1}: ${d.title}  [${d.focus.join(' · ')}]`);
    for (const e of d.exercises) {
      const reps = e.repsMin != null && e.repsMax != null && e.repsMin !== e.repsMax ? `${e.repsMin}–${e.repsMax}` : String(e.reps);
      console.log(`  ${e.role?.padEnd(9) ?? ''} ${e.name} — ${e.sets}×${reps}${fmt(e.weightKg)}${e.targetRpe != null ? ` · RPE ${e.targetRpe}` : ''}`);
    }
  });
  // объём по мышцам за рабочую неделю (вторую: первая — вход)
  const ex = await prisma.exercise.findMany({
    where: { id: { in: [...new Set(draft.weeks.flatMap((w) => w.days.flatMap((d) => d.exercises.map((e) => e.exerciseId))))] } },
    include: { muscles: { include: { muscleGroup: true } } },
  });
  const musclesOf = (id: string) => {
    const e = ex.find((x) => x.id === id);
    return e ? { primary: e.muscles.filter((m) => m.involvement === 'primary').map((m) => m.muscleGroup.slug), secondary: e.muscles.filter((m) => m.involvement === 'secondary').map((m) => m.muscleGroup.slug) } : null;
  };
  const wk = draft.weeks[1] ?? w1;
  const vol = weeklyMuscleSets(wk.days.map((d) => ({ exercises: d.exercises.map((e) => ({ exerciseId: e.exerciseId, role: e.role ?? 'accessory', sets: e.sets })) })), musclesOf);
  console.log(`\nПодходов в неделю по мышцам (неделя ${wk.week}): ${[...vol.entries()].sort((a, b) => b[1] - a[1]).map(([m, v]) => `${MUSCLE_RU[m] ?? m} ${Math.round(v * 10) / 10}`).join(', ')}`);
  // периодизация: фаза, запас и вес первой базы по неделям
  const firstMain = w1.days.flatMap((d) => d.exercises).find((e) => e.role === 'main' && e.weightKg != null);
  if (firstMain) {
    console.log(`\n${firstMain.name} по неделям: ${draft.weeks.map((w) => {
      const e = w.days.flatMap((d) => d.exercises).find((x) => x.exerciseId === firstMain.exerciseId);
      return `${w.week}:${w.phase?.[0] ?? '?'} ${e ? `${e.sets}×${e.repsMin}–${e.repsMax}${fmt(e.weightKg).replace(' · ', ' ')}` : '—'}`;
    }).join(' | ')}`);
  }
  if (draft.meta.warnings?.length) console.log(`\nПредупреждения: ${draft.meta.warnings.join(' / ')}`);
  console.log(`\nПояснение: ${draft.meta.explanation}`);
} finally {
  await prisma.client.delete({ where: { id: client.id } }).catch(() => undefined);
  await prisma.coachProfile.delete({ where: { id: coach.id } }).catch(() => undefined);
  await prisma.tenantMembership.deleteMany({ where: { tenantId: tenant.id, userId: user.id } }).catch(() => undefined);
  await prisma.tenant.delete({ where: { id: tenant.id } }).catch(() => undefined);
  await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
  await prisma.$disconnect();
}
