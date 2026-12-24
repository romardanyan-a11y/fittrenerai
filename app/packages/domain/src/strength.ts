/**
 * Силовые клиента → стартовые веса во всех упражнениях программы.
 *
 * Раньше генератор брал вес из одной таблицы «на среднего человека» (BASE_WEIGHTS)
 * и слегка подгонял его под вес тела и уровень. Если тренер писал в пожеланиях
 * «клиент жмёт 200 кг», это оставалось просто текстом: жим в программе выходил
 * 60 кг, и тренер переставал верить цифрам с первого экрана.
 *
 * Теперь опора — пять базовых движений (жим лёжа, присед, становая, жим стоя,
 * тяга в наклоне), а точнее их расчётный максимум на раз (1ПМ). Откуда он берётся,
 * по убыванию доверия:
 *   тренер вписал руками → нашли в тексте пожеланий → посчитали по истории
 *   тренировок → вывели из других известных движений → оценили по анкете.
 * Каждое упражнение каталога привязано к одному из пяти движений коэффициентом
 * (жим гантелей лёжа ≈ 0,4 от жима штанги на каждую руку и т. п.), а рабочий вес
 * считается от 1ПМ по числу повторов и целевому RPE — той же формулой Эпли,
 * что и везде в приложении.
 *
 * Всё здесь — чистые функции: одинаково работают на сервере, в mock и прямо
 * в интерфейсе (мастер показывает найденные в тексте цифры, пока тренер печатает).
 */
import { clamp } from './readiness.js';
import { restSecondsFor, heavyDayMap, repRange, rpeFor, setsForRole, targetReps, zoneOf, niceRange, type RepZone, type ProgramBias } from './prescription.js';
import { roundToPlate } from './units.js';
import { restFor, tempoFor, tempoLoadFactor, effortRpe, mesoEmphasis, emphasisShift, type ProgramPrefs, type MesoEmphasis, type CycleModel } from './program-prefs.js';

export type Lift = 'bench' | 'squat' | 'deadlift' | 'ohp' | 'row';
export const LIFTS: readonly Lift[] = ['bench', 'squat', 'deadlift', 'ohp', 'row'];

export const LIFT_RU: Record<Lift, string> = {
  bench: 'Жим лёжа',
  squat: 'Присед',
  deadlift: 'Становая',
  ohp: 'Жим стоя',
  row: 'Тяга в наклоне',
};

/** Откуда взялась цифра — тренер должен видеть, чему верить. */
export type BaselineSource = 'coach' | 'note' | 'history' | 'derived' | 'estimate';

export const BASELINE_SOURCE_RU: Record<BaselineSource, string> = {
  coach: 'вписал тренер',
  note: 'из описания',
  history: 'по тренировкам',
  derived: 'от других движений',
  estimate: 'оценка по анкете',
};

export interface Baseline {
  /** Расчётный максимум на один повтор, кг. */
  kg: number;
  source: BaselineSource;
}
export type Baselines = Record<Lift, Baseline>;
export type PartialBaselines = Partial<Record<Lift, Baseline>>;

/** Разумные границы 1ПМ: всё, что вне их, — опечатка, а не рекорд. */
export const E1RM_MIN = 10;
export const E1RM_MAX = 500;

const round05 = (x: number) => Math.round(x * 2) / 2;

/** 1ПМ по подходу: на раз — сам вес, иначе Эпли (как e1rm() в приложении). */
export function e1rmFromSet(weightKg: number, reps: number): number {
  if (weightKg <= 0 || reps <= 0) return 0;
  return reps <= 1 ? weightKg : weightKg * (1 + reps / 30);
}

/* ------------------------- разбор силовых из текста ------------------------- */

export interface ParsedLift {
  lift: Lift;
  /** Расчётный 1ПМ, кг. */
  kg: number;
  /** Что именно нашли — «жмёт 200 кг», чтобы показать тренеру. */
  text: string;
}

/**
 * Названия движений так, как тренеры пишут их в заметках. Порядок важен только
 * для совпадений в одной позиции: побеждает более длинное.
 * Жим ногами, жим гантелей, жим на наклонной — это НЕ жим лёжа: их коэффициенты
 * другие, и подставить туда 200 кг из «жмёт 200» было бы опасно.
 */
// после «жим/жмёт» — что угодно, кроме жима ногами, гантелями, стоя, в тренажёре…
const NOT_BENCH = '(?!\\s+(?:ногами|гантел|стоя|сидя|над|в\\s+тренаж|тренаж|узким|на\\s+наклон|в\\s+смит|смит))';
// Без lookbehind (?<…): его не понимает Safari до 16.4, а этот модуль едет и в
// интерфейс — на старых iPhone весь бандл упал бы на загрузке. Границу слова
// слева проверяем руками (startsWord ниже).
const LIFT_PATTERNS: [Lift, RegExp][] = [
  ['ohp', /(армейск\p{L}*(?:\s+жим\p{L}*)?|жим\p{L}{0,2}\s+(?:штанги\s+)?(?:стоя|над\s+голов\p{L}*)|жме\p{L}{0,2}\s+стоя|ohp|overhead\s+press|military\s+press)/giu],
  ['row', /(тяг\p{L}{0,2}\s+(?:штанги\s+)?в\s+наклон\p{L}*|barbell\s+row|bent[-\s]?over\s+row)/giu],
  ['deadlift', /(станов\p{L}*(?:\s+тяг\p{L}*)?|тяг\p{L}{0,2}\s+(?:классическ\p{L}*|сумо)|тян\p{L}{1,3}(?!\p{L})|deadlift)/giu],
  ['squat', /(присед\p{L}*|squat\p{L}*)/giu],
  [
    'bench',
    new RegExp(
      `(жим\\p{L}{0,2}\\s+(?:штанги\\s+)?леж\\p{L}*|жме\\p{L}{0,2}(?!\\p{L})${NOT_BENCH}|жму(?!\\p{L})${NOT_BENCH}|жал(?!\\p{L})${NOT_BENCH}|жим\\p{L}{0,2}(?!\\p{L})${NOT_BENCH}|bench(?:\\s+press)?)`,
      'giu',
    ),
  ],
];

// «200», «200кг», «120 на 5», «100x5», «3 по 10», «250 на раз», «225 lbs»
const NUMBER_RE = /(\d{1,3}(?:[.,]\d+)?)(?![\d.,]*\d)\s*(кг|kg|килограм\p{L}*|lbs?|фунт\p{L}*)?(?:\s*(?:на|x|х|×|\*|по)\s*(?:(\d{1,2})|(раз)(?!\p{L})))?/giu;
/** «20 раз», «3 подхода», «40 минут» — это не килограммы. */
const NOT_WEIGHT_AFTER = /^\s*(?:раз|повтор|подход|сет|круг|мин|сек|час|км|см|лет|год|недел|дн|день)/iu;
const LETTER = /\p{L}/u;

/**
 * Ищет в свободном тексте цифры по базовым движениям: «клиент жмёт 200 кг»,
 * «присед 150 на 5», «становая 220х3», «армейский 60 кг на 8 раз».
 * Цифра без повторов считается максимумом (так тренеры и пишут: «жмёт 200»),
 * с повторами — пересчитывается в 1ПМ. «3 по 10 с 80» — это 80 кг на 10.
 * Одно движение, упомянутое дважды, — берём большее.
 */
export function parseStrengthFromText(text: string): ParsedLift[] {
  if (!text) return [];
  const src = text.replace(/ё/g, 'е').replace(/Ё/g, 'Е');

  type Hit = { lift: Lift; start: number; end: number };
  const hits: Hit[] = [];
  for (const [lift, re] of LIFT_PATTERNS) {
    re.lastIndex = 0;
    for (let m = re.exec(src); m; m = re.exec(src)) {
      // «подтянул» содержит «тянул»: совпадение должно начинаться с начала слова
      if (m.index > 0 && LETTER.test(src[m.index - 1]!)) continue;
      hits.push({ lift, start: m.index, end: m.index + m[0].length });
    }
  }
  // пересекающиеся совпадения: раньше начавшееся, при равенстве — длиннее
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: Hit[] = [];
  for (const h of hits) {
    const last = kept[kept.length - 1];
    if (last && h.start < last.end) continue;
    kept.push(h);
  }

  const best = new Map<Lift, ParsedLift>();
  kept.forEach((h, i) => {
    const next = kept[i + 1];
    // цифра ищется сразу после названия и не дальше следующего движения
    const windowEnd = Math.min(next ? next.start : src.length, h.end + 40);
    const win = src.slice(h.end, windowEnd);
    let repsHint: number | null = null;
    NUMBER_RE.lastIndex = 0;
    for (let m = NUMBER_RE.exec(win); m; m = NUMBER_RE.exec(win)) {
      if (!m[0].trim()) { NUMBER_RE.lastIndex += 1; continue; }
      // хвост чужого числа («5000», «20.09.2026») — не отдельная цифра
      if (m.index > 0 && /[\d.,]/.test(win[m.index - 1]!)) continue;
      // «20.09» — дата, а не вес: у веса после запятой одна цифра (или ,25/,75)
      const frac = m[1]!.split(/[.,]/)[1];
      if (frac && frac.length > 1 && frac !== '25' && frac !== '75') continue;
      // «жмёт 20 раз», «присед 3 подхода» — повторы и подходы, а не килограммы
      if (!m[2] && m[3] == null && !m[4] && NOT_WEIGHT_AFTER.test(win.slice(m.index + m[0].length))) continue;
      let value = Number(m[1]!.replace(',', '.'));
      const unit = (m[2] ?? '').toLowerCase();
      const reps = m[4] ? 1 : m[3] ? Number(m[3]) : null;
      if (unit.startsWith('lb') || unit.startsWith('фунт')) value *= 0.4536;
      if (value < 20) {
        // «3 по 10» — это подходы и повторы, вес будет дальше
        if (reps != null && reps >= 1 && reps <= 30) repsHint = reps;
        continue;
      }
      const r = reps ?? repsHint;
      const kg = round05(r != null && r <= 15 ? e1rmFromSet(value, r) : value);
      if (kg < E1RM_MIN || kg > E1RM_MAX) break;
      const prev = best.get(h.lift);
      if (!prev || kg > prev.kg) {
        best.set(h.lift, { lift: h.lift, kg, text: (src.slice(h.start, h.end) + win.slice(0, m.index + m[0].length)).trim() });
      }
      break;
    }
  });
  return LIFTS.filter((l) => best.has(l)).map((l) => best.get(l)!);
}

