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
  /** The newest publication the page knows, and whether to read for it (a published production with
   *  a typed graphic). Reads when the panel held is of another publication. */
  newest: (v: HeldVersion | null, wanted: boolean) => void;
  /** `schemaPublished` against the panel held and the newest publication known. */
  published: (graphic: string, declared: DeclaredRead) => boolean;
  /** Forgets the panel and stops reading until the next `held` or `newest` (a resolve starting
   *  again, another production, the page closing). */
  reset: () => void;
}

export function createPublishedSchemas(io: PublishedSchemasIo): PublishedSchemasStore {
  let known: PublishedSchemas | null = null;
  let newest: HeldVersion | null = null;
  let wanted = false;
  /** The read or wait in flight belongs to this generation; a later one ignores it. */
  let generation = 0;
  let busy = false;
  let tries = 0;
  let cancelWait: (() => void) | null = null;
  const fresh = () => current(known, newest);
  const stop = () => {
    generation++;
    busy = false;
    cancelWait?.();
    cancelWait = null;
  };
  const ask = () => {
    if (!wanted || busy || fresh()) return;
    busy = true;
    const mine = generation;
    const settle = () => {
      if (mine !== generation) return;
      busy = false;
      if (!wanted || fresh()) return void (tries = 0);
      const ms = RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)];
      cancelWait = io.later(ms, () => {
        cancelWait = null;
        if (mine === generation) ask();
      });
    };
    io.read().then(
      (read) => {
        if (mine === generation && read) known = readPublishedSchemas(read.ver, read.panel);
        settle();
      },
      settle,
    );
  };
  return {
    held: (v, panel) => {
      known = readPublishedSchemas(v, panel);
      ask();
    },
    newest: (v, want) => {
      const moved = !samePublication(newest, v);
      newest = v ? { n: v.n, h: v.h } : null;
      wanted = want;
      if (!want || moved) {
        stop();
        tries = 0;
      }
      ask();
    },
    published: (graphic, declared) => schemaPublished(known, newest, graphic, declared),
    reset: () => {
      stop();
      known = null;
      tries = 0;
    },
  };
}
