/**
 * Маленький писатель файлов Excel (.xlsx) без библиотек — для «Журнала таблицей» (по «Роме»
 * владельца, 06.10.2026: «можно сохранить журнал в виде таблицы красивой»).
 *
 * CSV открывается голым текстом без ширины столбцов и выделения; .xlsx — с жирной шапкой,
 * закреплённой первой строкой, фильтрами, датами датами и чередованием тренировок. Файл —
 * zip из нескольких XML; сжатие не нужно (журнал — сотни килобайт), поэтому архив «без
 * сжатия» и CRC32 считаются здесь же, и модуль работает и на сервере, и в браузере.
 */

/** Оформление ячейки: шапка, текст, число, дата; bold — первая строка группы, muted — повтор. */
export type XlsxStyle = 'header' | 'text' | 'num' | 'date' | 'bold' | 'boldDate' | 'muted' | 'mutedDate';

export interface XlsxCell {
  /** строка, число или дата (дата пишется днём, без времени) */
  v: string | number | Date | null | undefined;
  s?: XlsxStyle;
}

export interface XlsxSheet {
  name: string;
  /** ширина столбцов в символах */
  cols: number[];
  /** первая строка — шапка: закрепляется, на ней фильтры */
  rows: XlsxCell[][];
  /** строки с этим флагом — с подложкой (чередование тренировок) */
  shaded?: boolean[];
}

/* ------------------------------- стили ------------------------------- */

// порядок важен: индекс в cellXfs = номер стиля ячейки (s="…")
const XF: Array<{ font: number; fill: number; fmt: number; align?: string }> = [
  { font: 0, fill: 0, fmt: 0 }, // 0 — по умолчанию
  { font: 2, fill: 2, fmt: 0, align: '<alignment vertical="center" wrapText="1"/>' }, // 1 — шапка
];
const BASE: Record<Exclude<XlsxStyle, 'header'>, { font: number; fmt: number }> = {
  text: { font: 0, fmt: 0 },
  num: { font: 0, fmt: 0 },
  date: { font: 0, fmt: 164 },
  bold: { font: 1, fmt: 0 },
  boldDate: { font: 1, fmt: 164 },
  muted: { font: 3, fmt: 0 },
  mutedDate: { font: 3, fmt: 164 },
};
const STYLE_INDEX = new Map<string, number>();
for (const [key, b] of Object.entries(BASE)) {
  for (const shade of [false, true]) {
    STYLE_INDEX.set(`${key}:${shade}`, XF.length);
    XF.push({ font: b.font, fill: shade ? 3 : 0, fmt: b.fmt, align: '<alignment vertical="top" wrapText="1"/>' });
  }
}

function styleOf(s: XlsxStyle | undefined, shaded: boolean): number {
  if (s === 'header') return 1;
  return STYLE_INDEX.get(`${s ?? 'text'}:${shaded}`) ?? 0;
}

// Цвета — блины Setly: шапка красным 25 (тренировка), белый жирный текст; подложка — меловая лунка
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="dd.mm.yyyy"/></numFmts>
<fonts count="4">
<font><sz val="11"/><color rgb="FF171819"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><color rgb="FF171819"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
<font><sz val="11"/><color rgb="FF8A8C8E"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="4">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFD92827"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF3F3F1"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${XF.length}">
${XF.map((x) => `<xf numFmtId="${x.fmt}" fontId="${x.font}" fillId="${x.fill}" borderId="0" xfId="0"${x.fmt ? ' applyNumberFormat="1"' : ''}${x.font ? ' applyFont="1"' : ''}${x.fill ? ' applyFill="1"' : ''}${x.align ? ` applyAlignment="1">${x.align}</xf>` : '/>'}`).join('\n')}
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/* ------------------------------- листы ------------------------------- */

