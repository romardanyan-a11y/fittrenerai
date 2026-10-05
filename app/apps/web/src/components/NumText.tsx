/**
 * Число для крупных цифр .num (Alumni Sans с табличными цифрами): дробь — с запятой,
 * а сама запятая — своей, узкой ширины. В табличном наборе запятая шириной с цифру,
 * и «42,5» в режиме зала читалось «42 , 5» (разбор Impeccable 05.10).
 */
export function NumText({ value }: { value: string | number }) {
  const s = String(value).replace('.', ',');
  const i = s.indexOf(',');
  if (i < 0) return <>{s}</>;
  return <>{s.slice(0, i)}<span className="num-sep">,</span>{s.slice(i + 1)}</>;
}
