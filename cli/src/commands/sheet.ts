// `noacg sheet` - the spreadsheet a graphic with many values is filled from.
//
//   noacg sheet <dir|zip> --out <file.xlsx|file.csv>     the sheet, with the graphic's present values
//   noacg sheet <dir|zip> --check <link|file>            what every field takes from a filled-in one
//
// A .noacgpack.json goes in too: --check reads the sheet for every graphic of it, or the one --graphic
// names, and --out makes the sheet of that one.
//
// Both by the deployment's own code (src/control/dataSheet.ts), so the check says what a production
// will do with the sheet. Both end with the lines that connect it in a rundown (docs/AGENT_SAVE.md).

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { BridgeClient, type CheckedSheet, type DataSheet, type SheetFollows, type SpxTemplate } from '../bridgeClient.js';
import { EXIT_FINDINGS, EXIT_OK, flagString, refuseBareFlags, refuseStrayArgs, table, UsageError, type Out, type ParsedArgs } from '../output.js';
import { GRAPHIC_NEEDS_PACK, isPackFile, packTemplates, readPackageInput } from '../workspace.js';

const EXAMPLE = 'noacg sheet "./My graphic" --out values.xlsx';
const LINK = 'https://docs.google.com/spreadsheets/d/.../edit#gid=0';

