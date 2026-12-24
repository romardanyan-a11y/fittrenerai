import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from '@fit/db';
import { bazaBookFile, bazaCall as call, bazaSay as say, bazaTellRoma as tellRoma } from './baza-bot.js';
import { sendPhotos } from './baza-shop.js';
import { h, textFields, type Text } from './baza-text.js';

/**
 * Книга «РОСТ» внутри плана (24.12.2026): отдельно не продаётся, приходит вместе с любым платным планом.
 * Файл в репозитории не лежит (репозиторий открытый): Рома присылает PDF боту, бот помнит file_id (book_file_id).
 * Пока файла нет, всё по-старому: книга отдельным предложением. В assets только шесть экранов для показа.
 */
const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'rost', 'book');
const PREVIEWS = 6;

/** Строка «что внутри» для предложения плана. */
export const BOOK_INSIDE = 'книга «РОСТ» целиком: 8 программ, техника, еда и мой путь к 205. отдельно её не продаю';

/** Книга есть у каждого, кому выдан план. */
export const ownsBook = async (tgId: string) => (await prisma.bazaPlan.count({ where: { tgId, status: 'sent' } })) > 0;

export async function sendBookFile(chatId: string | number, caption: Text): Promise<void> {
  const r = await call('sendDocument', { chat_id: chatId, document: await bazaBookFile(), ...textFields('caption', caption) });
  if (!r.ok) throw new Error(`sendDocument: ${r.description ?? 'ошибка'}`);
}

/** Вслед за планом. Не ушла: план уже у человека, выдачу не повторяем, а говорим обоим. */
export async function sendBookWithPlan(tgId: string): Promise<void> {
  if (!(await bazaBookFile())) return;
  try {
    await sendBookFile(tgId, h`<b>А это «РОСТ»</b>, она идёт вместе с планом 📘\nподряд не читай: в начале тест, он сам откроет твою страницу`);
  } catch (e) {
    console.error('rost book delivery failed', { tgId, error: e });
    await say(tgId, 'книга «РОСТ» пока не загрузилась. напиши сюда слово «книга», и бот пришлёт её ещё раз').catch(() => undefined);
    void tellRoma(`⚠️ план выдан, а книга «РОСТ» не ушла (id ${tgId}): ${String(e).slice(0, 200)}`);
  }
}

/** Экраны книги альбомом: что внутри, до покупки. */
export async function sendBookPreviews(chatId: number): Promise<void> {
  const pics = Array.from({ length: PREVIEWS }, (_, i) => readFileSync(join(DIR, `${i + 1}.jpg`)));
  await sendPhotos(chatId, pics).catch((error: unknown) => console.warn('rost book previews failed', { error }));
}
