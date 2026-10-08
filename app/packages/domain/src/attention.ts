/**
 * «Нужно внимание» на «Сегодня» тренера (distill по Impeccable, выбор владельца 01.10.2026).
 * Было четыре раздела подряд — самочувствие, «давно не были», пакеты, программы, — и один
 * клиент мог стоять в трёх из них. Здесь — строка на клиента: что случилось и какая одна
 * кнопка поможет.
 *
 * Самочувствие — только жалобы (1–2 из 5) и слова клиента: «сон 4/5» внимания не требует.
 * Порядок: красное (самочувствие, пропал) выше жёлтого (пакет, программа), закончившееся
 * выше кончающегося; при равенстве — у кого поводов больше. Кнопка — по самому срочному
 * поводу, где есть что нажать; пакет раньше программы — это деньги и записи.
 *
 * «Меньше кнопок» (владелец 04.10.2026, образец — ONLYFITS): сюда же сошлись ещё три раздела
 * «Сегодня» — отчёты за неделю без ответа, питание (только поводы: «в норме» внимания не
 * требует) и ближайшие дни рождения. Один список дел вместо россыпи карточек.
 */
import { pluralRu } from './analysis.js';
import { yearsRu } from './birthdays.js';
import type { FoodFlag } from './food.js';

export type AttentionAct = 'nudge' | 'package' | 'program' | 'congratulate' | 'report';
/**
 * Что за повод — по нему значок у аватара в «Нужно внимание» (08.10.2026, разбор экранов
 * тренера: «стена текста тушью»). Цвет значка — по смыслу блина: сон — синий, мышцы и
 * тренировки — красный, энергия и праздник — жёлтый; у пакета, программы, отчёта и еды
 * своего цвета блина нет — значок тушью на лунке.
 */
export type AttentionKind = 'sleep' | 'muscles' | 'energy' | 'absent' | 'birthday' | 'report' | 'package' | 'program' | 'food';
export interface AttentionReason {
  text: string;
  kind?: AttentionKind;
  /** красное — здоровье и посещения, жёлтое — пакет и программа, синее — повод порадоваться */
  tone: 'red' | 'yellow' | 'blue';
  /**
   * 5 — жалоба на самочувствие, 4,5 — день рождения сегодня, 4 — пропал, 3,5 — отчёт ждёт ответа,
   * 3 — пакет или программа закончились, 2 — кончаются, 1,5 — не записывает еду или ест мало,
   * 1 — белок или калории мимо нормы, 0,5 — день рождения на днях
   */
  priority: number;
  act?: AttentionAct;
}
export interface AttentionRow {
  clientId: string;
  clientName: string;
  reasons: AttentionReason[];
  /** слова клиента из отметки самочувствия */
  note: string | null;
  /** кнопка строки — самое срочное из acts; null — только открыть карточку */
  act: AttentionAct | null;
  /**
   * все кнопки строки по срочности: сделал первое («Поздравить») — на её месте следующее
   * («Прочитать отчёт»). Одна кнопка на строку, но ни одно дело не теряется.
   */
  acts: AttentionAct[];
  /** есть жалоба 1–2 из 5 — под списком подсказка, что с этим делать */
  badFeel: boolean;
  /** отчёт за неделю без ответа — его открывает «Прочитать отчёт» */
  reportId: string | null;
}
export interface AttentionInput {
  feel?: Array<{ clientId: string; clientName: string; sleep: number; soreness: number; energy: number; note?: string | null }>;
  atRisk?: Array<{ clientId: string; clientName: string; daysSinceVisit: number }>;
  /** daysLeft — абонемент на срок: дней до конца (≤0 — закончился); тогда left/total не про занятия */
  expiring?: Array<{ clientId: string; clientName: string; left: number; total: number; daysLeft?: number | null }>;
  ending?: Array<{ clientId: string; clientName: string; left: number }>;
  /** дни рождения сегодня — поздравить одним касанием (раньше — отдельной карточкой над списком) */
  birthdays?: Array<{ clientId: string; clientName: string; turns: number }>;
  /** дни рождения через 1–3 дня — заранее, без кнопки (раньше — значками под лентой) */
  birthdaysSoon?: Array<{ clientId: string; clientName: string; daysUntil: number }>;
  /** отчёты за неделю без ответа, свежие первыми (раньше — карточка «Отчёты за неделю»); summary — на что смотреть */
  reports?: Array<{ clientId: string; clientName: string; reportId: string; summary?: string }>;
  /** питание за неделю у тех, кто ведёт дневник (раньше — раздел «Питание клиентов») */
  food?: Array<{ clientId: string; clientName: string; flag: FoodFlag; kcalPct: number; proteinPct: number; daysSinceLast: number }>;
}

type FoodInput = NonNullable<AttentionInput['food']>[number];
/** «в норме» — не повод; молчание и недоедание — жёлтым, мимо нормы — просто знать */
const FOOD_REASON: Record<FoodFlag, ((f: FoodInput) => AttentionReason) | null> = {
  silent: (f) => ({ text: `${pluralRu(f.daysSinceLast, 'день', 'дня', 'дней')} не записывает еду`, tone: 'yellow', priority: 1.5 }),
  under: (f) => ({ text: `ест мало: ${f.kcalPct}% нормы калорий`, tone: 'yellow', priority: 1.5 }),
  lowProtein: (f) => ({ text: `белок — ${f.proteinPct}% нормы`, tone: 'blue', priority: 1 }),
  over: (f) => ({ text: `калории — ${f.kcalPct}% нормы`, tone: 'blue', priority: 1 }),
  ok: null,
};

