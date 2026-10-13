/**
 * «Пунктир» — ты в прошлый раз (маскот Setly, владелец 13.10.2026: «вчерашний ты выглядит
 * круто»). Каждое упражнение — маленький забег: сегодняшний лучший подход против прошлого.
 * Здесь только счёт; картинки и слова — на экране.
 */
export type Duel = 'win' | 'tie' | 'loss';

/** Сегодня против прошлого раза. В пределах 1 % — вровень: те же вес и повторы, округления. */
export function duelVerdict(today: number, prev: number): Duel {
  if (!(prev > 0)) return 'win';
  const diff = (today - prev) / prev;
  if (diff > 0.01) return 'win';
  if (diff < -0.01) return 'loss';
  return 'tie';
}

export interface DuelScore {
  win: number;
  tie: number;
  loss: number;
  /** упражнения без прошлого раза — сравнивать не с чем, Пунктир только появится */
  first: number;
}

export function duelScore(verdicts: Array<Duel | 'first'>): DuelScore {
  const s: DuelScore = { win: 0, tie: 0, loss: 0, first: 0 };
  for (const v of verdicts) s[v] += 1;
  return s;
}

/** Итог тренировки одним словом: кто впереди по числу упражнений. Сравнивать не с чем — 'first'. */
export function duelOverall(s: DuelScore): Duel | 'first' {
  if (s.win + s.tie + s.loss === 0) return 'first';
  if (s.win > s.loss) return 'win';
  if (s.loss > s.win) return 'loss';
  return 'tie';
}
