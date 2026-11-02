import { platesFor } from '@fit/domain';
import { EXERCISES } from '@fit/shared/data';

/**
 * Заряженный гриф — знак Setly (unslop, 02.11.2026: один яркий предмет на спокойном экране, и такой,
 * какого нет ни у кого другого). Настоящие цвета соревновательных блинов (IWF) — единственное
 * яркое на экране и прямое указание, что вешать. Рисуем кодом: блин — плоский цилиндр с бликом.
 */
// как на помосте: от 10 кг и выше блины одного диаметра (450 мм), отличаются цветом и толщиной
const PLATE: Record<string, { color: string; h: number; w: number }> = {
  '25': { color: '#d92827', h: 56, w: 14 },
  '20': { color: '#3d7bef', h: 56, w: 12 },
  '15': { color: '#f0b429', h: 56, w: 10 },
  '10': { color: '#3fa96a', h: 56, w: 8 },
  '5': { color: '#d8dbe2', h: 34, w: 6 },
  '2.5': { color: '#9aa1ae', h: 26, w: 5 },
  '1.25': { color: '#6b7180', h: 20, w: 4 },
};
const FALLBACK = PLATE['1.25']!;
const fmt = (n: number) => String(n).replace('.', ',');

export function isBarbellExercise(name: string, exerciseId?: string | null): boolean {
  const cat = exerciseId ? EXERCISES.find((e) => e.id === exerciseId) : undefined;
  if (cat) return cat.equipment.includes('barbell');
  return /штанг/i.test(name);
}

/** Блины на сторону, или null: пустой гриф рисовать незачем. */
export function barPlates(weightKg: number | null | undefined): number[] | null {
  if (!weightKg || weightKg <= 20) return null;
  const perSide = platesFor(weightKg, 20).perSide;
  return perSide.length ? [...perSide] : null;
}

export function LoadedBar({ weightKg, caption }: { weightKg: number; caption?: boolean }) {
  const plates = barPlates(weightKg);
  if (!plates) return null;
  const W = 240, H = 60, mid = H / 2;
  // от середины наружу: втулка — тяжёлый блин у самого замка — лёгкие к краю
  const sleeveFrom = 62;
  const side = plates.reduce<Array<{ x: number; p: typeof FALLBACK }>>((acc, kg) => {
    const p = PLATE[String(kg)] ?? FALLBACK;
    const last = acc[acc.length - 1];
    acc.push({ x: last ? last.x + last.p.w + 1 : sleeveFrom + 4, p });
    return acc;
  }, []);
  const text = `${fmt(weightKg)} кг: на сторону ${plates.map(fmt).join(' + ')}, гриф 20`;
  return (
    <div className="loaded-bar">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={text}>
        {/* гриф и втулки */}
        <rect x={sleeveFrom} y={mid - 1.5} width={W - sleeveFrom * 2} height={3} rx={1.5} className="lb-shaft" />
        <rect x={4} y={mid - 2.5} width={sleeveFrom} height={5} rx={2} className="lb-sleeve" />
        <rect x={W - 4 - sleeveFrom} y={mid - 2.5} width={sleeveFrom} height={5} rx={2} className="lb-sleeve" />
        {[-1, 1].map((dir) => (
          <g key={dir} transform={dir < 0 ? undefined : `translate(${W} 0) scale(-1 1)`}>
            {[...side].map(({ x, p }, i) => {
              // зеркально: у левого края тяжёлые ближе к середине
              const px = sleeveFrom - (x - sleeveFrom) - p.w;
              return (
                <g key={i}>
                  <rect x={px} y={mid - p.h / 2} width={p.w} height={p.h} rx={2} fill={p.color} />
                  <rect x={px + 1} y={mid - p.h / 2 + 2} width={Math.max(1, p.w * 0.28)} height={p.h - 4} rx={1} fill="#fff" opacity={0.22} />
                </g>
              );
            })}
          </g>
        ))}
      </svg>
      {caption && (
        <div className="loaded-bar-cap"><b>{plates.map(fmt).join(' + ')}</b> на сторону · гриф 20</div>
      )}
    </div>
  );
}