export function attentionRows(input: AttentionInput): AttentionRow[] {
  const rows = new Map<string, AttentionRow>();
  const row = (clientId: string, clientName: string) => {
    let r = rows.get(clientId);
    if (!r) rows.set(clientId, (r = { clientId, clientName, reasons: [], note: null, act: null, acts: [], badFeel: false, reportId: null }));
    return r;
  };
  for (const f of input.feel ?? []) {
    const low = ([['сон', f.sleep], ['мышцы', f.soreness], ['энергия', f.energy]] as const).filter(([, v]) => v <= 2);
    const note = f.note?.trim() || null;
    if (!low.length && !note) continue;
    const r = row(f.clientId, f.clientName);
    if (low.length) {
      const first = low[0]![0];
      r.reasons.push({
        text: low.map(([label, v]) => `${label} ${v}/5`).join(' · '), tone: 'red', priority: 5,
        kind: first === 'сон' ? 'sleep' : first === 'мышцы' ? 'muscles' : 'energy',
      });
      r.badFeel = true;
    }
    r.note = note;
  }
  for (const b of input.birthdays ?? []) {
    row(b.clientId, b.clientName).reasons.push({ text: `день рождения сегодня · ${yearsRu(b.turns)}`, tone: 'blue', priority: 4.5, act: 'congratulate', kind: 'birthday' });
  }
  for (const b of input.birthdaysSoon ?? []) {
    if (b.daysUntil < 1 || b.daysUntil > 3) continue;
    row(b.clientId, b.clientName).reasons.push({
      text: `день рождения ${b.daysUntil === 1 ? 'завтра' : `через ${pluralRu(b.daysUntil, 'день', 'дня', 'дней')}`}`, tone: 'blue', priority: 0.5, kind: 'birthday',
    });
  }
  for (const x of input.reports ?? []) {
    const r = row(x.clientId, x.clientName);
    // несколько отчётов без ответа — один повод, кнопка открывает самый свежий
    if (r.reportId) continue;
    r.reportId = x.reportId;
    r.reasons.push({ text: x.summary ? `отчёт за неделю: ${x.summary}` : 'отчёт за неделю ждёт ответа', tone: 'blue', priority: 3.5, act: 'report', kind: 'report' });
  }
  for (const f of input.food ?? []) {
    const reason = FOOD_REASON[f.flag]?.(f);
    if (reason) row(f.clientId, f.clientName).reasons.push({ ...reason, kind: 'food' });
  }
  for (const x of input.atRisk ?? []) {
    row(x.clientId, x.clientName).reasons.push({
      text: `${pluralRu(x.daysSinceVisit, 'день', 'дня', 'дней')} без тренировок`, tone: 'red', priority: 4, act: 'nudge', kind: 'absent',
    });
  }
  for (const p of input.expiring ?? []) {
    const period = p.daysLeft != null;
    const over = period ? p.daysLeft! <= 0 : p.left <= 0;
    row(p.clientId, p.clientName).reasons.push({
      text: period
        ? over ? 'абонемент закончился' : `абонемент: ${p.daysLeft === 1 ? 'остался 1 день' : `осталось ${pluralRu(p.daysLeft!, 'день', 'дня', 'дней')}`}`
        : over ? 'пакет закончился' : `пакет: осталось ${p.left} из ${p.total}`,
      tone: 'yellow', priority: over ? 3 : 2, act: 'package', kind: 'package',
    });
  }
  for (const p of input.ending ?? []) {
    row(p.clientId, p.clientName).reasons.push({
      text: p.left <= 0 ? 'программа пройдена' : `программа: осталось ${pluralRu(p.left, 'тренировка', 'тренировки', 'тренировок')}`,
      tone: 'yellow', priority: p.left <= 0 ? 3 : 2, act: 'program', kind: 'program',
    });
  }
  const rank = (x: AttentionReason) => (x.act === 'package' ? 0 : 1);
  // слова клиента из сегодняшней отметки («колено ноет») — не ниже «кончается»: с ними идти на тренировку
  const top = (r: AttentionRow) => Math.max(r.note ? 2 : 0, ...r.reasons.map((x) => x.priority));
  const sum = (r: AttentionRow) => r.reasons.reduce((s, x) => s + x.priority, 0);
  return [...rows.values()]
    .map((r) => {
      const acts = [...new Set(r.reasons.filter((x) => x.act).sort((x, y) => y.priority - x.priority || rank(x) - rank(y)).map((x) => x.act!))];
      // в строке поводы — от срочного к «просто знать»
      return { ...r, reasons: [...r.reasons].sort((x, y) => y.priority - x.priority), acts, act: acts[0] ?? null };
    })
    .sort((x, y) => top(y) - top(x) || sum(y) - sum(x) || x.clientName.localeCompare(y.clientName, 'ru'));
}
