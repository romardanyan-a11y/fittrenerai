import { e1rmFromSet } from './strength.js';
import { roundToPlate } from './units.js';
import { nextPlannedDay } from './program-engine.js';
import { MUSCLE_RU, normMuscle, type MuscleInfo } from './prescription.js';
import { pluralRu } from './analysis.js';

/**
 * Подстроить идущую программу (владелец 03.11.2026: «сделал половину из 13 недель, теперь могу ходить
 * вс, вт и ср, а тренировки стоят под пн, ср, вс — мышца не успевает отдохнуть; и чтобы учитывало
 * прошлые тренировки, веса и мои заметки»). Прошлое не трогаем: меняется только то, что впереди.
 *
 * Дни расставляем так, чтобы одни и те же мышцы не шли подряд; веса сверяем с последней тренировкой;
 * заметка про боль запрещает прибавку. Всё считается здесь, ИИ только объясняет посчитанное.
 */
type AdaptExercise = { exerciseId: string; name: string; reps: number; weightKg: number | null; targetRpe?: number | null; role?: string };
type AdaptDay = { title: string; optional?: boolean | null; exercises: AdaptExercise[] };
type AdaptWeek = { week: number; phase?: string; days: AdaptDay[] };

/** Лучший подход тренировки, свежие первыми. */
export interface AdaptSession { at: string; weight: number; reps: number; rpe: number | null }
export interface AdaptNote { exerciseId: string; name: string; text: string; at: string }

export interface AdaptInput {
  weeks: AdaptWeek[];
  lastDone: { week: number; day: number } | null;
  doneDays: string[];
  /** дни недели, 0 — воскресенье */
  weekdays: number[];
  /** какие дни программы «по желанию», с единицы */
  optionalDays: number[];
  /** день недели первой будущей тренировки */
  startWeekday: number;
  musclesOf: (id: string) => MuscleInfo | null;
  history: Record<string, AdaptSession[]>;
  notes: AdaptNote[];
  nowMs: number;
}

export interface AdaptSlot { weekday: number; day: number; title: string }
export interface AdaptWeight { exerciseId: string; name: string; fromKg: number; toKg: number; why: string }
export interface AdaptPreview {
  ok: boolean;
  /** сколько дней недели нужно выбрать */
  needDays: number;
  /** с какой недели программы меняется порядок */
  fromWeek: number;
  slots: AdaptSlot[];
  warnings: string[];
  weights: AdaptWeight[];
  tips: string[];
  notes: Array<{ name: string; text: string; date: string }>;
  /** порядок дней (с единицы, по идущей неделе) для новых недель и для остатка идущей */
  order: number[];
  restOrder: number[];
  /** названия дней идущей недели: в других неделях тот же день ищем по названию */
  refTitles: string[];
}

const WEEKDAY_RU = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const PAIN = /бол[иья]|болит|щ[её]лк|тянет|дискомфорт|травм|неудобн|хруст/i;
const DAY_MS = 86_400_000;
const comma = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',');
const stepFor = (kg: number) => (kg < 20 ? 1 : 2.5);

/** Мышцы дня: главные в упражнениях, без пресса — он восстанавливается быстро. */
function dayMuscles(day: AdaptDay, musclesOf: AdaptInput['musclesOf']): Set<string> {
  const out = new Set<string>();
  for (const e of day.exercises) {
    if (e.role === 'core') continue;
    for (const m of musclesOf(e.exerciseId)?.primary ?? []) {
      const slug = normMuscle(m);
      if (slug !== 'abs') out.add(slug);
    }
  }
  return out;
}
const shared = (a: Set<string>, b: Set<string>) => [...a].filter((x) => b.has(x));
const gapDays = (a: number, b: number) => { const d = Math.abs(a - b); return Math.min(d, 7 - d); };

function permutations<T>(list: T[]): T[][] {
  if (list.length <= 1) return [list];
  return list.flatMap((x, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest]));
}

/** Лучшая расстановка дней программы по дням недели: штраф за общие мышцы в соседние дни. */
function bestOrder(days: number[], muscles: Map<number, Set<string>>, slots: number[]): number[] {
  let best = days;
  let bestCost = Infinity;
  for (const seq of permutations(days)) {
    let cost = 0;
    for (let i = 0; i < seq.length; i++) {
      for (let j = i + 1; j < seq.length; j++) {
        const gap = gapDays(slots[i]!, slots[j]!);
        const common = shared(muscles.get(seq[i]!)!, muscles.get(seq[j]!)!).length;
        cost += common * (gap <= 1 ? 1 : gap === 2 ? 0.35 : 0);
      }
    }
    // при равенстве — ближе к прежнему порядку: зачем менять без причины
    const moved = seq.reduce((n, d, i) => n + (d === days[i] ? 0 : 1), 0);
    cost += moved * 0.001;
    if (cost < bestCost) { bestCost = cost; best = seq; }
  }
  return best;
}

