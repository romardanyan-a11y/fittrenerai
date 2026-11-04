import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

/**
 * Фото и видео людей — на нашем сервере в России (29.10.2026). Раньше всё уходило в
 * Telegram-канал владельца: фото «до/после» с именем и весом лежали за границей (152-ФЗ,
 * ст. 18 ч. 5 — сведения о россиянах хранятся в России) и были видны владельцу.
 *
 * Файл — в MEDIA_DIR/<2 знака>/<id>; id — «l_» + 48 случайных hex + расширение. Адрес
 * /media/<id> открывается без входа (<img> и <video> не шлют заголовок Authorization),
 * поэтому id и есть ключ: угадать 192 бита нельзя, а выдаём его только тем, кому можно
 * видеть файл. Файлы не меняются — только появляются и удаляются.
 *
 * MEDIA_DIR — у рабочего и тестового своя (~/media/prod и ~/media/test); не задана и
 * понять не из чего — загрузки отвечают «не настроено». На своём компьютере — ./.media.
 */
const DIR = process.env.MEDIA_DIR?.trim() || fromExmedia() || (process.env.NODE_ENV === 'production' ? '' : path.resolve('.media'));

/**
 * На сервере, где настройки старше этой папки: рядом уже есть EXMEDIA_DIR=~/cache/exmedia-<prod|test>
 * — берём ~/media/<prod|test>. Иначе первая выкладка жила бы без хранилища до правки настроек.
 */
function fromExmedia(): string {
  const name = /exmedia-([a-z]+)\/?$/.exec(process.env.EXMEDIA_DIR ?? '')?.[1];
  return name ? path.join(homedir(), 'media', name) : '';
}

const KINDS = {
  jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
} as const;
type Ext = keyof typeof KINDS;
const ID = /^l_[0-9a-f]{48}\.(jpg|png|webp|mp4|mov|webm)$/;

export const storageReady = (): boolean => !!DIR;
/** Наш файл, а не старый file_id из Telegram. */
export const isLocalId = (id: string): boolean => ID.test(id);

/**
 * Что за файл — по первым байтам, а не по тому, что прислал телефон: иначе под видом
 * картинки можно было бы положить страницу и открыть её с нашего адреса.
 */
export function sniff(data: Buffer): Ext | null {
  if (data.length < 12) return null;
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpg';
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (data.toString('latin1', 4, 8) === 'ftyp') return data.toString('latin1', 8, 10) === 'qt' ? 'mov' : 'mp4';
  if (data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3) return 'webm';
  return null;
}

const fileOf = (id: string) => path.join(DIR, id.slice(2, 4), id);

export class MediaError extends Error {}

/** Сохранить файл; kind — что ждём: картинку или видео. Возвращает id для базы. */
export async function saveMedia(data: Buffer, kind: 'image' | 'video'): Promise<string> {
  if (!DIR) throw new MediaError('NOT_CONFIGURED');
  const ext = sniff(data);
  if (!ext || !KINDS[ext].startsWith(kind)) throw new MediaError('BAD_FILE');
  const id = `l_${randomBytes(24).toString('hex')}.${ext}`;
  const file = fileOf(id);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  // через .part: недописанный файл никогда не отдаётся
  await writeFile(`${file}.part`, data, { mode: 0o600 });
  await rename(`${file}.part`, file);
  return id;
}

/** Файл для отдачи: путь, размер и тип; null — нет такого. */
export async function openMedia(id: string): Promise<{ file: string; size: number; type: string } | null> {
  if (!DIR || !isLocalId(id)) return null;
  const file = fileOf(id);
  try {
    const s = await stat(file);
    return { file, size: s.size, type: KINDS[id.slice(id.lastIndexOf('.') + 1) as Ext] };
  } catch {
    return null;
  }
}

/** Удалить файл с диска; уже нет — не ошибка. */
export async function deleteMedia(id: string): Promise<void> {
  if (!DIR || !isLocalId(id)) return;
  await unlink(fileOf(id)).catch(() => undefined);
}

/** Кусок файла для Range-запроса (Safari без него не играет видео). */
export function readMedia(file: string, range?: { start: number; end: number }) {
  return createReadStream(file, range);
}

/** «bytes=0-1023» → границы; null — заголовка нет или он нам не подходит (отдаём целиком). */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'bad' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return null;
  let start: number, end: number;
  if (!m[1]) { start = Math.max(0, size - Number(m[2])); end = size - 1; } // последние N байт
  else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
  return start > end || start >= size ? 'bad' : { start, end };
}

/**
 * Удалить файлы, на которые больше нет ссылок в базе: удалённые фото, сменённые аватары,
 * удалённые аккаунты. Так каждому месту, где стирают строку, не нужно помнить про файл.
 * Свежее суток не трогаем — файл мог сохраниться, а строка в базе ещё не записалась.
 */
export async function sweepMedia(inUse: Set<string>, now = Date.now()): Promise<{ removed: number; kept: number }> {
  if (!DIR) return { removed: 0, kept: 0 };
  let removed = 0, kept = 0;
  const shards = await readdir(DIR).catch(() => [] as string[]);
  for (const shard of shards) {
    const names = await readdir(path.join(DIR, shard)).catch(() => [] as string[]);
    for (const name of names) {
      const file = path.join(DIR, shard, name);
      const id = name.endsWith('.part') ? name.slice(0, -5) : name;
      if (inUse.has(id)) { kept++; continue; }
      const s = await stat(file).catch(() => null);
      if (!s || now - s.mtimeMs < 24 * 3600_000) { kept++; continue; }
      await unlink(file).catch(() => undefined);
      removed++;
    }
  }
  return { removed, kept };
}
