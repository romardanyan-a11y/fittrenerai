/**
 * Еда через чат бота и вечернее напоминание — на живой базе, с подменёнными Telegram и ИИ.
 *
 * Суть не в чистой функции, а в цепочке «вебхук → скачать фото → модель → записи в базе →
 * ответ с кнопками → нажатие кнопки», поэтому отдельный скрипт. Наружу ничего не уходит:
 * запросы к Telegram и к модели перехватываются и записываются.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/api exec tsx scripts/check-food-bot.ts
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import Fastify from 'fastify';
import { prisma } from '@fit/db';

type Json = Record<string, unknown>;
const tg: Array<{ method: string; body: Json }> = [];
const ai: Json[] = [];
let aiAnswer: Json = {
  items: [
    { name: 'гречка', grams: 180, kcal: 198, protein: 7, fat: 2, carbs: 38 },
    { name: 'котлета', grams: 120, kcal: 260, protein: 20, fat: 18, carbs: 6 },
  ],
  note: 'Масла не видно',
  notFood: false,
};
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  const u = String(url);
  if (u.startsWith('https://api.telegram.org/file/')) {
    return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), { headers: { 'content-type': 'image/jpeg' } });
  }
  if (u.startsWith('https://api.telegram.org/')) {
    const method = u.split('/').pop()!;
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Json) : {};
    tg.push({ method, body });
    const result = method === 'getFile' ? { file_path: 'photos/plate.jpg' } : { message_id: 77 };
    return new Response(JSON.stringify({ ok: true, result }), { headers: { 'content-type': 'application/json' } });
  }
  if (u.startsWith('http://ai.fake')) {
    ai.push(JSON.parse(String(init?.body ?? '{}')) as Json);
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(aiAnswer) } }],
      usage: { prompt_tokens: 900, completion_tokens: 120 },
    }), { headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
}) as typeof fetch;

// ненастоящие ключи: всё, что ушло бы наружу, перехвачено выше
process.env.TELEGRAM_BOT_TOKEN = 'local-fake-token';
process.env.ANTHROPIC_API_KEY = 'fake-key';
process.env.ANTHROPIC_BASE_URL = 'http://ai.fake';
process.env.AI_MODEL_VISION = 'gemini-2.5-flash';
delete process.env.MEDIA_CHAT_ID;
process.env.NODE_ENV = 'development';

const { registerTelegram } = await import('../src/telegram-bot.js');
const { registerNutrition, runFoodReminders, nutritionContext } = await import('../src/nutrition.js');
const { mealSlotAt } = await import('@fit/domain');
const { localHour } = await import('../src/time.js');

const app = Fastify();
registerTelegram(app);
registerNutrition(app);
await app.ready();

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const hook = (update: Json) => app.inject({ method: 'POST', url: '/telegram/webhook', payload: update });
const waitFor = async (cond: () => Promise<boolean>) => {
  for (let i = 0; i < 50; i += 1) {
    if (await cond()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};
const lastSend = () => [...tg].reverse().find((t) => t.method === 'sendMessage')?.body ?? {};

const stamp = Date.now() % 1_000_000;
const tgId = 910_000_000 + stamp;
const strangerTg = tgId + 1;
const unknownTg = tgId + 2;
const tenant = await prisma.tenant.create({ data: { name: 'Проверка еды в боте', type: 'self' } });
const user = await prisma.user.create({ data: { displayName: 'Ем', telegramUserId: String(tgId) } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: user.id } });
const client = await prisma.client.create({
  data: { tenantId: tenant.id, coachId: coach.id, userId: user.id, fullName: 'Ем Сам', timeZone: 'Europe/Moscow', currentWeightKg: 70 },
});
const stranger = await prisma.user.create({ data: { displayName: 'Чужой', telegramUserId: String(strangerTg) } });

const photoUpdate = (fromId: number, caption?: string) => ({
  update_id: 1,
  message: {
    message_id: 10, chat: { id: fromId }, from: { id: fromId, first_name: 'Ем' }, caption,
    photo: [
      { file_id: 'small', file_unique_id: 's', width: 90, height: 68 },
      { file_id: 'mid', file_unique_id: 'm', width: 1280, height: 960 },
      { file_id: 'big', file_unique_id: 'b', width: 2560, height: 1920 },
    ],
  },
});
const press = (fromId: number, data: string) => hook({
  update_id: 2,
  callback_query: { id: `cb${Date.now()}`, from: { id: fromId }, data, message: { message_id: 77, chat: { id: fromId }, text: 'старый текст' } },
});

console.log('фото еды в чат бота:');
const res = await hook(photoUpdate(tgId, 'без масла'));
expect('вебхук ответил сразу', (res.json() as { data?: { handled?: string } }).data?.handled, 'photo');
expect('записи появились', await waitFor(async () => (await prisma.nutritionEntry.count({ where: { clientId: client.id } })) === 2), true);
expect('скачан размер до 1280 px', tg.find((t) => t.method === 'getFile')?.body.file_id, 'mid');
const aiContent = (ai[0]?.messages as Array<{ role: string; content: unknown }> | undefined)?.find((m) => m.role === 'user')?.content as Array<{ type: string; text?: string }> | undefined;
expect('подпись ушла подсказкой модели', aiContent?.[0]?.text?.includes('без масла'), true);
expect('модели ушла картинка', aiContent?.[1]?.type, 'image_url');
const entries = await prisma.nutritionEntry.findMany({ where: { clientId: client.id }, orderBy: { name: 'asc' } });
const meal = mealSlotAt(localHour(new Date(), 'Europe/Moscow'));
expect('записано', entries.map((e) => [e.name, e.grams, e.kcal, e.source, e.meal]), [['Гречка', 180, 198, 'photo', meal], ['Котлета', 120, 260, 'photo', meal]]);
const photo = await prisma.mealPhoto.findFirst({ where: { clientId: client.id } });
expect('фото сохранено крупным', photo?.telegramFileId, 'big');
expect('записи привязаны к фото', entries.every((e) => e.photoId === photo?.id), true);
const reply = lastSend();
expect('ответ — итог и остаток дня', String(reply.text).includes('За сегодня: 458 из'), true);
expect('в ответе подсказка про масло', String(reply.text).includes('Масла не видно'), true);
const buttons = (reply.reply_markup as { inline_keyboard: Array<Array<{ callback_data?: string; web_app?: unknown }>> }).inline_keyboard.flat();
expect('кнопки приёмов и «удалить»', buttons.filter((b) => b.callback_data).map((b) => b.callback_data!.split(':').slice(0, 2).join(':')), ['food:meal', 'food:meal', 'food:meal', 'food:meal', 'food:del']);
expect('кнопка «Поправить» открывает дневник', buttons.some((b) => JSON.stringify(b.web_app ?? '').includes('/me/nutrition')), true);
expect('запрос к модели записан', (await prisma.aiRequest.findFirst({ where: { clientId: client.id } }))?.type, 'food_photo');
expect('лимит потрачен один', (await prisma.usageCounter.findFirst({ where: { tenantId: tenant.id, metric: `food_ai:${client.id}` } }))?.value, 1);

console.log('ИИ-тренер видит дневник:');
const context = (await nutritionContext(client)).join('\n');
expect('норма', context.includes('Питание: норма'), true);
expect('сегодняшняя еда с граммами', context.includes('Гречка 180 г (198 ккал)'), true);

console.log('кнопки под ответом:');
await press(strangerTg, `food:meal:${photo!.id}:dinner`);
expect('чужой не меняет приём', [...tg].reverse().find((t) => t.method === 'answerCallbackQuery')?.body.text, 'Кнопка устарела');
expect('  приём прежний', (await prisma.nutritionEntry.findFirst({ where: { clientId: client.id } }))?.meal, meal);
const other = meal === 'dinner' ? 'breakfast' : 'dinner';
await press(tgId, `food:meal:${photo!.id}:${other}`);
expect('сменил приём', [...new Set((await prisma.nutritionEntry.findMany({ where: { clientId: client.id } })).map((e) => e.meal))], [other]);
const edited = [...tg].reverse().find((t) => t.method === 'editMessageText')?.body;
expect('  ответ переписан с новой отметкой', JSON.stringify(edited?.reply_markup).includes(`• ${other === 'dinner' ? 'Ужин' : 'Завтрак'}`), true);
await press(strangerTg, `food:del:${photo!.id}`);
expect('чужой не удаляет', await prisma.nutritionEntry.count({ where: { clientId: client.id } }), 2);
await press(tgId, `food:del:${photo!.id}`);
expect('удалил записи', await prisma.nutritionEntry.count({ where: { clientId: client.id } }), 0);
expect('  и фото', await prisma.mealPhoto.count({ where: { clientId: client.id } }), 0);

console.log('не еда и незнакомые:');
aiAnswer = { items: [], note: null, notFood: true };
const sentBefore = tg.length;
await hook(photoUpdate(tgId));
await waitFor(async () => tg.slice(sentBefore).some((t) => t.method === 'sendMessage'));
expect('«не вижу еды»', String(lastSend().text).includes('Не вижу на фото еды'), true);
expect('  лимит возвращён', (await prisma.usageCounter.findFirst({ where: { tenantId: tenant.id, metric: `food_ai:${client.id}` } }))?.value, 1);
expect('  ничего не записано', await prisma.nutritionEntry.count({ where: { clientId: client.id } }), 0);
const aiBefore = ai.length;
const before2 = tg.length;
await hook(photoUpdate(unknownTg));
await waitFor(async () => tg.slice(before2).some((t) => t.method === 'sendMessage'));
expect('незнакомому — как начать', String(lastSend().text).includes('Открой приложение'), true);
expect('  модель не звали', ai.length, aiBefore);

console.log('вечернее напоминание:');
// 20:30 по Москве; три прошлых дня с записями — человек ведёт дневник
const now = new Date('2030-01-10T17:30:00Z');
for (const d of ['2030-01-07', '2030-01-08', '2030-01-09']) {
  await prisma.nutritionEntry.create({ data: { tenantId: tenant.id, clientId: client.id, name: 'Каша', kcal: 300, loggedAt: new Date(`${d}T09:00:00Z`) } });
}
const b3 = tg.length;
expect('пусто за день — напомнил', (await runFoodReminders(now)).sent, 1);
expect('  ему', tg.slice(b3).find((t) => t.method === 'sendMessage')?.body.chat_id, String(tgId));
expect('второй проход — без повтора', (await runFoodReminders(now)).sent, 0);
expect('в 19:30 не шлёт', (await runFoodReminders(new Date('2030-01-11T16:30:00Z'))).sent, 0);
await prisma.client.update({ where: { id: client.id }, data: { foodReminderAt: null } });
await prisma.nutritionEntry.create({ data: { tenantId: tenant.id, clientId: client.id, name: 'Обед', kcal: 600, loggedAt: new Date('2030-01-10T10:00:00Z') } });
expect('записал за день — не дёргает', (await runFoodReminders(now)).sent, 0);
await prisma.nutritionEntry.deleteMany({ where: { clientId: client.id, name: 'Обед' } });
await press(tgId, 'food:off');
expect('«Не напоминать» выключает', (await prisma.client.findUnique({ where: { id: client.id } }))?.foodReminders, false);
expect('  и больше не шлёт', (await runFoodReminders(now)).sent, 0);

await prisma.nutritionEntry.deleteMany({ where: { tenantId: tenant.id } });
await prisma.mealPhoto.deleteMany({ where: { tenantId: tenant.id } });
await prisma.aiRequest.deleteMany({ where: { tenantId: tenant.id } });
await prisma.usageCounter.deleteMany({ where: { tenantId: tenant.id } });
await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.user.deleteMany({ where: { id: { in: [user.id, stranger.id] } } });
await app.close();
await prisma.$disconnect();

console.log(failed === 0 ? '\nЕда через бота и напоминание работают.' : `\nНе сошлось: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