export function adaptProgram(a: AdaptInput): AdaptPreview {
  // день идущей недели: в пройденных неделях порядок мог быть другим (прошлая адаптация)
  const pos = nextPlannedDay(a.weeks, a.lastDone, a.doneDays);
  const nowWeek = a.weeks.find((w) => w.week === pos.week) ?? a.weeks[0];
  const base = nowWeek?.days ?? [];
  const required = base.map((_, i) => i).filter((i) => !a.optionalDays.includes(i + 1));
  const weekNo = nowWeek?.week ?? 1;
  const refTitles = base.map((d) => d.title);
  const doneNow = new Set(a.doneDays.filter((k) => k.startsWith(`${weekNo}:`)).map((k) => Number(k.split(':')[1])));
  const empty: AdaptPreview = { ok: false, needDays: required.length, fromWeek: weekNo, slots: [], warnings: [], weights: [], tips: [], notes: [], order: [], restOrder: [], refTitles };
  if (!nowWeek || !required.length || a.weekdays.length !== required.length) return { ...empty, ...notesAndTips(a, []) };

  const slots = [...a.weekdays].sort((x, y) => ((x - a.startWeekday + 7) % 7) - ((y - a.startWeekday + 7) % 7));
  const muscles = new Map(required.map((i) => [i + 1, dayMuscles(base[i]!, a.musclesOf)]));
  const days = required.map((i) => i + 1);
  // что осталось от идущей недели — идёт первым и занимает ближайшие дни: новый порядок считаем после
  const rest = days.filter((d) => !doneNow.has(d));
  const started = doneNow.size > 0 && rest.length > 0 && rest.length < days.length;
  // все обязательные сделаны (осталось отметить последний «по желанию») — начинаем со следующей недели
  const complete = rest.length === 0;
  const full = bestOrder(days, muscles, slots);
  const restOrder = started ? full.filter((d) => rest.includes(d)) : [];
  // новая неделя начнётся со дня недели после остатка: сдвигаем так, чтобы день встал на свой слот
  const shift = started ? rest.length % days.length : 0;
  const order = full.map((_, i) => full[(i + shift) % full.length]!);

  const titleOf = (d: number) => base[d - 1]!.title.split(':')[0]!.trim();
  const slotList: AdaptSlot[] = slots.map((weekday, i) => ({ weekday, day: full[i]!, title: titleOf(full[i]!) }));

  const warnings: string[] = [];
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      if (gapDays(slots[i]!, slots[j]!) > 1) continue;
      const common = shared(muscles.get(full[i]!)!, muscles.get(full[j]!)!);
      if (!common.length) continue;
      const names = common.slice(0, 2).map((m) => (MUSCLE_RU[m] ?? m).toLowerCase()).join(' и ');
      warnings.push(`${WEEKDAY_RU[slots[i]!]} и ${WEEKDAY_RU[slots[j]!]} подряд: в обе тренировки работают ${names}. Если получится, раздвинь эти дни или сделай вторую легче.`);
    }
  }

  const weights = adaptWeights(a, weekNo);
  const extra = notesAndTips(a, weights);
  const tips = [...extra.tips];
  if (!warnings.length && slots.length > 1) tips.unshift('Дни расставлены так, чтобы одни и те же мышцы не шли подряд.');
  return {
    ok: true, needDays: required.length, fromWeek: started || complete ? weekNo + 1 : weekNo, slots: slotList, warnings, weights,
    tips, notes: extra.notes, order, restOrder, refTitles,
  };
}

/** Сверяем план с последней тренировкой: запас считаем и там и там, иначе 60×10 и 50×6 несравнимы. */
function adaptWeights(a: AdaptInput, fromWeek: number): AdaptWeight[] {
  const out: AdaptWeight[] = [];
  const seen = new Set<string>();
  const painful = new Set(a.notes.filter((n) => PAIN.test(n.text)).map((n) => n.exerciseId));
  for (const w of a.weeks) {
    if (w.week < fromWeek || w.phase === 'deload') continue;
    for (const d of w.days) for (const e of d.exercises) {
      if (seen.has(e.exerciseId) || !e.weightKg || e.weightKg <= 0) continue;
      seen.add(e.exerciseId);
      const last = a.history[e.exerciseId]?.[0];
      if (!last || last.weight <= 0 || a.nowMs - Date.parse(last.at) > 45 * DAY_MS) continue;
      const planRir = e.targetRpe != null ? 10 - e.targetRpe : 2;
      const lastRir = last.rpe != null ? 10 - last.rpe : 1;
      const ratio = e1rmFromSet(last.weight, last.reps + lastRir) / e1rmFromSet(e.weightKg, e.reps + planRir);
      const up = ratio >= 1.05 && !painful.has(e.exerciseId) && (last.rpe == null || last.rpe < 9.5);
      const down = ratio <= 0.92;
      if (!up && !down) continue;
      const toKg = roundToPlate(e.weightKg * Math.min(1.25, Math.max(0.8, ratio)), stepFor(e.weightKg));
      if (toKg === e.weightKg) continue;
      out.push({
        exerciseId: e.exerciseId, name: e.name, fromKg: e.weightKg, toKg,
        why: `в прошлый раз ${comma(last.weight)} × ${last.reps}${up ? ` — план отстал` : ` — ${comma(e.weightKg)} × ${e.reps} пока тяжело`}`,
      });
    }
  }
  return out;
}

