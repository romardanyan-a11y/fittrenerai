/**
 * Проверка разбивки нагрузки по мышцам (@fit/shared/data/muscle-splits) без БД —
 * гоняет resolveMuscleSplit по всему каталогу (1324 из датасета + 40 курируемых),
 * печатает покрытие паттернами и падает, если у какого-то упражнения сумма долей
 * не близка к 1 (нормализация в normalize() должна это гарантировать всегда —
 * если тест красный, значит сломалась сама нормализация, а не таблица паттернов).
 *   pnpm --filter @fit/db exec tsx scripts/check-muscle-splits.ts
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { EXERCISES } from '@fit/shared/data';
import { resolveMuscleSplit, matchedPatternKey } from '@fit/shared/data';

const HERE = dirname(fileURLToPath(import.meta.url));

interface XdbExercise {
  name: string;
  target: string;
  secondary: string[];
}

const XDB_MUSCLE: Record<string, string> = {
  abs: 'abs', pectorals: 'chest', biceps: 'biceps', glutes: 'glutes', delts: 'shoulders',
  triceps: 'triceps', 'upper back': 'back', lats: 'lats', calves: 'calves', quads: 'quads',
  forearms: 'forearms', hamstrings: 'hamstrings', spine: 'lower_back', traps: 'traps',
  adductors: 'adductors', abductors: 'abductors', 'serratus anterior': 'chest',
  'levator scapulae': 'traps', 'lower back': 'lower_back', 'hip flexors': 'abs',
  obliques: 'obliques', shoulders: 'shoulders',
};

const xdb = JSON.parse(readFileSync(join(HERE, '../seed/data/exercisedb.json'), 'utf8')) as XdbExercise[];

let matched = 0;
let fallback = 0;
let bad = 0;
const badNames: string[] = [];
const patternCounts = new Map<string, number>();

function check(nameEn: string, primary: string[], secondary: string[]) {
  const key = matchedPatternKey(nameEn);
  if (key) {
    matched += 1;
    patternCounts.set(key, (patternCounts.get(key) ?? 0) + 1);
  } else {
    fallback += 1;
  }
  const split = resolveMuscleSplit(nameEn, primary, secondary);
  const sum = Object.values(split).reduce((a, b) => a + b, 0);
  if (Object.keys(split).length > 0 && Math.abs(sum - 1) > 0.01) {
    bad += 1;
    badNames.push(`${nameEn} (сумма=${sum.toFixed(3)})`);
  }
}

for (const ex of EXERCISES) {
  check(ex.nameEn, ex.primaryMuscles, ex.secondaryMuscles);
}
for (const fx of xdb) {
  const primarySlug = XDB_MUSCLE[fx.target];
  if (!primarySlug) continue; // как и в seed.ts — кардио без целевой мышцы пропускаем
  const secondary = [...new Set(fx.secondary.map((m) => XDB_MUSCLE[m]).filter((s): s is string => Boolean(s)))]
    .filter((s) => s !== primarySlug);
  check(fx.name, [primarySlug], secondary);
}

const total = matched + fallback;
console.log(`Всего упражнений: ${total}`);
console.log(`Попали в именной паттерн: ${matched} (${((matched / total) * 100).toFixed(1)}%)`);
console.log(`Фолбэк .70/.30: ${fallback} (${((fallback / total) * 100).toFixed(1)}%)`);
console.log(`Сумма долей не ≈1: ${bad}`);
if (bad > 0) {
  console.log('  ' + badNames.slice(0, 10).join('\n  '));
}
console.log('\nПо паттернам:');
for (const [key, n] of [...patternCounts.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${key}: ${n}`);
}

if (bad > 0) {
  console.error('\n❌ Есть упражнения с некорректной суммой долей.');
  process.exit(1);
}
console.log('\n✅ У всех упражнений сумма долей = 1.');
