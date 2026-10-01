import { unzipSync, strFromU8 } from 'fflate';

/**
 * Excel (.xlsx) → текст с табами — ровно как если бы ячейки скопировали и вставили.
 * Дальше он идёт тем же путём, что вставленная таблица (domain/import.ts): ровная
 * таблица разбирается без ИИ, остальное — моделью на сервере.
 *
 * xlsx — это zip с XML: общие строки (sharedStrings.xml) и листы (worksheets/sheetN.xml).
 * Несколько листов («Неделя 1», «Неделя 2») — с названием листа перед таблицей.
 * Даты Excel хранит числами (дни с 1899-12-30) — в колонке «Дата» превращаем в ГГГГ-ММ-ДД.
 */
export async function xlsxToText(file: Blob): Promise<string> {
  const zip = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (f) => f.name === 'xl/sharedStrings.xml' || f.name === 'xl/workbook.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(f.name),
  });
  const parser = new DOMParser();
  const xml = (name: string) => (zip[name] ? parser.parseFromString(strFromU8(zip[name]!), 'application/xml') : null);
  const tags = (node: Document | Element, tag: string) => Array.from(node.getElementsByTagName(tag));

  const shared = tags(xml('xl/sharedStrings.xml') ?? emptyDoc(parser), 'si').map((si) => tags(si, 't').map((t) => t.textContent ?? '').join(''));
  const sheetNames = tags(xml('xl/workbook.xml') ?? emptyDoc(parser), 'sheet').map((s) => s.getAttribute('name') ?? '');
  const sheets = Object.keys(zip).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => sheetNo(a) - sheetNo(b));

  const out: string[] = [];
  sheets.forEach((name, i) => {
    const rows: string[][] = [];
    for (const r of tags(xml(name)!, 'row')) {
      const cells: string[] = [];
      for (const c of tags(r, 'c')) {
        const t = c.getAttribute('t');
        const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
        const val = t === 's' ? shared[Number(v)] ?? ''
          : t === 'inlineStr' ? tags(c, 't').map((x) => x.textContent ?? '').join('')
          : t === 'b' ? (v === '1' ? 'да' : 'нет')
          : v;
        cells[colIndex(c.getAttribute('r') ?? '', cells.length)] = val.replace(/[\t\n\r]+/g, ' ').trim();
      }
      rows.push(Array.from({ length: cells.length }, (_, k) => cells[k] ?? ''));
    }
    // даты числами → ГГГГ-ММ-ДД в колонке «Дата» / «Date»
    const head = rows[0] ?? [];
    const dateCols = head.map((h, k) => (/^(дата|date|start_time)$/i.test(h.trim()) ? k : -1)).filter((k) => k >= 0);
    for (const row of rows.slice(1)) for (const k of dateCols) {
      const serial = Number(row[k]);
      if (Number.isFinite(serial) && serial > 20000 && serial < 80000) row[k] = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10);
    }
    const text = rows.map((r) => r.join('\t')).join('\n').trim();
    if (text) out.push(sheets.length > 1 ? `${sheetNames[i] || `Лист ${i + 1}`}:\n${text}` : text);
  });
  return out.join('\n\n');
}

function emptyDoc(parser: DOMParser): Document {
  return parser.parseFromString('<x/>', 'application/xml');
}
function sheetNo(name: string): number {
  return Number(name.match(/sheet(\d+)\.xml$/)?.[1] ?? 0);
}
/** «C5» → 2: буквы колонки в номер; без адреса — следующая по порядку. */
function colIndex(ref: string, next: number): number {
  const letters = ref.match(/^[A-Z]+/)?.[0];
  if (!letters) return next;
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Файл → текст для переноса: .xlsx — через xlsxToText, остальное (CSV, TSV, TXT) — как есть. */
export async function fileToImportText(file: File): Promise<string> {
  if (/\.xlsx$/i.test(file.name) || file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') return xlsxToText(file);
  if (/\.xls$/i.test(file.name)) throw new Error('XLS_OLD');
  const buf = await file.arrayBuffer();
  // выгрузки бывают в UTF-8 и в Windows-1251 (старый Excel): если UTF-8 даёт «кракозябры» — пробуем 1251
  const utf8 = new TextDecoder('utf-8').decode(buf);
  if (!utf8.includes('�')) return utf8.replace(/^﻿/, '');
  try {
    return new TextDecoder('windows-1251').decode(buf);
  } catch {
    return utf8;
  }
}
