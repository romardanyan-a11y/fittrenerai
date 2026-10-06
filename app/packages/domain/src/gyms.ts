/**
 * Залы (владелец 06.10.2026: «пришёл в новый зал — тут совсем другие веса, хоть упражнение
 * одинаковое; пришлось писать веса, что на тренажёрах, и это искажает статистику»).
 *
 * Тренажёр, блок, Смит, рычажный жим ногами — у каждого зала свои стеки, блоки и плечи
 * рычага: «60 кг» на одном не равны «60 кг» на другом. Их веса сравниваются только внутри
 * зала, а прогресс и рекорды считаются по основному залу. Штанга, гантели, гири и своё
 * тело одинаковы везде — их история общая.
 */
export function isGymDependent(ex: { nameEn?: string | null; equipment?: readonly string[] | null }): boolean {
  const eq = new Set(ex.equipment ?? []);
  if (eq.has('machine') || eq.has('cable') || eq.has('smith_machine') || eq.has('cardio_machine')) return true;
  const n = ` ${(ex.nameEn ?? '').toLowerCase().replace(/[-_()]/g, ' ')} `;
  return /\s(machine|lever|cable|smith|sled|hack|leg press|pulldown|pull down|pec deck|selectorized)\s/.test(n);
}

/**
 * Сравнима ли тренировка в зале `gymId` с залом `ctxGymId` для этого упражнения: свободные
 * веса — везде, тренажёры — только в том же зале. Пока залов нет, у всех тренировок null.
 */
export function sameGymFor(dependent: boolean, gymId: string | null | undefined, ctxGymId: string | null | undefined): boolean {
  return !dependent || (gymId ?? null) === (ctxGymId ?? null);
}
