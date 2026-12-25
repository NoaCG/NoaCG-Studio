// WHAT A PERSON STILL DOES BEFORE A DELIVERED SHOW IS READY (docs/work-specs/agent-whole-show/spec.md O1): its
// locked cues and what keeps them from being tested, and the clips nobody has chosen a file for. Worked
// out from the production every time and never stored, so it cannot disagree with it. It stops nothing.
//
// `noacg save` says the same of what it sent (cli/src/showRows.ts `leftToDo`); scripts/show-open.test.mjs
// holds the two together. PURE.

import { readLocked, readWanted, type OscDestination } from './controlCue.js';

export interface ShowOpen {
  /** Every locked cue, in rundown order, by id. */
  locked: string[];
  /** Cues waiting for a clip or a sound. */
  files: string[];
  /** Devices without an address that a locked cue sends to, each with its first such cue. */
  devices: { name: string; cueId: string }[];
  /** Locked MIDI cues with no output chosen. */
  outputs: string[];
}

/** What is open besides the locked cues, in words, each with the first cue it is about. */
export const openParts = (open: ShowOpen): { key: string; cueId: string; text: string }[] => [
  ...(open.files.length ? [{ key: 'files', cueId: open.files[0], text: `${open.files.length} ${open.files.length === 1 ? 'cue' : 'cues'} without a file` }] : []),
  ...open.devices.map((d) => ({ key: `device-${d.cueId}`, cueId: d.cueId, text: `${d.name} has no address` })),
  ...(open.outputs.length ? [{ key: 'outputs', cueId: open.outputs[0], text: `${open.outputs.length} MIDI ${open.outputs.length === 1 ? 'cue' : 'cues'} without an output` }] : []),
];

export function showOpen(cues: readonly { id: string; control?: unknown }[] | undefined, destinations: readonly OscDestination[] | undefined): ShowOpen {
  const open: ShowOpen = { locked: [], files: [], devices: [], outputs: [] };
  const seen = new Set<string>();
  for (const { id, control } of cues ?? []) {
    if (readWanted(control)) open.files.push(id);
    const message = readLocked(control)?.message;
    if (!message) continue;
    open.locked.push(id);
    if (message.kind === 'midi' && !message.port.trim()) open.outputs.push(id);
    if (message.kind !== 'osc' || seen.has(message.destinationId)) continue;
    const device = destinations?.find((d) => d.id === message.destinationId);
    if (!device || device.host.trim()) continue;
    seen.add(device.id);
    open.devices.push({ name: device.name, cueId: id });
  }
  return open;
}
