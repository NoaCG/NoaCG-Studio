// A WORKBOOK OF SEVERAL TABS AS AN .xlsx FILE, for the show's cues in a spreadsheet (./cueBook.ts,
// docs/work-specs/type-on-graphic/spec.md, "Cues in a spreadsheet"). One sheet alone is ./xlsxFile.ts;
// the reading half is `parseWorkbook` in ./fileSource.ts.
//
// Every cell is formatted as Text, number fields too, and nothing here is a formula.

import { columnName, HEAD, NS, TYPE, xml } from './xlsxFile';

/** `menu`: what a cell's list offers. `wrap`: line breaks show. `grey`: NoaCG's own, not to be typed in. */
export interface BookColumn {
  heading: string;
  width: number;
  menu?: readonly string[];
  wrap?: boolean;
  grey?: boolean;
}

export type BookSheet =
  /** An Excel table: its heading row, then `rows`. `off` holds the cells that are not read, as "row:column". */
  | { kind: 'table'; name: string; columns: readonly BookColumn[]; rows: readonly (readonly string[])[]; off: ReadonlySet<string> }
  /** Cells as they are, the first row as names. It can have a name twice, or none, which an Excel table cannot. */
  | { kind: 'grid'; name: string; rows: readonly (readonly string[])[] }
  /** Text down one column, the first line as its title. */
  | { kind: 'text'; name: string; lines: readonly string[] }
  /** What only NoaCG reads. */
  | { kind: 'hidden'; name: string; rows: readonly (readonly string[])[] };

/** The styles below, by their place in `cellXfs`. */
const STYLE = { text: 1, wrap: 2, head: 3, number: 4, off: 5, title: 6, line: 7 };
const STYLES =
  `${HEAD}<styleSheet xmlns="${NS}/spreadsheetml/2006/main">` +
  '<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><sz val="9"/><color rgb="FF9AA0A6"/><name val="Calibri"/></font><font><b/><sz val="16"/><name val="Calibri"/></font></fonts>' +
  '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE3EEE8"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F2F4"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFDADCE0"/></bottom><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  `<cellXfs count="8">${[
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    '<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>',
    '<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>',
    '<xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>',
    // "Fill" cuts the number at the column's edge instead of letting it run into the next one.
    '<xf numFmtId="49" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="fill" vertical="top"/></xf>',
    '<xf numFmtId="49" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>',
    '<xf numFmtId="49" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>',
    '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>',
  ].join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** Text inside an XML attribute. */
