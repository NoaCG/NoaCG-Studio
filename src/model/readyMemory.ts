// WHAT THIS BROWSER REMEMBERS ABOUT A PRODUCTION'S OUTPUTS, for READY (Phase 6 Step 3,
// docs/work-specs/playout-ready/spec.md R5): the outputs the production page has seen on the live
// topic, so one that is gone reads "not answering" in red instead of simply vanishing, and the last
// Prepare for Live stamp. This browser's localStorage, one key per production
// (`noacg-ready-v1-<production id>`): it is about this operator's screens and this device, never
// production data, and nothing is synced.
//
// THE FORMAT VERSION is `v` (the root versioning invariant): 1 is the only one. A record from a
// newer build reads as empty and is never written over. Storage that throws (a private window, a
// full quota) costs only the memory: the page then remembers for as long as it is open.

import { pageLocal } from './practicePage.ts';

export const READY_MEMORY_VERSION = 1;

export interface RememberedOutput {
  id: string;
  name: string;
  /** Last seen on the live topic, epoch ms. */
  seen: number;
  /** The same-named outputs it joined beside (control/readiness.ts `ExpectedOutput.beside`). */
  beside?: { at: number; ids: string[] };
}

export interface RememberedStamp {
  at: number;
  v: { n: number; h: string };
  outputs: number;
  ready: number;
  warnings: number;
  problems: number;
  /** The published scenes it checked (control/readiness.ts `ReadyStamp.s`). Optional: no version bump. */
  s?: string;
}

export interface ReadyMemory {
  outputs: RememberedOutput[];
  stamp: RememberedStamp | null;
  /** Successful Put on air, per server/slot. Take off clears it; a disconnect never does. */
  casparOutput?: string;
  /** The last Load (Put on air) of the output from this browser that nothing has given up since:
   *  its server/slot and a stamp of its own. The slot a CasparCG restart puts it back on, also after
   *  the page was reloaded (control/bridgeWatch.ts, #2245). Unlike `casparOutput`, never set by
   *  only seeing it there. */
  casparLoaded?: { target: string; at: number; outageAt?: number; seen?: true; tries?: number; reason?: string; link?: string; triedAt?: number };
}

const EMPTY: ReadyMemory = { outputs: [], stamp: null };

const keyFor = (productionId: string) => `noacg-ready-v1-${productionId}`;

/** Outputs kept per production: more than any real show has, few enough to stay small. */
const MAX_OUTPUTS = 16;

function readOutputs(value: unknown): RememberedOutput[] {
  if (!Array.isArray(value)) return [];
  const out: RememberedOutput[] = [];
  for (const item of value.slice(-MAX_OUTPUTS)) {
    const o = item as Partial<RememberedOutput> | null;
    if (o && typeof o.id === 'string' && typeof o.name === 'string' && typeof o.seen === 'number') {
      const b = o.beside;
      const beside = b && Number.isFinite(b.at) && Array.isArray(b.ids) ? b.ids.filter((id): id is string => typeof id === 'string').slice(0, MAX_OUTPUTS).map((id) => id.slice(0, 40)) : [];
      out.push({ id: o.id.slice(0, 40), name: o.name.slice(0, 80), seen: o.seen, ...(b && beside.length > 0 ? { beside: { at: b.at, ids: beside } } : {}) });
    }
  }
  return out;
}

function readStamp(value: unknown): RememberedStamp | null {
  const s = value as Partial<RememberedStamp> | null;
  if (!s || typeof s !== 'object' || typeof s.at !== 'number' || !s.v || typeof s.v.n !== 'number' || typeof s.v.h !== 'string') {
    return null;
  }
  const count = (n: unknown) => (typeof n === 'number' && n >= 0 ? Math.floor(n) : 0);
  return { at: s.at, v: { n: s.v.n, h: s.v.h }, outputs: count(s.outputs), ready: count(s.ready), warnings: count(s.warnings), problems: count(s.problems), ...(typeof s.s === 'string' ? { s: s.s.slice(0, 16) } : {}) };
}

function readLoaded(value: unknown): { casparLoaded?: NonNullable<ReadyMemory['casparLoaded']> } {
  const l = value as { target?: unknown; at?: unknown; outageAt?: unknown; seen?: unknown; tries?: unknown; reason?: unknown; link?: unknown; triedAt?: unknown } | null;
  if (!l || typeof l !== 'object' || typeof l.target !== 'string' || typeof l.at !== 'number') return {};
  return {
    casparLoaded: {
      target: l.target.slice(0, 300),
      at: l.at,
      ...(typeof l.outageAt === 'number' ? { outageAt: l.outageAt } : {}),
      ...(l.seen === true ? { seen: true as const } : {}),
      ...(typeof l.tries === 'number' ? { tries: l.tries } : {}),
      ...(typeof l.reason === 'string' ? { reason: l.reason.slice(0, 500) } : {}),
      ...(typeof l.link === 'string' ? { link: l.link.slice(0, 100) } : {}),
      ...(typeof l.triedAt === 'number' ? { triedAt: l.triedAt } : {}),
    },
  };
}

export function loadReadyMemory(productionId: string): ReadyMemory {
  try {
    const raw = pageLocal().getItem(keyFor(productionId));
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as { v?: unknown; outputs?: unknown; stamp?: unknown; casparOutput?: unknown; casparLoaded?: unknown } | null;
    if (!parsed || parsed.v !== READY_MEMORY_VERSION) return EMPTY;
    return {
      outputs: readOutputs(parsed.outputs),
      stamp: readStamp(parsed.stamp),
      ...(typeof parsed.casparOutput === 'string' ? { casparOutput: parsed.casparOutput.slice(0, 300) } : {}),
      ...readLoaded(parsed.casparLoaded),
    };
  } catch {
    return EMPTY;
  }
}

/** Keep `memory` for `productionId`: whether it was written. */
export function saveReadyMemory(productionId: string, memory: ReadyMemory): boolean {
  try {
    const raw = pageLocal().getItem(keyFor(productionId));
    if (raw) {
      const held = JSON.parse(raw) as { v?: unknown } | null;
      // A newer build's record is left as it is.
      if (held && typeof held.v === 'number' && held.v > READY_MEMORY_VERSION) return false;
    }
    pageLocal().setItem(
      keyFor(productionId),
      // The newest are kept: the list grows at its end (control/readiness.ts rememberOutputs).
      JSON.stringify({ v: READY_MEMORY_VERSION, outputs: memory.outputs.slice(-MAX_OUTPUTS), stamp: memory.stamp, casparOutput: memory.casparOutput, casparLoaded: memory.casparLoaded }),
    );
    return true;
  } catch {
    // Nowhere to keep it: remembered for as long as the page is open.
    return false;
  }
}
