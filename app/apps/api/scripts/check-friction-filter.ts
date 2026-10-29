/**
 * Что не попадает в «Где спотыкаются» (analytics.ts → notAProblem, 29.10.2026): подтверждения
 * («Отмечено», «…добавлено ✓», «Отдых окончен») и «Script error.» — а ошибки остаются.
 *
 *   pnpm --filter @fit/api exec tsx scripts/check-friction-filter.ts
 */
const { notAProblem } = await import('../src/analytics.js');

const cases: Array<[string, Record<string, unknown>, boolean]> = [
  ['toast', { text: 'Отдых окончен — следующий подход 💪' }, true],
  ['toast', { text: 'Отжимания на брусьях добавлено ✓' }, true],
  ['toast', { text: 'Отмечено — тренер увидит' }, true],
  ['toast', { text: 'Серия: 8 дней подряд' }, true],
  ['toast', { text: 'Следующий подход — 11 кг: было тяжело — сделал легче' }, true],
  ['toast', { text: 'Нет доступа к этому действию.' }, false],
  ['toast', { text: 'Тренировка отменена' }, false],
  ['toast', { text: 'Не получилось связаться с сервером — похоже, слабый интернет.' }, false],
  ['js_error', { message: 'Script error.' }, true],
  ['js_error', { message: "Cannot read properties of undefined (reading 'sets')" }, false],
  ['dead_tap', { label: 'Неделя' }, false],
];
let failed = 0;
for (const [name, props, want] of cases) {
  const got = notAProblem(name, props);
  if (got !== want) failed += 1;
  console.log(`  ${got === want ? '✓' : '✗'} ${name} ${JSON.stringify(props)} → ${got ? 'не проблема' : 'проблема'}`);
}
console.log(failed ? `\n✗ не сошлось: ${failed}` : '\n✓ всё сошлось');
process.exit(failed ? 1 : 0);
