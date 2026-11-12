/**
 * Персональная «Система жима» — платный файл бота @roma_baza_bot (12.11.2026, решения Ромы:
 * «индивидуальный файл… заполняет основные данные, вес, жим, дни тренировок, и под него рассчёт»,
 * цена лесенкой 690 / 990 / 1 490 ₽ по уровню жима).
 *
 * Три программы по уровню (уровень — benchTier из apps/api/src/baza-level.ts, таблица StrengthLog):
 *   low  — линейная, 8 недель: каждую неделю чуть тяжелее, разгрузка на 4-й, проверка на 8-й;
 *   mid  — волна, 8 недель: две волны «объём → тяжесть» + вариация под слабую точку;
 *   high — блоки, 10 недель: накопление → усиление → реализация → проверка (как «Сильный жим»).
 * Есть дата (соревнования, спор, «к лету») — длина подгоняется под неё: блок набора растягивается
 * или сжимается, разгрузка — каждая 4-я неделя набора, конец (пик и проверка) не меняется.
 *
 * Проценты — от расчётного максимума по Эпли (как в боте), веса — вниз до 2,5 кг.
 * Подсобка — без весов: подход с запасом 1–2 повтора.
 */

export type BenchTier = 'low' | 'mid' | 'high';
export type WeakPoint = 'bottom' | 'middle' | 'top' | 'unknown';
export type PainSpot = 'none' | 'shoulder' | 'elbow' | 'wrist';
export type TrainingExp = 'lt1' | 'y1_3' | 'gt3';

export interface BenchPlanInput {
  /** вес тела, кг */
  bw: number;
  /** рабочий вес и повторы лучшего недавнего подхода */
  weight: number;
  reps: number;
  /** жимовых дней в неделю */
  days: 2 | 3 | 4;
  weak: WeakPoint;
  pain: PainSpot;
  exp: TrainingExp;
  /** недель до даты проверки; null — даты нет */
  weeks: number | null;
  tier: BenchTier;
  /** сколько процентов зала слабее (baza-level.ts) — для честного ориентира прибавки */
  percentile?: number;
  /** девушка — уровень по женской таблице (в PDF) */
  female?: boolean;
}

export interface BenchItem {
  name: string;
  sets: number;
  /** «5», «8–10», «1» */
  reps: string;
  /** вес на штанге; нет — подсобка с запасом */
  kg?: number;
  pct?: number;
  note?: string;
  /** основной жим дня (в PDF выделяется) */
  main?: boolean;
}
export interface BenchDay { title: string; items: BenchItem[] }
export interface BenchWeek {
  n: number;
  phase: string;
  kind: 'load' | 'deload' | 'peak' | 'test';
  days: BenchDay[];
  /** самый тяжёлый процент недели — для графика */
  top: number;
}
export interface TestAttempt { label: string; kg: number; note: string }
export interface BenchPlan {
  input: BenchPlanInput;
  title: string;
  /** коротко, что за программа: «линейная, 8 недель» */
  kind: string;
  e1rm: number;
  /** ориентир к проверке, кг: от и до */
  goal: [number, number];
  weeks: BenchWeek[];
  variation: string;
  attempts: TestAttempt[];
  /** почему программа именно такая — строки для PDF «что это значит для тебя» */
  reasons: string[];
  /** поправки под боль — пусто, если не болит */
  painNotes: string[];
}

/* ------------------------------ числа ------------------------------ */

export const epley = (weight: number, reps: number) => (reps <= 1 ? weight : weight * (1 + reps / 30));
/**
 * Максимум на раз осторожно (12.11.2026, Рома: «190 на 5 у тебя превратилось в 222, а потом в 225 —
 * так не бывает»). Эпли на тяжёлых весах и многоповторных подходах завышает, Бжицки занижает —
 * берём среднее; больше 10 повторов не считаем (точность падает).
 */
