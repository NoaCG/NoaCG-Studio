// A TYPED OGRAF GRAPHIC ON AIR FOLLOWS ITS BOUND VALUES (#1760; E1.2a left it to ✎ Update).
//
// A native graphic follows the production tree by itself: the page's dispatch (unpublished) or the
// server's resolve (published, migration 0048) writes each bound field's new text as an update row.
// A graphic airing typed data takes neither, since a typed field never takes text. So a page sends
// the typed Update itself: the envelope the graphic last aired (control/airState.ts `typedAired`)
// with its bound fields read from the newest tree by the typed target adapter (`decide`,
// control/typedSend.ts `typedSendFor`), as one `{t:'update', data:{}, typed}`, whenever that
// differs from what the graphic airs.
//
// The base is what the graphic airs, never its cue as it is now: an edit typed into the cue after
// the Take still waits for ✎ Update, as for a native cue.
//
// ONE PAGE FOLLOWS A GRAPHIC: the page whose own command last aired its typed data (a Take, an
// Update or a follow, heard back as this page's own), and every graphic on an unpublished
// production, which only this page drives. Another page's typed command hands the graphic to that
// page. So a tree move costs one row however many pages are open, and a page whose tree is a moment
// older than another's never sends its older value back. A page opened or reloaded after the Take
// follows nothing until its own next Take or Update of that graphic.
//
// The follow asks again at every pass: a refusal (an output that cannot read typed data yet, a
// value the schema refuses) is said once per reason and tried again when anything changes.
//
// Pure: scripts/typed-follow.test.mjs drives it.

import type { TypedSend, TypedValues } from '../model/ografTyped.ts';

/** What one pass reads, all of it from the page's newest state. */
export interface TypedFollowFacts {
  /** The typed envelope each graphic last aired. */
  typedAired: Readonly<Record<string, TypedValues>>;
  /** An unpublished production: this page drives every graphic. */
  unpublished: boolean;
  /** A published tree still loading is nothing to follow yet. */
  readable: boolean;
  /** This aired envelope with its bound fields from the newest tree, validated whole. */
  decide: (graphic: string, aired: TypedValues) => TypedSend;
  /** Why the outputs may not be sent typed data now, or null (control/typedSend.ts). */
  outputs: () => string | null;
}

export interface TypedFollowIo {
  send: (graphic: string, typed: TypedValues) => void;
  /** A follow the send refused (an invalid value, an output that cannot read typed data). */
  refused: (graphic: string, reason: string) => void;
}

/** JSON with sorted keys, so two equal values read equal whatever their key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return value === undefined ? 'null' : JSON.stringify(value);
}

export interface TypedFollow {
  /** Commands heard back on the log: a typed update says which page aired that graphic's data. */
  heard: (items: readonly { graphic: string; msg: unknown }[], mine: (msg: unknown) => boolean) => void;
  pass: (facts: TypedFollowFacts, io: TypedFollowIo) => void;
}

export function createTypedFollow(): TypedFollow {
  /** The graphics whose typed data this page's own command last aired (published). */
  const own = new Set<string>();
  /** Per graphic, the refusal last said, so a refusal is said once. */
  const said = new Map<string, string>();
  return {
    heard: (items, mine) => {
      for (const { graphic, msg } of items) {
        const m = msg as { t?: unknown; typed?: unknown } | null;
        if (m?.t !== 'update' || m.typed === undefined) continue;
        if (mine(msg)) own.add(graphic);
        else own.delete(graphic);
      }
    },
    pass: (facts, io) => {
      for (const graphic of [...said.keys()]) if (!(graphic in facts.typedAired)) said.delete(graphic);
      if (!facts.readable) return;
      for (const [graphic, aired] of Object.entries(facts.typedAired)) {
        if (!facts.unpublished && !own.has(graphic)) continue;
        const send = facts.decide(graphic, aired);
        // Nothing moved: nothing to send, and nothing to refuse.
        if (send.status === 'none' || (send.status === 'ok' && canonical(send.typed.values) === canonical(aired.values))) {
          said.delete(graphic);
          continue;
        }
        const reason = send.status === 'refused' ? send.reason : facts.outputs();
        if (reason !== null) {
          if (said.get(graphic) !== reason) io.refused(graphic, reason);
          said.set(graphic, reason);
          continue;
        }
        said.delete(graphic);
        if (send.status === 'ok') io.send(graphic, send.typed);
      }
    },
  };
}
