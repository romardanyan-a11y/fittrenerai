import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';

/**
 * Медиа техники упражнений на своём сервере — то же, что /exmedia/* в воркере Cloudflare
 * (worker.js), но с кэшем на диске: один раз скачали — дальше отдаём сами, без CDN.
 *
 * Зачем: на своём сервере в России Cloudflare нет, а прямые CDN у части клиентов в РФ
 * режутся. Источник — jsDelivr, запасной — raw.githubusercontent.com (те же репозитории).
 * Включается папкой кэша EXMEDIA_DIR; без неё маршрута нет — на Render это делает воркер.
 */
const DIR = process.env.EXMEDIA_DIR?.trim() || null;
/** Закреплённая версия рисунков Everkinetic — та же, что в worker.js. */
const EK_COMMIT = '446bb9a3d0c3beb6b84f7c9d77dfc8af707a2ab6';
const MEDIA_BASE = process.env.EXERCISE_MEDIA_BASE_URL?.trim().replace(/\/$/, '') || null;
const DAY = 86_400;

export interface ExmediaSource {
  /** путь в папке кэша — только из проверенных кусков, «..» и «/» туда не попасть */
  file: string;
  urls: string[];
  type: string;
  maxAge: number;
}

const gh = (repo: string, ref: string, file: string) => [
  `https://cdn.jsdelivr.net/gh/${repo}@${ref}/${file}`,
  `https://raw.githubusercontent.com/${repo}/${ref}/${file}`,
];

/** Что и откуда брать по /exmedia/<kind>/<a>[/<b>]; null — такого нет (404). Правила — как в worker.js. */
export function exmediaSource(kind: string, a: string, b?: string): ExmediaSource | null {
  if (kind === 'frame' && /^[\w-]{1,120}$/.test(a) && b != null && /^\d{1,2}$/.test(b)) {
    return { file: `frame/${a}/${b}.jpg`, urls: gh('yuhonas/free-exercise-db', 'main', `exercises/${a}/${b}.jpg`), type: 'image/jpeg', maxAge: 7 * DAY };
  }
  if (kind === 'ek' && /^\d{4}$/.test(a) && (b === 'relaxation' || b === 'tension')) {
    return { file: `ek/${a}-${b}.svg`, urls: gh('everkinetic/data', EK_COMMIT, `src/exercises/${a}/${a}-${b}.svg`), type: 'image/svg+xml', maxAge: 30 * DAY };
  }
  if (kind === 'xdb' && b == null && /^[A-Za-z0-9]{4,16}\.gif$/.test(a)) {
    return { file: `xdb/${a}`, urls: gh('bootstrapping-lab/exercisedb-api', 'main', `media/${a}`), type: 'image/gif', maxAge: 30 * DAY };
  }
  if (kind === 'v' && b == null && MEDIA_BASE && /^[\w-]{1,80}$/.test(a)) {
    return { file: `v/${a}.mp4`, urls: [`${MEDIA_BASE}/${a}.mp4`], type: 'video/mp4', maxAge: 30 * DAY };
  }
  return null;
}

/**
 * Скачать в кэш: по очереди из источников, целиком — во временный файл, потом rename
 * (обрыв на середине не оставит битую картинку). 'missing' — везде 404, 'failed' — сеть.
 */
export async function downloadTo(file: string, urls: string[]): Promise<'ok' | 'missing' | 'failed'> {
  let missing = 0;
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (res.status === 404) { missing += 1; continue; }
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      const len = Number(res.headers.get('content-length'));
      // без сжатия длина известна заранее — недокачанное не сохраняем
      if (!buf.length || (!res.headers.get('content-encoding') && len > 0 && len !== buf.length)) continue;
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.part`;
      await fs.promises.writeFile(tmp, buf);
      await fs.promises.rename(tmp, file);
      return 'ok';
    } catch {
      /* следующий источник */
    }
  }
  return missing === urls.length ? 'missing' : 'failed';
}

export function registerExmedia(app: FastifyInstance): void {
  if (!DIR) return;
  const root = path.resolve(DIR);
  // одну и ту же картинку, которую просят сразу несколько клиентов, качаем один раз
  const inflight = new Map<string, Promise<'ok' | 'missing' | 'failed'>>();

  const handler = async (kind: string, a: string, b: string | undefined, reply: import('fastify').FastifyReply) => {
    const src = exmediaSource(kind, a, b);
    if (!src) return reply.code(404).send('not found');
    const file = path.join(root, src.file);
    if (!fs.existsSync(file)) {
      let job = inflight.get(file);
      if (!job) {
        job = downloadTo(file, src.urls).finally(() => inflight.delete(file));
        inflight.set(file, job);
      }
      const r = await job;
      if (r === 'missing') return reply.code(404).send('not found');
      if (r === 'failed') return reply.code(502).header('Cache-Control', 'no-store').send('upstream unavailable');
    }
    reply
      .header('Content-Type', src.type)
      .header('Cache-Control', `public, max-age=${src.maxAge}, immutable`)
      .header('Access-Control-Allow-Origin', '*');
    // SVG — картинкой, а не документом: прямой переход по ссылке не откроет активный документ
    if (kind === 'ek') reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    return reply.send(fs.createReadStream(file));
  };

  app.get<{ Params: { kind: string; a: string } }>('/exmedia/:kind/:a', (req, reply) => handler(req.params.kind, req.params.a, undefined, reply));
  app.get<{ Params: { kind: string; a: string; b: string } }>('/exmedia/:kind/:a/:b', (req, reply) => handler(req.params.kind, req.params.a, req.params.b, reply));
}
