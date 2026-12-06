// A PERSONAL PRODUCTION BOTH SIDES CHANGED (#2562). Two devices on one account each edited the
// production since this device last synced it. The library sync used to keep this device's edit
// as a "(conflicted copy)" and take the other device's record, so the edit left the production
// and never reached its outputs. A production is merged instead, by the team rule
// (`mergeTeamShow`): base is the version this device and the cloud last held alike, ours this
// device's record, theirs the cloud's. An edit to a different cue, graphic or field keeps both;
// the same one changed differently on both sides is a conflict where theirs stands and `lost`
// names it, for the production page to say.
//
// A SOUND'S `storageKey` IS TRANSPORT. The cloud copy carries it, a sound added on this device does
// not until it is pulled back, so the three sides are compared without it and the merged record
// gets it back from whichever side had it (the key depends on the account and the sound alone).
//
// Pure, so its test loads it alone; the `.ts` import is what lets Node resolve it.

import type { Show } from './shows';
import { mergeTeamShow } from './teamShowMerge.ts';

/** Fields the publish path writes as bookkeeping: both sides publishing is no edit lost. */
const BOOKKEEPING = new Set(['publishedAt', 'publishedRecord', 'outputOpenedAt', 'hostedSlug', 'outputSlug', 'joinSlug', 'presenterSlug']);

export interface ShowSyncMerge {
  doc: Show;
  /** Readable names of what this device changed and lost to the other side's version. */
  lost: string[];
  /** A folder the two versions had pulled apart was put back together. */
  gathered: boolean;
  /** The merge is exactly theirs: nothing of this device's is left to send. */
  theirs: boolean;
}

const isSoundRef = (v: Record<string, unknown>): boolean => typeof v.hash === 'string' && /^[a-f0-9]{64}$/.test(v.hash) && 'storageKey' in v;

/** A deep copy without sound storage keys; the keys it dropped are collected by hash. */
function withoutTransport<T>(value: T, keys: Map<string, string>): T {
  return JSON.parse(JSON.stringify(value), function (this: unknown, _name: string, v: unknown) {
    if (v && typeof v === 'object' && !Array.isArray(v) && isSoundRef(v as Record<string, unknown>)) {
      const { storageKey, ...ref } = v as Record<string, unknown>;
      if (typeof storageKey === 'string') keys.set(ref.hash as string, storageKey);
      return ref;
    }
    return v;
  }) as T;
}

function restoreTransport(value: unknown, keys: Map<string, string>): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) restoreTransport(item, keys);
    return;
  }
  const v = value as Record<string, unknown>;
  if (typeof v.hash === 'string' && keys.has(v.hash) && typeof v.name === 'string' && typeof v.mime === 'string') v.storageKey = keys.get(v.hash);
  for (const child of Object.values(v)) restoreTransport(child, keys);
}

/** Merge this device's production onto the cloud's, from the version both last held. `at` stamps
 *  the result. */
export function mergeSyncedShow(base: Show, ours: Show, theirs: Show, at: string): ShowSyncMerge {
  const keys = new Map<string, string>();
  const b = withoutTransport(base, keys);
  const o = withoutTransport(ours, keys);
  const t = withoutTransport(theirs, keys);
  const merged = mergeTeamShow(b, o, t, at);
  const same = JSON.stringify({ ...merged.doc, updatedAt: '' }) === JSON.stringify({ ...t, updatedAt: '' });
  restoreTransport(merged.doc, keys);
  return {
    doc: merged.doc,
    lost: merged.lost.filter((field) => !BOOKKEEPING.has(field)),
    gathered: merged.gathered,
    theirs: same,
  };
}
