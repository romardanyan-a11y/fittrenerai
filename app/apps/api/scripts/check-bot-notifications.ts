/**
 * Проверка уведомлений бота на живой базе: напоминание накануне с кнопками
 * «Приду / Перенести», утренний план тренеру, счёт клиенту («Я оплатил» →
 * «Подтвердить оплату» → пакет), календарь-подписка и будильник /cron/tick.
 *
 * Поднимаем настоящий сервер, Telegram подменён: всё, что бот «отправил»,
 * складывается в список, а нажатия кнопок шлём в вебхук так же, как Telegram.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @fit/db exec prisma migrate deploy
 *   DATABASE_URL=postgresql://... pnpm check:bot
 *
 * ⚠️ Скрипт создаёт и удаляет свои записи — не запускайте на боевой базе.
 */
import { prisma } from '@fit/db';

type Sent = { method: string; body: Record<string, unknown> };
const sent: Sent[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: Parameters<typeof realFetch>[0], init?: RequestInit) => {
  const u = String(url);
  if (u.includes('api.telegram.org')) {
    const method = u.split('/').pop() ?? '';
    sent.push({ method, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
      headers: { 'content-type': 'application/json' },
    });
  }
  return realFetch(url, init);
}) as typeof fetch;

process.env.TELEGRAM_BOT_TOKEN ||= 'test-token';
process.env.ALERT_TELEGRAM_CHAT_ID = '777000';
process.env.NODE_ENV ||= 'development';
process.env.APP_URL = 'https://app.example';
const PORT = 8798;
process.env.PORT = String(PORT);

const { issueToken } = await import('../src/auth.js');
const { runDayBeforeReminders, runMorningPlans } = await import('../src/reminders.js');
const { buildCalendar } = await import('../src/calendar.js');
const { runRenewalOffers } = await import('../src/invoices.js');
const { runWeeklyRecaps } = await import('../src/recaps.js');
await import('../src/server.js');
await new Promise((r) => setTimeout(r, 1500));
const base = `http://127.0.0.1:${PORT}`;

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const call = async (method: string, path: string, token?: string, body?: unknown) => {
  const res = await realFetch(base + path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  try { return { status: res.status, json: JSON.parse(text) as { data: any; error: any }, text }; } catch { return { status: res.status, json: null, text }; }
};
/** Нажатие кнопки под сообщением бота — так же, как это делает Telegram. */
const press = (fromId: string, data: string, text = 'сообщение') =>
  call('POST', '/telegram/webhook', undefined, {
    callback_query: { id: `cb-${Math.random()}`, from: { id: Number(fromId) }, data, message: { message_id: 7, chat: { id: Number(fromId) }, text } },
  });
const lastAnswer = () => [...sent].reverse().find((s) => s.method === 'answerCallbackQuery')?.body.text;

/* ---------- данные ---------- */
const suffix = String(Date.now()).slice(-6);
const tgCoach = `91${suffix}`;
const tgAnna = `92${suffix}`;
const tgStranger = `93${suffix}`;
const tenant = await prisma.tenant.create({ data: { name: 'Проверка бота' } });
const coachUser = await prisma.user.create({ data: { displayName: 'Илья Тренер', telegramUserId: tgCoach } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: coachUser.id, role: 'owner', status: 'active' } });
const coach = await prisma.coachProfile.create({ data: { tenantId: tenant.id, userId: coachUser.id } });
const annaUser = await prisma.user.create({ data: { displayName: 'Анна', telegramUserId: tgAnna } });
await prisma.tenantMembership.create({ data: { tenantId: tenant.id, userId: annaUser.id, role: 'client', status: 'active' } });
const anna = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: annaUser.id, fullName: 'Анна Соколова' } });
const strangerUser = await prisma.user.create({ data: { displayName: 'Чужой', telegramUserId: tgStranger } });
const coachToken = await issueToken({ userId: coachUser.id, tenantId: tenant.id, role: 'owner' });
const annaToken = await issueToken({ userId: annaUser.id, tenantId: tenant.id, role: 'client' });

const mk = (at: Date, title: string) =>
  prisma.workout.create({ data: { tenantId: tenant.id, clientId: anna.id, coachId: coach.id, title, status: 'planned', scheduledAt: at } });

