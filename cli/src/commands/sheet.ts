// `noacg sheet` - the spreadsheet a graphic with many values is filled from.
//
//   noacg sheet <dir|zip> --out <file.xlsx|file.csv>     the sheet, with the graphic's present values
//   noacg sheet <dir|zip> --check <link|file>            what every field takes from a filled-in one
//
// Both by the deployment's own code (src/control/dataSheet.ts), so the check says what a production
// will do with the sheet. Both end with the lines that connect it in a rundown (docs/AGENT_SAVE.md).

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { BridgeClient, type CheckedSheet, type DataSheet, type SheetFollows } from '../bridgeClient.js';
import { EXIT_FINDINGS, EXIT_OK, flagString, refuseBareFlags, refuseStrayArgs, table, UsageError, type Out, type ParsedArgs } from '../output.js';
import { readPackageInput } from '../workspace.js';

const EXAMPLE = 'noacg sheet "./My graphic" --out values.xlsx';
const LINK = 'https://docs.google.com/spreadsheets/d/.../edit#gid=0';

const csv = (rows: string[][]): string => rows.map((r) => r.map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\r\n') + '\r\n';

/** The `sheets` and `bindings` of a rundown that connect these fields to the tab. */
export function connection(graphic: string, shape: string, follows: readonly SheetFollows[], link = LINK) {
  return {
    sheets: [{ name: 'values', link, shape }],
    bindings: { [graphic]: Object.fromEntries(follows.map((f) => [f.field, `sheet.values.${f.leaf}`])) },
  };
}

export function describeSheet(sheet: DataSheet, file: string): string {
  return [
    `Wrote ${file}: ${sheet.follows.length} values${sheet.rows[0]?.[0] === 'NoaCG table' ? ', as a table' : ''}.`,
    ...(sheet.left.length ? [`Not in the sheet, set in the cue: ${sheet.left.join(', ')}.`] : []),
    'Fill it in and keep the names of its rows and columns. Then: noacg sheet <graphic> --check <file or Google Sheets link>',
  ].join('\n');
}

export function describeCheck(sheet: Extract<CheckedSheet, { ok: true }>): string {
  return [
    table([['field', 'title', 'takes'], ...sheet.fields.map((f) => [f.field, f.label, f.problem ? `NOTHING: ${f.problem}` : f.value || '(empty)'])]),
    ...(sheet.missing.length ? ['', `Not found in the sheet: ${sheet.missing.join(', ')}.`] : []),
    ...sheet.problems.map((p) => `Sheet: ${p}.`),
  ].join('\n');
}

export async function runSheet(args: ParsedArgs, out: Out): Promise<number> {
  const input = args._[1];
  const to = flagString(args, 'out');
  const check = flagString(args, 'check');
  refuseBareFlags(args, ['out', 'check']);
  refuseStrayArgs(args, 1, EXAMPLE);
  if (!input || Boolean(to) === Boolean(check)) throw new UsageError(`sheet needs a package, and --out <file.xlsx|file.csv> to make its sheet or --check <file or Google Sheets link> to read one: ${EXAMPLE}`);
  const ext = to && path.extname(to).toLowerCase();
  if (to && ext !== '.xlsx' && ext !== '.csv') throw new UsageError('--out writes an .xlsx or a .csv file.');
  // Somebody may have filled it in.
  if (to && (await fs.stat(to).catch(() => null))) throw new UsageError(`${to} is already there. Give another name, or remove it first.`);
  const { bytes, fileName } = await readPackageInput(input);
  const bridge = await BridgeClient.connect();
  try {
    const pkg = await bridge.readPackage(bytes, fileName);
    if (!pkg.imported) throw new UsageError(`${input} is not a NoaCG graphic, so no sheet can be made for it.`);
    const { template } = pkg.imported;
    const say = (value: ReturnType<typeof connection>) => out.say(`\nIn a rundown for a new production (noacg save --rundown):\n${JSON.stringify(value, null, 2)}`);
    if (to) {
      const sheet = await bridge.dataSheet(template);
      await fs.writeFile(to, ext === '.csv' ? csv(sheet.rows) : Buffer.from(sheet.xlsxBase64, 'base64'), { flag: 'wx' });
      const connect = connection(template.name, sheet.shape, sheet.follows);
      out.result({ ok: true, file: to, shape: sheet.shape, follows: sheet.follows, left: sheet.left, ...connect });
      out.say(describeSheet(sheet, to));
      say(connect);
      return EXIT_OK;
    }
    const link = /^https?:/i.test(check!) ? check! : null;
    const from = link ? { link } : { bytes: await fs.readFile(check!).catch(() => { throw new UsageError(`cannot read ${check}.`); }), fileName: path.basename(check!) };
    const read = await bridge.checkSheet(template, from);
    if (!read.ok) {
      out.result(read);
      out.say(`Not read: ${read.error}`);
      return EXIT_FINDINGS;
    }
    const good = read.fields.length > 0 && !read.missing.length && !read.problems.length && read.fields.every((f) => !f.problem);
    const connect = connection(template.name, read.shape, read.fields, link ?? undefined);
    out.result({ ...read, ok: good, ...connect });
    out.say(describeCheck(read));
    out.say('');
    out.say(good ? `Every value arrives: ${read.fields.length} of ${read.fields.length}.` : 'Not every value arrives. A field that takes nothing keeps what it has.');
    if (link) say(connect);
    else out.say('A file on this computer is connected by the user: open the production, choose Connect data on the cue, then the file. The names match by themselves.');
    return good ? EXIT_OK : EXIT_FINDINGS;
  } finally {
    await bridge.close();
  }
}
