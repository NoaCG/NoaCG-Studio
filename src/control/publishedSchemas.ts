// THE PUBLISHED SCHEMAS A TYPED TAKE IS MARKED AGAINST (#3287; control/typedFollow.ts).
//
// The server's typed follow writes nothing for an envelope made for another schema than the one the
// published panel names for its graphic (`typedSchema`, migration 0143). A page's declaration moves
// at a re-import, the published panel only at a publish, so the page marks a Take only when the two
// agree for that graphic (`schemaPublished`), and follows it itself otherwise.
//
// The page holds the panel of one publication: the boot read's (`held`), then a read of its own each
// time it knows of another publication (`newest`): its own publish, another page's announced
// version, an output's. A panel of any other publication than the newest known decides nothing, so
// a read that fails or lands behind is tried again (`RETRY_MS`) and the page follows meanwhile. A
// publication is its number and hash: numbers start again after an unpublish.
//
// So a page or output still open from before an unpublish can announce a higher number than the
// current publication (#3341). An announcement is only a reason to read: when three reads in a row
// answer the same other publication, and something announces that one too, the announcement is
// stale and stops deciding. A single read behind is still only tried again.
//
// Pure given its io: scripts/typed-follow.test.mjs drives it.

import type { DeclaredRead } from '../model/ografTyped.ts';
import type { HeldVersion } from './readiness.ts';

/** One panel entry as this module reads it. An entry without `typedSchema` came from a build before
 *  0143, and the server follows it as before. */
export interface SchemaEntry {
  name: string;
  typedSchema?: string | null;
}

/** The panel of publication `v` (null: a payload published before version stamps). */
export interface PublishedSchemas {
  v: HeldVersion | null;
  entries: ReadonlyMap<string, SchemaEntry>;
}

/** The schemas a panel of publication `v` holds: its first entry per graphic, as the server reads it. */
export function readPublishedSchemas(v: HeldVersion | null, panel: readonly SchemaEntry[]): PublishedSchemas {
  const entries = new Map<string, SchemaEntry>();
  for (const g of panel) if (!entries.has(g.name)) entries.set(g.name, g);
  return { v: v ? { n: v.n, h: v.h } : null, entries };
}

const samePublication = (a: HeldVersion | null, b: HeldVersion | null) => (a && b ? a.n === b.n && a.h === b.h : a === b);

/** The panel known is of the newest publication known (none known: the panel's own). */
const current = (known: PublishedSchemas | null, newest: HeldVersion | null): known is PublishedSchemas => !!known && samePublication(known.v, newest ?? known.v);

/** Whether the server would follow this declaration of `graphic`: the panel known is of the newest
 *  publication known, and its entry for the graphic carries this declaration's schema, or no
 *  `typedSchema` at all. Anything unknown is false: the page then follows the graphic itself. */
export function schemaPublished(known: PublishedSchemas | null, newest: HeldVersion | null, graphic: string, declared: DeclaredRead): boolean {
  if (!current(known, newest)) return false;
  const entry = known.entries.get(graphic);
  if (!entry) return false;
  if (!Object.prototype.hasOwnProperty.call(entry, 'typedSchema')) return true;
  return declared.status === 'ok' && !!declared.fields && entry.typedSchema === declared.description.schema;
}

/** How long a failed or behind read waits before the next, longer each time up to the last. */
export const RETRY_MS = [1000, 2000, 5000, 10000, 30000] as const;

export interface PublishedSchemasIo {
  /** The published panel and the publication it belongs to, or null when there is none. */
  read: () => Promise<{ ver: HeldVersion | null; panel: readonly SchemaEntry[] } | null>;
  /** Runs `run` after `ms`; answers its cancel. */
  later: (ms: number, run: () => void) => () => void;
}

export interface PublishedSchemasStore {
  /** The panel of a publication read elsewhere (the boot's resolve). */
  held: (v: HeldVersion | null, panel: readonly SchemaEntry[]) => void;
  /** The publications the page knows of (its own and every one announced), and whether to read for
   *  them (a published production with a typed graphic). The newest of them not found stale decides;
   *  reads when the panel held is of another publication. */
  newest: (v: HeldVersion | null | readonly (HeldVersion | null | undefined)[], wanted: boolean) => void;
  /** `schemaPublished` against the panel held and the newest publication known. */
  published: (graphic: string, declared: DeclaredRead) => boolean;
  /** Forgets the panel and stops reading until the next `held` or `newest` (a resolve starting
   *  again, another production, the page closing). */
  reset: () => void;
}

const key = (v: HeldVersion) => `${v.n}:${v.h}`;