/* ---------- напоминание накануне ---------- */
console.log('напоминание накануне (18:00 МСК):');
const evening = new Date('2031-03-10T15:00:00.000Z'); // 18:00 по Москве
const tomorrow10 = await mk(new Date('2031-03-11T07:00:00.000Z'), 'Верх тела'); // завтра 10:00
const dayAfter = await mk(new Date('2031-03-12T07:00:00.000Z'), 'Ноги'); // послезавтра
const noon = new Date('2031-03-10T09:00:00.000Z'); // 12:00 — рано для «накануне»
expect('в 12:00 не шлём', (await runDayBeforeReminders(noon)).sent, 0);
sent.length = 0;
const r1 = await runDayBeforeReminders(evening);
expect('ушло одно (только завтрашняя)', r1.sent, 1);
const msg = sent.find((s) => s.method === 'sendMessage');
expect('кому', msg?.body.chat_id, tgAnna);
expect('текст', msg?.body.text, 'Анна, завтра тренировка в 10:00 — «Верх тела».\nПридёте?');
const kb = (msg?.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard[0]!;
expect('кнопки', kb.map((b) => b.text), ['✅ Приду', '🔁 Перенести']);
expect('повторно не шлём', (await runDayBeforeReminders(evening)).sent, 0);
expect('послезавтрашней отметки нет', (await prisma.workout.findUnique({ where: { id: dayAfter.id } }))?.dayBeforeSentAt, null);

expect('время записи зашито в кнопку', kb[0]!.callback_data.startsWith(`rc:${tomorrow10.id}:`), true);
const confirmData = kb[0]!.callback_data;

console.log('ответ «Приду»:');
await press(tgStranger, confirmData);
expect('чужой не может ответить', lastAnswer(), 'Эта кнопка не для вас');
sent.length = 0;
await press(tgAnna, confirmData, msg?.body.text as string);
expect('ответ в базе', (await prisma.workout.findUnique({ where: { id: tomorrow10.id } }))?.clientResponse, 'confirmed');
expect('всплывашка', lastAnswer(), 'Отлично, ждём!');
const toCoach = sent.find((s) => s.method === 'sendMessage');
expect('тренеру ушло', toCoach?.body.chat_id, tgCoach);
expect('текст тренеру начинается', String(toCoach?.body.text).startsWith('✅ Анна Соколова придёт:'), true);
expect('кнопки у клиента убраны', sent.some((s) => s.method === 'editMessageText' && String(s.body.text).endsWith('✅ Отлично, ждём вас!')), true);
sent.length = 0;
await Promise.all([press(tgAnna, confirmData), press(tgAnna, kb[1]!.callback_data)]);
expect('двойной тап / повтор вебхука — тренеру ничего нового', sent.filter((s) => s.method === 'sendMessage').length, 0);
expect('первый ответ остаётся', (await prisma.workout.findUnique({ where: { id: tomorrow10.id } }))?.clientResponse, 'confirmed');

console.log('ответ «Перенести» на другой тренировке:');
const other = await mk(new Date('2031-03-11T15:00:00.000Z'), 'Кардио');
await prisma.workout.update({ where: { id: other.id }, data: { dayBeforeSentAt: null } });
sent.length = 0;
await runDayBeforeReminders(evening);
const otherBtn = (sent.find((s) => s.method === 'sendMessage')?.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }).inline_keyboard[0]![1]!.callback_data;
sent.length = 0;
await press(tgAnna, otherBtn);
expect('ответ в базе', (await prisma.workout.findUnique({ where: { id: other.id } }))?.clientResponse, 'reschedule');
expect('тренеру: просит перенести', String(sent.find((s) => s.method === 'sendMessage')?.body.text).includes('просит перенести'), true);

console.log('перенос в приложении сбрасывает ответ:');
expect('клиенту переносить нельзя', (await call('PATCH', `/schedule/${other.id}`, annaToken, { scheduledAt: '2031-03-14T15:00:00.000Z' })).json?.error?.code, 'FORBIDDEN');
expect('клиенту отменять нельзя', (await call('DELETE', `/schedule/${other.id}`, annaToken)).json?.error?.code, 'FORBIDDEN');
const moved = await call('PATCH', `/schedule/${other.id}`, coachToken, { scheduledAt: '2031-03-13T15:00:00.000Z' });
expect('ответ сброшен', moved.json?.data?.clientResponse, null);
expect('напоминание накануне снова в очереди', (await prisma.workout.findUnique({ where: { id: other.id } }))?.dayBeforeSentAt, null);
sent.length = 0;
await press(tgAnna, otherBtn.replace(/^rr/, 'rc'));
expect('кнопка со старым временем не отвечает за новое', lastAnswer(), 'Время изменилось');
expect('ответ не записан', (await prisma.workout.findUnique({ where: { id: other.id } }))?.clientResponse, null);
expect('тренеру ничего не ушло', sent.filter((s) => s.method === 'sendMessage').length, 0);

