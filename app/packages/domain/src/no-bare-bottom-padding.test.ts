import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Нижний отступ экрана — с запасом на домашнюю полосу iPhone. Класс .screen даёт
 * calc(96px + env(safe-area-inset-bottom)); голое `paddingBottom: 96` поверх него эту
 * добавку убирало, и на iPhone док закрывал последние строки шести экранов (владелец
 * 06.10.2026: «плашка снизу мешает долистать до конца»). В браузере полосы нет — поэтому
 * ловим по исходникам: у className="screen" отступ снизу — через safe-area или --bottom-stack
 * (высота нижней стопки, измеренная вместе с полосой).
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.tsx$/.test(e.name) ? [p] : [];
  });
}

describe('нижний отступ экранов', () => {
  it('у className="screen" нет paddingBottom без safe-area', () => {
    const bad = files(path.join(ROOT, 'apps/web/src')).flatMap((f) =>
      fs.readFileSync(f, 'utf8').split('\n').flatMap((line, i) =>
        /className="screen[^"]*"[^>]*paddingBottom/.test(line) && !/safe-area|bottom-stack|footer \? 16/.test(line) ? [`${path.relative(ROOT, f)}:${i + 1}`] : []));
    expect(bad).toEqual([]);
  });
});
