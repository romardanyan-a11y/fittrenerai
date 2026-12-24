/**
 * Картинки к сообщениям @roma_baza_bot: assets/rost/bot/*.jpg. Запускать после правки текста или фото.
 *
 *   CHROMIUM_PATH=... pnpm --filter @fit/api exec tsx scripts/baza-bot-cards.ts
 *
 * Вес на фото должен совпадать с подписью: на press200.jpg жим 200, это и написано.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CREAM, DARK, OR, css, photo } from '../src/rost-doc.js';
import { load, withPage } from '../src/rost-print.js';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'rost', 'bot');
const CARDS: Array<{ name: string; photo: string; pos: string; size: string; title: string; sub: string; tag?: string; big?: number; zoom?: string }> = [
  { name: 'goal', photo: 'roma', pos: '100% 6%', size: '62%', title: 'Выбери<br><em>цель</em>', sub: 'мышцы, жим<br>или жир' },
  { name: 'menu', photo: 'roma-full', pos: '100% 12%', size: '58%', title: 'Всё<br><em>здесь</em>', sub: 'план, книга<br>и ведение' },
  { name: 'level', photo: 'technique', pos: '72% 14%', size: '58%', title: 'Сколько<br><em>жмёшь?</em>', sub: 'проверь, скольких<br>ты сильнее', big: 62 },
  { name: 'story', photo: 'press200', pos: '42% 92%', size: '64%', zoom: '150%', title: '140<br><em>→205</em>', sub: 'не сила,<br>а система', tag: 'на фото жим 200 кг' },
  { name: 'coach', photo: 'triceps', pos: '100% 0%', size: '60%', title: 'Веду<br><em>сам</em>', sub: 'программа, техника,<br>правки каждую неделю' },
];

const html = (c: (typeof CARDS)[number]) => `<!doctype html><html lang="ru"><meta charset="utf-8"><style>${css()}
html,body{margin:0;background:${DARK}}
.c{position:relative;width:540px;height:340px;overflow:hidden;background:${DARK};color:${CREAM}}
.c .f{position:absolute;right:0;top:0;bottom:0;width:${c.size};background:url(${photo(c.photo)}) ${c.pos}/${c.zoom ?? 'cover'};-webkit-mask-image:linear-gradient(90deg,transparent,#000 46%)}
.c .g{position:absolute;inset:0;background:radial-gradient(60% 90% at 0% 100%,rgba(255,104,35,.34),transparent 70%),linear-gradient(transparent 70%,rgba(8,6,7,.55))}
.c .t{position:absolute;left:28px;bottom:26px}
.c h1{font-size:${c.big ?? 74}px;line-height:.98;text-shadow:0 2px 18px rgba(8,6,7,.7)}.c p{margin-top:12px;font-weight:600;font-size:19px;line-height:1.25;text-shadow:0 1px 10px rgba(8,6,7,.8)}
.c .l{position:absolute;left:28px;top:24px;font:700 21px/1 O;color:${OR};text-transform:uppercase}
.c .k{position:absolute;right:16px;top:20px;font-weight:700;font-size:14px;padding:8px 12px;border-radius:99px;background:rgba(8,6,7,.72)}</style>
<div class="c"><div class="f"></div><div class="g"></div><div class="l">Рома Марданян</div>${c.tag ? `<div class="k">${c.tag}</div>` : ''}<div class="t"><h1>${c.title}</h1><p>${c.sub}</p></div></div></html>`;

mkdirSync(OUT, { recursive: true });
for (const c of CARDS) {
  const jpg = await withPage(540, 340, 2, async (page) => {
    await load(page, html(c));
    return page.screenshot({ type: 'jpeg', quality: 86 });
  });
  writeFileSync(join(OUT, `${c.name}.jpg`), jpg);
  console.log(c.name, Math.round(jpg.length / 1024), 'КБ');
}