console.log('расписание: ответ виден тренеру, клиент видит только своё:');
const petr = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, fullName: 'Пётр' } });
await prisma.workout.create({ data: { tenantId: tenant.id, clientId: petr.id, coachId: coach.id, status: 'planned', scheduledAt: new Date('2031-03-11T10:00:00.000Z') } });
const coachSchedule = await call('GET', '/schedule', coachToken);
expect('у тренера есть ответ Анны', coachSchedule.json?.data?.find((s: { id: string }) => s.id === tomorrow10.id)?.clientResponse, 'confirmed');
const annaSchedule = await call('GET', '/schedule', annaToken);
expect('клиент не видит чужих записей', annaSchedule.json?.data?.every((s: { clientId: string }) => s.clientId === anna.id), true);

/* ---------- утренний план ---------- */
console.log('утренний план тренеру (08:00 МСК):');
const morning = new Date('2031-03-11T05:00:00.000Z'); // 08:00 по Москве, тот же день, что tomorrow10
// у Петра в этот день день рождения — строка с поздравлением должна попасть в план
await prisma.client.update({ where: { id: petr.id }, data: { birthDate: new Date('1996-03-11') } });
sent.length = 0;
const m1 = await runMorningPlans(morning);
expect('ушёл', m1.sent, 1);
const plan = sent.find((s) => s.method === 'sendMessage' && s.body.chat_id === tgCoach);
console.log('  текст:', JSON.stringify(plan?.body.text));
expect('в плане Анна с отметкой', String(plan?.body.text).includes('10:00 — Анна Соколова · Верх тела ✅'), true);
expect('в плане Пётр', String(plan?.body.text).includes('13:00 — Пётр'), true);
expect('в плане день рождения Петра', String(plan?.body.text).includes('🎂 Пётр') && String(plan?.body.text).includes('35 лет'), true);
expect('второй раз не шлём', (await runMorningPlans(morning)).sent, 0);
await prisma.coachProfile.update({ where: { id: coach.id }, data: { morningPlan: false, morningPlanSentOn: null } });
expect('выключен — не шлём', (await runMorningPlans(morning)).sent, 0);
expect('в 13:00 не шлём', (await runMorningPlans(new Date('2031-03-11T10:00:00.000Z'))).sent, 0);

/* ---------- настройки тренера ---------- */
console.log('настройки тренера:');
const settings = await call('PATCH', '/me/coach-settings', coachToken, { morningPlan: true, paymentDetails: '  СБП +7 900 000-00-00, Сбербанк  ' });
expect('сохранились', settings.json?.data, { morningPlan: true, paymentDetails: 'СБП +7 900 000-00-00, Сбербанк', renewalOffers: true, weeklyRecaps: true, comebackNudges: true });
expect('клиенту нельзя', (await call('GET', '/me/coach-settings', annaToken)).json?.error?.code, 'FORBIDDEN');

/* ---------- счёт ---------- */
console.log('счёт клиенту:');
sent.length = 0;
const inv = await call('POST', `/clients/${anna.id}/invoices`, coachToken, { totalSessions: 10, priceRub: 25000 });
expect('создан', inv.json?.data?.status, 'sent');
const invMsg = sent.find((s) => s.method === 'sendMessage');
expect('ушёл Анне', invMsg?.body.chat_id, tgAnna);
expect('сумма и реквизиты в тексте', String(invMsg?.body.text).includes('10 занятий — 25') && String(invMsg?.body.text).includes('СБП +7 900 000-00-00'), true);
const invoiceId = inv.json?.data?.id as string;
expect('клиент не может выставить счёт', (await call('POST', `/clients/${anna.id}/invoices`, annaToken, { totalSessions: 1, priceRub: 1 })).json?.error?.code, 'FORBIDDEN');
expect('клиенту без Telegram — понятная ошибка', (await call('POST', `/clients/${petr.id}/invoices`, coachToken, { totalSessions: 1, priceRub: 100 })).json?.error?.code, 'CLIENT_NO_TELEGRAM');

await press(tgStranger, `ip:${invoiceId}`);
expect('чужой не может отметить оплату', lastAnswer(), 'Эта кнопка не для вас');
sent.length = 0;
await Promise.all([press(tgAnna, `ip:${invoiceId}`), press(tgAnna, `ip:${invoiceId}`)]);
expect('статус — клиент сообщил', (await prisma.packageInvoice.findUnique({ where: { id: invoiceId } }))?.status, 'claimed');
expect('двойной тап — тренеру одно сообщение', sent.filter((s) => s.method === 'sendMessage' && s.body.chat_id === tgCoach).length, 1);
const coachMsg = sent.find((s) => s.method === 'sendMessage' && s.body.chat_id === tgCoach);
expect('тренеру пришло «сообщает об оплате»', String(coachMsg?.body.text).startsWith('💰 Анна Соколова сообщает об оплате'), true);
const confirmBtn = (coachMsg?.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data?: string }>> }).inline_keyboard[0]![0]!.callback_data;
expect('кнопка подтверждения', confirmBtn, `ic:${invoiceId}`);
expect('пакета ещё нет', await prisma.clientPackage.count({ where: { clientId: anna.id } }), 0);

