/**
 * Расчёты для страницы setlyfit.ru/rost из тех же исходников, что у бота: `node scripts/build-rost-site.mjs`.
 * Запускать после правки bench-plan.ts, book-programs.ts или baza-level.ts; забыл — скажет scripts/check-rost-site.ts.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const esbuild = createRequire(req.resolve('tsx'))('esbuild');
const api = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const site = resolve(api, 'assets/site/rost');

for (const [from, to] of [
  ['../../packages/domain/src/bench-plan.ts', 'bench-plan.js'],
  ['../../packages/shared/src/data/book-programs.ts', 'book-programs.js'],
  ['src/baza-level.ts', 'level.js'],
]) {
  const { code } = await esbuild.transform(readFileSync(resolve(api, from), 'utf8'), {
    loader: 'ts', format: 'esm', charset: 'utf8', minifyWhitespace: true, minifySyntax: true,
  });
  writeFileSync(resolve(site, to), `// Собрано scripts/build-rost-site.mjs из ${basename(from)}, руками не править\n${code.replace(/(['"])@fit\/domain\1/g, '"./bench-plan.js"')}`);
}
