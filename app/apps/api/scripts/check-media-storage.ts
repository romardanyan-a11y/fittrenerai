/**
 * Фото и видео людей на нашем сервере (storage.ts, 29.10.2026) — без базы:
 * тип файла по первым байтам, отказ страницы под видом фото, id без выхода из папки,
 * отдача /media/<id> целиком и кусками (Range — без него Safari не играет видео), уборка.
 *
 *   pnpm --filter @fit/api exec tsx scripts/check-media-storage.ts
 */
import { mkdtemp, readdir, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'setly-media-'));
process.env.MEDIA_DIR = dir;
process.env.TELEGRAM_BOT_TOKEN = '';

const { saveMedia, openMedia, isLocalId, sniff, parseRange, sweepMedia, MediaError } = await import('../src/storage.js');
const Fastify = (await import('fastify')).default;
const { registerMedia } = await import('../src/media.js');

let failed = 0;
const expect = (label: string, actual: unknown, want: unknown) => {
  const okk = JSON.stringify(actual) === JSON.stringify(want);
  if (!okk) failed += 1;
  console.log(`  ${okk ? '✓' : '✗'} ${label}: ${JSON.stringify(actual)}${okk ? '' : ` (ожидали ${JSON.stringify(want)})`}`);
};
const pad = (head: number[], n = 64) => Buffer.concat([Buffer.from(head), Buffer.alloc(n)]);
const JPEG = pad([0xff, 0xd8, 0xff, 0xe0]);
const PNG = pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(32)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(200, 7)]);
const MOV = Buffer.concat([Buffer.from([0, 0, 0, 0x14]), Buffer.from('ftypqt  '), Buffer.alloc(32)]);
const HTML = Buffer.from('<html><script>alert(1)</script></html>');

console.log('Тип файла:');
expect('jpeg', sniff(JPEG), 'jpg');
expect('png', sniff(PNG), 'png');
expect('webp', sniff(WEBP), 'webp');
expect('mp4', sniff(MP4), 'mp4');
expect('mov', sniff(MOV), 'mov');
expect('страница — не картинка', sniff(HTML), null);

console.log('Сохранение:');
const photo = await saveMedia(JPEG, 'image');
expect('id фото', /^l_[0-9a-f]{48}\.jpg$/.test(photo), true);
const video = await saveMedia(MP4, 'video');
expect('id видео', video.endsWith('.mp4'), true);
const why = async (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof MediaError ? e.message : String(e)));
expect('страница под видом фото — нет', await why(saveMedia(HTML, 'image')), 'BAD_FILE');
expect('фото вместо видео — нет', await why(saveMedia(JPEG, 'video')), 'BAD_FILE');
expect('файл на диске', (await openMedia(photo))?.size, JPEG.length);
expect('тип при отдаче', (await openMedia(video))?.type, 'video/mp4');
for (const bad of ['l_../../etc/passwd', `l_${'0'.repeat(48)}.html`, 'AgACAgIAAxkBAAI', `${photo}/..`]) {
  expect(`чужой id «${bad.slice(0, 24)}» — не наш`, isLocalId(bad), false);
}

console.log('Куски файла (Range):');
expect('без заголовка — целиком', parseRange(undefined, 100), null);
expect('bytes=0-9', parseRange('bytes=0-9', 100), { start: 0, end: 9 });
expect('bytes=90- — до конца', parseRange('bytes=90-', 100), { start: 90, end: 99 });
expect('bytes=-10 — последние 10', parseRange('bytes=-10', 100), { start: 90, end: 99 });
expect('за концом — 416', parseRange('bytes=200-300', 100), 'bad');

console.log('Отдача /media/<id>:');
const app = Fastify();
await registerMedia(app);
const whole = await app.inject({ method: 'GET', url: `/media/${video}` });
expect('целиком — 200', whole.statusCode, 200);
expect('длина', whole.rawPayload.length, MP4.length);
expect('тип', whole.headers['content-type'], 'video/mp4');
expect('nosniff', whole.headers['x-content-type-options'], 'nosniff');
expect('не в общий кэш', String(whole.headers['cache-control']).startsWith('private'), true);
const part = await app.inject({ method: 'GET', url: `/media/${video}`, headers: { range: 'bytes=0-15' } });
expect('кусок — 206', part.statusCode, 206);
expect('кусок — 16 байт', part.rawPayload.length, 16);
expect('Content-Range', part.headers['content-range'], `bytes 0-15/${MP4.length}`);
expect('те же байты', part.rawPayload.equals(MP4.subarray(0, 16)), true);
const missing = await app.inject({ method: 'GET', url: `/media/l_${'a'.repeat(48)}.jpg` });
expect('нет файла — 404', missing.statusCode, 404);
const traversal = await app.inject({ method: 'GET', url: '/media/..%2F..%2Fetc%2Fpasswd' });
expect('выход из папки — 404', traversal.statusCode, 404);
await app.close();

console.log('Уборка:');
const old = new Date(Date.now() - 3 * 24 * 3600_000);
const orphan = await saveMedia(PNG, 'image');
const fresh = await saveMedia(WEBP, 'image');
for (const id of [photo, video, orphan]) await utimes(path.join(dir, id.slice(2, 4), id), old, old);
const r = await sweepMedia(new Set([photo, video]));
expect('удалён один — без ссылки и старше суток', r.removed, 1);
expect('ничьего файла больше нет', await openMedia(orphan), null);
expect('нужные на месте', [!!(await openMedia(photo)), !!(await openMedia(video))], [true, true]);
expect('свежий без ссылки — ждёт сутки', !!(await openMedia(fresh)), true);
const shards = await readdir(dir);
expect('файлы разложены по папкам', shards.every((s) => /^[0-9a-f]{2}$/.test(s)), true);

await rm(dir, { recursive: true, force: true });
console.log(failed ? `\n✗ не сошлось: ${failed}` : '\n✓ всё сошлось');
process.exit(failed ? 1 : 0);