await press(tgAnna, confirmBtn!);
expect('клиент не может подтвердить сам', lastAnswer(), 'Эта кнопка не для вас');
sent.length = 0;
await press(tgCoach, confirmBtn!);
expect('всплывашка тренеру', lastAnswer(), 'Пакет активирован');
const pkgs = await prisma.clientPackage.findMany({ where: { clientId: anna.id } });
expect('пакет создан один', pkgs.length, 1);
expect('пакет активен на 10', [pkgs[0]?.status, pkgs[0]?.totalSessions, pkgs[0]?.priceRub], ['active', 10, 25000]);
expect('клиенту ушло «оплата подтверждена»', sent.some((s) => s.method === 'sendMessage' && s.body.chat_id === tgAnna && String(s.body.text).startsWith('✅ Оплата подтверждена')), true);
await press(tgCoach, confirmBtn!);
await call('POST', `/invoices/${invoiceId}/confirm`, coachToken);
expect('повторное подтверждение не создаёт второй пакет', await prisma.clientPackage.count({ where: { clientId: anna.id } }), 1);

console.log('отмена счёта:');
const inv2 = await call('POST', `/clients/${anna.id}/invoices`, coachToken, { totalSessions: 5, priceRub: 12000 });
const inv2Id = inv2.json?.data?.id as string;
expect('отменён', (await call('POST', `/invoices/${inv2Id}/cancel`, coachToken)).json?.data?.status, 'cancelled');
await press(tgAnna, `ip:${inv2Id}`);
expect('кнопка отменённого счёта', lastAnswer(), 'Счёт отменён');
expect('подтвердить отменённый нельзя', (await call('POST', `/invoices/${inv2Id}/confirm`, coachToken)).json?.error?.code, 'INVOICE_CANCELLED');
const list = await call('GET', `/clients/${anna.id}/invoices`, coachToken);
expect('список счетов', list.json?.data?.map((i: { status: string }) => i.status), ['cancelled', 'paid']);

/* ---------- календарь ---------- */
console.log('календарь:');
const link = await call('GET', '/me/calendar-link', coachToken);
const url = String(link.json?.data?.url ?? '');
expect('ссылка ведёт через /api воркера', url.startsWith('https://app.example/api/calendar/') && url.endsWith('.ics'), true);
const icsPath = url.replace('https://app.example/api', '');
// календарь показывает окно «месяц назад — четыре вперёд», поэтому своя запись на послезавтра
const soon = await mk(new Date(Date.now() + 2 * 86_400_000), 'Верх тела');
await prisma.workout.update({ where: { id: soon.id }, data: { clientResponse: 'confirmed' } });
const ics = await call('GET', icsPath);
expect('отдаётся', ics.status, 200);
expect('это календарь', ics.text.startsWith('BEGIN:VCALENDAR'), true);
const unfolded = ics.text.replace(/\r\n /g, '');
expect('событие Анны с отметкой', unfolded.includes('SUMMARY:✅ Анна Соколова — Верх тела'), true);
expect('подтверждённое — CONFIRMED', unfolded.includes(`UID:${soon.id}@fittrenerai`) && unfolded.includes('STATUS:CONFIRMED'), true);
expect('подделанная подпись — 404', (await call('GET', icsPath.replace(/\.[^.]+\.ics$/, '.AAAAAAAAAAAAAAAAAAAAAAAA.ics'))).status, 404);
expect('клиенту ссылку не выдаём', (await call('GET', '/me/calendar-link', annaToken)).json?.error?.code, 'FORBIDDEN');
const longIcs = buildCalendar([{ id: 'x', start: new Date(), clientName: 'Очень-очень длинное имя клиента, чтобы строка точно превысила семьдесят пять байт', title: 'Тренировка', status: 'planned', clientResponse: null, updatedAt: new Date() }]);
expect('длинные строки перенесены (≤75 байт)', longIcs.split('\r\n').every((l) => Buffer.byteLength(l) <= 75), true);

