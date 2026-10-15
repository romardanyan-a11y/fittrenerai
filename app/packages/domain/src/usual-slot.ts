/**
 * «Ты обычно тренируешься по вт и чт около 19:00 — поставить в расписание?» (15.10.2026).
 * Намерение «когда и где» — один из самых проверенных способов закрепить привычку
 * (Gollwitzer, Sheeran 2006, мета-анализ: средний эффект d ≈ 0,65). Берём время начала
 * последних тренировок за 6 недель: дни недели, на которые пришлось хотя бы по две, и
 * обычный час (медиана, округлённая до получаса). null — закономерности пока нет.
 */
export function usualSlot(starts: Date[], opts: { now?: Date; days?: number } = {}): { weekdays: number[]; time: string } | null {
  const now = opts.now ?? new Date();
  const recent = starts.filter((d) => now.getTime() - d.getTime() <= 42 * 86_400_000);
  if (recent.length < 4) return null;
  const byDay = new Map<number, number>();
  for (const d of recent) byDay.set(d.getDay(), (byDay.get(d.getDay()) ?? 0) + 1);
  const top = [...byDay.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, Math.max(2, opts.days ?? 3)).map(([d]) => d);
  if (top.length < 2) return null;
  const mins = recent.map((d) => d.getHours() * 60 + d.getMinutes()).sort((a, b) => a - b);
  const med = mins[Math.floor(mins.length / 2)]!;
  const r = Math.round(med / 30) * 30;
  const time = `${String(Math.floor(r / 60) % 24).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`;
  // с понедельника, как в расписании
  return { weekdays: top.sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)), time };
}