export function estimate1RM(weight: number, reps: number): number {
  const r = Math.min(10, Math.max(1, Math.round(reps)));
  if (r === 1) return weight;
  return (weight * (1 + r / 30) + (weight * 36) / (37 - r)) / 2;
}

/**
 * Ориентир прибавки за цикл по тому, насколько ты уже силён (процент зала по StrengthLog).
 * Чем сильнее, тем меньше растёт: новичок +7–11 % за 8 недель, сильнейшие 5 % — +1–2,5 %.
 * Длинный цикл даёт чуть больше (корень из длины), но не больше чем в 1,3 раза.
 */
export function cycleGain(percentile: number, weeks: number): [number, number] {
  const t: Array<[number, [number, number]]> = [[0, [0.07, 0.11]], [25, [0.05, 0.08]], [50, [0.035, 0.06]], [75, [0.025, 0.04]], [90, [0.015, 0.03]], [95, [0.01, 0.025]]];
  let g = t[0]![1];
  for (const [p, v] of t) if (percentile >= p) g = v;
  const k = Math.min(1.3, Math.sqrt(Math.max(4, weeks) / 8));
  return [g[0] * k, g[1] * k];
}
/** вниз до 2,5 кг, не легче пустого грифа */
export const r25 = (x: number) => Math.max(20, Math.floor(x / 2.5 + 1e-9) * 2.5);
const up25 = (x: number) => Math.ceil(x / 2.5 - 1e-9) * 2.5;

/* ------------------------------ шаблоны ------------------------------ */

/** строка подхода: подходы, повторы, процент */
type Line = [number, number, number];
/** слот дня: одна или несколько строк (верхний подход + добивка) */
type Slot = Line[] | null;
type SlotKey = 'H' | 'X' | 'V' | 'L';
interface WeekSpec { phase: string; kind: BenchWeek['kind']; slots: Partial<Record<SlotKey, Slot>> }

const w = (phase: string, kind: BenchWeek['kind'], slots: WeekSpec['slots']): WeekSpec => ({ phase, kind, slots });

