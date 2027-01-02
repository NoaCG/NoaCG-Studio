// `noacg scaffold` - a complete, valid graphic package to start from: a type's catalog chassis, a
// type's NEUTRAL scaffold (its fields, machine, controls and runtime on a plain spine), or a
// typeless graphic with exactly the fields you declare. One option among three, never the rule -
// an agent may author from scratch against the contract instead.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BridgeClient, type NeutralFieldSpec, type ScaffoldRequest, type ScaffoldStyle, type SvgMapping } from '../bridgeClient.js';
import { EXIT_OK, flagBool, flagList, flagNumber, flagString, refuseStrayArgs, UsageError, type Out, type ParsedArgs } from '../output.js';
import { isEmptyDir, unzipTo } from '../workspace.js';

// `hidden` is a value the runtime reads and nobody draws (a word source, a reported field): the
// contract teaches it (references/contract.md §5b), so the scaffold declares it too.
const KINDS = new Set(['text', 'lines', 'number', 'color', 'select', 'toggle', 'image', 'hidden']);

/** One item: `Label`, `:kind`, `=value`, the last two optional. */
const FIELD_ITEM = /^([^:=]+)(?::([a-z]+))?(?:=(.*))?$/;

/** The items of a field list: split at each comma that is not written `\,`, so a value can hold
 *  one ("Role:text=Economist\, Northfield University"). */
function fieldItems(spec: string): string[] {
  return spec
    .split(/(?<!\\),/)
    .map((s) => s.replace(/\\,/g, ',').trim())
    .filter(Boolean);
}

/** A kindless item straight after one with a value is a new text field by the grammar, and also
 *  what a comma inside that value turns into: "Role:text=Economist, Northfield University" made a
 *  field titled "Northfield University" and printed success (issue #769, the lower-third trial).
 *  Say so, with the fix, so the split is never silent. */
export function fieldListNotes(spec: string): string[] {
  const items = fieldItems(spec);
  const notes: string[] = [];
  for (let i = 1; i < items.length; i++) {
    const prev = FIELD_ITEM.exec(items[i - 1]);
    const item = FIELD_ITEM.exec(items[i]);
    if (prev?.[3] === undefined || !item || item[2] !== undefined || item[3] !== undefined) continue;
    notes.push(
      `"${items[i]}" is a new text field. If it belongs to ${prev[1].trim()}'s value ("${prev[3]}, ${items[i]}"), write the comma as \\, in --fields.`,
    );
  }
  return notes;
}

/** `"Artist:text=Anna,Progress:number=42,Mood:select=calm|loud"` -> field specs. */
export function parseFieldList(spec: string): NeutralFieldSpec[] {
  return fieldItems(spec)
    .map((item) => {
      const m = FIELD_ITEM.exec(item);
      if (!m) throw new UsageError(`--fields: cannot read "${item}" (expected Label:kind[=value]).`);
      const label = m[1].trim();
      const kind = (m[2] ?? 'text').trim();
      if (!KINDS.has(kind)) throw new UsageError(`--fields: "${label}" has kind "${kind}"; kinds are ${[...KINDS].join(', ')}.`);
      const raw = m[3];
      if (kind === 'select') {
        // A LEADING empty option is a pick nobody has made yet (`Pick:select=|A|B`), a real state
        // on a votes board; empties anywhere else are typos and dropped.
        const parts = (raw ?? '').split('|').map((o) => o.trim());
        const options = [...(parts.length > 1 && parts[0] === '' ? [''] : []), ...parts.filter(Boolean)];
        if (!options.filter(Boolean).length) throw new UsageError(`--fields: select "${label}" needs options, e.g. ${label}:select=a|b|c.`);
        return { label, kind, value: options[0], options: options.map((o) => ({ label: o || '(none)', value: o })) };
      }
      return { label, kind, ...(raw !== undefined ? { value: raw } : {}) };
    });
}

/** The artwork file's text; a file that cannot be read is a usage error, not a crash. */
function readSvg(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    throw new UsageError(`--svg: cannot read ${file}.`);
  }
}

function styleFrom(args: ParsedArgs): ScaffoldStyle | undefined {
  const style: ScaffoldStyle = {};
  const palette = flagString(args, 'palette');
  const font = flagString(args, 'font');
  const zone = flagString(args, 'zone');
  const size = flagNumber(args, 'size-scale');
  const type = flagNumber(args, 'type-scale');
  const fps = flagNumber(args, 'fps');
  const res = flagString(args, 'resolution');
  if (palette) style.palette = palette;
  if (font) style.fontId = font;
  if (zone) style.zone = zone;
  if (size) style.sizeScale = size;
  if (type) style.typeScale = type;
  if (fps) style.fps = fps;
  if (res) {
    const m = /^(\d+)x(\d+)$/i.exec(res);
    if (!m) throw new UsageError(`--resolution expects WIDTHxHEIGHT, as 1080x1920, got "${res}".`);
    style.resolution = { width: Number(m[1]), height: Number(m[2]) };
  }
  return Object.keys(style).length ? style : undefined;
}

/** One line per mapping box: what it is bound to, the name that would fill it, or why it was filled. */
export function mappingLines(mapping: SvgMapping): string[] {
  return mapping.boxes.map((b) => {
    const role = b.role.charAt(0).toUpperCase() + b.role.slice(1);
    const box = b.row ? `${role} ${b.row}` : role;
    if (b.layer && b.filledBecause) return `${box} <- "${b.layer}" (filled: ${b.filledBecause})`;
    if (b.layer) return `${box} <- "${b.layer}"`;
    return b.nameIt ? `${box}: empty - name a layer "${b.nameIt}"` : `${box}: empty`;
  });
}

