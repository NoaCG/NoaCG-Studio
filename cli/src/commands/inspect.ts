// `noacg inspect` - the operator surface NoaCG derives from the graphic's OWN contract: an input
// per field, a button per action, the step semantics. For a NoaCG package from its definition +
// machine; for any OGraf manifest from `schema` + `customActions` + `stepCount`. No category.

import { BridgeClient, type BridgeInspection } from '../bridgeClient.js';
import { EXIT_OK, flagString, refuseBareFlags, refuseStrayArgs, table, UsageError, type Out, type ParsedArgs } from '../output.js';
import { describeRundown, readRundown } from '../rundown.js';
import { GRAPHIC_NEEDS_PACK, isPackFile, packTemplates, readPackageInput } from '../workspace.js';

const labelOf = (descriptors: BridgeInspection['descriptors']) => (key: string) => descriptors.find((d) => d.key === key)?.label || key;

/**
 * What one button does, in the operator's words - the sentence the dashboard's hint composes
 * (src/control/controlModel.ts `adjustWords`), so the person confirming the buttons reads the
 * same thing they will meet on air. `inspect` is the gate with a person in it, so nothing is
 * left out: a field with no operator label is named by its id rather than dropped, and a press
 * that cannot be undone says so first, the way the panels colour it red.
 */
export function buttonDoes(b: BridgeInspection['buttons'][number], label: (key: string) => string): string {
  const moved = new Set([...Object.keys(b.adjust ?? {}), ...Object.keys(b.set ?? {}), ...Object.keys(b.add ?? {}), ...Object.keys(b.remove ?? {})]);
  const words = [
    ...Object.entries(b.adjust ?? {}).map(([k, d]) => `${label(k)} ${d > 0 ? '+' : ''}${d}${d > 0 || b.min?.[k] === undefined ? '' : `, stops at ${b.min[k]}`}`),
    ...Object.entries(b.set ?? {}).map(([k, v]) => `${label(k)} to ${v || '(empty)'}`),
    ...Object.entries(b.add ?? {}).map(([k, src]) => `${label(src)} into ${label(k)}`),
    ...Object.entries(b.remove ?? {}).map(([k, src]) => `${label(src)} out of ${label(k)}`),
    ...(b.payload ?? []).filter((k) => !moved.has(k)).map((k) => `carries ${label(k)}`),
  ];
  const text = words.join(', ') || '-';
  return b.destructive ? `DESTRUCTIVE: ${text}` : text;
}

export function describeInspection(i: BridgeInspection): string {
  const lines: string[] = [];
  lines.push(`Inputs (${i.descriptors.length})`);
  lines.push(
    i.descriptors.length
      ? table([['key', 'label', 'kind', 'default'], ...i.descriptors.map((d) => [d.key, d.label, d.kind + (d.options ? ` [${d.options.map((o) => o.value).join('|')}]` : ''), String(d.defaultValue)])])
      : '  (none)',
  );
  lines.push('');
  lines.push(`Buttons (${i.buttons.length})`);
  lines.push(
    i.buttons.length
      ? table([['event', 'label', 'section', 'does'], ...i.buttons.map((b) => [b.event, b.label, b.section ?? 'Actions', buttonDoes(b, labelOf(i.descriptors))])])
      : '  (none beyond Take / Update / Next / Out)',
  );
  lines.push('');
  lines.push(`Steps: ${i.steps.count === -1 ? 'dynamic' : i.steps.count}${i.steps.stepped ? ' (» Next advances)' : ''}`);
  if (i.stateGroups.length) lines.push(`State groups: ${i.stateGroups.map((g) => `${g.id} [${g.states.map((s) => s.name).join(', ')}]`).join('; ')}`);
  if (i.panel) lines.push('', ...describePanel(i.descriptors, i.panel));
  if (i.adjustable) lines.push(`Adjustable: ${i.adjustable}`);
  if (i.interaction) lines.push(...describeInteraction(i.interaction));
  for (const n of i.notes) lines.push(`Note: ${n}`);
  return lines.join('\n');
}

