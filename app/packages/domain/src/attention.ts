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
 */
import { pluralRu } from './analysis.js';
import { yearsRu } from './birthdays.js';

export type AttentionAct = 'nudge' | 'package' | 'program' | 'congratulate';
export interface AttentionReason {
  text: string;
  /** красное — здоровье и посещения, жёлтое — пакет и программа, синее — повод порадоваться */
  tone: 'red' | 'yellow' | 'blue';
  /** 5 — жалоба на самочувствие, 4,5 — день рождения сегодня, 4 — пропал, 3 — пакет или программа закончились, 2 — кончаются */
  priority: number;
  act?: AttentionAct;
}
export interface AttentionRow {
  clientId: string;
  clientName: string;
  reasons: AttentionReason[];
  /** слова клиента из отметки самочувствия */
  note: string | null;
  /** одна кнопка строки; null — только открыть карточку */
  act: AttentionAct | null;
  /** есть жалоба 1–2 из 5 — под списком подсказка, что с этим делать */
  badFeel: boolean;
}
export interface AttentionInput {
  feel?: Array<{ clientId: string; clientName: string; sleep: number; soreness: number; energy: number; note?: string | null }>;
  atRisk?: Array<{ clientId: string; clientName: string; daysSinceVisit: number }>;
  expiring?: Array<{ clientId: string; clientName: string; left: number; total: number }>;
  ending?: Array<{ clientId: string; clientName: string; left: number }>;
  /** дни рождения сегодня — поздравить одним касанием (раньше — отдельной карточкой над списком) */
  birthdays?: Array<{ clientId: string; clientName: string; turns: number }>;
}

export function attentionRows(input: AttentionInput): AttentionRow[] {
  const rows = new Map<string, AttentionRow>();
  const row = (clientId: string, clientName: string) => {
    let r = rows.get(clientId);
    if (!r) rows.set(clientId, (r = { clientId, clientName, reasons: [], note: null, act: null, badFeel: false }));
    return r;
  };
  for (const f of input.feel ?? []) {
    const low = ([['сон', f.sleep], ['мышцы', f.soreness], ['энергия', f.energy]] as const).filter(([, v]) => v <= 2);
    const note = f.note?.trim() || null;
    if (!low.length && !note) continue;
    const r = row(f.clientId, f.clientName);
    if (low.length) {
      r.reasons.push({ text: low.map(([label, v]) => `${label} ${v}/5`).join(' · '), tone: 'red', priority: 5 });
      r.badFeel = true;
    }
    r.note = note;
  }
  for (const b of input.birthdays ?? []) {
    row(b.clientId, b.clientName).reasons.push({ text: `день рождения сегодня · ${yearsRu(b.turns)}`, tone: 'blue', priority: 4.5, act: 'congratulate' });
  }
  for (const x of input.atRisk ?? []) {
    row(x.clientId, x.clientName).reasons.push({
      text: `${pluralRu(x.daysSinceVisit, 'день', 'дня', 'дней')} без тренировок`, tone: 'red', priority: 4, act: 'nudge',
    });
  }
  for (const p of input.expiring ?? []) {
    row(p.clientId, p.clientName).reasons.push({
      text: p.left <= 0 ? 'пакет закончился' : `пакет: осталось ${p.left} из ${p.total}`,
      tone: 'yellow', priority: p.left <= 0 ? 3 : 2, act: 'package',
    });
  }
  for (const p of input.ending ?? []) {
    row(p.clientId, p.clientName).reasons.push({
      text: p.left <= 0 ? 'программа пройдена' : `программа: осталось ${pluralRu(p.left, 'тренировка', 'тренировки', 'тренировок')}`,
      tone: 'yellow', priority: p.left <= 0 ? 3 : 2, act: 'program',
    });
  }
  const rank = (x: AttentionReason) => (x.act === 'package' ? 0 : 1);
  const top = (r: AttentionRow) => Math.max(1, ...r.reasons.map((x) => x.priority));
  const sum = (r: AttentionRow) => r.reasons.reduce((s, x) => s + x.priority, 0);
  return [...rows.values()]
    .map((r) => {
      const acts = r.reasons.filter((x) => x.act).sort((x, y) => y.priority - x.priority || rank(x) - rank(y));
      return { ...r, act: acts[0]?.act ?? null };
    })
    .sort((x, y) => top(y) - top(x) || sum(y) - sum(x) || x.clientName.localeCompare(y.clientName, 'ru'));
}
