import type { ClientProgram } from '@fit/shared';
import { isTimedExercise, fmtSeconds } from '@fit/shared';
import { pluralRu } from '@fit/domain';

type ProgramLike = Pick<ClientProgram, 'createdAt' | 'weeks' | 'schedule' | 'upcoming' | 'lastDone'>;

/**
 * Следующая по порядку тренировка программы — для «плавающего графика» (без
 * расписания): день после последнего сделанного. Раньше без расписания день
 * брался по дню недели, и при плавающем графике тренировки перескакивали: в
 * понедельник «День 1», пропустил до четверга — уже «День 3», а «День 2» потерян.
 * Пройденная программа идёт по кругу.
 */
export function nextProgramDay(program: Pick<ClientProgram, 'weeks' | 'lastDone'> | null | undefined): { week: number; day: number } {
  const weeks = program?.weeks ?? [];
  if (!weeks.length) return { week: 1, day: 1 };
  const last = program?.lastDone;
  if (!last) return { week: weeks[0]!.week, day: 1 };
  const idx = weeks.findIndex((w) => w.week === last.week);
  const perWeek = weeks[idx]?.days.length ?? weeks[0]!.days.length;
  if (idx >= 0 && last.day < perWeek) return { week: last.week, day: last.day + 1 };
  return { week: weeks[(idx + 1) % weeks.length]!.week, day: 1 };
}

/**
 * Какая неделя программы идёт сейчас. В расписании — неделя ближайшей записи;
 * без расписания — неделя следующей по порядку тренировки (nextProgramDay): при
 * плавающем графике неделя сменяется, когда сделаны её тренировки, а не по календарю.
 */
export function programProgress(program: ProgramLike | null | undefined, now = new Date()): { week: number; round: number } {
  if (!program || program.weeks.length === 0) return { week: 1, round: 1 };
  // программа в расписании: идёт неделя ближайшей несделанной тренировки
  const next = program.schedule ? program.upcoming?.[0] : undefined;
  if (next) return { week: next.week, round: 1 };
  if (!program.schedule) return { week: nextProgramDay(program).week, round: 1 };
  // «YYYY-MM-DD» — дата по часам тренера; считаем её местной полуночью, а не UTC
  const m = program.createdAt.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return { week: 1, round: 1 };
  const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const passed = Math.max(0, Math.floor(Math.round((today - start) / 86_400_000) / 7));
  const len = program.weeks.length;
  return { week: (passed % len) + 1, round: Math.floor(passed / len) + 1 };
}

export function currentProgramWeek(program: ProgramLike | null | undefined, now = new Date()): number {
  return programProgress(program, now).week;
}

/** Тренировка программы, назначенная на сегодня (по расписанию). */
export function todaysProgramSession(program: Pick<ClientProgram, 'schedule' | 'upcoming'> | null | undefined, now = new Date()) {
  if (!program?.schedule) return null;
  const day = now.toDateString();
  return program.upcoming?.find((s) => new Date(s.scheduledAt).toDateString() === day) ?? null;
}

/** У программ из шаблонов фазы не записаны — у них классика: 3 недели роста и разгрузка. */
export function legacyPhase(week: number, total: number): 'intro' | 'build' | 'peak' | 'deload' {
  if (total === 4 && week === 4) return 'deload';
  return week === 1 ? 'intro' : week === 3 ? 'peak' : 'build';
}

/** «3×6–8» — диапазон для двойной прогрессии; у старых программ — одно число. */
export function repsLabel(ex: { reps: number; repsMin?: number | null; repsMax?: number | null; name?: string }): string {
  // планка и прочее «на время»: в reps секунды — «45 с», а не «45»
  if (isTimedExercise(ex.name)) return fmtSeconds(ex.reps);
  return ex.repsMin != null && ex.repsMax != null && ex.repsMin !== ex.repsMax ? `${ex.repsMin}–${ex.repsMax}` : String(ex.reps);
}

/** RPE → «запас 2»: сколько повторов оставить до отказа — понятнее, чем шкала RPE. */
export function rirLabel(rpe: number | null | undefined): string | null {
  if (rpe == null) return null;
  const rir = Math.max(0, Math.round((10 - rpe) * 2) / 2);
  return rir === 0 ? 'до отказа' : `запас ${String(rir).replace('.', ',')}`;
}

/** «темп 3-1-1-0»: опускать 3 с, пауза 1 с, поднять за 1 с, без паузы наверху. */
export function tempoLabel(tempo: string | null | undefined): string | null {
  return tempo ? `темп ${tempo}` : null;
}

