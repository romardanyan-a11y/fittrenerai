/**
 * Вес у этого упражнения пишется на одну гантель или гирю, а не на пару — так считает и
 * генератор программ (LoadModel.perHand). Раньше это нигде не говорилось, и «42,5» (пара)
 * рядом с «в прошлый раз 21,5» (одна) давали ложный рекорд «+25 кг» (разбор Impeccable 04.10).
 */
export function perHandWeight(name: string): boolean {
  return /гантел|гир[иеюя]/i.test(name) && !/штанг/i.test(name);
}

/** Подпись к весу: «вес одной гантели» / «вес одной гири». */
export function perHandLabel(name: string): string | null {
  if (!perHandWeight(name)) return null;
  return /гир[иеюя]/i.test(name) && !/гантел/i.test(name) ? 'вес одной гири' : 'вес одной гантели';
}