/* ------------------------ недостающие движения и анкета ------------------------ */

export interface StrengthPersona {
  bodyWeightKg?: number | null;
  sex?: string | null;
  level?: string | null;
}

/**
 * Типичное соотношение 1ПМ между движениями, в долях от жима лёжа.
 * У женщин при том же жиме ноги и спина относительно сильнее.
 */
export const LIFT_RATIO: Record<'male' | 'female', Record<Lift, number>> = {
  male: { bench: 1, squat: 1.3, deadlift: 1.55, ohp: 0.63, row: 0.8 },
  female: { bench: 1, squat: 1.45, deadlift: 1.75, ohp: 0.62, row: 0.82 },
};

/** Жим лёжа в долях от веса тела по уровню — грубая, но честная оценка «по анкете». */
const BENCH_PER_BW: Record<string, number> = { beginner: 0.6, intermediate: 0.95, advanced: 1.3 };

function estimateBench(p: StrengthPersona): number {
  const female = p.sex === 'female';
  const bw = p.bodyWeightKg && p.bodyWeightKg > 30 ? p.bodyWeightKg : female ? 62 : 80;
  const perBw = BENCH_PER_BW[p.level ?? 'intermediate'] ?? BENCH_PER_BW.intermediate!;
  return bw * perBw * (female ? 0.6 : 1);
}

/**
 * Дополняет известные цифры до всех пяти движений. Известные остаются как есть;
 * недостающие выводятся из известных через типичные соотношения («жмёт 200» →
 * присед ≈ 260), а если не известно ничего — оцениваются по анкете.
 */
export function completeBaselines(known: PartialBaselines, persona: StrengthPersona = {}): Baselines {
  const ratio = LIFT_RATIO[persona.sex === 'female' ? 'female' : 'male'];
  const valid = LIFTS.filter((l) => {
    const b = known[l];
    return b && b.kg >= E1RM_MIN && b.kg <= E1RM_MAX;
  });
  let impliedBench: number;
  let fillSource: BaselineSource;
  if (valid.length) {
    impliedBench = valid.reduce((s, l) => s + known[l]!.kg / ratio[l], 0) / valid.length;
    fillSource = 'derived';
  } else {
    impliedBench = estimateBench(persona);
    fillSource = 'estimate';
  }
  const out = {} as Baselines;
  for (const l of LIFTS) {
    out[l] = valid.includes(l)
      ? { kg: round05(known[l]!.kg), source: known[l]!.source }
      : { kg: round05(clamp(impliedBench * ratio[l], E1RM_MIN, E1RM_MAX)), source: fillSource };
  }
  return out;
}

/**
 * Слияние источников по старшинству: каждый следующий перекрывает предыдущие.
 * mergeBaselines(история, сохранённые, из текста, ввод тренера).
 */
export function mergeBaselines(...layers: PartialBaselines[]): PartialBaselines {
  const out: PartialBaselines = {};
  for (const layer of layers) {
    for (const l of LIFTS) {
      const b = layer[l];
      if (b && b.kg >= E1RM_MIN && b.kg <= E1RM_MAX) out[l] = b;
    }
  }
  return out;
}

/** Цифры из текста → слой базовых для mergeBaselines. */
export function baselinesFromText(text: string): PartialBaselines {
  const out: PartialBaselines = {};
  for (const p of parseStrengthFromText(text)) out[p.lift] = { kg: p.kg, source: 'note' };
  return out;
}

/* ------------------------ привязка упражнений к движениям ------------------------ */

export interface LoadModel {
  lift: Lift;
  /** 1ПМ упражнения = 1ПМ базового движения × ratio. */
  ratio: number;
  /** Вес указывается на одну гантель/руку. */
  perHand: boolean;
  /** Шаг округления: блины 2,5 кг, гантели 2 кг, гири 4 кг. */
  step: number;
}

const has = (n: string, ...keys: string[]) => keys.some((k) => n.includes(k));

/**
 * К какому базовому движению привязано упражнение и с каким коэффициентом.
 * Определяется по английскому названию и оборудованию — так покрывается и ядро
 * каталога, и 1300 упражнений из внешней базы без ручной разметки каждого.
 * null — упражнение со своим весом или такое, где процент от базового движения
 * был бы гаданием (махи гирей, резина, кардио): вес там подбирает тренер.
 */
