/**
 * Хватает ли скорости поиска на настоящем размере каталога (около 1300 упражнений): считается
 * на сервере в памяти на каждый запрос.
 *
 *   pnpm --filter @fit/api exec tsx scripts/check-exercise-search-speed.ts
 */
import { searchExercises, type SearchableExercise } from '@fit/domain';

const heads = ['Жим', 'Тяга', 'Сгибание рук', 'Разгибание ног', 'Подъём', 'Выпады', 'Присед', 'Махи', 'Отведение', 'Румынская тяга'];
const tails = ['гантелей', 'штанги', 'в тренажёре', 'на блоке', 'сидя', 'лёжа', 'стоя', 'одной рукой', 'с резинкой', 'в наклоне', 'на скамье', 'в Смите', 'широким хватом'];
const list: SearchableExercise[] = [];
for (let i = 0; list.length < 1300; i++) {
  const h = heads[i % heads.length]!, t = tails[(i * 7) % tails.length]!, t2 = tails[(i * 3) % tails.length]!;
  list.push({ id: `e${i}`, nameRu: `${h} ${t} ${t2} ${i}`, nameEn: `Exercise ${i}`, equipment: ['dumbbells'], primaryMuscles: ['chest', 'biceps'] });
}
const runs = ['пресед', 'жим лежя', 'бицепс гантели', 'ghbctl', 'сгибанее рук на блоке', 'зюзюка'];
let worst = 0;
for (const q of runs) {
  const t = performance.now();
  const n = searchExercises(list, q).length;
  const ms = performance.now() - t;
  worst = Math.max(worst, ms);
  console.log(`  ${q}: ${n} за ${ms.toFixed(1)} мс`);
}
console.log(worst < 100 ? `✓ самый долгий ${worst.toFixed(1)} мс` : `✗ медленно: ${worst.toFixed(1)} мс`);
process.exit(worst < 100 ? 0 : 1);
