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