/** H — тяжёлый, X — вариация под слабую точку (low: жим с паузой), V — объём, L — скорость */
const TEMPLATES: Record<BenchTier, { weeks: WeekSpec[]; peak: number; minLen: number; maxLen: number }> = {
  low: {
    peak: 1, minLen: 6, maxLen: 10,
    weeks: [
      w('набор', 'load', { H: [[3, 5, 0.75]], V: [[3, 8, 0.65]], X: [[4, 4, 0.6]] }),
      w('набор', 'load', { H: [[3, 5, 0.775]], V: [[3, 8, 0.675]], X: [[4, 4, 0.625]] }),
      w('набор', 'load', { H: [[3, 5, 0.8]], V: [[4, 8, 0.675]], X: [[4, 4, 0.65]] }),
      w('разгрузка', 'deload', { H: [[2, 5, 0.7]], V: [[2, 8, 0.6]], X: [[3, 4, 0.55]] }),
      w('набор', 'load', { H: [[3, 5, 0.825]], V: [[4, 6, 0.7]], X: [[4, 3, 0.675]] }),
      w('набор', 'load', { H: [[3, 4, 0.85]], V: [[3, 6, 0.725]], X: [[4, 3, 0.7]] }),
      w('пик', 'peak', { H: [[3, 3, 0.875]], V: [[3, 5, 0.75]], X: [[3, 3, 0.7]] }),
      w('проверка', 'test', {}),
    ],
  },
  mid: {
    peak: 1, minLen: 6, maxLen: 12,
    weeks: [
      w('волна 1', 'load', { H: [[4, 6, 0.75]], X: [[4, 5, 0.68]], V: [[3, 10, 0.62]], L: [[5, 3, 0.65]] }),
      w('волна 1', 'load', { H: [[4, 5, 0.775]], X: [[4, 5, 0.7]], V: [[4, 8, 0.67]], L: [[5, 3, 0.65]] }),
      w('волна 1', 'load', { H: [[5, 3, 0.825]], X: [[4, 4, 0.73]], V: [[4, 8, 0.7]], L: [[5, 3, 0.675]] }),
      w('разгрузка', 'deload', { H: [[3, 5, 0.7]], X: [[3, 4, 0.62]], V: [[2, 8, 0.6]], L: [[3, 3, 0.6]] }),
      w('волна 2', 'load', { H: [[4, 4, 0.8]], X: [[4, 4, 0.75]], V: [[4, 6, 0.72]], L: [[5, 3, 0.7]] }),
      w('волна 2', 'load', { H: [[4, 3, 0.85]], X: [[4, 3, 0.78]], V: [[3, 6, 0.75]], L: [[5, 3, 0.7]] }),
      w('пик', 'peak', { H: [[1, 1, 0.9], [3, 2, 0.85]], X: [[3, 3, 0.8]], V: [[3, 5, 0.72]], L: [[4, 2, 0.7]] }),
      w('проверка', 'test', {}),
    ],
  },
  high: {
    peak: 2, minLen: 8, maxLen: 14,
    weeks: [
      w('накопление', 'load', { H: [[5, 5, 0.75]], X: [[4, 6, 0.68]], V: [[4, 8, 0.67]], L: [[6, 3, 0.62]] }),
      w('накопление', 'load', { H: [[5, 5, 0.775]], X: [[4, 5, 0.7]], V: [[4, 8, 0.7]], L: [[6, 3, 0.65]] }),
      w('накопление', 'load', { H: [[5, 5, 0.8]], X: [[4, 5, 0.72]], V: [[4, 7, 0.72]], L: [[6, 3, 0.67]] }),
      w('разгрузка', 'deload', { H: [[3, 5, 0.7]], X: [[3, 5, 0.62]], V: [[2, 8, 0.6]], L: [[4, 3, 0.6]] }),
      w('усиление', 'load', { H: [[1, 3, 0.85], [3, 3, 0.8]], X: [[4, 4, 0.75]], V: [[3, 6, 0.72]], L: [[6, 2, 0.7]] }),
      w('усиление', 'load', { H: [[1, 3, 0.875], [3, 3, 0.8]], X: [[4, 3, 0.78]], V: [[3, 5, 0.75]], L: [[6, 2, 0.72]] }),
      w('усиление', 'load', { H: [[1, 3, 0.9], [3, 3, 0.825]], X: [[4, 3, 0.8]], V: [[3, 5, 0.75]], L: [[5, 2, 0.72]] }),
      w('реализация', 'peak', { H: [[1, 1, 0.925], [3, 2, 0.85]], X: [[3, 3, 0.8]], V: [[2, 5, 0.7]], L: [[4, 2, 0.7]] }),
      w('реализация', 'peak', { H: [[1, 1, 0.95], [2, 2, 0.85]], X: [[2, 3, 0.75]], V: [[2, 4, 0.65]], L: [[3, 2, 0.65]] }),
      w('проверка', 'test', {}),
    ],
  },
};

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/** Слот между двумя неделями шаблона: проценты плавно, подходы и повторы — от ближней слева. */
function blendSlot(a: Slot | undefined, b: Slot | undefined, k: number): Slot | undefined {
  if (!a) return a;
  if (!b || k <= 0) return a;
  return a.map((l, i) => {
    const r = b[i] ?? l;
    const pct = Math.round(lerp(l[2], r[2], k) * 200) / 200; // шаг 0,5 %
    return k < 0.5 ? [l[0], l[1], pct] : [r[0], r[1], pct];
  });
}

/**
 * Недели шаблона под нужную длину. Конец (пик и проверка) остаётся как есть; набор растягивается:
 * разгрузка — каждая 4-я неделя, недели набора — плавной интерполяцией по шаблонным.
 */
