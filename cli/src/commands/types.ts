// `noacg types` - the graphic types the deployment knows, with what each brings.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { BridgeClient, type BridgeTypeSummary } from '../bridgeClient.js';
import { EXIT_OK, flagString, refuseStrayArgs, table, UsageError, type Out, type ParsedArgs } from '../output.js';
import { shootDesigns } from '../screenshot.js';

/** Keep whole list items: a partial field or design id cannot be used to scaffold anything. */
function elideItems(cell: string, width: number): string {
  if (cell.length <= width) return cell;
  const items = cell.split(' ');
  // Work backwards so the suffix's changing digit count is included in every fit decision.
  // In particular, retaining an item must leave room for both the space and the dropped count.
  for (let keep = items.length - 1; keep > 0; keep--) {
    const candidate = `${items.slice(0, keep).join(' ')} +${items.length - keep}`;
    if (candidate.length <= width) return candidate;
  }
  return `+${items.length}`;
}

/**
 * Human-only rendering. The bridge result stays intact for callers that request JSON.
 *
 * `columns` is a REAL terminal width or nothing. Without one, every cell is printed in full:
 * eliding needs a width to elide against, and inventing one truncates for a reader who is not
 * there. That matters because the skill tells an agent to run bare `noacg types` and then
 * `noacg scaffold --design <id>` (`cli/skill/noacg-graphic/SKILL.md`), and an agent's stdout is
 * always a pipe - so a guessed width would hide the design ids it was sent to read.
 */
export function typesTable(types: BridgeTypeSummary[], columns?: number): string {
  const rows = [
    ['type', 'fields', 'events', 'designs', 'neutral'],
    ...types.map((t) => [
      t.id,
      t.fields.map((f) => `${f.key}:${f.kind}${f.role === 'line' ? '' : `(${f.role})`}`).join(' '),
      t.events.map((e) => e.event).join(' ') || '-',
      t.designs.map((d) => d.id).join(' '),
      t.neutral ? 'yes' : 'no',
    ]),
  ];
  if (columns === undefined || !Number.isFinite(columns) || columns <= 0) return table(rows);
  const natural = rows[0].map((_, i) => Math.max(...rows.map((row) => row[i].length)));
  const widths = [...natural];
  // 30 columns is the narrowest the stacked layout below keeps within; below it, render as at 30.
  const terminalWidth = Math.max(30, Math.min(200, Math.floor(columns)));
  let remaining = terminalWidth - natural[0] - natural[4] - 8;
  // Ids are never cut (a cut id cannot be pasted into --type), so once the id leaves the three
  // list columns less than their headers ("fields", "events", "designs": 19), no row of columns
  // fits. Stack each type instead, every line within the terminal.
  if (remaining < rows[0].slice(1, 4).reduce((sum, h) => sum + h.length, 0)) return typesStacked(rows, terminalWidth);
  let pending = [1, 2, 3];

  // Twelve characters keep short fields and common event names useful. At the narrow clamp,
  // a long type id can leave less room: lower the floor together, but preserve the headers.
  // Fixed ids are never cut, even if an unusually long future id makes the budget impossible.
  const floor = Math.min(12, Math.floor(remaining / pending.length));
  const minimum = natural.map((n, i) => Math.min(n, Math.max(rows[0][i].length, floor)));
  while (pending.length > 0) {
    const total = pending.reduce((sum, i) => sum + natural[i], 0);
    const shares = pending.map((i) => ({ i, share: remaining * natural[i] / total }));
    const bounded = shares.filter(({ i, share }) => share < minimum[i] || share >= natural[i]);
    if (bounded.length > 0) {
      // A small column takes only what it needs; a floor protects a disproportionately small
      // share. Recompute the other shares from the pool instead of stranding that spare width.
      for (const { i, share } of bounded) {
        widths[i] = share < minimum[i] ? minimum[i] : natural[i];
        remaining -= widths[i];
      }
      pending = pending.filter((i) => !bounded.some((column) => column.i === i));
      continue;
    }
    for (const { i, share } of shares) widths[i] = Math.floor(share);
    const spare = remaining - pending.reduce((sum, i) => sum + widths[i], 0);
    // Largest remainders spend every integer column, with source order breaking ties.
    shares.sort((a, b) => (b.share - Math.floor(b.share)) - (a.share - Math.floor(a.share)));
    for (const { i } of shares.slice(0, spare)) widths[i]++;
    break;
  }

  // table() measures its input. Pad to the allocated widths here so whole-item elision does
  // not silently shrink a column and discard space already reserved for readable alignment.
  return table(rows.map((row, r) => row.map((cell, i) => {
    const text = r > 0 && i > 0 && i < 4 ? elideItems(cell, widths[i]) : cell;
    return i < 4 ? text.padEnd(widths[i]) : text;
  })));
}

/** One block per type for a terminal too narrow for the columns: the id and whether it has a
 *  neutral scaffold, then each list on its own indented line, elided to whole items. */
