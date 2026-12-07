// A TYPED OGRAF GRAPHIC ON AIR FOLLOWS ITS BOUND VALUES (#1760; E1.2a left it to ✎ Update).
//
// A native graphic follows the production tree by itself: the page's dispatch (unpublished) or the
// server's resolve (published, migration 0048) writes each bound field's new text as an update row.
// A graphic airing typed data takes neither, since a typed field never takes text. So this page
// sends the typed Update itself: when the tree moves a value at a path one of the graphic's
// declared fields is bound to, the envelope the graphic last aired (control/airState.ts
// `typedAired`) goes again with its bound fields read from the new tree by the typed target
// adapter (`decide`, control/typedSend.ts `typedSendFor`), as one `{t:'update', data:{}, typed}`.
//
// What the graphic airs is the base, never its cue as it is now: an edit typed into the cue after
// the Take still waits for ✎ Update, as for a native cue. A follow goes only when the TREE moved
// at a bound path since this page last looked, never because air moved: a page whose tree is a
// moment older than another page's send would otherwise send its older value back. The first look
// at a graphic sets that baseline and sends nothing (its Take carried the tree of that moment).
// The same follow on another open page of a published production sends the same values; one that
// has heard the other's send first finds them on air and sends nothing.
//
// Pure: scripts/typed-follow.test.mjs drives it.

import type { TypedSend, TypedValues } from '../model/ografTyped.ts';

/** What one pass reads, all of it from the page's newest state. */
export interface TypedFollowFacts {
  /** The typed envelope each graphic last aired. */
  typedAired: Readonly<Record<string, TypedValues>>;
  /** The tree's values at a graphic's bound declared fields, by field (absent: nothing bound). */
  boundOf: (graphic: string) => Readonly<Record<string, unknown>> | null;
  /** The send for this aired envelope with its bound fields from the newest tree. */
  decide: (graphic: string, aired: TypedValues) => TypedSend;
  /** Whether the tree can be read at all: a published tree still loading is not a change. */
  readable: boolean;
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

export function createTypedFollow(): { pass: (facts: TypedFollowFacts, io: TypedFollowIo) => void } {
  /** Per graphic: the bound values this page last saw in the tree, and the refusal it last said. */
  const seen = new Map<string, string>();
  const said = new Map<string, string>();
  return {
    pass: (facts, io) => {
      for (const graphic of [...seen.keys()]) {
        if (!(graphic in facts.typedAired)) {
          seen.delete(graphic);
          said.delete(graphic);
        }
      }
      if (!facts.readable) return;
      for (const [graphic, aired] of Object.entries(facts.typedAired)) {
        const bound = facts.boundOf(graphic);
        if (!bound || Object.keys(bound).length === 0) continue;
        const now = canonical(bound);
        const was = seen.get(graphic);
        seen.set(graphic, now);
        if (was === undefined || was === now) continue;
        const send = facts.decide(graphic, aired);
        if (send.status === 'refused') {
          if (said.get(graphic) !== send.reason) io.refused(graphic, send.reason);
          said.set(graphic, send.reason);
          continue;
        }
        said.delete(graphic);
        if (send.status === 'ok' && canonical(send.typed.values) !== canonical(aired.values)) io.send(graphic, send.typed);
      }
    },
  };
}
