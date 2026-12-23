import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CREAM, DARK, INK, OR, css, esc } from './rost-doc.js';
import { load, withPage } from './rost-print.js';

/**
 * Картинка предложения: что человек получит целиком. Слева обложка его плана с его именем и страницы за ней,
 * справа книга «РОСТ» (когда она идёт вместе с планом). Обложку и страницы берём из уже готового альбома первой недели.
 */
export interface OfferCard { cover: Buffer; pages: Buffer[]; title: string; sub: string; book: boolean }

const BOOK_COVER = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'rost', 'book', '1.jpg');
const src = (b: Buffer) => `data:image/jpeg;base64,${b.toString('base64')}`;

export function offerCardHtml(o: OfferCard): string {
  const shot = (b: Buffer, x: number, y: number, w: number, turn: number, dim = 0) =>
    `<div class="sh" style="left:${x}px;top:${y}px;width:${w}px;height:${Math.round((w * 16) / 9)}px;transform:rotate(${turn}deg)"><img src="${src(b)}">${dim ? `<i style="opacity:${dim}"></i>` : ''}</div>`;
  const [a, b] = o.pages;
  const shots = o.book
    ? `${a ? shot(a, 8, 62, 176, -13, 0.42) : ''}${shot(o.cover, 58, 30, 208, -4)}${shot(readFileSync(BOOK_COVER), 286, 30, 208, 5)}<div class="plus">+</div>`
    : `${a ? shot(a, 26, 62, 182, -12, 0.3) : ''}${b ? shot(b, 332, 62, 182, 12, 0.3) : ''}${shot(o.cover, 164, 28, 212, 0)}`;
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><style>${css()}
html,body{margin:0;background:${DARK}}.of{position:relative;width:540px;height:540px;overflow:hidden;color:${CREAM};background:radial-gradient(70% 60% at 50% 42%,rgba(255,104,35,.42),rgba(255,104,35,.1) 60%,transparent),${DARK}}
.sh{position:absolute;border-radius:16px;overflow:hidden;box-shadow:0 18px 40px rgba(0,0,0,.62),0 0 0 1.5px rgba(255,247,235,.2)}.sh img{width:100%;height:100%;object-fit:cover;display:block}.sh i{position:absolute;inset:0;background:${DARK}}
.plus{position:absolute;left:250px;top:184px;width:54px;height:54px;border-radius:50%;background:${OR};color:${INK};font:700 44px/50px O;text-align:center;box-shadow:0 8px 24px rgba(0,0,0,.5)}
.ft{position:absolute;left:0;right:0;bottom:0;padding:60px 30px 22px;display:flex;justify-content:${o.book ? 'space-between' : 'center'};gap:20px;text-align:${o.book ? 'left' : 'center'};background:linear-gradient(transparent,${DARK} 46%)}.ft div:last-child{${o.book ? 'text-align:right' : ''}}
.ft b{display:block;font:700 34px/1.05 O;text-transform:uppercase}.ft span{display:block;font:600 16px/1.3 I;opacity:.8;margin-top:5px}.ft .o b{color:${OR}}</style>
<div class="of">${shots}<div class="ft"><div><b>${esc(o.title)}</b><span>${esc(o.sub)}</span></div>${o.book ? '<div class="o"><b>Книга «Рост»</b><span>техника, еда, 8 программ</span></div>' : ''}</div></div></html>`;
}

export function renderOfferCard(o: OfferCard): Promise<Buffer> {
  return withPage(540, 540, 2, async (page) => {
    await load(page, offerCardHtml(o));
    return page.screenshot({ type: 'jpeg', quality: 88 });
  });
}
