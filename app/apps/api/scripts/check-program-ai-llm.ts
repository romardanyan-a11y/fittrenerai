/**
 * Путь генератора программ С МОДЕЛЬЮ — без настоящей модели.
 *
 * Поднимаем локальную заглушку OpenAI-совместимого /v1/chat/completions (так
 * ходит gemini через provod.ai) и отдаём заранее собранный недельный шаблон.
 * Проверяем то, что зависит от кода, а не от модели: чужие id вырезаются,
 * повторы в дне убираются, веса считаются от 1ПМ, а негодный ответ (не то
 * число дней) откатывается на шаблон по правилам, а не роняет запрос.
 *
 *   DATABASE_URL=postgresql://... pnpm check:program-llm
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import http from 'node:http';
import { prisma } from '@fit/db';

const LLM_PORT = 8796;
let mode: 'good' | 'wrong-days' = 'good';
let lastPrompt = '';
const fake = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (ch) => { raw += ch; });
  req.on('end', () => {
    const body = JSON.parse(raw) as { messages: { role: string; content: string }[] };
    lastPrompt = body.messages.map((m) => m.content).join('\n');
    const user = JSON.parse(body.messages.find((m) => m.role === 'user')!.content) as { daysPerWeek: number; candidates: { id: string }[] };
    const ids = user.candidates.map((c) => c.id);
    const days = Array.from({ length: mode === 'good' ? user.daysPerWeek : user.daysPerWeek + 1 }, (_, i) => ({
      title: `День ${i + 1}`,
      focus: ['тест'],
      exercises: [
        { exerciseId: i === 0 ? 'ex_bench_press' : ids[i]!, role: 'main', sets: 5, reps: 5, restSeconds: 180, note: 'пауза на груди', altExerciseId: null },
        { exerciseId: 'ex_выдуманное', role: 'accessory', sets: 3, reps: 12, restSeconds: null, note: '', altExerciseId: null },
        { exerciseId: ids[10 + i]!, role: 'accessory', sets: 3, reps: 12, restSeconds: null, note: '', altExerciseId: 'ex_тоже_выдуманное' },
        { exerciseId: ids[10 + i]!, role: 'accessory', sets: 3, reps: 12, restSeconds: null, note: '', altExerciseId: null },
        { exerciseId: ids[20 + i]!, role: 'core', sets: 3, reps: 15, restSeconds: 45, note: '', altExerciseId: null },
      ],
    }));
    const content = JSON.stringify({ title: 'Силовой блок', explanation: 'Верх/низ, жим дважды в неделю.', days, warnings: [] });
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }));
  });
});
await new Promise<void>((r) => fake.listen(LLM_PORT, '127.0.0.1', () => r()));

process.env.ANTHROPIC_API_KEY = 'fake-key';
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${LLM_PORT}`;
process.env.AI_MODEL = 'gemini-2.5-flash';
process.env.NODE_ENV ||= 'development';
const PORT = 8795;
process.env.PORT = String(PORT);

const { issueToken } = await import('../src/auth.js');
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const post = async (path: string, token: string, body: unknown) => {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return (await res.json()) as { data: any; error: any };
};

const tenant = await prisma.tenant.create({ data: { name: 'Проверка генератора с моделью' } });
await prisma.subscription.create({ data: { tenantId: tenant.id, planCode: 'pro', status: 'active', currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000) } });
const coachUser = await prisma.user.create({ data: { displayName: 'Тренер' } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const client = await prisma.client.create({
  data: { tenantId: tenant.id, coachId: coach.id, fullName: 'Атлет', sex: 'male', currentWeightKg: 105, experienceLevel: 'advanced', environment: 'gym' },
});
await prisma.clientConstraint.create({ data: { tenantId: tenant.id, clientId: client.id, type: 'avoid_exercise', description: 'Становая тяга' } });
const token = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });

console.log('ответ модели разбирается и чистится:');
const r = await post(`/clients/${client.id}/program/ai`, token, { weeks: 8, daysPerWeek: 3, style: 'strength', note: 'Клиент жмёт 200 кг' });
const d = r.json ?? r;
const draft = (d as any).data;
expect('без ошибки', (d as any).error, null);
expect('источник — модель', draft?.meta?.source, 'ai');
expect('название и пояснение от модели', [draft?.title, draft?.meta?.explanation], ['Силовой блок', 'Верх/низ, жим дважды в неделю.']);
const day1 = draft?.weeks?.[0]?.days?.[0]?.exercises ?? [];
expect('выдуманный id вырезан, повтор в дне убран', day1.length, 3);
expect('выдуманная замена обнулена', day1.some((e: any) => e.exerciseId.includes('выдуман')), false);
const bench = day1.find((e: any) => e.exerciseId === 'ex_bench_press');
expect('жим от 200 кг: 1-я неделя ≥ 150', (bench?.weightKg ?? 0) >= 150, true);
// перед первой тяжёлой базой дня код ставит разминку, подсказка модели — после неё
expect('подсказка модели сохранена (после разминки)', [bench?.note?.startsWith('Сначала 2–3 разминочных'), bench?.note?.endsWith('пауза на груди')], [true, true]);
expect('8 недель развёрнуто кодом', draft?.weeks?.length, 8);
// силовые модели не нужны (веса считает код), а со списком «присед, жим, становая» она
// ставила именно их — девушке с акцентом на ягодицы доставался жим лёжа
expect('в промпте нет силовых клиента', [lastPrompt.includes('Жим лёжа 200'), /1ПМ в кг/.test(lastPrompt)], [false, false]);
expect('в промпте — «обязательных упражнений нет»', lastPrompt.includes('Обязательных упражнений нет'), true);
expect('в промпте — пожелание тренера целиком', lastPrompt.includes('Клиент жмёт 200 кг'), true);
expect('запрет тренера вырезан из кандидатов', /"id":"ex_deadlift"/.test(lastPrompt), false);

console.log('акцент на ноги и ягодицы: каркас в запросе, дни — по мышцам:');
const g = await post(`/clients/${client.id}/program/ai`, token, { weeks: 8, daysPerWeek: 4, focus: ['Ноги', 'Ягодицы'] });
expect('  без ошибки', g.error ?? null, null);
expect('  в запросе — акцент и каркас недели', [lastPrompt.includes('АКЦЕНТ'), lastPrompt.includes('ягодицы и задняя поверхность бедра')], [true, true]);
const gDays: any[] = g.data?.weeks?.[0]?.days ?? [];
expect('  названия дней — по мышцам, а не «День N» от модели', [gDays.length, gDays.some((d) => /^День \d/.test(d.title))], [4, false]);
expect('  объём по мышцам — для экрана тренера, акцент отмечен', (g.data?.meta?.volume?.rows ?? []).some((r: any) => r.muscle === 'glutes' && r.focus), true);

console.log('негодный ответ — откат на шаблон по правилам:');
mode = 'wrong-days';
const bad = await post(`/clients/${client.id}/program/ai`, token, { weeks: 4, daysPerWeek: 3, style: 'hypertrophy' });
expect('без ошибки', bad.error, null);
expect('источник — правила', bad.data?.meta?.source, 'rules');
expect('3 дня', bad.data?.weeks?.[0]?.days?.length, 3);

await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.session.deleteMany({ where: { userId: coachUser.id } });
await prisma.user.delete({ where: { id: coachUser.id } });
await prisma.$disconnect();
fake.close();

console.log(failed === 0 ? '\nПуть с моделью работает как задумано.' : `\nПровалено проверок: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