function notesAndTips(a: AdaptInput, weights: AdaptWeight[]): { tips: string[]; notes: AdaptPreview['notes'] } {
  const tips: string[] = [];
  const allLast = Object.values(a.history).map((h) => (h[0] ? Date.parse(h[0].at) : 0));
  const newest = allLast.length ? Math.max(...allLast) : 0;
  const pause = newest ? Math.floor((a.nowMs - newest) / DAY_MS) : 0;
  if (pause >= 14) tips.push(`Перерыв ${pluralRu(pause, 'день', 'дня', 'дней')}: первые подходы начни легче, веса вернутся за пару тренировок.`);

  const nameOf = new Map<string, string>();
  for (const w of a.weeks) for (const d of w.days) for (const e of d.exercises) nameOf.set(e.exerciseId, e.name);
  const planned = new Set(nameOf.keys());
  const stuck: string[] = [];
  for (const [id, h] of Object.entries(a.history)) {
    if (!planned.has(id) || h.length < 4) continue;
    const score = (s: AdaptSession) => e1rmFromSet(s.weight, s.reps);
    const before = Math.max(...h.slice(3).map(score));
    if (Math.max(...h.slice(0, 3).map(score)) <= before) stuck.push(nameOf.get(id)!);
  }
  if (stuck.length) tips.push(`${stuck.slice(0, 2).join(', ')}: три тренировки без роста. Один раз сделай те же повторы на 10 % легче, потом снова вверх.`);

  for (const n of a.notes.filter((x) => PAIN.test(x.text)).slice(0, 2)) {
    tips.push(`${n.name}: в заметке «${n.text.slice(0, 60)}». Вес здесь не прибавляем, а если всё ещё мешает, замени упражнение в тренировке.`);
  }
  if (weights.some((w) => w.toKg > w.fromKg)) tips.push('Прибавку проверь по первому подходу: тяжело — верни прежний вес кнопкой «−».');
  const seen = new Set<string>();
  const notes = a.notes.filter((n) => { if (seen.has(n.exerciseId)) return false; seen.add(n.exerciseId); return true; })
    .slice(0, 5).map((n) => ({ name: n.name, text: n.text, date: n.at.slice(0, 10) }));
  return { tips, notes };
}

/** Применить: дни «по желанию», новый порядок и веса — только к тому, что впереди. Прошлые недели как есть. */
export function applyAdapt<W extends AdaptWeek>(weeks: W[], p: Pick<AdaptPreview, 'order' | 'restOrder' | 'fromWeek' | 'refTitles'>, optionalDays: number[], weights: AdaptWeight[]): W[] {
  const ratio = new Map(weights.map((w) => [w.exerciseId, w.toKg / w.fromKg]));
  const firstWeek = p.restOrder.length ? p.fromWeek - 1 : p.fromWeek;
  const optionalTitles = new Set(optionalDays.map((d) => p.refTitles[d - 1]));
  return weeks.map((w) => {
    // день идущей недели (с единицы) → его место в этой неделе: по названию, иначе то же место
    const indexOf = (d: number) => {
      const found = w.days.findIndex((x) => x.title === p.refTitles[d - 1]);
      return found >= 0 ? found : d - 1;
    };
    const marked = w.days.map((d, i) => ({ ...d, optional: optionalTitles.has(d.title) || optionalDays.some((o) => indexOf(o) === i) }));
    if (w.week < firstWeek) return { ...w, days: marked };
    let days = marked;
    if (w.week === firstWeek && p.restOrder.length) {
      // в идущей неделе сделанные остаются на своих местах, остаток встаёт по новому порядку
      const places = p.restOrder.map(indexOf).sort((x, y) => x - y);
      days = marked.map((d, i) => {
        const at = places.indexOf(i);
        return at >= 0 ? marked[indexOf(p.restOrder[at]!)]! : d;
      });
    } else if (w.week >= p.fromWeek && p.order.length) {
      const taken = p.order.map(indexOf);
      days = [...taken.map((i) => marked[i]!).filter(Boolean), ...marked.filter((_, i) => !taken.includes(i))];
    }
    return {
      ...w,
      days: days.map((d) => ({
        ...d,
        exercises: d.exercises.map((e) => {
          const r = ratio.get(e.exerciseId);
          return r && e.weightKg ? { ...e, weightKg: roundToPlate(e.weightKg * r, stepFor(e.weightKg)) } : e;
        }),
      })),
    };
  });
}