/**
 * Следующая тренировка программы глазами тренера: запись из расписания (сегодняшняя
 * или ближайшая), а без расписания — следующая по порядку. У клиента «сегодня» может
 * быть отдых, а тренеру в карточке клиента нужна ближайшая работа.
 */
export function upcomingProgramDay(program: ClientProgram | null | undefined) {
  if (!program || !program.weeks.length) return null;
  const session = program.schedule ? program.upcoming?.[0] ?? null : null;
  const pos = session ? { week: session.week, day: session.day } : nextProgramDay(program);
  const week = program.weeks.find((w) => w.week === pos.week) ?? program.weeks[0]!;
  const day = week.days[pos.day - 1];
  if (!day) return null;
  return { week: week.week, dayNumber: pos.day, day, phase: week.phase ?? null, session };
}

/* ------------------------------ обзор периодизации ------------------------------ */

export type ProgramPhase = 'intro' | 'build' | 'peak' | 'deload';

export interface WeekSummary {
  week: number;
  phase: ProgramPhase;
  block: number;
  emphasis: 'base' | 'accumulation' | 'intensification' | 'realization' | null;
  /** запас повторов основных движений (среднее), null — нет основных */
  rir: number | null;
  /** все рабочие подходы недели */
  sets: number;
}
export interface LiftRow {
  exerciseId: string;
  name: string;
  /** по неделям: самый тяжёлый вариант недели (у движения в двух днях — тяжёлый день) */
  cells: Array<{ weightKg: number | null; reps: string } | null>;
}

/**
 * Программа по неделям — то, по чему тренер видит периодизацию: фазы и блоки, как
 * тает запас повторов, как меняется объём и как растут веса главных движений.
 * Раньше в программе была только полоска фаз и дни одной недели — понять, как ИИ
 * выстроил 12 недель, было не из чего.
 */
export function programWeeksSummary(program: Pick<ClientProgram, 'weeks'>): { weeks: WeekSummary[]; lifts: LiftRow[]; blocks: Array<{ index: number; from: number; to: number; emphasis: WeekSummary['emphasis'] }> } {
  const total = program.weeks.length;
  const weeks: WeekSummary[] = program.weeks.map((w) => {
    const all = w.days.flatMap((d) => d.exercises);
    const main = all.filter((e) => e.role === 'main' && e.targetRpe != null);
    const rir = main.length ? Math.round((main.reduce((t, e) => t + (10 - (e.targetRpe ?? 10)), 0) / main.length) * 2) / 2 : null;
    return {
      week: w.week,
      phase: (w.phase ?? legacyPhase(w.week, total)) as ProgramPhase,
      block: w.block ?? 0,
      emphasis: w.emphasis ?? null,
      rir,
      sets: all.reduce((t, e) => t + e.sets, 0),
    };
  });
  // главные движения: базовые с весом, по числу подходов за программу; до четырёх.
  // Только те, что идут через всю программу: второстепенные во втором блоке меняются
  // на замену, и строка с «—» на полпрограммы выглядела бы как пропуск
  const load = new Map<string, { name: string; sets: number; main: boolean; weeks: Set<number> }>();
  for (const w of program.weeks) for (const d of w.days) for (const e of d.exercises) {
    if (e.weightKg == null || (e.role !== 'main' && e.role !== 'secondary')) continue;
    const cur = load.get(e.exerciseId) ?? { name: e.name, sets: 0, main: false, weeks: new Set<number>() };
    cur.sets += e.sets;
    cur.main ||= e.role === 'main';
    cur.weeks.add(w.week);
    load.set(e.exerciseId, cur);
  }
  const steady = [...load.entries()].filter(([, x]) => x.weeks.size >= total * 0.75);
  const picked = (steady.length >= 2 ? steady : [...load.entries()])
    .sort((a, b) => Number(b[1].main) - Number(a[1].main) || b[1].sets - a[1].sets).slice(0, 4);
  const lifts: LiftRow[] = picked.map(([id, info]) => ({
    exerciseId: id,
    name: info.name,
    cells: program.weeks.map((w) => {
      const hits = w.days.flatMap((d) => d.exercises).filter((e) => e.exerciseId === id);
      if (!hits.length) return null;
      const top = hits.reduce((a, b) => ((b.weightKg ?? 0) > (a.weightKg ?? 0) ? b : a));
      return { weightKg: top.weightKg, reps: repsLabel(top) };
    }),
  }));
  const blocks: Array<{ index: number; from: number; to: number; emphasis: WeekSummary['emphasis'] }> = [];
  for (const w of weeks) {
    const b = blocks[blocks.length - 1];
    if (b && b.index === w.block) b.to = w.week;
    else blocks.push({ index: w.block, from: w.week, to: w.week, emphasis: w.emphasis });
  }
  return { weeks, lifts, blocks };
}

