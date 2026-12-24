import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { platesFor } from '@fit/domain';
import type { ProgramDay } from '@fit/shared';
import { EXERCISES } from '@fit/shared/data';
import { prefersReducedMotion } from '../lib/motion.js';

/**
 * Заряженный гриф — знак Setly (unslop, 02.11.2026: один яркий предмет на спокойном экране, и такой,
 * какого нет ни у кого другого). Настоящие цвета соревновательных блинов (IWF) — единственное
 * яркое на экране и прямое указание, что вешать. Рисуем кодом: блин — плоский цилиндр с бликом.
 *
 * Гриф вешается сам (разбор облика 03.11.2026, приём 1): прибавка — блин едет от края втулки к замку,
 * упирается, чуть отскакивает, гриф коротко прогибается; сняли — блин съезжает, и гриф распрямляется.
 * Анимация здесь ещё и инструкция: снимать снаружи, вешать изнутри — как руками в зале.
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

const W = 240;
const H = 60;
const MID = H / 2;
const SLEEVE_FROM = 62;
/** когда едущий блин упирается: столько же в кривой .lb-plate (motion.css, 52 % от 460 мс) */
const IMPACT_MS = 240;
const ENTER_STAGGER_MS = 70;
const LEAVE_STAGGER_MS = 40;
const LEAVE_MS = 300;
const FLEX_MS = 350;

export function isBarbellExercise(name: string, exerciseId?: string | null): boolean {
  const cat = exerciseId ? EXERCISES.find((e) => e.id === exerciseId) : undefined;
  if (cat) return cat.equipment.includes('barbell');
  return /штанг/i.test(name);
}

/** Вес первой штанги дня — заряженный гриф на карточке тренировки; штанги нет — null. */
export function firstBarKg(day: ProgramDay): number | null {
  return day.exercises.find((e) => e.weightKg && isBarbellExercise(e.name, e.exerciseId))?.weightKg ?? null;
}

/** Блины на сторону, или null: пустой гриф рисовать незачем. */
export function barPlates(weightKg: number | null | undefined): number[] | null {
  if (!weightKg || weightKg <= 20) return null;
  const perSide = platesFor(weightKg, 20).perSide;
  return perSide.length ? [...perSide] : null;
}

/**
 * Место блина. Ключ — весь путь от замка («25+5»): один и тот же блин на том же месте остаётся
 * собой, а смена внутреннего блина снимает и все внешние, как и в зале.
 */
type Slot = { key: string; kg: number; x: number; p: typeof FALLBACK; out: number };
type Ghost = Slot & { until: number };

function slotsFor(plates: number[]): Slot[] {
  const slots: Slot[] = [];
  let next = SLEEVE_FROM + 4; // от середины наружу: втулка — тяжёлый блин у самого замка — лёгкие к краю
  let path = '';
  for (const kg of plates) {
    const p = PLATE[String(kg)] ?? FALLBACK;
    path = path ? `${path}+${kg}` : String(kg);
    // зеркально: у левого края тяжёлые ближе к середине
    const x = SLEEVE_FROM - (next - SLEEVE_FROM) - p.w;
    // от торца втулки; у внешних блинов путь короткий — хотя бы 18 единиц, чтобы движение читалось
    slots.push({ key: path, kg, x, p, out: -Math.max(18, x - 2) });
    next += p.w + 1;
  }
  return slots;
}

/** Прогиб половины: сильнее от тяжёлого блина, не больше 0,5°; затухает за 350 мс. */
function flexHalf(el: SVGGElement, side: -1 | 1, angle: number, delay: number) {
  try {
    // прошлый прогиб не дрогает: следующий стартует с того угла, где тот остановился
    const from = getComputedStyle(el).transform;
    el.getAnimations().forEach((a) => a.cancel());
    const a = angle * side;
    el.animate(
      [
        { transform: from === 'none' ? 'rotate(0deg)' : from, easing: 'ease-out' },
        { transform: `rotate(${a}deg)`, offset: 0.24, easing: 'ease-in-out' },
        { transform: `rotate(${-a * 0.42}deg)`, offset: 0.56, easing: 'ease-in-out' },
        { transform: `rotate(${a * 0.14}deg)`, offset: 0.8, easing: 'ease-in-out' },
        { transform: 'rotate(0deg)' },
      ],
      { duration: FLEX_MS, delay, fill: 'backwards' },
    );
  } catch { /* нет анимаций — гриф просто не прогнётся */ }
}

