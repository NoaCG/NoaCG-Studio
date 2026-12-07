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
// older than another's never sends its older value back.
//
// A RELOAD KEEPS IT (#3085). Every command carries its tab's instance id (control/livePath.ts
// `snd.i`, kept in session storage), and the boot reads the log's last rows (`restore`): a graphic
// whose newest typed command came from this tab is this page's again. A duplicated tab copies that
// id, so the page first proves it is the only one holding it: it holds a Web Lock named for the
// production and the id while it is open (`holdTabAlone`), and a graphic restored by the id alone
// follows only once that lock is this page's. The page that duplicated keeps the lock, so the copy
// follows nothing it did not air itself. A page opened in another tab, or after the Take's row left
// the boot's read (`LOG_HISTORY_SPAN`), follows nothing until its own next Take or Update; nor does
// any page once the following page is closed (a plan for that is on #3085).
//
// A published tree that holds an operator's write the server has not answered yet is not followed
// (`readable`): it is not the production's until it lands.
//
// The follow asks again at every pass: a refusal (an output that cannot read typed data yet, a
// value the schema refuses) is said once per reason and tried again when anything changes.
//
// The follow is pure: scripts/typed-follow.test.mjs drives it.

import { canonicalJson, type TypedSend, type TypedValues } from '../model/ografTyped.ts';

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
  /** Answers whether the send left; one that did not is tried again at the next pass. */
  send: (graphic: string, typed: TypedValues) => Promise<boolean>;
  /** A follow the send refused (an invalid value, an output that cannot read typed data). */
  refused: (graphic: string, reason: string) => void;
}

type Heard = readonly { graphic: string; msg: unknown }[];

export interface TypedFollow {
  /** Commands heard back on the log: a typed update says which page aired that graphic's data. */
  heard: (items: Heard, mine: (msg: unknown) => boolean) => void;
  /** The boot's read of the log, once, before anything is heard: `tab` says a command came from this
   *  tab before a reload, which counts once `alone` says no other page holds the tab's id. */
  restore: (items: Heard, mine: (msg: unknown) => boolean, tab: (msg: unknown) => boolean) => void;
  /** Whether this page alone holds its tab's id (`holdTabAlone`). */
  alone: (alone: boolean) => void;
  pass: (facts: TypedFollowFacts, io: TypedFollowIo) => void;
}

export function createTypedFollow(): TypedFollow {
  /** The graphics whose typed data this page's own command last aired (published). */
  const own = new Set<string>();
  /** The commands already heard, by id: a command arrives on two roads (the broadcast and the
   *  durable row), and its late copy must not undo a newer hand-over. Bounded, oldest first. */
  const heardIds = new Set<string>();
  /** Per graphic, the refusal last said, so a refusal is said once. */
  const said = new Map<string, string>();
  /** Per graphic, the values a send of this page carries that air does not show yet (a published
   *  send can air here only at its echo): the same values are not sent twice meanwhile. */
  const pending = new Map<string, string>();
  /** The graphics owned by the tab's id alone, waiting for `alone` to say whether they count. */
  const unproven = new Set<string>();
  /** Whether this page alone holds its tab's id; null until the lock answers. */
  let holdsTab: boolean | null = null;
  /** A restore after anything was heard would bring back what a newer command handed over. */
  let started = false;
  /** Each typed update once, in log order, the newest deciding who aired it. */
  const decide = (items: Heard, who: (msg: unknown) => 'own' | 'tab' | 'other') => {
    for (const { graphic, msg } of items) {
      const m = msg as { t?: unknown; typed?: unknown; oid?: unknown } | null;
      if (m?.t !== 'update' || m.typed === undefined) continue;
      if (typeof m.oid === 'string') {
        if (heardIds.has(m.oid)) continue;
        heardIds.add(m.oid);
        if (heardIds.size > 400) heardIds.delete(heardIds.values().next().value as string);
      }
      const by = who(msg);
      unproven.delete(graphic);
      if (by === 'other' || (by === 'tab' && holdsTab === false)) own.delete(graphic);
      else own.add(graphic);
      if (by === 'tab' && holdsTab === null) unproven.add(graphic);
    }
  };
  return {
    heard: (items, mine) => {
      started = true;
      decide(items, (msg) => (mine(msg) ? 'own' : 'other'));
    },
    restore: (items, mine, tab) => {
      if (started) return;
      started = true;
      decide(items, (msg) => (mine(msg) ? 'own' : tab(msg) ? 'tab' : 'other'));
    },
    alone: (alone) => {
      holdsTab = alone;
      if (!alone) for (const graphic of unproven) own.delete(graphic);
      unproven.clear();
    },
    pass: (facts, io) => {
      for (const graphic of [...said.keys()]) if (!(graphic in facts.typedAired)) said.delete(graphic);
      for (const graphic of [...pending.keys()]) if (!(graphic in facts.typedAired)) pending.delete(graphic);
      if (!facts.readable) return;
      for (const [graphic, aired] of Object.entries(facts.typedAired)) {
        if (!facts.unpublished && (!own.has(graphic) || unproven.has(graphic))) continue;
        const send = facts.decide(graphic, aired);
        // Nothing moved: nothing to send, and nothing to refuse.
        const values = send.status === 'ok' ? canonicalJson(send.typed.values) : null;
        if (send.status === 'none' || values === canonicalJson(aired.values)) {
          said.delete(graphic);
          pending.delete(graphic);
          continue;
        }
        if (values !== null && pending.get(graphic) === values) continue;
        const reason = send.status === 'refused' ? send.reason : facts.outputs();
        if (reason !== null) {
          if (said.get(graphic) !== reason) io.refused(graphic, reason);
          said.set(graphic, reason);
          continue;
        }
        said.delete(graphic);
        if (send.status !== 'ok' || values === null) continue;
        pending.set(graphic, values);
        void io.send(graphic, send.typed).then((left) => {
          if (!left && pending.get(graphic) === values) pending.delete(graphic);
        });
      }
    },
  };
}

/**
 * Holds a Web Lock named `name` while `until` is not aborted, and answers whether it got it within
 * `waitMs`. A reloaded page gets it once the page it replaces has gone (the wait covers the moment
 * between); a duplicated tab finds it held by the page it copied. No Locks API proves nothing: false.
 */
export function holdTabAlone(name: string, until: AbortSignal, waitMs = 2000): Promise<boolean> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks || until.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const wait = new AbortController();
    const timer = setTimeout(() => wait.abort(), waitMs);
    until.addEventListener('abort', () => wait.abort(), { once: true });
    locks
      .request(name, { signal: wait.signal }, () => {
        clearTimeout(timer);
        resolve(true);
        return new Promise<void>((release) => {
          if (until.aborted) release();
          else until.addEventListener('abort', () => release(), { once: true });
        });
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(false);
      });
  });
}