export function stretchWeeks(tpl: WeekSpec[], peak: number, len: number): WeekSpec[] {
  const tail = tpl.slice(tpl.length - 1 - peak);
  const build = tpl.slice(0, tpl.length - 1 - peak);
  const loads = build.filter((x) => x.kind === 'load');
  const deload = build.find((x) => x.kind === 'deload') ?? loads[0]!;
  const newBuild = Math.max(1, len - tail.length);
  if (newBuild === build.length) return tpl.map((x) => ({ ...x }));
  const nDeload = Math.floor(newBuild / 4);
  const nLoad = newBuild - nDeload;
  const out: WeekSpec[] = [];
  let li = 0;
  for (let i = 0; i < newBuild; i++) {
    if ((i + 1) % 4 === 0 && nDeload > 0) { out.push({ ...deload }); continue; }
    const pos = nLoad <= 1 ? 0 : (li * (loads.length - 1)) / (nLoad - 1);
    const j = Math.floor(pos);
    const k = pos - j;
    const a = loads[j]!;
    const b = loads[Math.min(j + 1, loads.length - 1)]!;
    const slots: WeekSpec['slots'] = {};
    for (const key of ['H', 'X', 'V', 'L'] as SlotKey[]) {
      const s = blendSlot(a.slots[key], b.slots[key], k);
      if (s !== undefined) slots[key] = s;
    }
    out.push({ phase: k < 0.5 ? a.phase : b.phase, kind: 'load', slots });
    li++;
  }
  return [...out, ...tail.map((x) => ({ ...x }))];
}

/** Длина программы: без даты — по шаблону; с датой — под неё, в пределах шаблона. */
export function planLength(tier: BenchTier, weeks: number | null): number {
  const t = TEMPLATES[tier];
  if (!weeks) return t.weeks.length;
  return Math.min(t.maxLen, Math.max(t.minLen, Math.round(weeks)));
}

/* ------------------------------ упражнения ------------------------------ */

const VARIATION: Record<WeakPoint, { name: string; why: string }> = {
  bottom: { name: 'Жим с паузой 2 с на груди', why: 'встаёшь у груди: пауза убирает отбив и учит стартовать с нуля' },
  middle: { name: 'Spoto-жим: стоп в 3 см над грудью', why: 'встаёшь в середине: остановка над грудью грузит именно этот участок' },
  top: { name: 'Жим узким хватом (на ширине плеч)', why: 'встаёшь вверху: дожимает трицепс, узкий хват грузит его сильнее' },
  unknown: { name: 'Жим с паузой 2 с на груди', why: 'слабая точка пока не ясна: пауза полезна почти всем, а тест в программе её покажет' },
};

interface Acc { name: string; sets: number; reps: string; note?: string }

