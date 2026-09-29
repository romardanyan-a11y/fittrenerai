/**
 * 48 500 → «48,5 тыс», 1 250 000 → «1,3 млн», 9 800 → «9 800»: в узкой плитке полное
 * число не влезает. Один формат для «Я» и «Моего бизнеса» — раньше там было «49к».
 */
export function rubShort(n: number): string {
  const f = (x: number) => String(Math.round(x * 10) / 10).replace('.', ',');
  if (n >= 1_000_000) return `${f(n / 1_000_000)} млн`;
  if (n >= 10_000) return `${f(n / 1000)} тыс`;
  return n.toLocaleString('ru-RU');
}