/* ---------- будильник ---------- */
console.log('будильник /cron/tick:');
const t1 = await call('POST', '/cron/tick');
expect('первый вызов выполняется', t1.json?.data?.skipped, undefined);
expect('наружу — только числа, без текста ошибок', JSON.stringify(t1.json?.data).includes('"error":"'), false);
const t2 = await call('POST', '/cron/tick');
expect('второй сразу — пропуск, базу не трогает', t2.json?.data?.skipped, 'too-soon');

/* ---------- продление пакета ---------- */
console.log('бот предлагает продление, когда осталось 1–2 занятия:');
// окно часов (10–20 МСК) проверяет обёртка cron; сюда — текущее время: «пакет менялся за 30 дней» считается от него
const renewNoon = new Date();
await prisma.clientPackage.updateMany({ where: { tenantId: tenant.id, clientId: anna.id, status: 'active' }, data: { status: 'archived' } });
const pkgA = await prisma.clientPackage.create({ data: { tenantId: tenant.id, clientId: anna.id, totalSessions: 10, usedSessions: 8, priceRub: 25000 } });
sent.length = 0;
expect('предложение ушло', (await runRenewalOffers(renewNoon)).offered, 1);
const offer = sent.find((s) => s.method === 'sendMessage' && s.body.chat_id === tgAnna && JSON.stringify(s.body.reply_markup).includes(`rn:${pkgA.id}`));
expect('Анне ушло «Продлим?» с кнопкой', String(offer?.body.text ?? '').includes('Осталось 2 занятия из 10'), true);
sent.length = 0;
await runRenewalOffers(renewNoon);
expect('второй раз не предлагаем', sent.filter((s) => s.body.chat_id === tgAnna).length, 0);
await press(tgStranger, `rn:${pkgA.id}`);
expect('чужой не может продлить', lastAnswer(), 'Эта кнопка не для вас');
expect('в предложении — остаток перейдёт', String(offer?.body.text ?? '').includes('Оставшиеся 2 занятия перейдут'), true);
sent.length = 0;
// двойной тап: два нажатия приходят одновременно — счёт должен быть один
await Promise.all([press(tgAnna, `rn:${pkgA.id}`), press(tgAnna, `rn:${pkgA.id}`)]);
const renewInvoice = sent.find((s) => s.method === 'sendMessage' && s.body.chat_id === tgAnna && JSON.stringify(s.body.reply_markup ?? {}).includes('ip:'));
// Intl ставит в тысячах неразрывный пробел — сравниваем без пробелов
expect('по «Продлить» — счёт на такой же пакет', String(renewInvoice?.body.text ?? '').replace(/\s/g, '').includes('10занятий—25000'), true);
expect('тренеру — «продлевает»', sent.some((s) => s.body.chat_id === tgCoach && String(s.body.text).includes('продлевает пакет')), true);
expect('одновременный двойной тап — один счёт', await prisma.packageInvoice.count({ where: { tenantId: tenant.id, clientId: anna.id, note: 'продление пакета' } }), 1);
sent.length = 0;
await press(tgAnna, `rn:${pkgA.id}`);
expect('позже второй тап — без второго счёта', lastAnswer(), 'Уже продлено');
expect('в базе один счёт на продление', await prisma.packageInvoice.count({ where: { tenantId: tenant.id, clientId: anna.id, note: 'продление пакета' } }), 1);
// оплатили — оставшиеся 2 занятия переходят в новый пакет, а не сгорают
const renewInv = await prisma.packageInvoice.findFirstOrThrow({ where: { tenantId: tenant.id, clientId: anna.id, note: 'продление пакета' } });
await press(tgCoach, `ic:${renewInv.id}`);
const renewed = await prisma.clientPackage.findFirst({ where: { tenantId: tenant.id, clientId: anna.id, status: 'active' } });
expect('новый пакет: 10 + 2 оставшихся', renewed?.totalSessions, 12);
expect('старый закрыт', (await prisma.clientPackage.findUnique({ where: { id: pkgA.id } }))?.status, 'archived');
// тренер выставил счёт сам — бот продление не предлагает
const pkgOpen = await prisma.clientPackage.create({ data: { tenantId: tenant.id, clientId: anna.id, totalSessions: 8, usedSessions: 7, priceRub: 20000 } });
const manualInv = await prisma.packageInvoice.create({ data: { tenantId: tenant.id, clientId: anna.id, totalSessions: 8, priceRub: 20000 } });
sent.length = 0;
await runRenewalOffers(renewNoon);
expect('есть открытый счёт — не предлагаем', sent.some((s) => JSON.stringify(s.body.reply_markup ?? {}).includes(`rn:${pkgOpen.id}`)), false);
await prisma.packageInvoice.delete({ where: { id: manualInv.id } });
await prisma.clientPackage.delete({ where: { id: pkgOpen.id } });
// без реквизитов — пишем тренеру, а не клиенту
await prisma.coachProfile.update({ where: { id: coach.id }, data: { paymentDetails: null } });
const pkgP = await prisma.clientPackage.create({ data: { tenantId: tenant.id, clientId: petr.id, totalSessions: 5, usedSessions: 4, priceRub: 10000 } });
sent.length = 0;
await runRenewalOffers(renewNoon);
expect('без реквизитов — напоминание тренеру', sent.some((s) => s.body.chat_id === tgCoach && String(s.body.text).includes('Пётр') && String(s.body.text).includes('реквизиты')), true);
// выключено у тренера — тишина
await prisma.coachProfile.update({ where: { id: coach.id }, data: { renewalOffers: false, paymentDetails: 'СБП' } });
await prisma.clientPackage.update({ where: { id: pkgP.id }, data: { renewalOfferedAt: null } });
sent.length = 0;
await runRenewalOffers(renewNoon);
expect('выключено — никому не пишем', sent.length, 0);
await prisma.coachProfile.update({ where: { id: coach.id }, data: { renewalOffers: true } });