function accessories(slot: SlotKey | 'D', inp: BenchPlanInput): Acc[] {
  const { weak, pain, tier } = inp;
  const sh = pain === 'shoulder';
  const el = pain === 'elbow';
  const wr = pain === 'wrist';
  const triHeavy: Acc = el || wr
    ? { name: 'Разгибания на блоке с канатом', sets: 3, reps: '12–15' }
    : { name: 'Французский жим с EZ-грифом', sets: 3, reps: '8–10' };
  const weakAcc: Record<WeakPoint, Acc[]> = {
    bottom: [
      { name: sh ? 'Жим гантелей лёжа, без глубокого растяжения' : 'Жим гантелей лёжа, глубоко', sets: 3, reps: '8–10' },
      sh ? { name: 'Отжимания от пола с паузой внизу', sets: 3, reps: '10–15' } : { name: 'Отжимания на брусьях', sets: 3, reps: '8–12' },
    ],
    middle: [
      { name: 'Жим штанги под углом 30°', sets: 3, reps: '6–8' },
      { name: wr ? 'Жим гантелей сидя, нейтральный хват' : 'Жим гантелей сидя', sets: 3, reps: '8–10' },
    ],
    top: [
      triHeavy,
      sh ? { name: 'Отжимания узким упором', sets: 3, reps: '10–15' } : { name: 'Отжимания на брусьях', sets: 3, reps: '8–12' },
    ],
    unknown: [
      { name: 'Жим гантелей лёжа', sets: 3, reps: '8–10' },
      { name: 'Жим штанги под углом 30°', sets: 3, reps: '6–8' },
    ],
  };
  const [w1, w2] = weakAcc[weak];
  const rowHeavy: Acc = tier === 'low' ? { name: 'Тяга гантели в наклоне', sets: 3, reps: '10' } : { name: 'Тяга штанги в наклоне', sets: 4, reps: '8' };
  const shoulderCare: Acc = { name: 'Наружные вращения плеча с резинкой', sets: 2, reps: '15', note: 'перед жимом, легко' };
  const list: Record<SlotKey | 'D', Acc[]> = {
    H: [rowHeavy, weak === 'top' ? w2! : triHeavy],
    X: [w1!, { name: 'Тяга верхнего блока', sets: 3, reps: '10' }],
    V: [weak === 'top' ? { name: 'Разгибания на блоке', sets: 3, reps: '12' } : w2!, { name: 'Тяга к лицу', sets: 3, reps: '15' }],
    L: [{ name: 'Тяга гантели в наклоне', sets: 3, reps: '10' }, { name: 'Махи гантелями в стороны', sets: 3, reps: '12' }],
    D: [
      { name: 'Жим гантелей под углом 30°', sets: 4, reps: '10' },
      { name: 'Тяга верхнего блока', sets: 3, reps: '10' },
      { name: 'Разгибания на блоке', sets: 3, reps: '12' },
      { name: 'Махи гантелями в стороны', sets: 3, reps: '12' },
    ],
  };
  const out = list[slot].slice();
  if (sh && slot === 'H') out.unshift(shoulderCare);
  // новичку меньше подсобки: силы уходят на жим и технику
  if (inp.exp === 'lt1') return out.map((a) => ({ ...a, sets: slot === 'D' ? Math.min(a.sets, 3) : 2 }));
  return out;
}

const SLOT_NAME: Record<SlotKey | 'D', string> = {
  H: 'тяжёлый',
  X: 'слабая точка',
  V: 'объём',
  L: 'скорость',
  D: 'гантели',
};

/** Какие слоты в какие дни: low — H, V, X(пауза), гантели; mid/high — H, L, X, V. */
function dayOrder(tier: BenchTier, days: 2 | 3 | 4): Array<Array<SlotKey | 'D'>> {
  if (tier === 'low') {
    if (days === 2) return [['H'], ['V']];
    if (days === 3) return [['H'], ['X'], ['V']];
    return [['H'], ['X'], ['V'], ['D']];
  }
  if (days === 2) return [['H'], ['X', 'V']];
  if (days === 3) return [['H'], ['X'], ['V']];
  return [['H'], ['L'], ['X'], ['V']];
}

/* ------------------------------ сборка ------------------------------ */

