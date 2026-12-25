// WHAT A CONNECTION TO VMIX ANSWERS, its state as the Bridge reads it, and what the Bridge keeps of its own inputs
// there. The socket and the XML are ./vmixTcp.ts's, the kept inputs ./vmixOutputs.ts's. Nothing here may import
// Node: a practice page runs this same file (docs/BRIDGE.md, "The files a practice page runs").

import type { VmixInput } from './protocol.js';

/** vMix's TCP API port, documented and fixed unless somebody changed vMix's own setting. */
export const DEFAULT_VMIX_PORT = 8099;

export type VmixOpen = { ok: true } | { ok: false; setup?: 'not-running' | 'not-vmix'; why: string };

/** One command's answer: its status line (and an XML body), or why there is none. `not-sent` (no
 *  connection) and `late` (its turn came with the verb's time spent) never left, so nothing can have
 *  happened. `timeout`, `closed` and `invalid-reply` left without a usable answer, so they may have.
 */
export type VmixReply = { ok: true; status: string; line: string; body?: string } | { ok: false; lost: 'not-sent' | 'late' | 'timeout' | 'closed' | 'invalid-reply' };

/** A connection to one vMix. */
export interface VmixLine {
  open(until?: number): Promise<VmixOpen>;
  command(line: string, until: number): Promise<VmixReply>;
  close(): void;
}

/** What the Bridge reads off vMix's state XML. `overlays` maps a channel to the NUMBER of the input
 *  on it, which is a position and moves, so it is resolved through `inputs` at once and never kept. */
export interface VmixXml {
  version: string;
  edition: string;
  inputs: VmixInput[];
  shortTitles: Map<string, string>;
  blanks: Set<string>;
  lists: Map<string, VmixVideoList>;
  overlays: Map<number, number>;
  reportedOverlays: Set<number>;
}

export interface VmixVideoList {
  items: string[];
  /** The XML uses a one-based index. No item may be selected while the list changes. */
  selected: number;
  state: string;
  positionMs: number;
  durationMs: number;
  loop: boolean;
  /** Omitted when this input did not report audio mute state. */
  muted?: boolean;
}

interface RedirectBinding {
  alias: string;
  digest: string;
}

export interface VmixOutputs {
  keys: Record<string, string>;
  /** Listener that owns each Browser address, indexed by the same output digest as its key. */
  bridgePorts?: Record<string, number>;
}

export interface VmixOutputStore {
  read(port: number): Promise<VmixOutputs>;
  redirect(alias: string): Promise<string | undefined>;
  save(port: number, outputs: VmixOutputs, binding?: RedirectBinding): Promise<void>;
}

/** The production output as vMix is given it: its address, its id, and the Browser inputs made for it. */
export interface VmixOutputParts {
  address(address: string): URL | undefined;
  id(address: string): string | undefined;
  /** An address of the Bridge's own for one Browser input. */
  newBrowser(output: string, port: number): { binding: RedirectBinding; address: string };
  redirectRequest(host: string | undefined, path: string | undefined, port: number): { alias: string; output: string; digest: string } | undefined;
  store: VmixOutputStore;
}
