/**
 * Имена людей не должны попадать в статистику (аудит 03.11.2026, 152-ФЗ): подпись нажатой кнопки
 * берётся из её текста, а в строке клиента первая строка текста и есть имя.
 *
 * Имена, которые человек видит на экране, пришли с сервера: запоминаем их из ответов и вырезаем
 * из подписей. Подпись «Имя Ф.» и «Имя Фамилия», которую ещё не видели, ловим по виду.
 * Только в памяти телефона: никуда не уходит и пропадает при закрытии.
 */
const PLACEHOLDER = 'имя';
/** Поля с именем человека в ответах сервера. */
const NAME_FIELDS = new Set(['fullName', 'clientName', 'coachName', 'displayName']);
/** Подставляются вместо имени, а ещё начинают обычные слова: «Тренировка», «Клиенты». */
const NOT_NAMES = new Set(['тренер', 'клиент', 'клиентка']);
const MAX_NAMES = 5000;
const MAX_NODES = 3000;
const MAX_DEPTH = 6;
const WORD = /[A-Za-zА-Яа-яЁё]+/g;

/** Основа имени без окончания: «Анна» → «анн», чтобы поймать «Анну» и «Анной». */
const stems = new Set<string>();

function remember(fullName: string) {
  if (stems.size >= MAX_NAMES) return;
  for (const word of fullName.match(WORD) ?? []) {
    const lower = word.toLowerCase();
    if (word.length < 3 || NOT_NAMES.has(lower)) continue;
    stems.add(word.length >= 4 ? lower.slice(0, -1) : lower);
  }
}

/** Запомнить имена из ответа сервера. Ответы бывают большими: обход ограничен. */
export function rememberPeople(data: unknown) {
  let left = MAX_NODES;
  const walk = (node: unknown, depth: number) => {
    if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return;
    if (Array.isArray(node)) {
      for (const item of node) { if (left-- <= 0) return; walk(item, depth + 1); }
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (left-- <= 0) return;
      if (typeof value === 'string') { if (NAME_FIELDS.has(key)) remember(value); } else walk(value, depth + 1);
    }
  };
  walk(data, 0);
}

function isKnownName(word: string): boolean {
  const first = word[0] ?? '';
  // имена в подписях — с заглавной: строчные слова не сверяем, иначе пострадает «вера» и «роза»
  if (first === first.toLowerCase()) return false;
  const lower = word.toLowerCase();
  for (let cut = lower.length; cut >= 2 && cut >= lower.length - 3; cut -= 1) {
    if (stems.has(lower.slice(0, cut))) return true;
  }
  return false;
}

/** Подпись для статистики без имён людей. */
export function scrubPeople(text: string): string {
  return text
    .replace(WORD, (word) => (isKnownName(word) ? PLACEHOLDER : word))
    // несколько слов с заглавной подряд: где кончается глагол и начинается имя, не понять — убираем всё
    .replace(/[А-ЯЁ][а-яё]+(?: [А-ЯЁ](?:[а-яё]+|\.))+/g, PLACEHOLDER)
    .replace(/имя(?: имя)+/g, PLACEHOLDER);
}