function typesStacked(rows: string[][], width: number): string {
  const [head, ...body] = rows;
  return body.map((row) => {
    const neutral = `${head[4]} ${row[4]}`;
    return [
      ...(`${row[0]}  ${neutral}`.length <= width ? [`${row[0]}  ${neutral}`] : [row[0], `  ${neutral}`]),
      ...[1, 2, 3].map((i) => {
        const prefix = `  ${head[i]} `;
        return prefix + elideItems(row[i], Math.max(0, width - prefix.length));
      }),
    ].join('\n');
  }).join('\n');
}

/**
 * One type in full, for `noacg types <id>` (#3201): everything the table elides, one item per
 * line, and the scaffold command that starts from it. The full listing is over 30 KB, more than
 * an agent's output window holds in one read.
 */
export function typeDetail(t: BridgeTypeSummary): string {
  const lines = [`${t.id} - ${t.name} (${t.category})`];
  if (t.description) lines.push(t.description);
  lines.push('', `fields (${t.fields.length}):`);
  for (const f of t.fields) {
    const options = f.options?.length ? `, options ${f.options.map((o) => o.value).join('|')}` : '';
    const value = f.value ? `, default "${f.value}"` : '';
    lines.push(`  ${f.key}  ${f.kind}${f.role === 'line' ? '' : ` (${f.role})`}  "${f.label}"${value}${options}`);
  }
  lines.push('', `events (${t.events.length}): the operator's buttons, from the type's state machine`);
  for (const e of t.events) {
    const payload = e.payload?.length ? `, carries ${e.payload.join(' ')}` : '';
    lines.push(`  ${e.event}  "${e.label}"${payload}`);
  }
  if (!t.events.length) lines.push('  none beyond Take, Update, Next and Out');
  lines.push('', `designs (${t.designs.length}):`);
  for (const d of t.designs) lines.push(`  ${d.id}  ${d.name}${d.description ? ` - ${d.description}` : ''}`);
  lines.push('', `neutral scaffold: ${t.neutral ? 'yes' : 'no, start from one of its designs'}`);
  const commands = [
    ...(t.neutral ? [`  noacg scaffold --type ${t.id} --design neutral --out <dir>`] : []),
    ...(t.designs[0] ? [`  noacg scaffold --type ${t.id} --design ${t.designs[0].id} --out <dir>`] : []),
  ];
  if (commands.length) lines.push('', 'Scaffold it:', ...commands);
  return lines.join('\n');
}

/** The type with this id; an unknown one is refused with the ids that share a word with it. */
export function findType(types: BridgeTypeSummary[], id: string): BridgeTypeSummary {
  const type = types.find((t) => t.id === id);
  if (type) return type;
  const words = id.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const near = types.filter((t) => words.some((w) => t.id.includes(w))).map((t) => t.id);
  throw new UsageError(`No type "${id}". Types like it: ${(near.length ? near : types.map((t) => t.id)).join(', ')}.`);
}

/** `--sheet <file.jpg>`: where the picture of one type's designs goes. */
function sheetPath(args: ParsedArgs, id: string | undefined): string | undefined {
  if (args.flags.sheet === undefined) return undefined;
  const file = flagString(args, 'sheet');
  if (!file || !/\.jpe?g$/i.test(file)) throw new UsageError('--sheet takes the .jpg file to write, e.g. --sheet designs.jpg.');
  if (id === undefined) throw new UsageError('--sheet shows the designs of one type: noacg types <id> --sheet designs.jpg.');
  return path.resolve(file);
}

export async function runTypes(args: ParsedArgs, out: Out): Promise<number> {
  refuseStrayArgs(args, 1);
  const id = args._[1];
  const sheet = sheetPath(args, id);
  const bridge = await BridgeClient.connect();
  try {
    const types = await bridge.types();
    if (id !== undefined) {
      const type = findType(types, id);
      if (sheet) {
        const image = await shootDesigns(bridge, type);
        await fs.mkdir(path.dirname(sheet), { recursive: true });
        await fs.writeFile(sheet, image);
      }
      out.result({ ok: true, type, ...(sheet ? { sheet } : {}) });
      if (!out.json) out.say(typeDetail(type));
      if (sheet) out.say(`\nWrote ${sheet}: the ${type.designs.length} designs side by side, each with its id.`);
      return EXIT_OK;
    }
    out.result({ ok: true, types });
    if (out.json) return EXIT_OK;
    out.say(`${types.length} graphic types. A type brings its FIELDS, its state machine's operator EVENTS (buttons) and its runtime;`);
    out.say('scaffold one with `noacg scaffold --type <id> [--design <id>|neutral]`, or author from scratch against the contract (`noacg docs contract`).');
    out.say('');
    // A pipe has no width, so it gets the full table - see typesTable's note.
    out.say(typesTable(types, process.stdout.columns));
    out.say('`noacg types <id>` shows one type in full, and --sheet designs.jpg its designs as a picture; --json carries every field, event and design.');
    return EXIT_OK;
  } finally {
    await bridge.close();
  }
}
