// An Excel file with several sheets, for the tests.
import JSZip from 'jszip';

const text = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** @param {Record<string, string[][]|{ hidden: boolean, rows: string[][] }>} sheets by name, in their order */
export function workbook(sheets) {
  const all = Object.entries(sheets).map(([name, one]) => ({ name, ...(Array.isArray(one) ? { rows: one } : one) }));
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook xmlns:r="r"><sheets>${all.map(({ name, hidden }, i) => `<sheet name="${text(name)}" sheetId="${i + 1}"${hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships>${all.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`);
  all.forEach(({ rows }, i) => {
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, `<worksheet><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((cell) => `<c t="inlineStr"><is><t>${text(cell)}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`);
  });
  return zip.generateAsync({ type: 'nodebuffer' });
}