/** Which Interaction pickers offer the graphic, and why not where it nearly fits: the pickers match
 *  English field titles, so a title written in the on-air language is the usual near miss. */
export function describeInteraction(fit: NonNullable<BridgeInspection['interaction']>): string[] {
  return [
    `Interaction fits: ${fit.fits.join(', ') || 'none'}`,
    ...fit.near.map((n) => `Not ${n.picker}: no field titled ${n.missing.join(' and ')}`),
    ...(fit.near.length ? ['Interaction finds fields by their English titles, whatever language is on air (noacg docs contract).'] : []),
  ];
}

/** The panel as the operator meets it: LIVE is pressed on air, PREP is typed before it. */
function describePanel(descriptors: BridgeInspection['descriptors'], panel: NonNullable<BridgeInspection['panel']>): string[] {
  const label = labelOf(descriptors);
  const live = [
    ...panel.controls.map((c) => (c.pick ? `${c.label}: ${c.pick.options.map((o) => o.label).join(' | ')}` : c.label)),
    ...panel.steppers.map((k) => `${label(k)} -/+`),
  ];
  return [
    'LIVE',
    ...(live.length ? live.map((l) => `  ${l}`) : ['  Take / Update / Next / Out only']),
    'PREP',
    `  ${panel.prep.map(label).join(', ') || '(none)'}`,
    ...(live.length ? [] : ['Advice: a value that changes on air needs a declared control (noacg docs contract).']),
  ];
}

/** Every graphic of a pack file, or the one named. */
async function inspectPack(input: string, only: string | undefined, rundown: Awaited<ReturnType<typeof readRundown>> | undefined, out: Out): Promise<number> {
  const bridge = await BridgeClient.connect();
  try {
    const graphics: { name: string; inspection: BridgeInspection }[] = [];
    for (const template of await packTemplates(input, only, bridge)) graphics.push({ name: template.name, inspection: await bridge.inspect({ template }) });
    out.result({ ok: true, kind: 'pack', graphics, ...(rundown ? { rundown } : {}) });
    out.say(graphics.map((g) => `${g.name}\n\n${describeInspection(g.inspection)}`).join('\n\n\n'));
    if (rundown) out.say(`\n${describeRundown(rundown)}`);
    return EXIT_OK;
  } finally {
    await bridge.close();
  }
}

export async function runInspect(args: ParsedArgs, out: Out): Promise<number> {
  const input = args._[1];
  const rundownFile = flagString(args, 'rundown');
  const only = flagString(args, 'graphic');
  refuseBareFlags(args, ['rundown', 'graphic']);
  refuseStrayArgs(args, 1, 'noacg inspect "./My graphic"');
  // The rundown as the operator will meet it: its rows, folders and pins. It needs no browser.
  const rundown = rundownFile ? await readRundown(rundownFile) : undefined;
  if (!input && rundown) {
    out.result({ ok: true, rundown });
    out.say(describeRundown(rundown));
    return EXIT_OK;
  }
  if (!input) throw new UsageError('inspect needs a package directory, a .zip or a .noacgpack.json, or --rundown <cues.json>.');
  if (isPackFile(input)) return inspectPack(input, only, rundown, out);
  if (only) throw new UsageError(GRAPHIC_NEEDS_PACK);
  const { bytes, fileName } = await readPackageInput(input);
  const bridge = await BridgeClient.connect();
  try {
    const pkg = await bridge.readPackage(bytes, fileName);
    const inspection = pkg.imported
      ? await bridge.inspect({ template: pkg.imported.template })
      : await bridge.inspect({ manifest: pkg.ograf?.manifest });
    out.result({ ok: true, kind: pkg.kind, inspection, ...(rundown ? { rundown } : {}) });
    out.say(`${input}: ${pkg.kind === 'ograf' ? 'a third-party OGraf Graphic' : pkg.kind === 'noacg' ? 'a NoaCG graphic package' : 'an SPX package'}`);
    out.say('');
    out.say(describeInspection(inspection));
    if (rundown) out.say(`\n${describeRundown(rundown)}`);
    return EXIT_OK;
  } finally {
    await bridge.close();
  }
}
