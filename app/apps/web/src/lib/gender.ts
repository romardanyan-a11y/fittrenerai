/**
 * Слово по полу человека: «готов» / «готова». Пол неизвестен (анкета не заполнена) —
 * «готов(а)», как раньше было везде; где пол уже известен, скобки выглядят небрежно.
 */
export function bySex(sex: 'male' | 'female' | null | undefined, male: string, female: string): string {
  return sex === 'female' ? female : sex === 'male' ? male : `${male}(а)`;
}