/* ---------- итог недели ---------- */
console.log('итог недели клиенту в воскресенье вечером:');
const sunday = new Date('2031-03-16T16:00:00.000Z'); // вс 19:00 МСК
const mkWorkout = async (at: string, weight: number, reps: number) => {
  const w = await prisma.workout.create({
    data: { tenantId: tenant.id, clientId: anna.id, coachId: coach.id, title: 'Грудь', status: 'completed', startedAt: new Date(at), completedAt: new Date(at) },
  });
  const we = await prisma.workoutExercise.create({ data: { tenantId: tenant.id, workoutId: w.id, exerciseId: 'ex_bench_press', orderIndex: 1 } });
  await prisma.workoutSet.create({ data: { tenantId: tenant.id, workoutExerciseId: we.id, setIndex: 1, actualWeightKg: weight, actualReps: reps, completed: true } });
};
await mkWorkout('2031-03-04T10:00:00.000Z', 55, 5); // прошлая неделя
await mkWorkout('2031-03-11T10:00:00.000Z', 60, 5); // вт этой недели — рекорд
await mkWorkout('2031-03-13T10:00:00.000Z', 57.5, 5);
// питание за неделю: 4 дня с записями, белка мало — в итоге строка про еду и совет про белок
await prisma.client.update({ where: { id: anna.id }, data: { currentWeightKg: 60, sex: 'female', primaryGoal: 'Похудение' } });
for (const d of ['2031-03-10', '2031-03-11', '2031-03-12', '2031-03-13']) {
  await prisma.nutritionEntry.create({ data: { tenantId: tenant.id, clientId: anna.id, name: 'Обед', kcal: 1500, protein: 50, loggedAt: new Date(`${d}T10:00:00.000Z`) } });
}
// только еда, без тренировок — итог всё равно приходит, про питание
const tgOlga = `94${suffix}`;
const olgaUser = await prisma.user.create({ data: { displayName: 'Ольга', telegramUserId: tgOlga } });
const olga = await prisma.client.create({ data: { tenantId: tenant.id, coachId: coach.id, userId: olgaUser.id, fullName: 'Ольга Ким', currentWeightKg: 70 } });
for (const d of ['2031-03-11', '2031-03-14']) {
  await prisma.nutritionEntry.create({ data: { tenantId: tenant.id, clientId: olga.id, name: 'Ужин', kcal: 2000, protein: 120, loggedAt: new Date(`${d}T15:00:00.000Z`) } });
}
sent.length = 0;
expect('в субботу не шлём', (await runWeeklyRecaps(new Date('2031-03-15T16:00:00.000Z'))).sent, 0);
expect('в воскресенье днём не шлём', (await runWeeklyRecaps(new Date('2031-03-16T09:00:00.000Z'))).sent, 0);
const recapRun = await runWeeklyRecaps(sunday);
const recap = sent.find((s) => s.method === 'sendMessage' && s.body.chat_id === tgAnna);
console.log('  текст:', JSON.stringify(recap?.body.text));
expect("ушёл Анне", recapRun.sent >= 1 && !!recap, true);
expect('две тренировки и рекорд в жиме', String(recap?.body.text).includes('Тренировок: 2') && String(recap?.body.text).includes('Жим лёжа 60×5'), true);
expect('питание за неделю', String(recap?.body.text).includes('🍽 Питание: записано 4 из 7 дней'), true);
expect('  совет про белок', String(recap?.body.text).includes('Белка не хватает'), true);
const olgaRecap = sent.find((s) => s.method === 'sendMessage' && s.body.chat_id === tgOlga);
expect('без тренировок, но с едой — итог про питание', [String(olgaRecap?.body.text).includes('записано 2 из 7'), String(olgaRecap?.body.text).includes('Тренировок')], [true, false]);
sent.length = 0;
await runWeeklyRecaps(sunday);
expect('второй раз за неделю не шлём', sent.filter((s) => s.body.chat_id === tgAnna).length, 0);