/**
 * Что значит каждая фаза — из самой программы, а не общими словами: «подходов на 40 %
 * меньше» в тексте и подходы в таблице «Неделя за неделей» — одни и те же цифры.
 * Раньше «Объём −40 %, лёгкие веса» стоял рядом с 54/54/54/54 подходами в неделю, а
 * «запас 1 повтор» обещался и программам из шаблонов, где запаса нет вовсе.
 */
export function phaseAbout(program: Pick<ClientProgram, 'weeks'>): Partial<Record<ProgramPhase, string>> {
  const { weeks } = programWeeksSummary(program);
  const comma = (n: number) => String(n).replace('.', ',');
  const reps = (n: number) => `${comma(n)} ${n === 1 ? 'повтор' : n > 1 && n < 5 ? 'повтора' : 'повторов'}`;
  const rirOf = (ph: ProgramPhase) => weeks.find((w) => w.phase === ph && w.rir != null)?.rir ?? null;
  const out: Partial<Record<ProgramPhase, string>> = {};
  const introRir = rirOf('intro');
  out.intro = introRir != null ? `Веса умеренные, запас ${reps(introRir)} — втягиваемся и отлаживаем технику.` : 'Веса умеренные — втягиваемся и отлаживаем технику.';
  out.build = rirOf('build') != null ? 'Основная работа: запас повторов уменьшается от недели к неделе.' : 'Основная работа: веса растут от недели к неделе.';
  const peakRir = rirOf('peak');
  out.peak = peakRir != null ? `Самая тяжёлая неделя блока: запас ${reps(peakRir)}.` : 'Самая тяжёлая неделя блока.';
  // разгрузка — против рабочей недели прямо перед ней
  const di = weeks.findIndex((w) => w.phase === 'deload');
  if (di >= 0) {
    let pi = di - 1;
    while (pi >= 0 && weeks[pi]!.phase === 'deload') pi -= 1;
    const prev = pi >= 0 ? weeks[pi]! : null;
    const cut = prev && prev.sets > 0 ? Math.round((1 - weeks[di]!.sets / prev.sets) * 100) : 0;
    // веса — по упражнениям, что есть в обеих неделях (у программ из шаблона нет ролей,
    // и «главных движений» таблицы может не быть): легче хотя бы половина из них
    const heaviest = (w: ClientProgram['weeks'][number]) => {
      const m = new Map<string, number>();
      for (const d of w.days) for (const e of d.exercises) if (e.weightKg != null && e.weightKg > 0) m.set(e.exerciseId, Math.max(m.get(e.exerciseId) ?? 0, e.weightKg));
      return m;
    };
    const before = prev ? heaviest(program.weeks[pi]!) : new Map<string, number>();
    const during = heaviest(program.weeks[di]!);
    const shared = [...during.keys()].filter((id) => before.has(id));
    const lighter = shared.length > 0 && shared.filter((id) => during.get(id)! < before.get(id)!).length * 2 >= shared.length;
    const what = [cut >= 5 ? `подходов на ${cut} % меньше` : null, lighter ? 'веса легче' : null].filter(Boolean).join(', ');
    out.deload = what ? `${what[0]!.toUpperCase()}${what.slice(1)} — тело восстанавливается и растёт.` : 'Неделя полегче — тело восстанавливается и растёт.';
  }
  return out;
}

/**
 * Программа простыми словами — тому, кто занимается сам: сколько тренировок, сколько длятся
 * и как растёт нагрузка. Методика («база волной», «изоляция 10–15», «запас повторов») —
 * для тренера и во вкладке «План»; на экране «Программа готова» новичок видел именно её.
 */
export function plainProgramSummary(program: Pick<ClientProgram, 'weeks' | 'meta'>): string {
  const days = program.meta?.daysPerWeek ?? program.weeks[0]?.days.length ?? 0;
  const minutes = program.meta?.minutesPerSession ?? null;
  const total = program.weeks.length;
  const deload = program.weeks.findIndex((w) => (w.phase ?? legacyPhase(w.week, total)) === 'deload');
  return [
    days > 0 ? `${pluralRu(days, 'тренировка', 'тренировки', 'тренировок')} в неделю${minutes ? `, около ${minutes} минут` : ''}.` : '',
    'Веса растут понемногу от недели к неделе — приложение подскажет, сколько ставить.',
    deload >= 0 ? `Каждая ${deload + 1}-я неделя — лёгкая, чтобы тело восстановилось.` : '',
  ].filter(Boolean).join(' ');
}
