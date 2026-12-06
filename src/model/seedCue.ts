// THE SAMPLE CUE A NEW POOL GRAPHIC ARRIVES WITH (issue #2683).
//
// Adding a graphic to a production seeds it one cue: its name as the label, its field defaults as
// the values (./shows.ts `addGraphicToShow`). An audience pick fills that cue rather than leaving it
// blank beside a second one, but only while it is still exactly what was seeded: a cue the operator
// renamed, noted, coloured, timed, filed or filled is theirs, even when its values still match.
//
// Pure, no value imports, so control/audiencePickers.ts and its Node test read it as it is.

/** The keys a freshly seeded cue has. Any other key set to something means someone touched it. */
const SEEDED_KEYS = new Set(['id', 'sourceId', 'label', 'values']);

/** Whether `cue` is still the untouched sample cue of a graphic named `name` whose field defaults
 *  are `seed`. */
export function untouchedSeed(
  cue: { label: string; values?: Record<string, string> } & Record<string, unknown>,
  name: string,
  seed: Record<string, string>,
): boolean {
  if (cue.label !== name) return false;
  for (const [key, value] of Object.entries(cue)) if (!SEEDED_KEYS.has(key) && value !== undefined) return false;
  const values = cue.values ?? {};
  for (const k of new Set([...Object.keys(values), ...Object.keys(seed)])) if ((values[k] ?? '') !== (seed[k] ?? '')) return false;
  return true;
}
