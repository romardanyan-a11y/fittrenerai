import { Html } from '../src/baza-text.js';

/**
 * Для проверок бота: сообщение с разметкой превращает в то, что видит человек, и запоминает то, что Telegram не
 * принял бы: незакрытый или чужой тег, лишний знак <, пустой или слишком длинный текст.
 */
export const badHtml: string[] = [];
const TAGS = new Set(['b', 'i', 'code', 'blockquote']);

function validate(html: string, limit: number) {
  const open: string[] = [];
  const rest = html.replace(/<(\/?)([a-z]+)( expandable)?>/g, (whole, close: string, tag: string) => {
    if (!TAGS.has(tag)) badHtml.push(`чужой тег ${whole}`);
    if (!close) open.push(tag);
    else if (open.pop() !== tag) badHtml.push(`не тот закрывающий ${whole}: ${html.slice(0, 80)}`);
    return '';
  });
  if (open.length) badHtml.push(`не закрыт ${open.join(', ')}: ${html.slice(0, 80)}`);
  if (/[<>]/.test(rest)) badHtml.push(`лишний < или >: ${rest.slice(0, 80)}`);
  const plain = new Html(html).plain;
  if (!plain.trim() || plain.length > limit) badHtml.push(`длина ${plain.length} при пределе ${limit}: ${plain.slice(0, 80)}`);
  if (/undefined|\[object|null|false|<\/?[a-z]/.test(plain)) badHtml.push(`мусор в тексте: ${plain.slice(0, 160)}`);
}

export function readable(body: Record<string, unknown>): Record<string, unknown> {
  if (body.parse_mode !== 'HTML') {
    for (const k of ['text', 'caption']) if (typeof body[k] === 'string' && /<\/?(b|i|code|blockquote)\b/.test(body[k])) badHtml.push(`теги без parse_mode: ${body[k].slice(0, 80)}`);
    return body;
  }
  const out = { ...body };
  for (const [k, limit] of [['text', 4096], ['caption', 1024]] as const) {
    if (typeof out[k] !== 'string') continue;
    validate(out[k], limit);
    out[k] = new Html(out[k]).plain;
  }
  return out;
}
