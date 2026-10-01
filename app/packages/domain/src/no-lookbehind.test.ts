import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Lookbehind в регулярках — «(?<=» и «(?<!» — esbuild в бандл кладёт как есть, а на iOS
 * до 16.4 (webview Telegram на старых iPhone) весь модуль падает с SyntaxError ещё до первого
 * экрана. В CI это ловит check:bundle, но CI бывает выключен — здесь то же ловится в pnpm test
 * по исходникам всего, что попадает в веб: domain, shared и сам веб (сервер на Node — можно).
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const DIRS = ['packages/domain/src', 'packages/shared/src', 'apps/web/src'];
const LOOKBEHIND = /\(\?<[=!]/;

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe('регулярки для старых iPhone', () => {
  it('нигде в коде веба нет lookbehind', () => {
    const bad = DIRS.flatMap((d) => files(path.join(ROOT, d))).flatMap((f) =>
      fs.readFileSync(f, 'utf8').split('\n').flatMap((line, i) => (LOOKBEHIND.test(line) ? [`${path.relative(ROOT, f)}:${i + 1}`] : [])));
    expect(bad).toEqual([]);
  });
});