export function loadModelFor(ex: { nameEn?: string | null; equipment?: readonly string[] | null }): LoadModel | null {
  const n = ` ${(ex.nameEn ?? '').toLowerCase().replace(/[-_()]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const eq = new Set(ex.equipment ?? []);
  const band = eq.has('resistance_band') || has(n, ' band ');
  const smith = eq.has('smith_machine') || has(n, 'smith');
  const kb = eq.has('kettlebell') || has(n, 'kettlebell');
  const db = !smith && (eq.has('dumbbells') || eq.has('dumbbell') || has(n, 'dumbbell'));
  const barbell = !smith && (eq.has('barbell') || has(n, 'barbell', ' ez ', 'ez bar', 'trap bar', 'landmine'));
  const cable = eq.has('cable') || has(n, 'cable', ' rope ');
  const machine = eq.has('machine') || has(n, 'lever', 'machine', ' sled ');
  if (band || eq.has('cardio_machine') || eq.has('medicine_ball')) return null;
  if (!db && !kb && !smith && !cable && !machine && !barbell) return null; // своё тело
  if (has(n, 'stretch', 'jump', 'throw', 'slam', 'burpee', ' clean', 'snatch', 'jerk', 'swing', 'plank', 'push up', 'pull up', 'chin up', 'inverted', 'carry', 'walk', 'turkish')) return null;

  const single = has(n, 'one arm', 'single arm', 'one leg', 'single leg');
  const m = (lift: Lift, ratio: number, perHand = false): LoadModel => ({
    lift, ratio, perHand, step: kb ? 4 : db ? 2 : 2.5,
  });
  /** Выбор коэффициента по оборудованию; undefined — такого варианта не бывает. */
  const pick = (lift: Lift, r: { bb?: number; sm?: number; db?: number; kb?: number; cb?: number; mc?: number; dbSingle?: boolean }): LoadModel | null => {
    if (smith && r.sm != null) return m(lift, r.sm);
    if (barbell && r.bb != null) return m(lift, r.bb);
    if (db && r.db != null) return m(lift, r.db, !r.dbSingle);
    if (kb && r.kb != null) return m(lift, r.kb, !r.dbSingle);
    if (cable && r.cb != null) return m(lift, r.cb, single);
    if (machine && r.mc != null) return m(lift, r.mc);
    return null;
  };

  // ── руки ──
  if (has(n, 'wrist curl', 'wrist roller')) return pick('bench', { bb: 0.25, db: 0.1, cb: 0.25 });
  if (has(n, 'leg curl', 'hamstring curl', 'lying curl', 'nordic')) {
    return pick('deadlift', { mc: single ? 0.16 : 0.33, cb: 0.12, db: 0.12, dbSingle: true });
  }
  if (has(n, ' curl')) {
    if (has(n, 'preacher')) return pick('bench', { bb: 0.38, db: 0.16, cb: 0.3, mc: 0.36 });
    if (has(n, 'hammer')) return pick('bench', { db: 0.22, cb: 0.4, kb: 0.2 });
    if (has(n, 'concentration', 'incline', 'spider', 'zottman')) return pick('bench', { db: 0.16, bb: 0.35, cb: 0.3 });
    if (has(n, 'reverse')) return pick('bench', { bb: 0.33, db: 0.15, cb: 0.3 });
    return pick('bench', { bb: 0.45, db: 0.2, kb: 0.18, cb: single ? 0.18 : 0.38, mc: 0.38 });
  }
  if (has(n, 'jm press')) return pick('bench', { bb: 0.55, sm: 0.55 });
  if (has(n, 'kickback')) return pick('bench', { db: 0.09, cb: 0.09 });
  if (has(n, 'pushdown', 'push down', 'tricep', 'skull', 'french press', 'lying extension', 'overhead extension')) {
    if (machine && has(n, 'dip')) return m('bench', 0.7);
    if (cable) return m('bench', has(n, 'overhead') ? 0.34 : single ? 0.2 : 0.42, single);
    if (db) return single || has(n, 'lying') ? m('bench', 0.14, true) : m('bench', 0.28);
    return pick('bench', { bb: 0.38, sm: 0.38, mc: 0.45 });
  }

  // ── грудь ──
  if (has(n, 'bench press', 'chest press', 'floor press', 'incline press', 'decline press', 'squeeze press', 'hex press')) {
    if (has(n, 'close grip', 'narrow grip', 'close hand')) return pick('bench', { bb: 0.88, sm: 0.82, db: 0.34 });
    if (has(n, 'incline')) return pick('bench', { bb: 0.82, sm: 0.78, db: 0.34, mc: 0.75, cb: 0.28 });
    if (has(n, 'decline')) return pick('bench', { bb: 1.02, sm: 0.97, db: 0.4, mc: 0.9 });
    if (has(n, 'floor')) return pick('bench', { bb: 0.9, db: 0.36, kb: 0.34 });
    if (has(n, 'squeeze', 'hex')) return pick('bench', { db: 0.3 });
    return pick('bench', { bb: 1, sm: 0.92, db: 0.4, kb: 0.36, mc: 0.9, cb: 0.3 });
  }
  if (has(n, 'rear delt', 'reverse fly', 'rear fly', 'reverse flye', 'rear lateral')) {
    return pick('ohp', { db: 0.18, cb: 0.14, mc: 0.55 });
  }
  if (has(n, ' fly', 'flye', 'crossover', 'pec deck')) {
    if (machine && !cable) return m('bench', 0.6);
    return pick('bench', { db: has(n, 'incline') ? 0.14 : 0.16, cb: 0.22 });
  }
  if (has(n, 'pullover')) return pick('bench', { db: 0.32, bb: 0.35, dbSingle: true });

  // ── плечи ──
  if (has(n, 'lateral raise', 'side raise', 'side lateral')) return pick('ohp', { db: 0.2, cb: 0.15, mc: 0.6, kb: 0.2 });
  if (has(n, 'front raise')) return pick('ohp', { db: 0.22, bb: 0.45, cb: 0.4, kb: 0.2 });
  if (has(n, 'upright row')) return pick('ohp', { bb: 0.7, sm: 0.7, db: 0.3, cb: 0.65, kb: 0.3 });
  if (has(n, 'face pull')) return pick('row', { cb: 0.35, mc: 0.35 });
  if (has(n, 'shrug')) return pick('deadlift', { bb: 0.7, sm: 0.65, db: 0.32, mc: 0.7, cb: 0.45, kb: 0.3 });
  const seatedPress = has(n, ' press') && has(n, 'seated', 'standing') && !has(n, 'leg', 'calf', 'bench', 'chest', 'tricep', 'french');
  if (seatedPress || has(n, 'military press', 'overhead press', 'shoulder press', 'push press', 'arnold', 'behind neck', 'landmine press', ' z press')) {
    if (has(n, 'landmine')) return m('ohp', 0.6);
    if (has(n, 'arnold')) return pick('ohp', { db: 0.36 });
    if (has(n, 'push press')) return pick('ohp', { bb: 1.15, db: 0.45 });
    if (has(n, 'behind neck')) return pick('ohp', { bb: 0.85, sm: 0.85 });
    return pick('ohp', { bb: has(n, 'seated') ? 0.95 : 1, sm: 0.92, db: 0.4, kb: 0.36, mc: 0.85, cb: 0.6 });
  }

  // ── спина и задняя цепь ──
  if (has(n, 'good morning')) return pick('squat', { bb: 0.45, sm: 0.45 });
  if (has(n, 'pull through')) return pick('deadlift', { cb: 0.35 });
  if (has(n, 'deadlift', 'rack pull', ' rdl')) {
    if (has(n, 'rack pull')) return pick('deadlift', { bb: 1.1 });
    if (has(n, 'romanian', 'stiff', ' rdl')) {
      if (single) return pick('deadlift', { bb: 0.35, db: 0.2, kb: 0.2 });
      return pick('deadlift', { bb: 0.72, sm: 0.66, db: 0.3, kb: 0.28 });
    }
    if (has(n, 'sumo')) return pick('deadlift', { bb: 1, db: 0.35, kb: 0.35, dbSingle: true });
    if (has(n, 'trap bar')) return m('deadlift', 1.05);
    if (has(n, 'deficit')) return pick('deadlift', { bb: 0.9 });
    return pick('deadlift', { bb: 1, sm: 0.85, db: 0.35, kb: 0.3 });
  }
  if (has(n, 'hip thrust', 'glute bridge')) {
    if (single) return null;
    return pick('deadlift', { bb: has(n, 'bridge') ? 0.75 : 0.9, sm: 0.8, mc: 0.85, db: 0.3, dbSingle: true });
  }
  if (has(n, 'pulldown', 'pull down', 'lat pull')) {
    if (has(n, 'straight arm')) return pick('row', { cb: 0.4 });
    return pick('row', { cb: 1, mc: 1 });
  }
  if (has(n, ' row')) {
    if (has(n, 't bar')) return pick('row', { bb: 0.9, mc: 0.9 });
    if (has(n, 'seal', 'chest supported')) return pick('row', { bb: 0.85, db: 0.4, mc: 0.9 });
    if (has(n, 'incline')) return pick('row', { db: 0.4, bb: 0.85 });
    return pick('row', { bb: has(n, 'pendlay') ? 0.95 : 1, sm: 0.92, db: single ? 0.5 : 0.45, kb: 0.4, cb: single ? 0.5 : 1, mc: 1 });
  }

  // ── ноги ──
  if (has(n, 'calf')) {
    if (has(n, 'leg press')) return m('squat', 1);
    if (has(n, 'seated')) return pick('squat', { mc: 0.5, bb: 0.5, db: 0.2 });
    return pick('squat', { mc: 0.9, bb: 0.6, sm: 0.65, db: 0.25, kb: 0.25 });
  }
  if (has(n, 'leg press', 'sled press')) return m('squat', single ? 0.85 : 1.7);
  if (has(n, 'leg extension')) return pick('squat', { mc: single ? 0.25 : 0.5, cb: 0.2 });
  if (has(n, 'adduct', 'abduct', 'adduction', 'abduction')) return pick('squat', { mc: 0.45 });
  if (has(n, 'lunge', 'step up')) return pick('squat', { bb: 0.45, sm: 0.45, db: 0.2, kb: 0.2 });
  if (has(n, 'squat')) {
    if (has(n, 'sissy', 'pistol', 'wall', 'air squat')) return null;
    if (has(n, 'split', 'bulgarian')) return pick('squat', { bb: 0.45, sm: 0.45, db: 0.2, kb: 0.2 });
    if (has(n, 'goblet')) return pick('squat', { db: 0.3, kb: 0.3, dbSingle: true });
    if (has(n, 'sumo', 'plie')) return pick('squat', { db: 0.35, kb: 0.35, bb: 0.9, dbSingle: true });
    if (has(n, 'front')) return pick('squat', { bb: 0.8, sm: 0.8, db: 0.25, kb: 0.25 });
    if (has(n, 'hack')) return pick('squat', { mc: 0.9, bb: 0.6 });
    if (has(n, 'overhead')) return pick('squat', { bb: 0.6 });
    if (has(n, 'zercher')) return pick('squat', { bb: 0.75 });
    if (has(n, 'box')) return pick('squat', { bb: 0.95, sm: 0.9 });
    return pick('squat', { bb: 1, sm: 0.9, mc: 0.9, db: 0.3, kb: 0.28 });
  }

  // ── кор с отягощением ──
  if (has(n, 'pallof')) return pick('bench', { cb: 0.25 });
  if (has(n, 'woodchop', 'wood chop')) return pick('bench', { cb: 0.2 });
  if (has(n, 'crunch') && (cable || machine)) return m('bench', 0.4);
  return null;
}

/**
 * Можно ли по подходам в этом упражнении судить о 1ПМ базового движения.
 * Только близкие варианты со свободным весом: коэффициент 0,8–1,1, не на руку.
 * Тренажёры и блоки отпадают — стеки у всех разные; подъём на носки, ягодичный
 * мост, шраги и жим ногами — тоже: коэффициент у них «похожий», но 200×10 на
 * носках дали бы присед под 300 кг, и программа поставила бы его в работу.
 */
export function usableForBaseline(ex: { nameEn?: string | null; equipment?: readonly string[] | null }, model: LoadModel | null): boolean {
  if (!model || model.perHand || model.ratio < 0.8 || model.ratio > 1.1) return false;
  const n = ` ${(ex.nameEn ?? '').toLowerCase().replace(/[-_()]/g, ' ')} `;
  if (has(n, 'calf', 'hip thrust', 'glute bridge', 'shrug', 'leg press', 'pulldown', 'pull down', 'lat pull', 'rack pull', 'good morning', 'hack')) return false;
  const eq = ex.equipment ?? [];
  const free = eq.some((q) => q === 'barbell' || q === 'smith_machine') || has(n, 'barbell', 'smith');
  return free;
}

/* ------------------------------ рабочий вес ------------------------------ */

/**
 * Доля от 1ПМ для подхода на `reps` повторов с целевым RPE: до отказа остаётся
 * 10 − RPE повторов, значит «вес на reps + запас» — обратная формула Эпли.
 * 5 повторов при RPE 8 → 81 %, 10 при RPE 8 → 71 %, 3 при RPE 9 → 88 %.
 */
export function percentOf1RM(reps: number, rpe: number): number {
  const total = Math.max(1, reps) + clamp(10 - rpe, 0, 6);
  return total <= 1 ? 1 : 1 / (1 + total / 30);
}

/**
 * Рабочий вес в упражнении от 1ПМ базового движения. `growth` — ожидаемый прирост
 * силы к этому блоку программы (1.02 = +2 %). null — вес не считается (своё тело
 * или слишком лёгкий снаряд, где число будет выдумкой).
 */
export function workingWeight(model: LoadModel, baselines: Baselines, reps: number, rpe: number, growth = 1, factor = 1): number | null {
  // factor — поправка на темп: медленная уступающая фаза делает тот же вес тяжелее
  const e1rm = baselines[model.lift].kg * model.ratio * growth * factor;
  const raw = e1rm * percentOf1RM(reps, rpe);
  const step = model.step === 2 && raw < 10 ? 1 : model.step;
  const w = roundToPlate(raw, step);
  return w >= 1 ? w : null;
}

/* --------------------------- программа на любой срок --------------------------- */

/**
 * @deprecated Цель «сила / масса / тонус» больше не выбирается и ни на что не влияет
 * (см. prescription.ts): повторы задаёт роль упражнения и опыт человека. Тип оставлен
 * только ради программ, сохранённых раньше.
 */
export type TrainingStyle = 'strength' | 'hypertrophy' | 'endurance';
export type SlotRole = 'main' | 'secondary' | 'accessory' | 'core';
export type TrainingLevel = 'beginner' | 'intermediate' | 'advanced';
export type WeekPhase = 'intro' | 'build' | 'peak' | 'deload';

export const WEEK_PHASE_RU: Record<WeekPhase, string> = {
  intro: 'вход',
  build: 'набор',
  // было «пик» — это термин подводки к соревнованиям; здесь это просто самая
  // тяжёлая неделя блока (запас 1 повтор), поэтому «интенсив»
  peak: 'интенсив',
  deload: 'разгрузка',
};

export interface WeekSpec {
  week: number;
  /** Номер блока с нуля (длина блока зависит от уровня — см. BLOCK_BY_LEVEL). */
  block: number;
  phase: WeekPhase;
  /** Целевое RPE основных движений на этой неделе. */
  rpe: number;
  /** Ожидаемый прирост силы к этому блоку (множитель к 1ПМ). */
  growth: number;
  label: string;
}

const RPE_BY_LEVEL: Record<TrainingLevel, [number, number, number]> = {
  beginner: [7, 7.5, 8],
  intermediate: [7, 8, 8.5],
  advanced: [7.5, 8.5, 9],
};
/**
 * Ожидаемый прирост силы за рабочую неделю (к 1ПМ на старте) и потолок за программу.
 * Новичок прибавляет почти каждую неделю — линейная прогрессия; опытный — медленно.
 * Раньше прирост был только между блоками (+3 % новичку за 6 недель), и внутри блока
 * веса стояли на месте: тренер видел «прогрессии нет». Разгрузка прирост не добавляет.
 * «Живая программа» потом поправит веса по факту тренировок.
 */
const GROWTH_PER_WEEK: Record<TrainingLevel, number> = { beginner: 0.012, intermediate: 0.006, advanced: 0.003 };
const GROWTH_CAP: Record<TrainingLevel, number> = { beginner: 1.2, intermediate: 1.1, advanced: 1.05 };

/**
 * Блок (мезоцикл) по уровню. Структура «вход → набор → интенсив → разгрузка» —
 * это прогрессия по запасу повторов внутри мезоцикла (RIR 3 → 1), она хорошо
 * обоснована. А вот частота разгрузок — нет: прямых данных мало (консенсус
 * тренеров Bell et al., 2023 — обычно раз в 4–8 недель; в Coleman et al., 2024
 * неделя разгрузки не дала лишнего роста). Разумно: чем тяжелее и объёмнее
 * тренировки, тем чаще. Поэтому новичку — раз в 6 недель, среднему — в 5,
 * опытному — в 4. Раньше у всех была каждая 4-я неделя.
 */
const BLOCK_BY_LEVEL: Record<TrainingLevel, WeekPhase[]> = {
  beginner: ['intro', 'build', 'build', 'build', 'peak', 'deload'],
  intermediate: ['intro', 'build', 'build', 'peak', 'deload'],
  advanced: ['intro', 'build', 'peak', 'deload'],
};
/** Через сколько недель разгрузка — для текстов («каждая 5-я неделя — разгрузка»). */
export function deloadEvery(level: TrainingLevel = 'intermediate'): number {
  return (BLOCK_BY_LEVEL[level] ?? BLOCK_BY_LEVEL.intermediate).length;
}

export const MAX_PROGRAM_WEEKS = 16;

/**
 * Разметка срока на недели: блоки «вход → набор → интенсив → разгрузка», длина
 * блока — по уровню (BLOCK_BY_LEVEL). Запас повторов тает от входа к интенсиву,
 * в разгрузку RPE 6 и объём −40 %. Короткая программа, не дошедшая до разгрузки,
 * без неё: отдыхать ещё не от чего. Последний блок может быть короче — программа
 * заканчивается на рабочей неделе.
 */
export function periodize(weeks: number, level: TrainingLevel = 'intermediate'): WeekSpec[] {
  const n = clamp(Math.round(weeks), 1, MAX_PROGRAM_WEEKS);
  const rpe = RPE_BY_LEVEL[level] ?? RPE_BY_LEVEL.intermediate;
  const pattern = BLOCK_BY_LEVEL[level] ?? BLOCK_BY_LEVEL.intermediate;
  const builds = pattern.filter((p) => p === 'build').length;
  const out: WeekSpec[] = [];
  let worked = 0;
  for (let i = 0; i < n; i++) {
    const block = Math.floor(i / pattern.length);
    const inBlock = i % pattern.length;
    const phase: WeekPhase = n === 1 ? 'build' : pattern[inBlock]!;
    // недели набора плавно ведут RPE от входа к набору: 7 → 7,5 → 8 …
    const buildIdx = pattern.slice(0, inBlock + 1).filter((p) => p === 'build').length;
    const weekRpe = n === 1 ? rpe[1]
      : phase === 'deload' ? 6
      : phase === 'intro' ? rpe[0]
      : phase === 'peak' ? rpe[2]
      : Math.round((rpe[0] + ((rpe[1] - rpe[0]) * buildIdx) / builds) * 2) / 2;
    // первая неделя — от силовых как есть; каждая следующая рабочая — чуть тяжелее
    if (i > 0 && phase !== 'deload') worked += 1;
    const growth = Math.min(GROWTH_CAP[level] ?? 1.1, 1 + worked * (GROWTH_PER_WEEK[level] ?? 0.006));
    out.push({
      week: i + 1,
      block,
      phase,
      rpe: weekRpe,
      growth,
      label: `Неделя ${i + 1} — ${WEEK_PHASE_RU[phase]}`,
    });
  }
  return out;
}

/** Упражнение недельного шаблона: без весов — их считает expandProgram. */
export interface MicroExercise {
  exerciseId: string;
  role: SlotRole;
  sets: number;
  reps: number;
  restSeconds?: number | null;
  note?: string | null;
  /** Замена для чётных блоков длинной программы — чтобы 12 недель не были копией одной. */
  altExerciseId?: string | null;
}
export interface MicroDay {
  title: string;
  focus: string[];
  exercises: MicroExercise[];
}

export interface ExpandedExercise {
  exerciseId: string;
  scheme: 'strength' | 'hyper' | 'endurance' | 'core';
  sets: number;
  /** Целевые повторы (середина диапазона): под них посчитан вес. */
  reps: number;
  /** Диапазон повторов для двойной прогрессии: дошёл до верхней границы при целевом RPE — прибавляй вес. */
  repsMin: number;
  repsMax: number;
  weightKg: number | null;
  restSeconds: number;
  targetRpe: number | null;
  role: SlotRole;
  note?: string;
  /** темп «уступающая-пауза-подъём-пауза», например 3-1-1-0 */
  tempo?: string;
}
export interface ExpandedWeek {
  week: number;
  label: string;
  phase: WeekPhase;
  /** мезоцикл (блок) с нуля и его задача */
  block: number;
  emphasis: MesoEmphasis;
  days: { title: string; focus: string[]; exercises: ExpandedExercise[] }[];
}

/** Мезоцикл программы: недели с по, задача и недели-микроциклы. */
export interface CycleBlock {
  index: number;
  fromWeek: number;
  toWeek: number;
  emphasis: MesoEmphasis;
  weeks: WeekSpec[];
}

/**
 * Разметка программы циклами — как её называют тренеры: макроцикл — вся программа,
 * мезоциклы — блоки 4–6 недель со своей задачей, микроциклы — недели внутри блока
 * (вход → набор → интенсив → разгрузка).
 */
export function cyclePlan(weeks: number, level: TrainingLevel = 'intermediate', model: CycleModel = 'wave'): CycleBlock[] {
  const specs = periodize(weeks, level);
  const blocks = specs.length ? specs[specs.length - 1]!.block + 1 : 0;
  const out: CycleBlock[] = [];
  for (const s of specs) {
    let b = out[s.block];
    if (!b) {
      b = { index: s.block, fromWeek: s.week, toWeek: s.week, emphasis: mesoEmphasis(s.block, blocks, model), weeks: [] };
      out[s.block] = b;
    }
    b.toWeek = s.week;
    b.weeks.push(s);
  }
  return out;
}

function schemeOf(zone: RepZone): ExpandedExercise['scheme'] {
  return zone === 'core' ? 'core' : zone === 'heavy' ? 'strength' : 'hyper';
}

const WARMUP_NOTE = 'Сначала 2–3 разминочных подхода: 50, 70 и 85 % рабочего веса';
/** Подсказку программы видно в тренировке; в программах до 24.12.2026 сохранён прежний текст — показываем новый. */
const OLD_WARMUP_NOTE = 'Разминка: 2–3 подхода по нарастающей (≈50 → 70 → 85 % рабочего)';
export const readableNote = (note: string): string => note.replace(OLD_WARMUP_NOTE, WARMUP_NOTE);

/**
 * Недельный шаблон (его составляет модель или детерминированный сборщик) →
 * программа на N недель с весами. Веса считает только код: модель не видит
 * килограммов вовсе, поэтому «жмёт 200» не может потеряться по дороге.
 *
 * Дозировку тоже задаёт код, а не «цель» (см. prescription.ts): повторы — по роли
 * упражнения и опыту, основные движения идут волной «тяжёлый / объёмный день»,
 * запас повторов тает по неделям блока (3 → 2 → 1), в разгрузку объём −40 % и RPE 6.
 * Во втором, четвёртом… блоке волна переворачивается, а второстепенные упражнения
 * меняются на запасные, если они заданы.
 */
export function expandProgram(opts: {
  micro: MicroDay[];
  weeks: number;
  /** @deprecated не влияет на дозировку (см. prescription.ts) */
  style?: TrainingStyle;
  level?: TrainingLevel;
  baselines: Baselines;
  /** Модель нагрузки по id упражнения (loadModelFor). Нет в карте — вес не считается. */
  models: ReadonlyMap<string, LoadModel | null>;
  /** отдых, усилие, темп, модель циклов — из мастера (program-prefs.ts) */
  prefs?: ProgramPrefs;
  /** длина тренировки, минут: до 45 — отдых короче (restSecondsFor) */
  minutes?: number | null;
}): ExpandedWeek[] {
  const level = opts.level ?? 'intermediate';
  const prefs = opts.prefs ?? {};
  const specs = periodize(opts.weeks, level);
  const blocks = specs.length ? specs[specs.length - 1]!.block + 1 : 0;
  return specs.map((spec) => {
    const heavy = heavyDayMap(opts.micro, spec.block);
    const deload = spec.phase === 'deload';
    const odd = spec.block % 2 === 1;
    const emphasis = mesoEmphasis(spec.block, blocks, prefs.model);
    return {
      week: spec.week,
      label: spec.label,
      phase: spec.phase,
      block: spec.block,
      emphasis,
      days: opts.micro.map((day, di) => {
        let warmed = false;
        return {
          title: day.title,
          focus: day.focus,
          exercises: day.exercises.map((ex, ei): ExpandedExercise => {
            const exerciseId = odd && ex.altExerciseId && (ex.role === 'accessory' || ex.role === 'secondary') ? ex.altExerciseId : ex.exerciseId;
            const model = opts.models.get(exerciseId) ?? null;
            const zone = zoneOf(ex.role, heavy.get(`${di}:${ei}`) ?? true);
            // кор (планка на время и т. п.) — как задано, если число вменяемое
            const fixedCore = ex.role === 'core' && ex.reps >= 8 && ex.reps <= 60;
            let [lo, hi] = fixedCore ? [ex.reps, ex.reps] : repRange(zone, level);
            if (ex.role === 'main' && model) {
              // 3–5 повторов — только для главных движений (присед, жим лёжа, становая, жим
              // стоя). Румынской тяге и тягам в наклоне тяжёлый день даёт 6–8: мелкие
              // повторы там нагружают поясницу сильнее, чем дают силы.
              const big = model.ratio >= 0.9 && model.lift !== 'row';
              if (!big && zone === 'heavy') { lo += 2; hi += 2; }
              // классическая становая — не больше 8: на длинных подходах первой ломается техника
              if (big && model.lift === 'deadlift' && hi > 8) { lo = Math.max(5, lo - 2); hi = 8; }
            }
            // задача блока (накопление / реализация) сдвигает повторы, RPE и подходы;
            // диапазон после сдвига — стандартный («12–15», а не «12–17»)
            const shift = deload ? { reps: 0, rpe: 0, sets: 0 } : emphasisShift(emphasis, ex.role);
            if (shift.reps && !fixedCore) [lo, hi] = niceRange(lo + shift.reps, hi + shift.reps, shift.reps > 0 ? 'up' : 'down');
            // своё тело прогрессирует повторами: +1 за рабочую неделю блока, в разгрузку −2
            if (!model && ex.role !== 'core') {
              const inc = deload ? -2 : spec.phase === 'build' ? 1 : spec.phase === 'peak' ? 2 : 0;
              lo = Math.max(3, lo + inc);
              hi = Math.max(lo, hi + inc);
            }
            const reps = targetReps([lo, hi]);
            const sets = deload ? Math.max(2, Math.round(ex.sets * 0.6)) : clamp(Math.round(ex.sets) + shift.sets, 1, 8);
            const baseRpe = rpeFor(ex.role, zone, spec.rpe, deload, level);
            // тяжёлая база — не тяжелее RPE 9 даже в реализации: запас хотя бы в повтор
            const blockRpe = baseRpe == null ? null : Math.min(ex.role === 'accessory' ? 10 : 9, baseRpe + shift.rpe);
            const rpe = effortRpe(blockRpe, ex.role, prefs.effort, deload);
            const tempo = tempoFor(ex.role, prefs.tempo);
            const weightKg = model && rpe != null ? workingWeight(model, opts.baselines, reps, rpe, spec.growth, tempoLoadFactor(tempo)) : null;
            // разминка — перед первой тяжёлой базой дня: сразу рабочий вес — прямой путь к травме
            const warmup = ex.role === 'main' && model != null && !warmed && !deload;
            if (warmup) warmed = true;
            const note = warmup ? (ex.note ? `Сначала 2–3 разминочных подхода. ${ex.note}` : WARMUP_NOTE).slice(0, 300) : ex.note || null;
            return {
              exerciseId,
              scheme: schemeOf(zone),
              sets,
              reps,
              repsMin: lo,
              repsMax: hi,
              weightKg,
              // штанга и тренажёр с блинами — отдых по зоне; гантели и своё тело — до 2 минут
              restSeconds: restFor(restSecondsFor(zone, { barbell: model != null && !model.perHand, minutes: opts.minutes }), prefs.rest),
              targetRpe: rpe,
              role: ex.role,
              ...(note ? { note } : {}),
              ...(tempo ? { tempo } : {}),
            };
          }),
        };
      }),
    };
  });
}

/* --------------------- детерминированный недельный шаблон --------------------- */

/** Слот дня: роль и упражнения-кандидаты по убыванию предпочтения (id ядра каталога). */
type Slot = [SlotRole, ...string[]];

const DAYS: Record<string, { title: string; focus: string[]; slots: Slot[] }> = {
  push: {
    title: 'Жим: грудь · плечи · трицепс', focus: ['грудь', 'плечи', 'трицепс'],
    slots: [
      ['main', 'ex_bench_press', 'ex_db_bench', 'ex_machine_press', 'ex_pushup'],
      ['secondary', 'ex_ohp', 'ex_db_shoulder_press'],
      ['accessory', 'ex_incline_press', 'ex_db_bench', 'ex_machine_press'],
      ['accessory', 'ex_lat_raise'],
      ['accessory', 'ex_tricep_pushdown', 'ex_french_press', 'ex_dips'],
      ['accessory', 'ex_cable_fly', 'ex_db_fly'],
      ['core', 'ex_crunch', 'ex_plank'],
    ],
  },
  pull: {
    title: 'Тяга: спина · бицепс', focus: ['спина', 'бицепс'],
    slots: [
      ['main', 'ex_barbell_row', 'ex_tbar', 'ex_db_row', 'ex_seated_row'],
      ['secondary', 'ex_pullup', 'ex_lat_pulldown'],
      ['accessory', 'ex_seated_row', 'ex_db_row', 'ex_lat_pulldown'],
      ['accessory', 'ex_face_pull', 'ex_rear_fly'],
      ['accessory', 'ex_barbell_curl', 'ex_db_curl'],
      ['accessory', 'ex_hammer_curl', 'ex_db_curl'],
      ['core', 'ex_hanging_leg_raise', 'ex_plank'],
    ],
  },
  legs: {
    title: 'Ноги: квадрицепс · ягодицы · бицепс бедра', focus: ['ноги', 'ягодицы'],
    slots: [
      ['main', 'ex_squat', 'ex_leg_press', 'ex_bulgarian', 'ex_lunge'],
      ['secondary', 'ex_rdl', 'ex_hip_thrust', 'ex_deadlift'],
      ['accessory', 'ex_leg_press', 'ex_bulgarian', 'ex_lunge'],
      ['accessory', 'ex_leg_curl', 'ex_rdl'],
      ['accessory', 'ex_leg_ext', 'ex_lunge'],
      ['accessory', 'ex_calf_raise'],
      ['core', 'ex_plank', 'ex_side_plank'],
    ],
  },
  upperA: {
    title: 'Верх А: жим и тяга', focus: ['грудь', 'спина', 'плечи'],
    slots: [
      ['main', 'ex_bench_press', 'ex_db_bench', 'ex_machine_press', 'ex_pushup'],
      ['main', 'ex_barbell_row', 'ex_db_row', 'ex_seated_row'],
      ['secondary', 'ex_db_shoulder_press', 'ex_ohp'],
      ['secondary', 'ex_lat_pulldown', 'ex_pullup'],
      ['accessory', 'ex_lat_raise'],
      ['accessory', 'ex_db_curl', 'ex_barbell_curl'],
      ['accessory', 'ex_tricep_pushdown', 'ex_french_press'],
    ],
  },
  lowerA: {
    title: 'Низ А: присед', focus: ['ноги', 'ягодицы'],
    slots: [
      ['main', 'ex_squat', 'ex_leg_press', 'ex_bulgarian', 'ex_lunge'],
      ['secondary', 'ex_rdl', 'ex_hip_thrust'],
      ['accessory', 'ex_bulgarian', 'ex_lunge', 'ex_leg_press'],
      ['accessory', 'ex_leg_curl'],
      ['accessory', 'ex_calf_raise'],
      ['core', 'ex_hanging_leg_raise', 'ex_crunch', 'ex_plank'],
    ],
  },
  upperB: {
    title: 'Верх Б: плечи и спина', focus: ['плечи', 'спина', 'руки'],
    slots: [
      ['main', 'ex_ohp', 'ex_db_shoulder_press'],
      ['main', 'ex_pullup', 'ex_lat_pulldown'],
      ['secondary', 'ex_incline_press', 'ex_db_bench'],
      ['secondary', 'ex_seated_row', 'ex_db_row'],
      ['accessory', 'ex_rear_fly', 'ex_face_pull'],
      ['accessory', 'ex_hammer_curl', 'ex_db_curl'],
      ['accessory', 'ex_french_press', 'ex_tricep_pushdown', 'ex_dips'],
    ],
  },
  lowerB: {
    title: 'Низ Б: становая', focus: ['ноги', 'спина'],
    slots: [
      ['main', 'ex_deadlift', 'ex_rdl', 'ex_hip_thrust'],
      ['secondary', 'ex_leg_press', 'ex_squat', 'ex_bulgarian'],
      ['accessory', 'ex_lunge', 'ex_bulgarian'],
      ['accessory', 'ex_hip_thrust'],
      ['accessory', 'ex_leg_ext'],
      ['core', 'ex_pallof', 'ex_side_plank'],
    ],
  },
  fullA: {
    title: 'Всё тело А', focus: ['всё тело'],
    slots: [
      ['main', 'ex_squat', 'ex_leg_press', 'ex_lunge'],
      ['main', 'ex_bench_press', 'ex_db_bench', 'ex_pushup'],
      ['secondary', 'ex_barbell_row', 'ex_db_row', 'ex_seated_row'],
      ['accessory', 'ex_lat_raise'],
      ['accessory', 'ex_leg_curl', 'ex_rdl'],
      ['accessory', 'ex_db_curl'],
      ['core', 'ex_plank'],
    ],
  },
  fullC: {
    title: 'Всё тело В', focus: ['всё тело'],
    slots: [
      ['main', 'ex_leg_press', 'ex_bulgarian', 'ex_squat', 'ex_lunge'],
      ['main', 'ex_incline_press', 'ex_db_bench', 'ex_machine_press', 'ex_pushup'],
      ['secondary', 'ex_seated_row', 'ex_db_row', 'ex_barbell_row'],
      ['accessory', 'ex_rdl', 'ex_leg_curl', 'ex_hip_thrust'],
      ['accessory', 'ex_lat_raise'],
      ['accessory', 'ex_hammer_curl', 'ex_db_curl', 'ex_french_press'],
      ['core', 'ex_pallof', 'ex_side_plank', 'ex_plank'],
    ],
  },
  fullB: {
    title: 'Всё тело Б', focus: ['всё тело'],
    slots: [
      ['main', 'ex_deadlift', 'ex_rdl', 'ex_hip_thrust'],
      ['main', 'ex_ohp', 'ex_db_shoulder_press'],
      ['secondary', 'ex_lat_pulldown', 'ex_pullup'],
      ['accessory', 'ex_bulgarian', 'ex_lunge'],
      ['accessory', 'ex_incline_press', 'ex_db_bench', 'ex_pushup'],
      ['accessory', 'ex_tricep_pushdown', 'ex_dips'],
      ['core', 'ex_crunch', 'ex_hanging_leg_raise'],
    ],
  },
  // ── «по группам мышц»: каждая группа раз в неделю, зато объёмом ──
  chestTri: {
    title: 'Грудь · трицепс', focus: ['грудь', 'трицепс'],
    slots: [
      ['main', 'ex_bench_press', 'ex_db_bench', 'ex_machine_press', 'ex_pushup'],
      ['secondary', 'ex_incline_press', 'ex_db_bench', 'ex_machine_press'],
      ['accessory', 'ex_cable_fly', 'ex_db_fly'],
      ['accessory', 'ex_dips', 'ex_machine_press'],
      ['accessory', 'ex_tricep_pushdown', 'ex_french_press'],
      ['accessory', 'ex_french_press', 'ex_tricep_pushdown'],
      ['core', 'ex_crunch', 'ex_plank'],
    ],
  },
  backBi: {
    title: 'Спина · бицепс', focus: ['спина', 'бицепс'],
    slots: [
      ['main', 'ex_barbell_row', 'ex_tbar', 'ex_db_row', 'ex_seated_row'],
      ['secondary', 'ex_pullup', 'ex_lat_pulldown'],
      ['accessory', 'ex_seated_row', 'ex_db_row', 'ex_lat_pulldown'],
      ['accessory', 'ex_lat_pulldown', 'ex_db_row'],
      ['accessory', 'ex_barbell_curl', 'ex_db_curl'],
      ['accessory', 'ex_hammer_curl', 'ex_db_curl'],
      ['core', 'ex_hanging_leg_raise', 'ex_plank'],
    ],
  },
  shoulders: {
    title: 'Плечи', focus: ['плечи'],
    slots: [
      ['main', 'ex_ohp', 'ex_db_shoulder_press'],
      ['secondary', 'ex_db_shoulder_press', 'ex_ohp'],
      ['accessory', 'ex_lat_raise'],
      ['accessory', 'ex_rear_fly', 'ex_face_pull'],
      ['accessory', 'ex_face_pull', 'ex_rear_fly'],
      ['core', 'ex_pallof', 'ex_side_plank', 'ex_plank'],
    ],
  },
  // ── уклон «низ»: акцент на ягодицы и ноги, верх — поддерживающим объёмом ──
  // xdb_* — упражнения расширенной базы (тренажёр отведения, блок, гоблет): нет в
  // каталоге — слот берёт следующее доступное
  gluteHam: {
    title: 'Ягодицы и задняя поверхность бедра', focus: ['ягодицы', 'бицепс бедра'],
    slots: [
      ['main', 'ex_hip_thrust', 'xdb_3562', 'ex_rdl'],
      ['secondary', 'ex_rdl', 'xdb_1757', 'ex_deadlift'],
      ['secondary', 'ex_bulgarian', 'xdb_0431', 'ex_lunge'],
      ['accessory', 'ex_leg_curl'],
      ['accessory', 'xdb_0597', 'xdb_3006'],
      ['accessory', 'xdb_0593', 'xdb_0228', 'xdb_2286'],
      ['core', 'ex_plank', 'ex_side_plank', 'ex_pallof'],
    ],
  },
  quadGlute: {
    title: 'Квадрицепс и ягодицы', focus: ['квадрицепс', 'ягодицы'],
    slots: [
      ['main', 'ex_squat', 'ex_leg_press', 'xdb_1760'],
      ['secondary', 'xdb_0431', 'ex_lunge', 'ex_bulgarian'],
      // сгибание ног — чтобы задняя поверхность бедра работала дважды в неделю
      ['accessory', 'ex_leg_curl'],
      ['accessory', 'ex_leg_ext'],
      ['accessory', 'xdb_0228', 'xdb_2286', 'xdb_0593'],
      ['secondary', 'ex_leg_press', 'xdb_1760'],
      ['accessory', 'xdb_0597', 'xdb_3006'],
      ['core', 'ex_crunch', 'ex_pallof', 'ex_plank'],
    ],
  },
  gluteUpper: {
    title: 'Ягодицы и верх тела', focus: ['ягодицы', 'спина', 'плечи'],
    slots: [
      ['main', 'ex_hip_thrust', 'xdb_3562', 'ex_rdl'],
      // становая на одной ноге — ещё раз задняя поверхность и ягодицы, без второй штанги
      ['secondary', 'xdb_1757', 'ex_rdl', 'ex_bulgarian'],
      ['secondary', 'ex_lat_pulldown', 'xdb_0017', 'ex_seated_row'],
      ['secondary', 'ex_db_shoulder_press', 'ex_machine_press', 'ex_pushup'],
      ['accessory', 'xdb_0597', 'xdb_3006'],
      ['accessory', 'xdb_0228', 'xdb_0593', 'xdb_2286'],
      ['core', 'ex_side_plank', 'ex_pallof'],
    ],
  },
  glutePump: {
    title: 'Ягодицы: объём', focus: ['ягодицы'],
    slots: [
      ['secondary', 'ex_hip_thrust', 'xdb_3562'],
      ['secondary', 'xdb_0431', 'ex_bulgarian', 'ex_lunge'],
      ['accessory', 'xdb_0228', 'xdb_2286'],
      ['accessory', 'xdb_0597', 'xdb_3006'],
      ['accessory', 'xdb_0593', 'xdb_0489'],
      ['core', 'ex_side_plank', 'ex_plank'],
    ],
  },
  upperMaint: {
    title: 'Верх тела', focus: ['спина', 'грудь', 'плечи'],
    slots: [
      ['secondary', 'ex_lat_pulldown', 'xdb_0017', 'ex_pullup'],
      ['secondary', 'ex_db_bench', 'ex_machine_press', 'ex_pushup', 'ex_bench_press'],
      ['secondary', 'ex_seated_row', 'ex_db_row'],
      ['accessory', 'ex_db_shoulder_press', 'ex_lat_raise'],
      ['accessory', 'ex_face_pull', 'ex_rear_fly'],
      ['core', 'ex_crunch', 'ex_plank'],
    ],
  },
  upperMaintB: {
    title: 'Верх тела: тяга и руки', focus: ['спина', 'плечи', 'руки'],
    slots: [
      ['secondary', 'ex_seated_row', 'ex_db_row'],
      ['secondary', 'ex_db_shoulder_press', 'ex_machine_press'],
      ['secondary', 'ex_lat_pulldown', 'xdb_0017'],
      ['accessory', 'ex_db_curl', 'ex_hammer_curl'],
      ['accessory', 'ex_tricep_pushdown', 'ex_french_press'],
      ['core', 'ex_pallof', 'ex_plank'],
    ],
  },
  fullLowerA: {
    title: 'Всё тело: акцент на ягодицы', focus: ['ягодицы', 'ноги', 'спина'],
    slots: [
      ['main', 'ex_hip_thrust', 'xdb_3562', 'ex_rdl'],
      ['secondary', 'ex_squat', 'ex_leg_press', 'xdb_1760'],
      ['secondary', 'ex_lat_pulldown', 'xdb_0017', 'ex_seated_row'],
      ['accessory', 'ex_leg_curl'],
      ['accessory', 'xdb_0597', 'xdb_3006'],
      ['secondary', 'ex_db_bench', 'ex_machine_press', 'ex_pushup'],
      ['core', 'ex_plank', 'ex_pallof'],
    ],
  },
  fullLowerB: {
    title: 'Всё тело: ягодицы и спина', focus: ['ягодицы', 'бицепс бедра', 'спина'],
    slots: [
      ['main', 'ex_rdl', 'xdb_0117', 'ex_deadlift'],
      ['secondary', 'ex_bulgarian', 'xdb_0431', 'ex_lunge'],
      ['secondary', 'ex_seated_row', 'ex_db_row'],
      ['accessory', 'xdb_0228', 'xdb_0593', 'ex_hip_thrust'],
      ['accessory', 'ex_db_shoulder_press', 'ex_lat_raise'],
      ['accessory', 'xdb_0597', 'xdb_3006'],
      ['core', 'ex_side_plank', 'ex_pallof'],
    ],
  },
  // ── уклон «верх»: ноги — поддерживающим объёмом ──
  lowerMaint: {
    title: 'Ноги: поддержка', focus: ['ноги', 'ягодицы'],
    slots: [
      ['secondary', 'ex_leg_press', 'ex_squat', 'xdb_1760'],
      ['secondary', 'ex_rdl', 'ex_hip_thrust'],
      ['accessory', 'ex_leg_ext'],
      ['accessory', 'ex_leg_curl'],
      ['accessory', 'ex_calf_raise'],
      ['core', 'ex_hanging_leg_raise', 'ex_crunch'],
    ],
  },
  arms: {
    title: 'Руки', focus: ['бицепс', 'трицепс'],
    slots: [
      ['secondary', 'ex_dips', 'ex_french_press'],
      ['accessory', 'ex_barbell_curl', 'ex_db_curl'],
      ['accessory', 'ex_french_press', 'ex_tricep_pushdown'],
      ['accessory', 'ex_hammer_curl', 'ex_db_curl'],
      ['accessory', 'ex_tricep_pushdown', 'ex_french_press'],
      ['core', 'ex_crunch', 'ex_hanging_leg_raise'],
    ],
  },
};

/**
 * Схема недели. «Авто» — наша рекомендация по числу дней. Остальное — выбор
 * человека: при равном недельном объёме частота (раз или два в неделю на мышцу)
 * почти не меняет рост мышц (Schoenfeld et al., 2019; Pelland et al., 2024),
 * так что удобная схема — законный выбор, а не ошибка. Мы только честно
 * предупреждаем, где мышца работает раз в неделю.
 */
export type SplitStyle = 'auto' | 'fullbody' | 'upperlower' | 'ppl' | 'bodypart';
export const SPLIT_STYLES: SplitStyle[] = ['auto', 'fullbody', 'upperlower', 'ppl', 'bodypart'];
export const SPLIT_RU: Record<SplitStyle, string> = {
  auto: 'Авто',
  fullbody: 'Всё тело',
  upperlower: 'Верх / низ',
  ppl: 'Жим / тяга / ноги',
  bodypart: 'По группам мышц',
};

const SPLIT_DAYS: Record<Exclude<SplitStyle, 'auto'>, Partial<Record<number, string[]>>> = {
  fullbody: {
    1: ['fullA'], 2: ['fullA', 'fullB'], 3: ['fullA', 'fullB', 'fullC'], 4: ['fullA', 'fullB', 'fullC', 'fullA'],
  },
  upperlower: {
    2: ['upperA', 'lowerA'], 4: ['upperA', 'lowerA', 'upperB', 'lowerB'],
    6: ['upperA', 'lowerA', 'upperB', 'lowerB', 'upperA', 'lowerA'],
  },
  ppl: { 3: ['push', 'pull', 'legs'], 6: ['push', 'pull', 'legs', 'push', 'pull', 'legs'] },
  bodypart: {
    4: ['chestTri', 'backBi', 'legs', 'shoulders'],
    5: ['chestTri', 'backBi', 'legs', 'shoulders', 'arms'],
  },
};

/**
 * «Авто» с акцентом. Если тренер выбрал «Ягодицы» или «Ноги», дни строятся вокруг
 * них: при 4 днях — три на низ (ягодицы с задней поверхностью, квадрицепс с
 * ягодицами, ягодицы с верхом) и один на верх. Верх получает поддерживающий объём.
 * С акцентом на верх — наоборот: ноги раз в неделю на поддержку. Выбранную
 * тренером схему («Верх / низ», «Всё тело»…) не трогаем — акцент тогда даёт объём.
 */
const BIAS_SPLITS: Record<Exclude<ProgramBias, 'balanced'>, Record<number, string[]>> = {
  lower: {
    1: ['fullLowerA'],
    2: ['fullLowerA', 'fullLowerB'],
    3: ['gluteHam', 'upperMaint', 'quadGlute'],
    4: ['gluteHam', 'upperMaint', 'quadGlute', 'gluteUpper'],
    5: ['gluteHam', 'upperMaint', 'quadGlute', 'upperMaintB', 'glutePump'],
    6: ['gluteHam', 'upperMaint', 'quadGlute', 'upperMaintB', 'glutePump', 'fullLowerB'],
  },
  upper: {
    1: ['fullA'],
    2: ['upperA', 'fullA'],
    3: ['upperA', 'lowerMaint', 'upperB'],
    4: ['push', 'pull', 'lowerMaint', 'upperA'],
    5: ['push', 'pull', 'lowerMaint', 'upperA', 'upperB'],
    6: ['push', 'pull', 'lowerMaint', 'push', 'pull', 'upperA'],
  },
};

/**
 * Все упражнения шаблонов дней. Сервер всегда кладёт их в список кандидатов, если
 * они есть в каталоге: иначе отведение бедра или гоблет-присед из расширенной базы
 * могли не попасть в выборку «по 8 на мышцу» — и шаблон «ягодиц» собирался бы без них.
 */
export const TEMPLATE_EXERCISE_IDS: ReadonlySet<string> = new Set(Object.values(DAYS).flatMap((t) => t.slots.flatMap(([, ...ids]) => ids)));

/** Какие схемы возможны при таком числе дней («Авто» — всегда). */
export function splitsFor(daysPerWeek: number): SplitStyle[] {
  const d = clamp(Math.round(daysPerWeek), 1, 6);
  return SPLIT_STYLES.filter((s) => s === 'auto' || Boolean(SPLIT_DAYS[s][d]));
}

/** Сколько раз в неделю работает каждая крупная мышца при этой схеме. */
export function splitFrequency(style: SplitStyle, daysPerWeek: number): 1 | 2 | 3 {
  const d = clamp(Math.round(daysPerWeek), 1, 6);
  const s = style === 'auto' || !SPLIT_DAYS[style][d] ? autoStyle(d) : style;
  if (s === 'bodypart' || (s === 'ppl' && d < 6)) return 1;
  if (s === 'fullbody' && d >= 3) return 3;
  if (d === 1) return 1;
  return 2;
}

function autoStyle(d: number): Exclude<SplitStyle, 'auto'> {
  return d <= 3 ? 'fullbody' : d === 4 ? 'upperlower' : 'ppl';
}

/** Короткое описание схемы — для названия программы и подсказки модели. */
export function splitDescription(style: SplitStyle, daysPerWeek: number): string {
  const d = clamp(Math.round(daysPerWeek), 1, 6);
  const keys = splitFor(d, 'intermediate', style);
  return keys.map((k) => DAYS[k]!.title.split(':')[0]!.trim()).join(' / ');
}

/**
 * Раскладка дней: каждая мышца — не реже двух раз в неделю (так недельный объём
 * распределяется, и каждая тренировка даёт стимул, а не «добивает» одну группу).
 * Поэтому при 3 днях — всё тело, а не «жим / тяга / ноги», где мышца работает раз
 * в неделю. `level` оставлен в сигнатуре для совместимости — от опыта теперь
 * зависят дозировка и объём, а не сплит.
 */
export function splitFor(daysPerWeek: number, _level: TrainingLevel = 'intermediate', style: SplitStyle = 'auto', bias: ProgramBias = 'balanced'): string[] {
  const d = clamp(Math.round(daysPerWeek), 1, 6);
  // выбранная схема, если она возможна при таком числе дней; иначе — «Авто»
  const chosen = style !== 'auto' ? SPLIT_DAYS[style][d] : undefined;
  if (chosen) return [...chosen];
  if (bias !== 'balanced') return [...BIAS_SPLITS[bias][d]!];
  if (d === 1) return ['fullA'];
  if (d === 2) return ['fullA', 'fullB'];
  if (d === 3) return ['fullA', 'fullB', 'fullC'];
  if (d === 4) return ['upperA', 'lowerA', 'upperB', 'lowerB'];
  if (d === 5) return ['upperA', 'lowerA', 'push', 'pull', 'legs'];
  return ['push', 'pull', 'legs', 'push', 'pull', 'legs'];
}

/**
 * Раскладка «Авто» словами — для подсказки модели: дни и что в них (роль · варианты).
 * Модель получает тот же каркас, что и сборщик без ИИ, и выбирает конкретные упражнения.
 */
export function biasLayoutHint(daysPerWeek: number, bias: ProgramBias, nameOf: (id: string) => string | null): string | null {
  if (bias === 'balanced') return null;
  const keys = splitFor(daysPerWeek, 'intermediate', 'auto', bias);
  const ROLE = { main: 'база', secondary: 'многосуставное', accessory: 'изоляция', core: 'кор' } as const;
  return keys.map((k, i) => {
    const tpl = DAYS[k]!;
    const slots = tpl.slots.map(([role, ...ids]) => {
      const names = ids.map(nameOf).filter((n): n is string => !!n).slice(0, 3);
      return names.length ? `${ROLE[role]}: ${names.join(' / ')}` : null;
    }).filter(Boolean);
    return `День ${i + 1} — ${tpl.title.toLowerCase()}: ${slots.join('; ')}`;
  }).join('\n');
}

/**
 * Сколько упражнений влезает в тренировку: ~12 минут на упражнение, от 3 до 10 (2 часа и
 * больше). Было 13 — при отдыхе 3 минуты даже у гантелей; с отдыхом по снаряду
 * (restSecondsFor) в 45 минут влезает четыре упражнения, а не три.
 */
export function exercisesForMinutes(minutes: number): number {
  return clamp(Math.round(minutes / 12), 3, 10);
}

/**
 * Недельный шаблон без модели: сплит по частоте, в каждом слоте — первое
 * доступное упражнение (доступность = есть оборудование и нет запрета тренера).
 * Слот без доступного упражнения пропускается; повтор в одном дне исключён.
 */
export function buildMicrocycle(opts: {
  daysPerWeek: number;
  minutes: number;
  /** @deprecated не влияет на дозировку (см. prescription.ts) */
  style?: TrainingStyle;
  level?: TrainingLevel;
  /** схема недели; по умолчанию «Авто» */
  split?: SplitStyle;
  /** уклон по акценту тренера: «низ» — дни вокруг ягодиц и ног, «верх» — вокруг верха */
  bias?: ProgramBias;
  available: (exerciseId: string) => boolean;
}): MicroDay[] {
  const level = opts.level ?? 'intermediate';
  const limit = exercisesForMinutes(opts.minutes);
  const split = splitFor(opts.daysPerWeek, level, opts.split ?? 'auto', opts.bias ?? 'balanced');
  const seen = new Map<string, number>();
  return split.map((key) => {
    const tpl = DAYS[key]!;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    const used = new Set<string>();
    const exercises: MicroExercise[] = [];
    for (const [role, ...ids] of tpl.slots) {
      if (exercises.length >= limit) break;
      const choices = ids.filter((id) => opts.available(id) && !used.has(id));
      const id = choices[0];
      if (!id) continue;
      used.add(id);
      exercises.push({
        exerciseId: id,
        role,
        sets: setsForRole(role, level),
        reps: targetReps(repRange(zoneOf(role, true), level)),
        altExerciseId: choices.find((c) => c !== id && !exercises.some((e) => e.exerciseId === c)) ?? null,
      });
    }
    // запасной вариант не должен совпасть с упражнением, которое уже стоит в этом дне
    const inDay = new Set(exercises.map((e) => e.exerciseId));
    for (const e of exercises) if (e.altExerciseId && inDay.has(e.altExerciseId)) e.altExerciseId = null;
    // «Низ Б: становая» без становой (поясница, нет штанги) — просто «Низ Б»: название
    // обещало упражнение, которого в дне нет
    const lead = tpl.slots[0]?.[1];
    const title = /присед|станов/i.test(tpl.title) && lead && !inDay.has(lead) ? tpl.title.split(':')[0]!.trim() : tpl.title;
    return { title: n > 1 ? `${title} (${n})` : title, focus: tpl.focus, exercises };
  });
}

/* ------------------------------ уровень силы ------------------------------ */

/**
 * Пороги 1ПМ в долях от веса тела: новичок → средний → продвинутый → элита.
 * Усреднённые общеизвестные таблицы силовых нормативов (любительский спорт,
 * без экипировки). Это ориентир для разговора с клиентом, а не разряд.
 */
const STANDARDS: Record<'male' | 'female', Record<Lift, [number, number, number, number]>> = {
  male: {
    bench: [0.75, 1, 1.5, 2],
    squat: [1, 1.5, 2, 2.75],
    deadlift: [1.25, 1.75, 2.5, 3],
    ohp: [0.5, 0.7, 0.95, 1.25],
    row: [0.6, 0.85, 1.15, 1.5],
  },
  female: {
    bench: [0.4, 0.65, 1, 1.35],
    squat: [0.75, 1.1, 1.5, 2],
    deadlift: [0.9, 1.3, 1.8, 2.4],
    ohp: [0.3, 0.45, 0.65, 0.85],
    row: [0.4, 0.6, 0.85, 1.1],
  },
};
/**
 * Названия уровней силы — не слова опыта: «новичок» и «продвинутый» в анкете значат стаж,
 * и человек с опытом «Опытный» читал про себя «индекс силы — новичок». Шкала та же
 * (нормативы с учётом веса тела и пола), слова — про силу.
 */
export const STRENGTH_LEVELS = ['начальный', 'базовый', 'средний', 'высокий', 'элита'] as const;

export interface StrengthLevel {
  /** 0 — начальный … 4 — элита */
  index: number;
  label: (typeof STRENGTH_LEVELS)[number];
  /** 1ПМ / вес тела */
  ratio: number;
  /** Сколько пройдено до следующего порога, 0…1 (на элите — 1). */
  progress: number;
  /** Сколько кг до следующего уровня (null на элите). */
  toNextKg: number | null;
}

export function strengthLevel(lift: Lift, kg: number, bodyWeightKg: number | null | undefined, sex?: string | null): StrengthLevel | null {
  if (!bodyWeightKg || bodyWeightKg < 30 || kg <= 0) return null;
  const t = STANDARDS[sex === 'female' ? 'female' : 'male'][lift];
  const ratio = kg / bodyWeightKg;
  let index = 0;
  while (index < t.length && ratio >= t[index]!) index++;
  const lo = index === 0 ? 0 : t[index - 1]!;
  const hi = index < t.length ? t[index]! : null;
  return {
    index,
    label: STRENGTH_LEVELS[index]!,
    ratio: Math.round(ratio * 100) / 100,
    progress: hi == null ? 1 : clamp((ratio - lo) / (hi - lo), 0, 1),
    toNextKg: hi == null ? null : Math.max(0, Math.ceil((hi * bodyWeightKg - kg) * 2) / 2),
  };
}
