/**
 * Что добавляется к отчёту о тренировке: отпечаток и веса на следующий раз. Сервер и демо
 * зовут одну функцию, поэтому считают одинаково.
 *
 * Разминка в отпечаток и в вывод о следующем разе не идёт: подход на 40 % от рабочего не
 * говорит ни о форме тренировки, ни о том, что вешать в следующий раз.
 */
import { nextSessionLoad, type NextSessionLoad } from './next-session.js';
import { workoutPrint, type WorkoutPrint } from './workout-print.js';
import { pluralRu } from './analysis.js';

export interface ReportSetInput {
  weight: number;
  reps: number;
  rpe: number | null;
  done: boolean;
  warmup?: boolean;
  plannedReps?: number | null;
}

export interface ReportExerciseInput {
  name: string;
  /** в этом упражнении рекорд (название есть в `prs` отчёта) */
  record?: boolean;
  /** на время: в reps секунды, советовать вес незачем */
  timed?: boolean;
  equipment?: readonly string[];
  /** верх повторов по плану */
  targetReps?: number | null;
  targetRepsMin?: number | null;
  targetRpe?: number | null;
  /** рабочих подходов, снятых «Мало времени»: в sets их нет, но по плану они были */
  cutSets?: number;
  sets: readonly ReportSetInput[];
}

export interface NextLoadRow extends NextSessionLoad {
  exercise: string;
}

export interface WorkoutReportExtras {
  print: WorkoutPrint;
  nextLoads: NextLoadRow[];
}

/**
 * Неделя программы — разгрузочная? У программ из шаблонов фазы не записаны: у них третья неделя
 * тяжёлая, а четвёртая из четырёх лёгкая (то же правило у экрана, lib/program.ts).
 */
export function isDeloadWeek(weeks: ReadonlyArray<{ week: number; phase?: string | null }>, week: number | null | undefined): boolean {
  if (week == null) return false;
  const row = weeks.find((w) => w.week === week);
  if (!row) return false;
  return row.phase ? row.phase === 'deload' : weeks.length === 4 && week === 4;
}

const positive = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;

/** План из упражнения или подходов; плана нет — лучший результат по повторам становится целью. */
function targetRepsOf(ex: ReportExerciseInput, working: readonly ReportSetInput[]): number {
  if (positive(ex.targetReps)) return ex.targetReps;
  const planned = working.map((s) => s.plannedReps).filter(positive);
  if (planned.length) return Math.max(...planned);
  return Math.max(0, ...working.filter((s) => s.done).map((s) => s.reps).filter(positive));
}

/** deload — разгрузочная неделя: вес снижен специально, совета на следующий раз из него не делаем. */
export function workoutReportExtras(exercises: readonly ReportExerciseInput[], opts: { deload?: boolean } = {}): WorkoutReportExtras {
  const working = exercises.map((ex) => ({ ex, sets: (ex.sets ?? []).filter((s) => !s.warmup) }));
  const print = workoutPrint(working.map(({ ex, sets }) => ({ record: !!ex.record, sets })));
  const nextLoads: NextLoadRow[] = [];
  if (opts.deload) return { print, nextLoads };
  for (const { ex, sets } of working) {
    if (ex.timed) continue;
    const load = nextSessionLoad({
      name: ex.name,
      sets,
      targetReps: targetRepsOf(ex, sets),
      ...(positive(ex.targetRepsMin) ? { targetRepsMin: ex.targetRepsMin } : {}),
      targetRpe: ex.targetRpe ?? null,
      ...(ex.equipment ? { equipment: ex.equipment } : {}),
      ...(positive(ex.cutSets) ? { cutSets: ex.cutSets } : {}),
    });
    if (load) nextLoads.push({ exercise: ex.name, ...load });
  }
  return { print, nextLoads };
}

/** Тренировку сжимали «Мало времени»: под сколько минут и сколько рабочих подходов было по полному плану. */
export interface ReportTimeBox {
  minutes: number;
  plannedSets: number;
}

export interface ReportSetsInput {
  doneSets: number;
  totalSets: number;
  timeBox?: ReportTimeBox | null;
}

/** Сжатие, о котором стоит говорить: полный план больше урезанного. Мусор — как без сжатия. */
export function reportTimeBox(r: ReportSetsInput): ReportTimeBox | null {
  const t = r.timeBox;
  if (!t || !positive(t.minutes) || !positive(t.plannedSets) || t.plannedSets <= r.totalSets) return null;
  return { minutes: Math.round(t.minutes), plannedSets: Math.round(t.plannedSets) };
}

/** Из скольких подходов считать сделанное: из полного плана, если тренировку сжимали. */
export function reportPlannedSets(r: ReportSetsInput): number {
  return reportTimeBox(r)?.plannedSets ?? r.totalSets;
}

/**
 * Подпись под заголовком «Итога». Заголовок — по доле сделанного от того, на что человек решился
 * (сжатый план); подпись — честно про полный: после «Мало времени» «все по плану» было неправдой.
 */
export function reportSetsLine(r: ReportSetsInput): string {
  const done = Math.max(0, r.doneSets);
  const total = Math.max(0, r.totalSets);
  const all = done >= total;
  const most = all || (total ? done / total : 1) >= 0.75;
  const box = reportTimeBox(r);
  const of = (n: number) => pluralRu(n, 'подхода', 'подходов', 'подходов');
  if (box) {
    if (all) return `${done} из ${of(box.plannedSets)} — тренировка сжата под ${box.minutes} мин`;
    return `${done} из ${of(total)} по сокращённому плану, полный — ${box.plannedSets}${most ? '' : '. Остальное — в следующий раз'}`;
  }
  if (all) return `${pluralRu(done, 'подход', 'подхода', 'подходов')} — все по плану`;
  return `${done} из ${of(total)}${most ? '' : ' — остальное в следующий раз'}`;
}