/** The Mapping of imported artwork, headline first; nothing when there is none to show. */
export function describeMapping(mapping: SvgMapping | undefined): string[] {
  if (!mapping?.boxes.length) return [];
  return [`Mapping (${mapping.behaviour ?? `${mapping.proposed?.behaviour}, not yet complete`}):`, ...mappingLines(mapping).map((line) => `  ${line}`)];
}

/** A deployment older than --as ignores it, and would hand back its own guess as if told. */
export function refuseIgnoredAs(req: ScaffoldRequest, mapping: SvgMapping | undefined): void {
  if ('as' in req && req.as && mapping?.from !== 'told') {
    throw new UsageError('This NoaCG does not know --as yet. Leave it out, or name the layers as https://noacg.studio/docs#svg-layers says.');
  }
}

export function scaffoldRequestFrom(args: ParsedArgs): ScaffoldRequest {
  // `scaffold` takes nothing outside its flags, so a leftover word is always an unquoted value -
  // see refuseStrayArgs for what it used to cost.
  refuseStrayArgs(args, 0, '--name "Football scoreboard"');
  const name = flagString(args, 'name');
  const style = styleFrom(args);
  const fields = flagString(args, 'fields');
  const type = flagString(args, 'type');
  const svg = flagString(args, 'svg');
  if ([fields, type, svg].filter(Boolean).length > 1) {
    throw new UsageError('Use one of --type (a registered graphic type), --fields (a typeless graphic) or --svg (your own artwork).');
  }
  const fill = flagBool(args, 'fill', false);
  const as = flagString(args, 'as');
  if (svg) {
    if (flagString(args, 'design') || flagList(args, 'set').length) {
      throw new UsageError('--svg takes your artwork as it is: --design and --set belong to --type.');
    }
    return {
      svg: readSvg(svg),
      fileName: path.basename(svg),
      ...(fill ? { fill } : {}),
      ...(as ? { as } : {}),
      ...(name ? { name } : {}),
      ...(style ? { style } : {}),
    };
  }
  if (fill) throw new UsageError('--fill belongs to --svg: it fills the boxes your layer names left empty.');
  if (as) throw new UsageError('--as belongs to --svg: it says what kind of graphic your artwork is.');
  if (fields) return { fields: parseFieldList(fields), ...(name ? { name } : {}), ...(style ? { style } : {}) };
  if (!type) throw new UsageError('scaffold needs --type <id> (see `noacg types`), --fields "Label:kind[=value],..." or --svg <file.svg>.');
  const values: Record<string, string> = {};
  for (const kv of flagList(args, 'set')) {
    const eq = kv.indexOf('=');
    if (eq <= 0) throw new UsageError(`--set expects key=value, got "${kv}".`);
    values[kv.slice(0, eq).trim()] = kv.slice(eq + 1);
  }
  const design = flagString(args, 'design');
  return {
    type,
    ...(design ? { design } : {}),
    ...(name ? { name } : {}),
    ...(Object.keys(values).length ? { values } : {}),
    ...(style ? { style } : {}),
  };
}

/** The success line. A --type scaffold names the type asked for: the template's own `type` is its
 *  SPX category, and `--type live-poll` printing "(poll)" named a different type (#769). */
export function scaffoldedLine(type: string | undefined, template: { name: string }, outDir: string): string {
  return `Scaffolded "${template.name}"${type ? ` (${type})` : ''} into ${path.resolve(outDir)}`;
}

export async function runScaffold(args: ParsedArgs, out: Out): Promise<number> {
  const outDir = flagString(args, 'out');
  if (!outDir) throw new UsageError('scaffold needs --out <dir> (an empty or new directory).');
  if (!(await isEmptyDir(outDir))) {
    throw new UsageError(`${outDir} is not empty. Scaffold into a new directory; \`noacg validate\` regenerates an existing package.`);
  }
  const req = scaffoldRequestFrom(args);
  const bridge = await BridgeClient.connect();
  try {
    const { template, notes, mapping } = await bridge.scaffold(req);
    refuseIgnoredAs(req, mapping);
    const zip = await bridge.exportPackage(template);
    const files = await unzipTo(zip, outDir);
    const fieldList = flagString(args, 'fields');
    const allNotes = [...(fieldList ? fieldListNotes(fieldList) : []), ...notes];
    out.result({ ok: true, dir: path.resolve(outDir), name: template.name, type: template.type, fields: template.fields, files, notes: allNotes, ...(mapping ? { mapping } : {}) });
    out.say(scaffoldedLine('type' in req ? req.type : undefined, template, outDir));
    out.say('');
    for (const n of allNotes) out.say(`- ${n}`);
    const mapped = describeMapping(mapping);
    if (mapped.length) out.say(['', ...mapped].join('\n'));
    out.say('');
    out.say('Files:');
    for (const f of files) out.say(`  ${f}`);
    out.say('');
    // ON AN SVG THE ARTWORK IS THE GRAPHIC (#768): the road is the names, never a redraw.
    out.say(
      'svg' in req
        ? 'Next: `noacg validate ' + outDir + ' --screenshots ./shots` and look at the frames. To change what maps, rename layers in a copy of the SVG and scaffold again into a new folder' + (notes.some((n) => n.includes('no text layers')) ? '.' : '; never redraw the artwork.')
        : 'Next: design it (edit the sources), then `noacg validate ' + outDir + ' --screenshots ./shots`.',
    );
    return EXIT_OK;
  } finally {
    await bridge.close();
  }
}