/* ---------- ошибки с телефонов ---------- */
console.log('отчёты об ошибках → Telegram владельцу:');
const errMsg = `TypeError: проверка ${suffix} is undefined`;
sent.length = 0;
const e1 = await call('POST', '/client-errors', undefined, { kind: 'error', message: errMsg, stack: `at render (https://app.example/assets/index-AAAAAAAA.js:10:20)`, build: '09-24' });
expect('принят без входа', e1.json?.data?.ok, true);
const alert1 = sent.find((s) => s.method === 'sendMessage' && s.body.chat_id === '777000');
expect('новая ошибка — сообщение владельцу', String(alert1?.body.text ?? '').includes('(новая)') && String(alert1?.body.text ?? '').includes(errMsg), true);
sent.length = 0;
// та же ошибка в новой сборке: другой хеш файла и другие строки — тот же отпечаток
await call('POST', '/client-errors', undefined, { kind: 'error', message: errMsg, stack: `at render (https://app.example/assets/index-BBBBBBBB.js:11:3)` });
expect('повтор не шлём второй раз', sent.filter((s) => s.body.chat_id === '777000').length, 0);
const row = await prisma.clientError.findFirst({ where: { message: errMsg } });
expect('склеились в одну строку со счётчиком', row?.count, 2);
expect('мусор отклоняется', (await call('POST', '/client-errors', undefined, { kind: 'hack', message: '' })).json?.error?.code, 'BAD_REQUEST');
const { recordError } = await import('../src/errors.js');
sent.length = 0;
await recordError({ kind: 'server', message: `падение API ${suffix}`, url: 'GET /clients/:id' });
expect('падение API — тоже владельцу', String(sent.find((s) => s.body.chat_id === '777000')?.body.text ?? '').includes('Ошибка в API'), true);
await prisma.clientError.deleteMany({ where: { OR: [{ message: errMsg }, { message: `падение API ${suffix}` }] } });

/* ---------- самозапись клиента ---------- */
console.log('самозапись клиента на свободные окна тренера:');
const { freeSlots } = await import('../src/booking.js');
const avMon = { enabled: true, days: { '0': null, '1': { from: '09:00', to: '12:00' }, '2': null, '3': null, '4': null, '5': null, '6': null }, slotMinutes: 60 as const, minNoticeHours: 0 };
const sunEve = new Date('2031-03-16T16:00:00.000Z'); // вс 19:00 МСК
const mon = (h: number, m = 0) => new Date(Date.UTC(2031, 2, 17, h - 3, m)); // пн, часы МСК
expect('окна пн 9–12 по часу', freeSlots(avMon, [], sunEve, 2), [{ date: '2031-03-17', slots: ['09:00', '10:00', '11:00'] }]);
expect('занятое 10:00 выпадает', freeSlots(avMon, [mon(10)], sunEve, 2)[0]?.slots, ['09:00', '11:00']);
expect('запись в 10:30 перекрывает два окна', freeSlots(avMon, [mon(10, 30)], sunEve, 2)[0]?.slots, ['09:00']);
expect('«не раньше чем за 15 ч» (вс 19:00 + 15 ч = пн 10:00) — 9:00 уже нельзя', freeSlots({ ...avMon, minNoticeHours: 15 }, [], sunEve, 2)[0]?.slots, ['10:00', '11:00']);

