/**
 * Генератор src/theme/fonts.css — шрифты, лежащие рядом с приложением.
 *
 * Зачем не ссылка на Google Fonts: <link rel="stylesheet"> в <head> блокирует
 * отрисовку. Домен fonts.googleapis.com в России нестабилен, и пока запрос висит,
 * пользователь видит чёрное окно — не «медленно», а вообще ничего.
 *
 * Берём наборы символов из @fontsource-variable/* (лицензия SIL OFL — размещать
 * у себя разрешено), оставляем только кириллицу и латиницу и переименовываем
 * семейства в те, что записаны в tokens.css.
 *
 * Запуск (из app/):  node apps/web/scripts/build-fonts.mjs
 * Нужен после обновления пакетов @fontsource-variable/* и @fontsource/*.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.resolve(fileURLToPath(import.meta.url), '../..');

const FAMILIES = [
  // облик «Воздух» (19.10.2026, ориентир Bevel): Onest — лёгкий современный гротеск с
  // хорошей кириллицей — интерфейс, заголовки и цифры
  { pkg: 'onest', from: 'Onest Variable', to: 'Onest' },
  // облик «Мел и гриф» (октябрь 2026): лица подобраны по утверждённому макету
  // (Impeccable font-match по пикселям): Moderustic — интерфейс и заголовки,
  // Alumni Sans — живые счётчики. Unbounded, Manrope, Golos Text и моноширинный
  // JetBrains Mono ушли вместе со старым обликом.
  { pkg: 'moderustic', from: 'Moderustic Variable', to: 'Moderustic' },
  { pkg: 'alumni-sans', from: 'Alumni Sans Variable', to: 'Alumni Sans' },
  // заголовок тренировки на грифе («ВЕРХ ТЕЛА»): чёрное сжатое начертание, как на
  // макете — штрих 29 % высоты буквы (финальный разбор Impeccable, 02.10.2026).
  // Переменной версии нет — берём одно статическое начертание 900.
  { scope: '@fontsource', pkg: 'fira-sans-condensed', weight: 900, from: 'Fira Sans Condensed', to: 'Fira Sans Condensed' },
];
/** Остальные (greek, vietnamese) приложению не нужны — это лишние файлы в сборке. */
const KEEP = ['cyrillic-ext', 'cyrillic', 'latin-ext', 'latin'];

const head = `/**
 * Шрифты лежат рядом с приложением, а не на fonts.googleapis.com.
 *
 * Почему: ссылка на Google Fonts в <head> блокирует отрисовку страницы. В России
 * этот домен нестабилен, и пока запрос висит, пользователь видит ЧЁРНЫЙ экран —
 * не «медленно», а вообще ничего. Это и была причина пустого окна мини-аппа.
 *
 * Переменные начертания: один файл на всё семейство вместо пяти. Vite кладёт их
 * в /assets с хешем в имени, воркер отдаёт с годовым кэшем.
 *
 * ⚠️ Файл сгенерирован: node apps/web/scripts/build-fonts.mjs
 *    Правьте генератор, а не этот файл.
 */
`;

let out = head;
for (const f of FAMILIES) {
  const scope = f.scope ?? '@fontsource-variable';
  // статический пакет — один файл на начертание (900.css), переменный — index.css
  const css = fs.readFileSync(path.join(WEB, 'node_modules', scope, f.pkg, f.weight ? `${f.weight}.css` : 'index.css'), 'utf8');
  const tag = f.weight ? `${f.weight}-normal` : 'wght-normal';
  for (const raw of css.split('/*').slice(1)) {
    const block = '/*' + raw;
    const name = block.match(/\/\*\s*([^*]+?)\s*\*\//)?.[1] ?? '';
    if (name.includes('italic')) continue;
    if (!KEEP.some((k) => name.includes(`-${k}-${tag}`))) continue;
    out += '\n' + block
      .replace(f.from, f.to)
      // запасной .woff не нужен: woff2 понимают все браузеры, где работает приложение
      .replace(/, url\(\.\/files\/[^)]+\.woff\) format\('woff'\)/g, '')
      .replace('url(./files/', `url(${scope}/${f.pkg}/files/`)
      .trimEnd() + '\n';
  }
}

fs.writeFileSync(path.join(WEB, 'src/theme/fonts.css'), out);
console.log(`fonts.css: ${out.match(/@font-face/g).length} начертаний`);
