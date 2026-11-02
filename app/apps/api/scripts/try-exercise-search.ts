/**
 * Посмотреть глазами, что находит поиск, на выгрузке настоящего каталога:
 *   pnpm --filter @fit/api exec tsx scripts/try-exercise-search.ts catalog.json "пресед" "попа"
 * Выгрузка: curl .../exercises/search > catalog.json. Демо-каталог из 40 упражнений ловушек не показывает.
 */
import { readFileSync } from 'node:fs';
import { searchExercises, type SearchableExercise } from '@fit/domain';

const [file, ...queries] = process.argv.slice(2);
const list = (JSON.parse(readFileSync(file!, 'utf8')) as { data: SearchableExercise[] }).data;
for (const q of queries) {
  const r = searchExercises(list, q);
  console.log(`${q} → ${r.length}: ${r.slice(0, 6).map((e) => e.nameRu).join(' | ')}`);
}