const esc = (s: string) =>
  s
    // управляющие символы XML не принимает вовсе — Excel счёл бы файл повреждённым
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A, B, …, Z, AA — буквы столбца по номеру (с нуля). */
export function colName(i: number): string {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Дата → число дней Excel (дата календарная: время и пояс отбрасываются). */
export function excelDate(d: Date): number {
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000 + 25_569;
}

/** Имя листа: до 31 знака, без []:*?/\ — иначе Excel откажется открыть файл. */
function sheetName(name: string): string {
  return name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Лист';
}

function sheetXml(sh: XlsxSheet, strings: Map<string, number>): string {
  const stringId = (s: string) => {
    let id = strings.get(s);
    if (id == null) { id = strings.size; strings.set(s, id); }
    return id;
  };
  const width = Math.max(1, sh.cols.length, ...sh.rows.map((r) => r.length));
  const rowsXml = sh.rows.map((row, ri) => {
    const shaded = !!sh.shaded?.[ri];
    const cells = row.map((cell, ci) => {
      const ref = `${colName(ci)}${ri + 1}`;
      const s = styleOf(cell.s, shaded);
      const v = cell.v;
      if (v == null || v === '') return s ? `<c r="${ref}" s="${s}"/>` : '';
      if (v instanceof Date) return `<c r="${ref}" s="${s}"><v>${excelDate(v)}</v></c>`;
      if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${ref}" s="${s}"><v>${v}</v></c>` : '';
      return `<c r="${ref}" s="${s}" t="s"><v>${stringId(v)}</v></c>`;
    }).join('');
    // подложка тянется на всю ширину таблицы, даже где ячейки пустые
    const tail = shaded ? Array.from({ length: Math.max(0, width - row.length) }, (_, k) => `<c r="${colName(row.length + k)}${ri + 1}" s="${styleOf('text', true)}"/>`).join('') : '';
    const ht = ri === 0 ? ' ht="24" customHeight="1"' : '';
    return `<row r="${ri + 1}"${ht}>${cells}${tail}</row>`;
  }).join('');
  const last = `${colName(width - 1)}${Math.max(1, sh.rows.length)}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="A1:${last}"/>
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="16"/>
<cols>${sh.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${rowsXml}</sheetData>
${sh.rows.length > 1 ? `<autoFilter ref="A1:${last}"/>` : ''}
<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
</worksheet>`;
}

/* -------------------------------- zip -------------------------------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Zip «без сжатия» (метод 0): этого хватает Excel, Google Таблицам, Numbers и просмотру на iPhone. */
export function zipStore(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  // 01.01.2026 00:00 в формате DOS — дата внутри архива никому не важна, но должна быть
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // имена в UTF-8
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, f.data.length, true);
    lv.setUint32(22, f.data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);
    chunks.push(local, f.data);

    const cd = new Uint8Array(46 + name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, f.data.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cd.set(name, 46);
    central.push(cd);
    offset += local.length + f.data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) { out.set(c, p); p += c.length; }
  return out;
}

/* ------------------------------- книга ------------------------------- */

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function buildXlsx(sheets: XlsxSheet[]): Uint8Array {
  const enc = new TextEncoder();
  const strings = new Map<string, number>();
  const names = sheets.map((s) => sheetName(s.name));
  const sheetFiles = sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(sheetXml(s, strings)) }));
  const shared = [...strings.keys()];
  const n = sheets.length;
  const files = [
    {
      name: '[Content_Types].xml',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`),
    },
    {
      name: '_rels/.rels',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
    },
    {
      name: 'xl/workbook.xml',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<bookViews><workbookView activeTab="0"/></bookViews>
<sheets>${names.map((nm, i) => `<sheet name="${esc(nm)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
<definedNames>${sheets.map((s, i) => (s.rows.length > 1
        ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(names[i]!.replace(/'/g, "''"))}'!$A$1:$${colName(Math.max(1, s.cols.length, ...s.rows.map((r) => r.length)) - 1)}$${s.rows.length}</definedName>`
        : '')).join('')}</definedNames>
</workbook>`),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rId${n + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`),
    },
    { name: 'xl/styles.xml', data: enc.encode(STYLES_XML) },
    {
      name: 'xl/sharedStrings.xml',
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${shared.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`),
    },
    ...sheetFiles,
  ];
  return zipStore(files);
}
