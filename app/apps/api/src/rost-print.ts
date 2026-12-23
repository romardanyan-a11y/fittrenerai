import { accessSync, constants } from 'node:fs';
import { H, W } from './rost-doc.js';

/** Печать файлов «РОСТ»: HTML → Chromium → PDF или картинка. */

const RENDER_TIMEOUT_MS = 10_000;
/** План на 12 недель это 50–100 страниц с фигурами: на слабом сервере печатается дольше карточки. */
const DOC_TIMEOUT_MS = 45_000;

function chromiumPath(): string | undefined {
  const path = process.env.CHROMIUM_PATH?.trim();
  if (path) {
    try {
      accessSync(path, constants.X_OK);
    } catch (cause) {
      throw new Error(`CHROMIUM_PATH не указывает на исполняемый Chromium: ${path}`, { cause });
    }
  }
  return path || undefined;
}

let queue: Promise<unknown> = Promise.resolve();

type Page = import('playwright-core').Page;
/** Последовательный рендер ограничивает расход памяти на VPS. */
export function withPage<T>(w: number, h: number, scale: number, fn: (page: Page) => Promise<T>, timeoutMs = RENDER_TIMEOUT_MS): Promise<T> {
  const job = queue.then(async () => {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({
      executablePath: chromiumPath(),
      timeout: RENDER_TIMEOUT_MS,
      args: ['--disable-dev-shm-usage', '--disable-gpu', '--renderer-process-limit=1'],
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
      page.setDefaultTimeout(timeoutMs);
      return await Promise.race([
        fn(page),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Chromium: превышено время рендера')), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      await browser.close().catch(() => undefined);
    }
  });
  queue = job.catch(() => undefined);
  return job;
}

export async function load(page: Page, html: string) {
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => (document as unknown as { fonts: { ready: Promise<unknown> } }).fonts.ready.then(() => undefined));
}

/** Документ с секциями .pg → PDF в формате телефона. */
export function renderDocPdf(html: string): Promise<Buffer> {
  return withPage(W, H, 1, async (page) => {
    await load(page, html);
    return page.pdf({ width: `${W}px`, height: `${H}px`, printBackground: true });
  }, DOC_TIMEOUT_MS);
}

/** Секции .pg по одной картинке: альбом в чат (Telegram берёт до 10). */
export function renderPreviews(html: string): Promise<Buffer[]> {
  return withPage(W, H, 2, async (page) => {
    await load(page, html);
    const out: Buffer[] = [];
    for (const section of (await page.locator('section.pg').all()).slice(0, 10)) out.push(await section.screenshot({ type: 'jpeg', quality: 85 }));
    return out;
  }, DOC_TIMEOUT_MS);
}