export function buildBenchPlan(inp: BenchPlanInput): BenchPlan {
  const e1rm = Math.round(estimate1RM(inp.weight, inp.reps) * 10) / 10;
  const tpl = TEMPLATES[inp.tier];
  const len = planLength(inp.tier, inp.weeks);
  const specs = stretchWeeks(tpl.weeks, tpl.peak, len);
  const variation = inp.tier === 'low'
    ? { name: inp.weak === 'top' ? 'Жим узким хватом (на ширине плеч)' : 'Жим с паузой 1 с на груди', why: '' }
    : VARIATION[inp.weak];
  // боль в плече — без одиночек тяжелее 87,5 % до проверки
  const cap = inp.pain === 'shoulder' ? 0.875 : 1;
  const extraVolume = inp.exp === 'gt3' ? 1 : 0;

  const benchName: Record<SlotKey, string> = {
    H: 'Жим лёжа',
    X: variation.name,
    V: 'Жим лёжа',
    L: 'Жим лёжа, быстро вверх',
  };
  const lineItem = (key: SlotKey, l: Line, k: number, deload: boolean): BenchItem => {
    const pct = Math.min(l[2], cap);
    let reps = l[1];
    if (pct < l[2] && reps === 1) reps = 2; // одиночку при боли меняем на двойку
    const sets = l[0] + (key === 'V' && !deload ? extraVolume : 0);
    const kg = r25(e1rm * pct);
    const note = key === 'L' ? 'отдых 1,5 мин, каждый повтор вверх как можно быстрее'
      : l[0] === 1 && k === 0 && reps <= 3 ? 'верхний подход дня, с запасом 1–2 повтора'
      : k > 0 ? 'добивка' : undefined;
    return { name: benchName[key], sets, reps: String(reps), kg, pct, main: key === 'H', ...(note ? { note } : {}) };
  };

  // у волны номер волны считаем заново: после растяжки под дату волн может быть больше двух
  if (inp.tier === 'mid') {
    let wave = 1;
    for (const s of specs) {
      if (s.kind === 'deload') wave++;
      else if (s.kind === 'load') s.phase = `волна ${wave}`;
    }
  }
  const order = dayOrder(inp.tier, inp.days);
  const weeks: BenchWeek[] = specs.map((s, i) => {
    if (s.kind === 'test') {
      return {
        n: i + 1, phase: s.phase, kind: s.kind, top: 1,
        days: [
          { title: 'день 1 · лёгкий', items: [
            { name: 'Жим лёжа', sets: 3, reps: '3', kg: r25(e1rm * 0.55), pct: 0.55, main: true, note: 'только размяться, без усталости' },
            { name: 'Тяга гантели в наклоне', sets: 2, reps: '10' },
          ] },
          { title: 'день 2 · проверка', items: [{ name: 'Жим лёжа: проверка максимума', sets: 3, reps: '1', main: true, note: 'три попытки, веса на странице проверки' }] },
        ],
      };
    }
    let top = 0;
    const days: BenchDay[] = order.map((slots, d) => {
      const items: BenchItem[] = [];
      const accs: Acc[] = [];
      for (const key of slots) {
        if (key === 'D') {
          accs.push(...accessories('D', inp));
          continue;
        }
        let lines = s.slots[key];
        if (!lines) continue;
        // в двухдневке объём идёт добивкой после вариации: на подход меньше
        if (slots.length > 1 && key === 'V') lines = lines.map((l) => [Math.max(2, l[0] - 1), l[1], l[2]] as Line);
        lines.forEach((l, k) => {
          const it = lineItem(key, l, k, s.kind === 'deload');
          top = Math.max(top, it.pct ?? 0);
          items.push(it);
        });
        if (slots.indexOf(key) === slots.length - 1) accs.push(...accessories(key, inp));
      }
      const deload = s.kind === 'deload';
      for (const a of accs) items.push({ name: a.name, sets: deload ? Math.max(1, a.sets - 1) : a.sets, reps: a.reps, ...(a.note ? { note: a.note } : {}) });
      const name = slots.filter((x) => x !== 'V' || slots.length === 1)
        .map((x) => (x === 'X' && inp.tier === 'low' ? 'пауза' : SLOT_NAME[x])).join(' + ');
      return { title: `день ${d + 1} · ${name}`, items };
    });
    return { n: i + 1, phase: s.phase, kind: s.kind, top, days };
  });

  // проверка: от расчётного максимума; новичку третья попытка скромнее
  const a1 = inp.tier === 'low' ? 0.9 : 0.92;
  const a2 = inp.tier === 'low' ? 0.95 : 0.97;
  const attempts: TestAttempt[] = [
    { label: '1-я попытка', kg: r25(e1rm * a1), note: 'должна идти легко, как тяжёлая разминка' },
    { label: '2-я попытка', kg: r25(e1rm * a2), note: 'около прошлого максимума' },
    { label: '3-я попытка', kg: up25(e1rm + (inp.tier === 'high' ? 2.5 : 5)), note: 'только если 2-я ушла уверенно' },
  ];
  const fallbackPct: Record<BenchTier, number> = { low: 25, mid: 50, high: 75 };
  const g = cycleGain(inp.percentile ?? fallbackPct[inp.tier], weeks.length);
  // нижняя граница — хотя бы +2,5 кг, верхняя — не ниже нижней
  const lo = Math.max(up25(e1rm + 2.5), r25(e1rm * (1 + g[0])));
  const goal: [number, number] = [lo, Math.max(lo, r25(e1rm * (1 + g[1])))];
  attempts[2]!.kg = goal[0]; // третья попытка — нижняя граница ориентира, без фантазий

  const title = { low: 'Линейный рост', mid: 'Волна', high: 'Блоки и подводка' }[inp.tier];
  const kind = { low: 'линейная', mid: 'волновая', high: 'блочная' }[inp.tier];
  const reasons: string[] = [];
  reasons.push({
    low: 'Ты в начале пути: вес растёт почти каждую неделю, если просто прибавлять понемногу. Программа так и сделана — без сложных схем.',
    mid: 'Простая прибавка уже не работает, поэтому нагрузка идёт волнами: объём, потом тяжесть, потом разгрузка и снова выше.',
    high: 'На твоём уровне сила растёт медленно, поэтому цикл разбит на блоки: сначала набираешь объём, потом переводишь его в силу и подводишь к пику.',
  }[inp.tier]);
  reasons.push(inp.weeks
    ? `Дата через ${inp.weeks} нед. Программа длиной ${len} нед.${len !== inp.weeks ? ` (${len < inp.weeks ? 'остаток до даты — поддерживай вес двумя лёгкими тренировками в неделю' : 'до даты меньше, чем нужно для пика: к дате проверку не делай, сделай её по программе'})` : ' — проверка выпадает на твою дату'}.`
    : `Даты нет, поэтому цикл стандартный: ${len} нед., проверка в последнюю неделю.`);
  reasons.push(`${inp.days} жимовых дня в неделю. ${inp.days === 2 ? 'Меньше частоты — больше работы в каждый день.' : inp.days === 4 ? 'Четыре дня дают больше практики: один из них лёгкий, на скорость.' : 'Три дня — золотая середина: тяжело, слабая точка, объём.'}`);
  if (inp.tier !== 'low') reasons.push(`Слабая точка: ${VARIATION[inp.weak].why}.`);
  else if (inp.weak !== 'unknown') reasons.push('Слабая точка учтена в подсобке: упражнения после жима подобраны под неё.');
  if (inp.exp === 'lt1') reasons.push('Стаж меньше года — подсобки меньше, главное сейчас техника жима.');
  if (inp.exp === 'gt3') reasons.push('Стаж больше трёх лет — в объёмный день добавлен подход: тебе нужно больше работы для роста.');

  const painNotes: string[] = {
    none: [],
    shoulder: [
      'До проверки нет подходов тяжелее 87,5 %: одиночки заменены двойками.',
      'Перед жимом — вращения плеча с резинкой, 2×15.',
      'Брусья и глубокий жим гантелей убраны. Хват не шире обычного.',
      'Проверку максимума делай, только если плечо две недели не болит.',
    ],
    elbow: [
      'Французский жим заменён разгибаниями на блоке с канатом, 12–15 повторов.',
      'Узкий хват — не уже ширины плеч, локти не разводи в стороны.',
      'Разминай локти перед жимом: 2 подхода разгибаний с лёгкой резинкой.',
    ],
    wrist: [
      'Бинты на запястья — с подходов от 80 %.',
      'Гриф лежит на основании ладони, кисть не заваливается назад.',
      'Французский жим заменён разгибаниями на блоке, жим гантелей — нейтральным хватом.',
    ],
  }[inp.pain];

  return { input: inp, title, kind, e1rm, goal, weeks, variation: variation.name, attempts, reasons, painNotes };
}

/** Короткая сводка для сообщения бота: «волновая, 8 недель, 3 дня в неделю». */
export function planSummary(p: BenchPlan): string {
  return `${p.kind}, ${p.weeks.length} нед., ${p.input.days} дня в неделю`;
}
