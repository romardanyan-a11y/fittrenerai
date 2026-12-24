/**
 * Оформление сообщений @roma_baza_bot (24.12.2026, Рома: «хочется чтобы более красиво в боте все написано расписано
 * было, а то все тускло както»): жирное, цитаты, цветные кнопки, полоска вопросов.
 *
 * Текст с оформлением собирается только через h`…`: всё, что подставлено (имя, отзывы), экранируется само.
 * Обычная строка уходит как раньше, без разметки.
 */

export class Html {
  constructor(readonly html: string) {}
  /** Тот же текст без тегов: длина подписи и запасной вариант, если Telegram не принял разметку. */
  get plain(): string {
    return this.html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  }
}
export type Text = string | Html;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
type Part = string | number | Html | false | null | undefined | Part[];
const part = (v: Part): string => (Array.isArray(v) ? v.map(part).join('')
  : v instanceof Html ? v.html
    : v === false || v == null ? '' : esc(String(v)));

/** h`<b>Привет, ${name}</b>` */
export const h = (s: TemplateStringsArray, ...v: Part[]): Html => new Html(s.reduce((out, x, i) => out + x + (i < v.length ? part(v[i]) : ''), ''));

const joined = (a: Part[], by: string) => a.filter((x) => x !== false && x != null && x !== '').map(part).join(by);
export const lines = (...a: Part[]): Html => new Html(joined(a, '\n'));
/** Абзацы через пустую строку; пустые пропускаются. */
export const paras = (...a: Part[]): Html => new Html(joined(a, '\n\n'));

/** Цитата с полоской слева. long: Telegram показывает три строки, остальное по нажатию. */
export const quote = (t: Part, long = false): Html => new Html(`<blockquote${long ? ' expandable' : ''}>${part(t)}</blockquote>`);
export const list = (a: Part[], mark = '▪️'): Html => lines(...a.map((x) => h`${mark} ${x}`));

/** «▰▰▱ вопрос 2 из 3» */
export const progress = (n: number, of: number): Html => h`${'▰'.repeat(n)}${'▱'.repeat(of - n)} вопрос ${n} из ${of}${n === of && ', последний'}`;

/** Поля сообщения Telegram: text или caption вместе с разметкой. */
export const textFields = (key: 'text' | 'caption', t: Text): Record<string, string> => (typeof t === 'string'
  ? { [key]: t }
  : { [key]: t.html, parse_mode: 'HTML' });

type Button = Record<string, unknown>;
/** Цвет кнопки (Bot API 9.4): старые приложения Telegram показывают её обычной. */
export const green = <T extends Button>(b: T) => ({ ...b, style: 'success' });
export const blue = <T extends Button>(b: T) => ({ ...b, style: 'primary' });
