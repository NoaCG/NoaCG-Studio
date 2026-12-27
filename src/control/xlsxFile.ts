// ONE SHEET OF TEXT AS AN .xlsx FILE: a graphic's rows as a workbook the operator fills in, saves
// and links as a local file (issue #2184). The reading half is `parseXlsx` in fileSource.ts.
//
// Every cell, and every cell typed later in the same columns, is formatted as Text: Excel turns
// "2-1" into a date and "007" into 7 otherwise, and that is what would go on air. A number stored as
// text gets a green warning triangle in Excel, so the sheet says to leave that check out. Excel forgets
// that for a cell as soon as somebody types in it, so the cell of a field of whole numbers, such as a
// score, is a number cell: there is nothing to warn of, and such a field refuses what Excel makes a
// date. One with decimals stays text: a Finnish Excel makes "2.1" a date.
//
// Node-importable: scripts/file-source.test.mjs reads its files back.

export const NS = 'http://schemas.openxmlformats.org';
export const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
export const XLSX_MIME = `${TYPE}.sheet`;

/** Text as XML content. Control characters are not allowed in XML at all, and a bare carriage
 *  return is read back as a line break, so both go. A spreadsheet reads `_x0041_` as the letter A,
 *  so text that looks like that has its underscore written as one. */
export const xml = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/** A column's name: 0 is A, 26 is AA. */
export const columnName = (at: number): string => (at >= 26 ? columnName(Math.floor(at / 26) - 1) : '') + String.fromCharCode(65 + (at % 26));

/** Whether a number cell gives this text back exactly: not "007", "10+", or more digits than Excel keeps. */
const isWholeNumber = (text: string): boolean => /^-?\d{1,15}$/.test(text) && String(Number(text)) === text;

/** @param numbers the cells of fields of whole numbers, as "row:column" counted from 0. One that holds another text
 *  now stays a text cell. */
export async function xlsxFile(rows: string[][], numbers: ReadonlySet<string> = new Set()): Promise<Uint8Array> {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  const width = Math.max(1, ...rows.map((r) => r.length));
  const cols = Array.from({ length: width }, (_, at) => {
    const longest = Math.max(0, ...rows.map((r) => (r[at] ?? '').length));
    return `<col min="${at + 1}" max="${at + 1}" width="${Math.min(60, Math.max(12, longest + 2))}" style="1" customWidth="1"/>`;
  });
  const data = rows.map(
    (cells, r) =>
      `<row r="${r + 1}">${cells
        .map((c, at) => {
          const name = `${columnName(at)}${r + 1}`;
          if (numbers.has(`${r}:${at}`) && (c === '' || isWholeNumber(c))) return c === '' ? `<c r="${name}" s="2"/>` : `<c r="${name}" s="2"><v>${c}</v></c>`;
          return c === '' ? '' : `<c r="${name}" s="1" t="inlineStr"><is><t xml:space="preserve">${xml(c)}</t></is></c>`;
        })
        .join('')}</row>`,
  );
  zip.file(
    '[Content_Types].xml',
    `${HEAD}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/></Types>`,
  );
  zip.file(
    '_rels/.rels',
    `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  zip.file(
    'xl/workbook.xml',
    `${HEAD}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${NS}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  );
  // Number format 49 is Excel's own Text, and 0 its General. Number cells stand left, as the text does.
  zip.file(
    'xl/styles.xml',
    `${HEAD}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    `${HEAD}<worksheet xmlns="${NS}/spreadsheetml/2006/main"><cols>${cols.join('')}</cols><sheetData>${data.join('')}</sheetData><ignoredErrors><ignoredError sqref="A1:${columnName(width - 1)}1048576" twoDigitTextYear="1" numberStoredAsText="1"/></ignoredErrors></worksheet>`,
  );
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