const attr = (text: string) => xml(text).replace(/"/g, '&quot;').replace(/\n/g, '_x000a_');

/** A menu Excel can hold in the cell itself: short, and no comma, which would split a choice in two. */
const menuList = (menu: readonly string[] | undefined): string | null => {
  const list = menu?.join(',') ?? '';
  return menu?.length && list.length <= 255 && !menu.some((m) => /[,"\n]/.test(m) || m !== m.trim() || m === '') ? list : null;
};

export async function bookFile(sheets: readonly BookSheet[]): Promise<Uint8Array> {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  // Excel's own way of holding text, which a table's headings need.
  const shared = new Map<string, number>();
  let uses = 0;
  const cell = (row: number, col: number, text: string, style: number) => {
    const name = `${columnName(col)}${row + 1}`;
    if (text === '') return `<c r="${name}" s="${style}"/>`;
    if (!shared.has(text)) shared.set(text, shared.size);
    uses += 1;
    return `<c r="${name}" s="${style}" t="s"><v>${shared.get(text)}</v></c>`;
  };
  const line = (row: number, cells: string) => `<row r="${row + 1}">${cells}</row>`;
  const col = (at: number, width: number, style: number) => `<col min="${at + 1}" max="${at + 1}" width="${width}" style="${style}" customWidth="1"/>`;
  const overrides: string[] = [];
  let tables = 0;

  sheets.forEach((sheet, i) => {
    const part = `sheet${i + 1}.xml`;
    overrides.push(`<Override PartName="/xl/worksheets/${part}" ContentType="${TYPE}.worksheet+xml"/>`);
    const open = `${HEAD}<worksheet xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships">`;
    if (sheet.kind === 'text') {
      zip.file(`xl/worksheets/${part}`, `${open}<cols>${col(0, 90, STYLE.line)}</cols><sheetData>${sheet.lines.map((text, r) => line(r, cell(r, 0, text, r === 0 ? STYLE.title : STYLE.line))).join('')}</sheetData></worksheet>`);
      return;
    }
    if (sheet.kind === 'grid') {
      const { rows } = sheet;
      const widths = Array.from({ length: Math.max(1, ...rows.map((r) => r.length)) }, (_, at) => Math.min(60, Math.max(12, ...rows.map((r) => (r[at] ?? '').length + 2))));
      zip.file(`xl/worksheets/${part}`, `${open}<cols>${widths.map((width, at) => col(at, width, STYLE.text)).join('')}</cols><sheetData>${rows.map((cells, r) => line(r, cells.map((c, at) => cell(r, at, c, r === 0 ? STYLE.head : STYLE.text)).join(''))).join('')}</sheetData></worksheet>`);
      return;
    }
    if (sheet.kind === 'hidden') {
      const width = Math.max(1, ...sheet.rows.map((r) => r.length));
      zip.file(`xl/worksheets/${part}`, `${open}<cols>${Array.from({ length: width }, (_, at) => col(at, 20, STYLE.text)).join('')}</cols><sheetData>${sheet.rows.map((cells, r) => line(r, cells.map((c, at) => (c === '' ? '' : cell(r, at, c, STYLE.text))).join(''))).join('')}</sheetData></worksheet>`);
      return;
    }
    tables += 1;
    const { columns, rows } = sheet;
    const styleOf = (at: number) => (columns[at].grey ? STYLE.number : columns[at].wrap ? STYLE.wrap : STYLE.text);
    const range = `A1:${columnName(columns.length - 1)}${rows.length + 1}`;
    const menus = columns.flatMap((c, at) => {
      const list = menuList(c.menu);
      const letter = columnName(at);
      // It offers and never refuses: NoaCG names what it cannot use, and takes a menu's own value too.
      return list === null ? [] : [`<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="${letter}2:${letter}${rows.length + 1}"><formula1>"${xml(list)}"</formula1></dataValidation>`];
    });
    zip.file(
      `xl/worksheets/${part}`,
      `${open}<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>` +
        `<cols>${columns.map((c, at) => col(at, c.width, styleOf(at))).join('')}</cols>` +
        `<sheetData>${line(0, columns.map((c, at) => cell(0, at, c.heading, STYLE.head)).join(''))}${rows.map((cells, r) => line(r + 1, cells.map((c, at) => cell(r + 1, at, c, sheet.off.has(`${r}:${at}`) ? STYLE.off : styleOf(at))).join(''))).join('')}</sheetData>` +
        (menus.length ? `<dataValidations count="${menus.length}">${menus.join('')}</dataValidations>` : '') +
        `<ignoredErrors><ignoredError sqref="A1:${columnName(columns.length - 1)}1048576" twoDigitTextYear="1" numberStoredAsText="1"/></ignoredErrors>` +
        '<tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>',
    );
    zip.file(`xl/worksheets/_rels/${part}.rels`, `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/table" Target="../tables/table${tables}.xml"/></Relationships>`);
    zip.file(
      `xl/tables/table${tables}.xml`,
      `${HEAD}<table xmlns="${NS}/spreadsheetml/2006/main" id="${tables}" name="Cues${tables}" displayName="Cues${tables}" ref="${range}" totalsRowShown="0"><autoFilter ref="${range}"/><tableColumns count="${columns.length}">${columns.map((c, at) => `<tableColumn id="${at + 1}" name="${attr(c.heading)}"/>`).join('')}</tableColumns><tableStyleInfo showFirstColumn="0" showLastColumn="0" showRowStripes="0" showColumnStripes="0"/></table>`,
    );
    overrides.push(`<Override PartName="/xl/tables/table${tables}.xml" ContentType="${TYPE}.table+xml"/>`);
  });

  zip.file('xl/sharedStrings.xml', `${HEAD}<sst xmlns="${NS}/spreadsheetml/2006/main" count="${uses}" uniqueCount="${shared.size}">${[...shared.keys()].map((text) => `<si><t xml:space="preserve">${xml(text)}</t></si>`).join('')}</sst>`);
  zip.file('xl/styles.xml', STYLES);
  zip.file(
    '[Content_Types].xml',
    `${HEAD}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/>${overrides.join('')}<Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${TYPE}.sharedStrings+xml"/></Types>`,
  );
  zip.file('_rels/.rels', `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  // Opened on the first table, where the typing is; the text before it explains.
  const first = Math.max(0, sheets.findIndex((s) => s.kind === 'table'));
  zip.file(
    'xl/workbook.xml',
    `${HEAD}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><bookViews><workbookView activeTab="${first}"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${attr(s.name)}" sheetId="${i + 1}"${s.kind === 'hidden' ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${NS}/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${sheets.length + 2}" Type="${NS}/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
  );
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
