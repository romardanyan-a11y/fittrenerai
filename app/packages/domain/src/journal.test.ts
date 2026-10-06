import { describe, expect, it } from 'vitest';
import { buildXlsx, colName, crc32, excelDate } from './xlsx.js';
import { journalFileName, journalSheets, type JournalWorkout } from './journal.js';

/** Разбор zip «без сжатия»: имя → содержимое (и проверка CRC каждого файла). */
function unzip(bytes: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  let p = 0;
  while (dv.getUint32(p, true) === 0x04034b50) {
    expect(dv.getUint16(p + 8, true)).toBe(0); // без сжатия
    const crc = dv.getUint32(p + 14, true);
    const size = dv.getUint32(p + 18, true);
    const nameLen = dv.getUint16(p + 26, true);
    const name = dec.decode(bytes.subarray(p + 30, p + 30 + nameLen));
    const data = bytes.subarray(p + 30 + nameLen, p + 30 + nameLen + size);
    expect(crc32(data)).toBe(crc);
    out.set(name, dec.decode(data));
    p += 30 + nameLen + size;
  }
  return out;
}

const W = (date: string, title: string, extra: Partial<JournalWorkout> = {}): JournalWorkout => ({
  date: new Date(`${date}T00:00:00`),
  title,
  exercises: [
    { name: 'Жим лёжа', sets: [{ weightKg: 40, reps: 10, warmup: true }, { weightKg: 60, reps: 8 }, { weightKg: 62.5, reps: 6 }] },
    { name: 'Подтягивания', sets: [{ weightKg: null, reps: 10 }, { weightKg: null, reps: 0 }] },
  ],
  ...extra,
});

describe('xlsx', () => {
  it('буквы столбцов и даты Excel', () => {
    expect([colName(0), colName(25), colName(26), colName(27)]).toEqual(['A', 'Z', 'AA', 'AB']);
    // 1 января 2026 — день 46023 в Excel
    expect(excelDate(new Date(2026, 0, 1))).toBe(46023);
  });

  it('книга собирается в настоящий zip с листами, стилями и строками', () => {
    const files = unzip(buildXlsx([{ name: 'Журнал', cols: [10, 20], rows: [[{ v: 'Дата', s: 'header' }, { v: 'Вес & <повторы>', s: 'header' }], [{ v: new Date(2026, 0, 1), s: 'date' }, { v: 62.5, s: 'num' }]] }]));
    expect([...files.keys()]).toEqual(expect.arrayContaining(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/styles.xml', 'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']));
    const sheet = files.get('xl/worksheets/sheet1.xml')!;
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain('<autoFilter ref="A1:B2"/>');
    expect(sheet).toContain('<v>46023</v>');
    expect(sheet).toContain('<v>62.5</v>');
    // спецсимволы экранированы, иначе Excel счёл бы файл повреждённым
    expect(files.get('xl/sharedStrings.xml')).toContain('Вес &amp; &lt;повторы&gt;');
    expect(files.get('xl/workbook.xml')).toContain('name="Журнал"');
  });
});

describe('журнал таблицей', () => {
  const sheets = journalSheets([
    W('2026-10-01', 'Грудь и спина', { programWeek: 1, programDay: 1, note: 'легко' }),
    W('2026-10-04', 'Ноги', { programWeek: 1, programDay: 2 }),
  ]);
  const [log, sum, best] = sheets;

  it('свежая тренировка сверху, строка на подход, пустые подходы выброшены', () => {
    expect(log!.rows[0]!.map((c) => c.v)).toEqual(['Дата', 'Тренировка', 'Неделя · день', 'Упражнение', 'Подход', 'Вес, кг', 'Повторы', 'Заметка']);
    // две тренировки × (3 подхода жима + 1 подтягивание; подход с нулём выброшен)
    expect(log!.rows).toHaveLength(1 + 2 * 4);
    expect(log!.rows[1]![1]!.v).toBe('Ноги');
    expect(log!.rows[1]![2]!.v).toBe('1 · B');
  });

  it('разминка подписана, рабочие подходы считаются с единицы', () => {
    const sets = log!.rows.slice(1, 4).map((r) => r[4]!.v);
    expect(sets).toEqual(['разминка', 1, 2]);
  });

  it('первая строка тренировки жирная, повторы бледные, тренировки чередуются подложкой', () => {
    expect(log!.rows[1]![0]!.s).toBe('boldDate');
    expect(log!.rows[2]![0]!.s).toBe('mutedDate');
    expect(log!.shaded!.slice(1)).toEqual([false, false, false, false, true, true, true, true]);
  });

  it('заметка тренировки — в её первой строке', () => {
    const first = log!.rows.find((r) => r[1]!.v === 'Грудь и спина')!;
    expect(first.at(-1)!.v).toBe('легко');
  });

  it('итоги по тренировке: подходы без разминки и тоннаж', () => {
    // 60×8 + 62.5×6 = 855; подтягивания без веса
    expect(sum!.rows[1]!.map((c) => (c.v instanceof Date ? 'date' : c.v))).toEqual(['date', 'Ноги', '1 · B', 2, 3, 855, null, null]);
  });

  it('лучшее: подход с наибольшим расчётным максимумом, без веса — по повторам', () => {
    const bench = best!.rows.find((r) => r[0]!.v === 'Жим лёжа')!;
    // 60 × (1 + 8/30) = 76 сильнее, чем 62,5 × (1 + 6/30) = 75
    expect(bench[1]!.v).toBe('60 кг × 8');
    expect(bench[2]!.v).toBe(76);
    expect(best!.rows.find((r) => r[0]!.v === 'Подтягивания')![1]!.v).toBe('× 10');
  });

  it('файл называется по человеку и дню', () => {
    expect(journalFileName('Анна / Соколова', new Date(2026, 9, 6))).toBe('Журнал — Анна Соколова — 06.10.2026.xlsx');
  });

  it('из журнала собирается книга', () => {
    const files = unzip(buildXlsx(sheets));
    expect(files.get('xl/workbook.xml')).toContain('name="Лучшее"');
    expect(files.get('xl/sharedStrings.xml')).toContain('Жим лёжа');
  });
});
