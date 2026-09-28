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
 * Нужен после обновления пакетов @fontsource-variable/*.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.resolve(fileURLToPath(import.meta.url), '../..');

const FAMILIES = [
  { pkg: 'unbounded', from: 'Unbounded Variable', to: 'Unbounded' },
  { pkg: 'manrope', from: 'Manrope Variable', to: 'Manrope' },
  // основной текст с сентября 2026 (стиль «Ромы»); Manrope оставлен как запасной
  { pkg: 'golos-text', from: 'Golos Text Variable', to: 'Golos Text' },
  { pkg: 'jetbrains-mono', from: 'JetBrains Mono Variable', to: 'JetBrains Mono' },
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
  const css = fs.readFileSync(path.join(WEB, 'node_modules/@fontsource-variable', f.pkg, 'index.css'), 'utf8');
  for (const raw of css.split('/*').slice(1)) {
    const block = '/*' + raw;
    const name = block.match(/\/\*\s*([^*]+?)\s*\*\//)?.[1] ?? '';
    if (name.includes('italic')) continue;
    if (!KEEP.some((k) => name.includes(`-${k}-wght-normal`))) continue;
    out += '\n' + block
      .replace(f.from, f.to)
      .replace('url(./files/', `url(@fontsource-variable/${f.pkg}/files/`)
      .trimEnd() + '\n';
  }
}

fs.writeFileSync(path.join(WEB, 'src/theme/fonts.css'), out);
console.log(`fonts.css: ${out.match(/@font-face/g).length} начертаний`);
