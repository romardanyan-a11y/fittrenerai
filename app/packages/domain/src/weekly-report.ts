/**
 * Отчёт клиента за неделю (как weekly check-in в Trainerize — идея из ночного разбора;
 * не путать с ежедневным самочувствием DailyCheckIn):
 * раз в неделю человек за минуту отмечает энергию, сон, настроение и питание по плану,
 * вес и пару фраз — тренер видит, что изменилось за неделю, и отвечает (черновик ответа
 * пишет ИИ, без него — этот модуль по правилам).
 *
 * Здесь — чистая логика: какая неделя сейчас «к отчёту», что изменилось с прошлого раза,
 * черновик ответа без ИИ.
 */

export interface WeeklyReportAnswers {
  /** 1…5, больше — лучше */
  energy: number;
  sleep: number;
  mood: number;
  /** насколько питание шло по плану, 1…5 */
  nutrition: number;
  weightKg: number | null;
  wins: string | null;
  struggles: string | null;
  question: string | null;
}

export const REPORT_SCALES = [
  { key: 'energy', label: 'Энергия' },
  { key: 'sleep', label: 'Сон' },
  { key: 'mood', label: 'Настроение' },
  { key: 'nutrition', label: 'Питание по плану' },
] as const satisfies ReadonlyArray<{ key: keyof WeeklyReportAnswers; label: string }>;

export type ReportScaleKey = (typeof REPORT_SCALES)[number]['key'];

import { pluralRu } from './analysis.js';

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Понедельник недели этой даты (по местному времени), ГГГГ-ММ-ДД. */
export function weekStartOf(d: Date): string {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (x.getDay() + 6) % 7; // пн = 0
  x.setDate(x.getDate() - dow);
  return iso(x);
}

/**
 * Какая неделя сейчас «к отчёту» и открыто ли окно: с пятницы по понедельник —
 * в понедельник ещё можно отчитаться за прошедшую неделю. Вне окна — null.
 */
export function reportWindow(now: Date): { weekStart: string } | null {
  const dow = (now.getDay() + 6) % 7; // пн = 0 … вс = 6
  if (dow === 0) {
    const prev = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7);
    return { weekStart: weekStartOf(prev) };
  }
  return dow >= 4 ? { weekStart: weekStartOf(now) } : null;
}

export interface ReportChange {
  key: ReportScaleKey | 'weight';
  label: string;
  from: number;
  to: number;
  /** стало лучше / хуже / вес: просто разница */
  tone: 'up' | 'down' | 'neutral';
}

/** Что изменилось с прошлой недели: шкалы на 1+ балл, вес на 0,3+ кг. */
export function reportChanges(cur: WeeklyReportAnswers, prev: WeeklyReportAnswers | null): ReportChange[] {
  if (!prev) return [];
  const out: ReportChange[] = [];
  for (const s of REPORT_SCALES) {
    const a = prev[s.key];
    const b = cur[s.key];
    if (Math.abs(b - a) >= 1) out.push({ key: s.key, label: s.label, from: a, to: b, tone: b > a ? 'up' : 'down' });
  }
  if (cur.weightKg != null && prev.weightKg != null && Math.abs(cur.weightKg - prev.weightKg) >= 0.3) {
    out.push({ key: 'weight', label: 'Вес', from: prev.weightKg, to: cur.weightKg, tone: 'neutral' });
  }
  return out;
}

/** Что неделя показала тренеру: слабые места (≤ 2 из 5) — первыми. */
export function reportFlags(a: WeeklyReportAnswers): string[] {
  const out: string[] = [];
  for (const s of REPORT_SCALES) if (a[s.key] <= 2) out.push(`${s.label.toLowerCase()} ${a[s.key]} из 5`);
  return out;
}

export interface ReportWeekStats {
  workoutsDone: number;
  /** сколько было запланировано (программа/расписание); null — неизвестно */
  workoutsPlanned: number | null;
  records: number;
}

const kg = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

/**
 * Черновик ответа тренера без ИИ — по данным, коротко и по делу; тренер правит и
 * отправляет. ИИ пишет живее (ai.ts), это — запасной путь.
 */
export function reportRulesDraft(o: {
  name: string;
  answers: WeeklyReportAnswers;
  prev: WeeklyReportAnswers | null;
  week: ReportWeekStats;
}): string {
  const first = o.name.trim().split(/\s+/)[0] || '';
  const lines: string[] = [`${first ? `${first}, с` : 'С'}пасибо за отчёт!`];
  const { workoutsDone: done, workoutsPlanned: planned } = o.week;
  if (planned != null && planned > 0) {
    lines.push(done >= planned
      ? `Все ${done} из ${planned} тренировок недели — отлично, так и держим.`
      : done > 0 ? `${done} из ${planned} тренировок — уже хорошо, на следующей неделе добираем остальные.` : 'Тренировок на этой неделе не было — давай начнём с одной, лёгкой.');
  } else if (done > 0) {
    lines.push(`${pluralRu(done, 'тренировка', 'тренировки', 'тренировок')} за неделю — хороший ритм.`);
  }
  if (o.week.records > 0) lines.push(o.week.records === 1 ? 'И есть новый рекорд — поздравляю!' : `И ${pluralRu(o.week.records, 'новый рекорд', 'новых рекорда', 'новых рекордов')} — поздравляю!`);
  const a = o.answers;
  if (a.sleep <= 2) lines.push('Сон просел — попробуй ложиться на 30 минут раньше и без телефона в последний час: восстановление важнее лишнего подхода.');
  else if (a.energy <= 2) lines.push('Энергии мало — если и на следующей неделе так, сделаем лёгкую неделю, это нормально.');
  if (a.nutrition <= 2) lines.push('С питанием было сложно — давай выберем одну простую вещь на неделю: белок в каждый приём пищи.');
  else if (a.nutrition >= 4) lines.push('По питанию — молодец, это видно и по самочувствию.');
  if (o.prev && a.weightKg != null && o.prev.weightKg != null) {
    const d = a.weightKg - o.prev.weightKg;
    if (Math.abs(d) >= 0.3) lines.push(`Вес ${d < 0 ? '−' : '+'}${kg(Math.abs(d))} кг за неделю — смотрим на тренд, а не на один замер.`);
  }
  if (a.question?.trim()) lines.push('На твой вопрос: ');
  return lines.join(' ').replace(/ $/, '');
}