const csv = (rows: string[][]): string => rows.map((r) => r.map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\r\n') + '\r\n';

/** The `sheets` and `bindings` of a rundown that connect these graphics' fields to the tab: one sheet
 *  for each way it is read, since a list and keyed values are read differently. */
export function connection(graphics: readonly { name: string; shape: string; follows: readonly SheetFollows[] }[], link = LINK) {
  const shapes = [...new Set(graphics.map((g) => g.shape))];
  const named = (shape: string) => (shapes.indexOf(shape) === 0 ? 'values' : shape);
  return {
    sheets: shapes.map((shape) => ({ name: named(shape), link, shape })),
    bindings: Object.fromEntries(graphics.map((g) => [g.name, Object.fromEntries(g.follows.map((f) => [f.field, `sheet.${named(g.shape)}.${f.leaf}`]))])),
  };
}

export function describeSheet(sheet: DataSheet, file: string): string {
  return [
    `Wrote ${file}: ${sheet.follows.length} values${sheet.rows[0]?.[0] === 'NoaCG table' ? ', as a table' : ''}.`,
    ...(sheet.left.length ? [`Not in the sheet, set in the cue: ${sheet.left.join(', ')}.`] : []),
    'Fill it in and keep the names of its rows and columns. Then: noacg sheet <graphic> --check <file or Google Sheets link>',
  ].join('\n');
}

type Checked = Extract<CheckedSheet, { ok: true }>;

const arrives = (read: Checked): boolean => read.fields.length > 0 && !read.missing.length && !read.problems.length && read.fields.every((f) => !f.problem);

export function describeCheck(sheet: Checked): string {
  const { workbook } = sheet;
  return [
    ...(workbook && workbook.sheets.length > 1 ? [`Read from the sheet "${workbook.sheet}". Choose that one in NoaCG. The file also has ${workbook.sheets.filter((s) => s !== workbook.sheet).join(', ')} (--tab <name> reads another).`, ''] : []),
    table([['field', 'title', 'takes'], ...sheet.fields.map((f) => [f.field, f.label, f.problem ? `NOTHING: ${f.problem}` : f.value || '(empty)'])]),
    ...(sheet.missing.length ? ['', `Not found in the sheet: ${sheet.missing.join(', ')}.`] : []),
    ...sheet.problems.map((p) => `Sheet: ${p}.`),
  ].join('\n');
}

async function templatesOf(input: string, only: string | undefined, bridge: BridgeClient): Promise<SpxTemplate[]> {
  if (isPackFile(input)) return packTemplates(input, only, bridge);
  const { bytes, fileName } = await readPackageInput(input);
  const pkg = await bridge.readPackage(bytes, fileName);
  if (!pkg.imported) throw new UsageError(`${input} is not a NoaCG graphic, so no sheet can be made for it.`);
  return [pkg.imported.template];
}

export async function runSheet(args: ParsedArgs, out: Out): Promise<number> {
  const input = args._[1];
  const to = flagString(args, 'out');
  const check = flagString(args, 'check');
  const only = flagString(args, 'graphic');
  const tab = flagString(args, 'tab');
  refuseBareFlags(args, ['out', 'check', 'graphic', 'tab']);
  refuseStrayArgs(args, 1, EXAMPLE);
  if (!input || Boolean(to) === Boolean(check)) throw new UsageError(`sheet needs a package, and --out <file.xlsx|file.csv> to make its sheet or --check <file or Google Sheets link> to read one: ${EXAMPLE}`);
  const ext = to && path.extname(to).toLowerCase();
  if (to && ext !== '.xlsx' && ext !== '.csv') throw new UsageError('--out writes an .xlsx or a .csv file.');
  if (only && !isPackFile(input)) throw new UsageError(GRAPHIC_NEEDS_PACK);
  const link = check && /^https?:/i.test(check) ? check : null;
  if (tab && (!check || link || !/\.xlsx$/i.test(check))) throw new UsageError('--tab names a sheet of an .xlsx given with --check. For a Google Sheet, open the tab and copy its address.');
  // Somebody may have filled it in.
  if (to && (await fs.stat(to).catch(() => null))) throw new UsageError(`${to} is already there. Give another name, or remove it first.`);
  const file = check && !link ? { bytes: await fs.readFile(check).catch(() => { throw new UsageError(`cannot read ${check}.`); }), fileName: path.basename(check), tab } : null;
  const bridge = await BridgeClient.connect();
  try {
    const templates = await templatesOf(input, only, bridge);
    const say = (value: ReturnType<typeof connection>) => out.say(`\nIn a rundown for a new production (noacg save --rundown):\n${JSON.stringify(value, null, 2)}`);
    if (to) {
      if (templates.length > 1) throw new UsageError(`--out makes the sheet of one graphic. Add --graphic with one of ${templates.map((t) => `"${t.name}"`).join(', ')}.`);
      const [template] = templates;
      const sheet = await bridge.dataSheet(template);
      await fs.writeFile(to, ext === '.csv' ? csv(sheet.rows) : Buffer.from(sheet.xlsxBase64, 'base64'), { flag: 'wx' });
      const connect = connection([{ name: template.name, ...sheet }]);
      out.result({ ok: true, file: to, shape: sheet.shape, follows: sheet.follows, left: sheet.left, ...connect });
      out.say(describeSheet(sheet, to));
      say(connect);
      return EXIT_OK;
    }
    const reads: { name: string; read: Checked }[] = [];
    for (const template of templates) {
      const read = await bridge.checkSheet(template, link ? { link } : file!);
      // Not a sheet at all, so it is not one for any of them.
      if (!read.ok) {
        out.result(read);
        out.say(`Not read: ${read.error}`);
        return EXIT_FINDINGS;
      }
      if (tab && read.workbook?.sheet !== tab) throw new Error('This NoaCG cannot read a named sheet of a workbook yet. Point NOACG_URL at a newer deployment, or leave out --tab.');
      reads.push({ name: template.name, read });
    }
    // Two sheets of a workbook can suit one graphic alike: it then goes with the rest of its set.
    const given = new Map<string, number>();
    for (const { read } of reads) if (read.workbook) given.set(read.workbook.sheet, (given.get(read.workbook.sheet) ?? 0) + read.fields.length);
    const [most] = [...given].sort((a, b) => b[1] - a[1]).map(([sheet]) => sheet);
    for (const [i, { read }] of reads.entries()) {
      if (given.size < 2 || !file || read.workbook?.sheet === most) continue;
      const same = await bridge.checkSheet(templates[i], { ...file, tab: most });
      if (same.ok && same.fields.length >= read.fields.length) reads[i].read = same;
    }
    const good = reads.every(({ read }) => arrives(read));
    const connect = connection(reads.map(({ name, read }) => ({ name, shape: read.shape, follows: read.fields })), link ?? undefined);
    out.result(isPackFile(input) ? { ok: good, graphics: reads.map(({ name, read }) => ({ name, ...read, ok: arrives(read) })), ...connect } : { ...reads[0].read, ok: good, ...connect });
    for (const { name, read } of reads) out.say(`${isPackFile(input) ? `${name}\n` : ''}${describeCheck(read)}\n`);
    const count = reads.reduce((sum, { read }) => sum + read.fields.length, 0);
    const failed = reads.filter(({ read }) => !arrives(read)).map(({ name }) => name);
    out.say(good ? `Every value arrives: ${count} of ${count}.` : `Not every value arrives${reads.length > 1 ? ` in ${failed.join(', ')}` : ''}. A field that takes nothing keeps what it has.`);
    if (link && !/[#&?]gid=\d/.test(link) && count === 0) out.say('The link names no tab, so this is the first one. Open the tab with the values in the Sheet and copy its address.');
    if (link) say(connect);
    else out.say('A file on this computer is connected by the user: open the production, choose Connect data on the cue, then the file. The names match by themselves.');
    return good ? EXIT_OK : EXIT_FINDINGS;
  } finally {
    await bridge.close();
  }
}