expect('самозапись выключена — окон нет', (await call('GET', '/me/booking-slots', annaToken)).json?.data?.enabled, false);
const av = { enabled: true, days: Object.fromEntries(['0', '1', '2', '3', '4', '5', '6'].map((d) => [d, { from: '08:00', to: '22:00' }])), slotMinutes: 60, minNoticeHours: 1 };
expect('клиент не задаёт часы тренера', (await call('PUT', '/me/availability', annaToken, av)).json?.error?.code, 'FORBIDDEN');
expect('конец раньше начала — ошибка', (await call('PUT', '/me/availability', coachToken, { ...av, days: { ...av.days, '1': { from: '20:00', to: '20:30' } } })).json?.error?.code, 'BAD_HOURS');
expect('часы сохранены', (await call('PUT', '/me/availability', coachToken, av)).json?.data?.enabled, true);
expect('и читаются', (await call('GET', '/me/availability', coachToken)).json?.data?.minNoticeHours, 1);
const slots1 = (await call('GET', '/me/booking-slots', annaToken)).json?.data;
expect('окна на 2 недели', [slots1?.enabled, (slots1?.days?.length ?? 0) >= 13], [true, true]);
const day1 = slots1.days.find((d: any) => d.date !== slots1.days[0].date) ?? slots1.days[0];
const pickTime = day1.slots[3];
sent.length = 0;
// два нажатия на одно окно одновременно — записывается ровно одно
const [b1, b2] = await Promise.all([
  call('POST', '/me/bookings', annaToken, { date: day1.date, time: pickTime }),
  call('POST', '/me/bookings', annaToken, { date: day1.date, time: pickTime }),
]);
const codes = [b1.json?.error?.code ?? 'ok', b2.json?.error?.code ?? 'ok'].sort();
expect('одновременно на одно окно — одна запись', codes, ['SLOT_TAKEN', 'ok']);
const booked = (b1.json?.data ?? b2.json?.data) as any;
expect('в базе — запись «самозапись»', (await prisma.workout.findUnique({ where: { id: booked.id } }))?.source, 'booking');
const toCoachBk = sent.find((s) => s.method === 'sendMessage' && s.body.chat_id === tgCoach);
expect('тренеру — «Новая запись» с кнопкой отмены', [String(toCoachBk?.body.text).startsWith('📅 Новая запись: Анна Соколова'), JSON.stringify(toCoachBk?.body.reply_markup).includes(`bk:${booked.id}`)], [true, true]);
const slots2 = (await call('GET', '/me/booking-slots', annaToken)).json?.data;
expect('окно пропало из свободных', slots2.days.find((d: any) => d.date === day1.date)?.slots.includes(pickTime), false);
expect('запись — в «моих»', slots2.mine.some((m: any) => m.id === booked.id && m.selfBooked), true);
expect('занятое окно — ошибка', (await call('POST', '/me/bookings', annaToken, { date: day1.date, time: pickTime })).json?.error?.code, 'SLOT_TAKEN');
await call('POST', '/me/bookings', annaToken, { date: day1.date, time: day1.slots[5] });
await call('POST', '/me/bookings', annaToken, { date: day1.date, time: day1.slots[7] });
expect('больше трёх вперёд — нельзя', (await call('POST', '/me/bookings', annaToken, { date: day1.date, time: day1.slots[9] })).json?.error?.code, 'TOO_MANY');
// клиент отменил — тренеру сообщение
sent.length = 0;
expect('клиент отменяет свою', (await call('DELETE', `/me/bookings/${booked.id}`, annaToken)).json?.data?.ok, true);
expect('тренеру — «Отмена записи»', sent.some((s) => s.body.chat_id === tgCoach && String(s.body.text).startsWith('❌ Отмена записи: Анна Соколова')), true);
// тренер отменил кнопкой — клиенту сообщение
const second = (await call('GET', '/me/booking-slots', annaToken)).json?.data?.mine?.find((m: any) => m.selfBooked);
await press(tgStranger, `bk:${second.id}`);
expect('чужой не отменит', lastAnswer(), 'Эта кнопка не для вас');
sent.length = 0;
await press(tgCoach, `bk:${second.id}`);
expect('тренер отменил — записи нет', await prisma.workout.findUnique({ where: { id: second.id } }), null);
expect('клиенту — «Тренер отменил запись»', sent.some((s) => s.body.chat_id === tgAnna && String(s.body.text).startsWith('Тренер отменил запись')), true);
// меньше чем за 2 часа — только через тренера
const soonBk = await prisma.workout.create({ data: { tenantId: tenant.id, clientId: anna.id, coachId: coach.id, title: 'Тренировка', status: 'planned', source: 'booking', scheduledAt: new Date(Date.now() + 3_600_000) } });
expect('поздно отменять самому', (await call('DELETE', `/me/bookings/${soonBk.id}`, annaToken)).json?.error?.code, 'TOO_LATE');
await prisma.workout.deleteMany({ where: { tenantId: tenant.id, source: 'booking' } });

/* ---------- уборка ---------- */
await prisma.nutritionEntry.deleteMany({ where: { tenantId: tenant.id } });
await prisma.tenant.delete({ where: { id: tenant.id } });
await prisma.session.deleteMany({ where: { userId: { in: [coachUser.id, annaUser.id] } } });
await prisma.user.deleteMany({ where: { id: { in: [coachUser.id, annaUser.id, strangerUser.id, olgaUser.id] } } });

console.log(failed === 0 ? '\nУведомления бота работают как задумано.' : `\nПровалено проверок: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