/** Блины лотка — от тяжёлого к лёгкому, как стоят на стойке. */
export const TRAY_KG = [25, 20, 15, 10, 5, 2.5, 1.25] as const;
// надпись на блине: на жёлтом, светлом 5 и сером 2,5 белое не читается
// белая подпись держится только на красном: на синем и зелёном блине мелкая цифра терялась (3,9 и 2,9 из нужных 4,5)
const TRAY_INK: Record<string, string> = { '20': '#0b0d10', '15': 'var(--yellow-ink, #3a2600)', '10': '#0b0d10', '5': '#171819', '2.5': '#171819' };

/**
 * Лоток блинов под грифом (направление «Тренировка жестами», 10.11.2026): вес штанги набирают так же,
 * как в зале, — вешают пару блинов. Касание блина лотка вешает пару, касание грифа снимает внешнюю.
 * Шкала «−/+» под полем остаётся: для гантелей, тренажёров и точной правки.
 */
export function PlateTray({ onAdd }: { onAdd: (kg: number) => void }) {
  return (
    <div className="plate-tray" role="group" aria-label="Повесить пару блинов">
      {TRAY_KG.map((kg) => {
        const p = PLATE[String(kg)] ?? FALLBACK;
        return (
          <button
            key={kg}
            type="button"
            className="plate-tray-btn"
            onClick={() => onAdd(kg)}
            aria-label={`Повесить по ${fmt(kg)} кг с каждой стороны`}
          >
            <span
              className="plate-tray-disc"
              style={{ background: p.color, color: TRAY_INK[String(kg)] ?? '#fff', height: `${Math.round(22 + (p.h / 56) * 22)}px` }}
            >
              {fmt(kg)}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function LoadedBar({ weightKg, caption, onRemoveOuter }: { weightKg: number; caption?: boolean; onRemoveOuter?: () => void }) {
  const plates = barPlates(weightKg);
  // с лотком пустой гриф — тоже состояние: первый блин на него вешается, последний с него съезжает
  const live = !!onRemoveOuter;
  const path = plates?.join('+') ?? '';
  const slots = useMemo(() => (plates ? slotsFor(plates) : []), [path]);
  const prev = useRef<Slot[] | null>(null);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const svg = useRef<SVGSVGElement>(null);
  const halves = useRef<Array<SVGGElement | null>>([null, null]);
  const timers = useRef(new Set<number>());
  // снятый блин остаётся тем же узлом, только с классом .out: иначе переходу не с чего было бы начаться.
  // Поэтому призраки считаются прямо при отрисовке, а не после неё
  const [seen, setSeen] = useState(slots);
  const returning = useRef(new Set<string>());
  if (seen !== slots) {
    setSeen(slots);
    const nowKeys = new Set(slots.map((s) => s.key));
    returning.current = new Set(ghosts.filter((g) => nowKeys.has(g.key)).map((g) => g.key));
    if ((!live && (!slots.length || !seen.length)) || prefersReducedMotion()) {
      if (ghosts.length) setGhosts([]);
    } else {
      const removed = seen.filter((s) => !nowKeys.has(s.key));
      const until = Date.now() + LEAVE_MS + removed.length * LEAVE_STAGGER_MS;
      setGhosts([
        ...ghosts.filter((g) => !nowKeys.has(g.key) && !removed.some((r) => r.key === g.key)),
        ...removed.map((r) => ({ ...r, until })),
      ]);
    }
  }

  useEffect(() => {
    const own = timers.current;
    return () => { own.forEach((t) => window.clearTimeout(t)); own.clear(); };
  }, []);

  useLayoutEffect(() => {
    const before = prev.current;
    // первое появление грифа ничего не вешает: он просто стоит; пустой гриф — новое первое появление
    prev.current = slots.length || live ? slots : null;
    if (!before || (!slots.length && !live) || prefersReducedMotion()) return;
    const nowKeys = new Set(slots.map((s) => s.key));
    const wasKeys = new Set(before.map((s) => s.key));
    const added = slots.filter((s) => !wasKeys.has(s.key));
    const removed = before.filter((s) => !nowKeys.has(s.key));
    if (!added.length && !removed.length) return;

    if (removed.length) {
      const t = window.setTimeout(() => {
        timers.current.delete(t);
        const stamp = Date.now();
        setGhosts((cur) => {
          const left = cur.filter((g) => g.until > stamp);
          return left.length === cur.length ? cur : left;
        });
      }, LEAVE_MS + removed.length * LEAVE_STAGGER_MS + 20);
      timers.current.add(t);
    }

    // сначала снимаем снаружи: внешний уходит первым
    removed.forEach((r, i) => {
      svg.current?.querySelectorAll<SVGGElement>(`[data-plate="${r.key}"]`).forEach((el) => {
        el.style.setProperty('--lb-leave-delay', `${(removed.length - 1 - i) * LEAVE_STAGGER_MS}ms`);
      });
    });
    // потом вешаем изнутри: начальное положение — без перехода, затем его снимаем, и блин едет сам.
    // Блин, что ещё съезжал, просто разворачивается с того места, где был
    const wait = removed.length ? 140 + (removed.length - 1) * LEAVE_STAGGER_MS : 0;
    added.forEach((s, i) => {
      const back = returning.current.has(s.key);
      svg.current?.querySelectorAll<SVGGElement>(`[data-plate="${s.key}"]`).forEach((el) => {
        el.style.setProperty('--lb-delay', back ? '0ms' : `${wait + i * ENTER_STAGGER_MS}ms`);
        if (back) return;
        el.classList.add('lb-from');
        void el.getBoundingClientRect();
        el.classList.remove('lb-from');
      });
    });

    const [left, right] = halves.current;
    if (!left || !right) return;
    if (added.length) {
      // прогиб — в момент удара последнего блина и по его весу
      const heaviest = Math.max(...added.map((s) => s.kg));
      const angle = 0.2 + 0.3 * Math.min(1, heaviest / 25);
      const delay = wait + (added.length - 1) * ENTER_STAGGER_MS + IMPACT_MS;
      flexHalf(left, -1, angle, delay);
      flexHalf(right, 1, angle, delay);
    } else {
      // сняли — гриф распрямляется вверх, слабее, чем гнулся
      const heaviest = Math.max(...removed.map((s) => s.kg));
      const angle = 0.12 + 0.18 * Math.min(1, heaviest / 25);
      flexHalf(left, 1, angle, 80);
      flexHalf(right, -1, angle, 80);
    }
  }, [slots]);

  // с лотком пустой гриф тоже рисуем: на него вешают первый блин
  if (!plates && !onRemoveOuter) return null;
  const text = plates
    ? `${fmt(weightKg)} кг: на сторону ${plates.map(fmt).join(' + ')}, гриф 20`
    : 'Пустой гриф, 20 кг';
  const outer = plates?.[plates.length - 1];
  const liveKeys = new Set(slots.map((s) => s.key));
  const drawn: Array<Slot & { leaving?: boolean }> = [
    ...slots,
    ...ghosts.filter((g) => !liveKeys.has(g.key)).map((g) => ({ ...g, leaving: true })),
  ];
  return (
    <div className="loaded-bar">
      {onRemoveOuter ? (
        <button
          type="button"
          className="loaded-bar-tap"
          onClick={outer ? onRemoveOuter : undefined}
          aria-disabled={!outer}
          aria-label={outer ? `${text}. Снять внешние блины по ${fmt(outer)} кг` : text}
        >
          {bar()}
        </button>
      ) : bar()}
      {caption && plates && (
        <div className="loaded-bar-cap"><b>{plates.map(fmt).join(' + ')}</b> на сторону · гриф 20</div>
      )}
    </div>
  );

  function bar() {
    return (
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={onRemoveOuter ? undefined : text} aria-hidden={onRemoveOuter ? true : undefined}>
        {/* гриф целиком, его концы спрятаны во втулках: прогиб в полградуса он не выдаёт, а шва посередине нет */}
        <rect x={SLEEVE_FROM} y={MID - 1.5} width={W - SLEEVE_FROM * 2} height={3} rx={1.5} className="lb-shaft" />
        {/* половины порознь: гнётся от середины — втулка и блины на ней */}
        {([0, 1] as const).map((half) => (
          <g key={half} className="lb-half" ref={(el) => { halves.current[half] = el; }}>
            <g transform={half === 0 ? undefined : `translate(${W} 0) scale(-1 1)`}>
              <rect x={4} y={MID - 2.5} width={SLEEVE_FROM} height={5} rx={2} className="lb-sleeve" />
              {drawn.map((s) => (
                <g
                  key={s.key}
                  data-plate={s.key}
                  className={s.leaving ? 'lb-plate out' : 'lb-plate'}
                  style={{ '--lb-out': `${s.out}px` } as CSSProperties}
                >
                  <rect x={s.x} y={MID - s.p.h / 2} width={s.p.w} height={s.p.h} rx={2} fill={s.p.color} />
                  <rect x={s.x + 1} y={MID - s.p.h / 2 + 2} width={Math.max(1, s.p.w * 0.28)} height={s.p.h - 4} rx={1} fill="#fff" opacity={0.22} />
                </g>
              ))}
            </g>
          </g>
        ))}
      </svg>
    );
  }
}