/** How many reads in a row (spread over `RETRY_MS`, about three seconds) must answer the same other
 *  announced publication before the one they were made for is taken as stale. One is a read behind,
 *  tried again. The read is one query of the published row, so an announcement it keeps
 *  contradicting is from before an unpublish, not a write the read has not seen yet. */
const STALE_AFTER_READS = 3;

export function createPublishedSchemas(io: PublishedSchemasIo): PublishedSchemasStore {
  let known: PublishedSchemas | null = null;
  /** Every publication announced, and those reads showed stale (kept until `reset`). */
  let announced: HeldVersion[] = [];
  const stale = new Set<string>();
  let newest: HeldVersion | null = null;
  let wanted = false;
  /** The other publication the reads for `newest` answered, and how many times in a row. */
  let answered: { v: HeldVersion; times: number } | null = null;
  /** The read or wait in flight belongs to this generation; a later one ignores it. */
  let generation = 0;
  let busy = false;
  let tries = 0;
  let cancelWait: (() => void) | null = null;
  const fresh = () => current(known, newest);
  const pick = () => {
    let best: HeldVersion | null = null;
    // A tie on the number (it started again) goes to the publication not read yet, so it is read.
    for (const v of announced) if (!stale.has(key(v)) && (!best || v.n > best.n || (v.n === best.n && samePublication(best, known?.v ?? null)))) best = v;
    return best;
  };
  const stop = () => {
    generation++;
    busy = false;
    cancelWait?.();
    cancelWait = null;
  };
  /** Moves to the newest publication not found stale; a move drops what was in flight. */
  const choose = (restart: boolean) => {
    const next = pick();
    const moved = !samePublication(newest, next);
    newest = next;
    if (moved) answered = null;
    if (restart || moved) {
      stop();
      tries = 0;
    }
  };
  /** A read answered `ver` while `newest` was announced: three in a row of the same other publication
   *  that something announces too make `newest` stale. */
  const heard = (ver: HeldVersion | null) => {
    if (!newest || !ver || samePublication(ver, newest)) return void (answered = null);
    answered = answered && samePublication(answered.v, ver) ? { v: ver, times: answered.times + 1 } : { v: ver, times: 1 };
    if (answered.times < STALE_AFTER_READS || !announced.some((a) => samePublication(a, ver))) return;
    stale.add(key(newest));
    choose(false);
  };
  /** An announced publication found stale can become the current one again: numbers start again
   *  after an unpublish and the hash is of the content, so a later publish can repeat the same stamp.
   *  While one is announced, the published row is read again at the slowest pace, and a read that
   *  answers it makes it current again. */
  const staleAnnounced = () => announced.some((a) => stale.has(key(a)));
  const recheckLater = () => {
    if (cancelWait || !staleAnnounced()) return;
    const mine = generation;
    cancelWait = io.later(RETRY_MS[RETRY_MS.length - 1], () => {
      cancelWait = null;
      if (mine === generation) ask(true);
    });
  };
  const ask = (recheck = false) => {
    if (!wanted || busy) return;
    if (!recheck && fresh()) return recheckLater();
    busy = true;
    const mine = generation;
    const settle = () => {
      if (mine !== generation) return;
      busy = false;
      if (!wanted || fresh()) {
        tries = 0;
        if (wanted) recheckLater();
        return;
      }
      const ms = RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)];
      cancelWait = io.later(ms, () => {
        cancelWait = null;
        if (mine === generation) ask();
      });
    };
    io.read().then(
      (read) => {
        if (mine === generation && read) {
          known = readPublishedSchemas(read.ver, read.panel);
          if (read.ver && stale.delete(key(read.ver))) choose(false);
          heard(read.ver);
          // An announcement found stale moved what the page reads for: decide again from there.
          if (mine !== generation) return void ask();
        }
        settle();
      },
      () => {
        // A failed read breaks the run of answers: only reads in a row count.
        if (mine === generation) answered = null;
        settle();
      },
    );
  };
  return {
    held: (v, panel) => {
      known = readPublishedSchemas(v, panel);
      ask();
    },
    newest: (v, want) => {
      const list = Array.isArray(v) ? v : [v];
      const seen = new Map<string, HeldVersion>();
      for (const x of list as (HeldVersion | null | undefined)[]) if (x) seen.set(key(x), { n: x.n, h: x.h });
      announced = [...seen.values()];
      wanted = want;
      choose(!want);
      ask();
    },
    published: (graphic, declared) => schemaPublished(known, newest, graphic, declared),
    reset: () => {
      stop();
      known = null;
      stale.clear();
      answered = null;
      tries = 0;
    },
  };
}
