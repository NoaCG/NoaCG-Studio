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
// A RELOAD KEEPS IT (#3085). The tab keeps, in session storage, the log id of its own last typed
// command per graphic (`tabMemory`), and the boot reads that graphic's rows from there to the head it
// resolved (`restoreTab`): the graphic is this page's again unless a newer typed command from
// elsewhere follows it. The log id is known only once the command's row comes back, and a reload can
// come first (#4021), so the tab also keeps the ids its typed commands leave with (`sending`): a row
// carrying one is this tab's, read at the boot or heard after it.
//
// A duplicated tab copies that storage, so the copy drops it when it finds the mark an open page
// keeps there (`openTabPage`), and takes a follow-lock id of its own (#3098). A page restores only
// while it holds a Web Lock named for the production and that id (`holdTabAlone`): a copy made while
// the mark was gone (the page it copied in the back-forward cache) keeps both, and the lock decides
// between the two pages. A reload clears the mark and frees the lock as the old page goes, and the
// new page keeps the id. A page opened in another tab follows nothing until its own next Take or
// Update, nor does any page once the following page is closed (a plan for that is on #3085).
//
// THE SERVER FOLLOWS WHAT A PAGE MARKS (#3085, migration 0139). A page whose boot probe found the
// server's follow (`hostedTypedFollowReady`) marks its typed Take and Update on a published
// production with `follow` (`typedFollowMark`): the bound fields' declared nodes, which the server
// checks values against. The server then writes the typed update after every tree write, any page
// or none open, and no page follows that graphic: a marked command is never this page's to follow,
// so page and server never both write for one command. A page that probed nothing (0139 held, an
// older database) marks nothing and follows its own commands as above. An open page still says why
// the newest tree cannot go to such a graphic (`refused`), and sends nothing.
//
// A RE-IMPORT WITH A NEW SCHEMA STOPS THE SERVER'S FOLLOW (#3278, migration 0143). The envelope a
// marked command airs carries the content hash of the schema it was made for, and every publish
// writes each graphic's declared hash on its panel entry (`typedSchema`). The server writes nothing
// for an envelope made for another schema than the published one, as this page refuses it
// ("made for another version", `typedValuesFault`) and says so. Neither writes until a new Take.
// So a Take is marked only when the published panel names this page's declared schema for that
// graphic (`schemaPublished`, #3287; control/publishedSchemas.ts holds the panel the page knows). A
// Take made between a re-import and its publish, or before the page has read the newest publication,
// is this page's to follow; its next send after that hands it over.
//
// A published tree that holds an operator's write the server has not answered yet is not followed
// (`readable`): it is not the production's until it lands.
//
// An unpublished production that still holds the seed it started from follows only the fields
// connected, or pointed at another value, since (`connectedSince`, #4066), one pointed back included
// (`stillConnected`): connecting a field is the operator's act, while the seed never overwrites by
// itself what is on air. The first change of any value makes the tree the production's, and every
// bound field follows it again.
//
// The follow asks again at every pass: a refusal (an output that cannot read typed data yet, a
// value the schema refuses) is said once per reason and tried again when anything changes.
//
// The follow is pure, and so is the restore given its read: scripts/typed-follow.test.mjs drives them.

import { canonicalJson, isRecord, put, TYPED_FOLLOW_VERSION, type DeclaredRead, type TypedFollowMark, type TypedNode, type TypedSend, type TypedValues } from '../model/ografTyped.ts';
import type { ProductionBindings } from '../model/productionData.ts';
import { mintOid, oidOf } from './commandRoads.ts';
import { CONTROL_TAIL_PAGE } from './logFollow.ts';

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

/** Which of a production's connected fields read another path now than in `before`: the ones the
 *  follow may send while the tree is still the untouched seed. A graphic with none is left out. */
export function connectedSince(before: ProductionBindings | undefined, now: ProductionBindings | undefined): ProductionBindings {
  const out: ProductionBindings = {};
  for (const [graphic, fields] of Object.entries(now ?? {})) {
    const was = entryOf(before, graphic);
    const moved = Object.entries(fields).filter(([field, path]) => entryOf(was, field) !== path);
    if (moved.length > 0) out[graphic] = Object.fromEntries(moved);
  }
  return out;
}

/** `before` without the fields that read another path in `now`, or none: once a field was moved it is
 *  the operator's for as long as the seed is held, also when it is pointed back. */
export function stillConnected(before: ProductionBindings | undefined, now: ProductionBindings | undefined): ProductionBindings {
  const same = (graphic: string, field: string, path: string) => entryOf(entryOf(now, graphic), field) === path;
  return Object.fromEntries(Object.entries(before ?? {}).map(([graphic, fields]) => [graphic, Object.fromEntries(Object.entries(fields).filter(([field, path]) => same(graphic, field, path)))]));
}

type Heard = readonly { graphic: string; msg: unknown; id?: number }[];

/** Where a tab keeps, across a reload, its own last typed commands per graphic: the log id of the
 *  last one heard back on its row, and the command ids of those sent and not heard back yet. */
export interface TabMemory {
  kept: () => Record<string, number>;
  /** This row's id, and nothing more owed for its command `oid` or one sent before it. */
  keep: (graphic: string, id: number, oid?: string) => void;
  sent: () => Record<string, string[]>;
  send: (graphic: string, oid: string) => void;
}

/** The session storage a page's memory lives in, and the window whose leaving it hears. */
export interface TabStorage {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  on: (event: 'pagehide' | 'pageshow', listener: () => void) => () => void;
}

export interface TypedFollow {
  /** This page's commands as they leave, their ids minted: the tab keeps its typed ones' ids. */
  sending: (items: Heard) => void;
  /** Commands heard back on the log: a typed update says which page aired that graphic's data. */
  heard: (items: Heard, mine: (msg: unknown) => boolean) => void;
  /** The boot's read of one graphic's rows from this tab's own last typed command, oldest first:
   *  that row, and any this tab sent, is this page's again; a newer one from elsewhere hands it over.
   *  Anything heard live for that graphic is newer and stands. */
  restore: (graphic: string, rows: Heard) => void;
  /** Whether this page alone holds its tab's lock (`holdTabAlone`). */
  alone: (alone: boolean) => void;
  pass: (facts: TypedFollowFacts, io: TypedFollowIo) => void;
}

/** Whether a command is marked for the server's follow (migration 0139), as the server reads it:
 *  a values envelope of version 1 with a mark of this version, the shape
 *  `control_typed_follow_values` writes for. No page follows it. Any other shape is the page's, so
 *  a mark the server cannot write for never leaves the graphic to nobody. */
const serverFollows = (msg: unknown) => {
  const m = msg as { follow?: { v?: unknown; nodes?: unknown } | null; typed?: { v?: unknown; kind?: unknown; values?: unknown } | null } | null;
  return m?.follow?.v === TYPED_FOLLOW_VERSION && isRecord(m.follow.nodes) && m.typed?.v === 1 && m.typed.kind === 'values' && isRecord(m.typed.values);
};

/** The largest mark a command carries: a bigger one (a long declared list) is not sent, and the
 *  page follows that command itself, as before #3085. */
export const TYPED_FOLLOW_MAX_BYTES = 16384;

/** What the server's check reads of a node: the shape and the bounds, never the words. */
function markNode(node: TypedNode): TypedFollowMark['nodes'][string] {
  const out: Record<string, unknown> = { type: node.type };
  for (const key of ['enum', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems', 'colour'] as const) {
    if (node[key] !== undefined) out[key] = node[key];
  }
  if (node.closed) out.closed = true;
  if (node.items) out.items = markNode(node.items);
  if (node.properties) out.properties = node.properties.map((p) => ({ key: p.key, required: p.required, node: markNode(p.node) }));
  return out as TypedFollowMark['nodes'][string];
}

/**
 * The mark a Take or an Update of this graphic carries so the server follows it (migration 0139):
 * every declared field's node, so a field bound after the Take follows too (the server reads the
 * bindings as they are). Null for a graphic that declares no field, or a mark over
 * TYPED_FOLLOW_MAX_BYTES: that command goes unmarked, and the page follows it.
 */
export function typedFollowMark(declared: DeclaredRead): TypedFollowMark | null {
  if (declared.status !== 'ok' || !declared.fields) return null;
  // A declaration is read once and never changed in place (ografTyped.ts `readOgrafDeclared`), and
  // every render's Take refusals ask for its mark.
  const known = marks.get(declared);
  if (known !== undefined) return known;
  const mark = markOf(declared.fields);
  marks.set(declared, mark);
  return mark;
}

const marks = new WeakMap<DeclaredRead, TypedFollowMark | null>();

function markOf(fields: TypedNode): TypedFollowMark | null {
  const nodes: TypedFollowMark['nodes'] = {};
  // Own properties, so a field named `__proto__` is marked too (plain assignment drops it).
  for (const { key, node } of fields.properties ?? []) put(nodes, key, markNode(node));
  if (Object.keys(nodes).length === 0) return null;
  const mark: TypedFollowMark = { v: TYPED_FOLLOW_VERSION, nodes };
  return new TextEncoder().encode(JSON.stringify(mark)).length > TYPED_FOLLOW_MAX_BYTES ? null : mark;
}

/** What decides whether a Take or an Update is handed to the server. */
export interface TypedMarkFacts {
  /** Published: the server has the production's tree and outputs. */
  published: boolean;
  /** The backend answered the probe (`watchServerFollow`). */
  serverFollows: boolean;
  /** The page's tree holds an operator's write the server has not answered: a Take made from it
   *  stays the page's, or the server would put the older tree back at once. */
  optimistic: boolean;
  /** The published panel names this declaration's schema for the graphic (`schemaPublished`): the
   *  server checks a follow against it (migration 0143) and writes nothing for another. */
  schemaPublished: boolean;
  declared: DeclaredRead;
}

/** The mark a typed command of this page carries, or null when the page keeps its follow. The
 *  follow's own sends carry it too, so a graphic the page took before the probe answered is handed
 *  to the server at its next send. */
export function serverFollowMark(facts: TypedMarkFacts): TypedFollowMark | null {
  return facts.published && facts.serverFollows && !facts.optimistic && facts.schemaPublished ? typedFollowMark(facts.declared) : null;
}

/** A Take's or an Update's typed send with the server's mark when the server takes its follow, or
 *  as it was: the page then follows it as before. */
export function withServerFollow(send: TypedSend, facts: TypedMarkFacts): TypedSend {
  if (send.status !== 'ok') return send;
  const follow = serverFollowMark(facts);
  return follow ? { ...send, follow } : send;
}

/** Asks the backend once whether it follows marked typed commands (`ask`, hostedControl.ts
 *  `hostedTypedFollowReady`) and says the answer, unless cancelled first. False until then. */
export function watchServerFollow(ask: () => Promise<boolean>, answer: (ready: boolean) => void): () => void {
  let current = true;
  answer(false);
  void ask().then(
    (ready) => current && answer(ready),
    () => current && answer(false),
  );
  return () => {
    current = false;
  };
}

export function createTypedFollow(memory: TabMemory | null = null): TypedFollow {
  /** The graphics whose typed data this page's own command last aired (published). */
  const own = new Set<string>();
  /** The graphics whose last typed command is marked: the server follows them (published). */
  const served = new Set<string>();
  /** The commands already heard, by id: a command arrives on two roads (the broadcast and the
   *  durable row), and its late copy must not undo a newer hand-over. Bounded, oldest first. */
  const heardIds = new Set<string>();
  /** Per graphic, the refusal last said, so a refusal is said once. */
  const said = new Map<string, string>();
  /** Per graphic, the values a send of this page carries that air does not show yet (a published
   *  send can air here only at its echo): the same values are not sent twice meanwhile. */
  const pending = new Map<string, string>();
  /** The graphics a typed command was heard for live: a restore never overrides those. */
  const heardLive = new Set<string>();
  /** The graphics owned by a restore, waiting for `alone` to say whether they count. */
  const unproven = new Set<string>();
  /** Whether this page alone holds its tab's lock; null until the lock answers. */
  let holdsTab: boolean | null = null;
  /** Each typed update once, in log order, the newest deciding who aired it. */
  const decide = (items: Heard, who: (item: Heard[number]) => 'own' | 'tab' | 'other') => {
    for (const item of items) {
      const { graphic, msg } = item;
      const m = msg as { t?: unknown; typed?: unknown; oid?: unknown } | null;
      if (m?.t !== 'update' || m.typed === undefined) continue;
      if (typeof m.oid === 'string') {
        if (heardIds.has(m.oid)) continue;
        heardIds.add(m.oid);
        if (heardIds.size > 400) heardIds.delete(heardIds.values().next().value as string);
      }
      unproven.delete(graphic);
      if (serverFollows(m)) {
        own.delete(graphic);
        served.add(graphic);
        continue;
      }
      served.delete(graphic);
      const by = who(item);
      if (by === 'other' || (by === 'tab' && holdsTab === false)) own.delete(graphic);
      else own.add(graphic);
      if (by === 'tab' && holdsTab === null) unproven.add(graphic);
    }
  };
  /** Whether this tab sent this command, before a reload too. */
  const tabSent = (graphic: string, msg: unknown) => {
    const oid = oidOf(msg);
    return oid !== null && !!entryOf(memory?.sent(), graphic)?.includes(oid);
  };
  return {
    sending: (items) => {
      for (const { graphic, msg } of items) {
        const m = msg as { t?: unknown; typed?: unknown } | null;
        const oid = oidOf(msg);
        if (m?.t === 'update' && m.typed !== undefined && !serverFollows(m) && oid) memory?.send(graphic, oid);
      }
    },
    heard: (items, mine) => {
      // Read before the ids below are kept, which settles them in the tab's memory.
      const by = new Map(items.map((item) => [item, mine(item.msg) ? 'own' : tabSent(item.graphic, item.msg) ? 'tab' : 'other'] as const));
      // The durable row's id, even when its broadcast copy came first and decided already.
      for (const item of items) {
        const { graphic, msg, id } = item;
        const m = msg as { t?: unknown; typed?: unknown } | null;
        if (m?.t !== 'update' || m.typed === undefined) continue;
        // Live beats the boot's restore, a marked command too.
        heardLive.add(graphic);
        if (!serverFollows(m) && typeof id === 'number' && by.get(item) !== 'other') memory?.keep(graphic, id, oidOf(msg) ?? undefined);
      }
      decide(items, (item) => by.get(item) ?? 'other');
    },
    restore: (graphic, rows) => {
      if (heardLive.has(graphic)) return;
      const kept = entryOf(memory?.kept(), graphic);
      const sent = rows.filter(({ graphic: g, msg }) => g === graphic && tabSent(g, msg));
      decide(rows, (row) => ((row.graphic === graphic && row.id === kept) || sent.includes(row) ? 'tab' : 'other'));
      // Its log id is known now, for the next reload.
      const last = sent[sent.length - 1];
      if (last?.id !== undefined) memory?.keep(graphic, last.id, oidOf(last.msg) ?? undefined);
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
        // The server sends a marked graphic; this page only says why the newest tree cannot go.
        const toServer = !facts.unpublished && served.has(graphic);
        if (!facts.unpublished && !toServer && (!own.has(graphic) || unproven.has(graphic))) continue;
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
        if (toServer || send.status !== 'ok' || values === null) continue;
        pending.set(graphic, values);
        void io.send(graphic, send.typed).then((left) => {
          if (!left && pending.get(graphic) === values) pending.delete(graphic);
        });
      }
    },
  };
}

/** A graphic's own entry: one may be named `constructor`. */
const entryOf = <T>(all: Record<string, T> | undefined, graphic: string): T | undefined =>
  all && Object.prototype.hasOwnProperty.call(all, graphic) ? all[graphic] : undefined;
const memoryKey = (showId: string) => `noacg-typed-follow:${showId}`;
const sentKey = (showId: string) => `${memoryKey(showId)}:sent`;
/** The most graphics a tab remembers, and the most unanswered command ids for each. */
const KEPT_GRAPHICS = 32;
const KEPT_SENT = 64;
const tryIt = <T>(run: () => T, fallback: T): T => {
  try {
    return run();
  } catch {
    return fallback;
  }
};

/** The tab's memory for one production, in session storage: it survives a reload of the tab.
 *  Storage that throws keeps nothing. */
export function tabMemory(showId: string, tab: TabStorage | null = browserTab()): TabMemory {
  const read = <T>(key: string, is: (value: unknown) => value is T): Record<string, T> => {
    const found: unknown = tryIt(() => JSON.parse(tab?.storage.getItem(key) ?? '{}'), {});
    const own = found && typeof found === 'object' ? Object.entries(found).filter((e): e is [string, T] => is(e[1])) : [];
    return Object.fromEntries(own);
  };
  /** The graphic's value, newest last. Nothing to keep it in: a reload follows nothing, as before #3085. */
  const write = <T>(key: string, all: Record<string, T>, graphic: string, value: T) => {
    const next = { ...all };
    delete next[graphic];
    next[graphic] = value;
    tryIt(() => tab?.storage.setItem(key, JSON.stringify(Object.fromEntries(Object.entries(next).slice(-KEPT_GRAPHICS)))), undefined);
  };
  const kept = () => read(memoryKey(showId), (v): v is number => typeof v === 'number');
  const sent = () => read(sentKey(showId), (v): v is string[] => Array.isArray(v) && v.every((oid) => typeof oid === 'string'));
  return {
    kept,
    keep: (graphic, id, oid) => {
      write(memoryKey(showId), kept(), graphic, id);
      const all = sent();
      const oids = entryOf(all, graphic) ?? [];
      const at = oid === undefined ? -1 : oids.indexOf(oid);
      if (at >= 0) write(sentKey(showId), all, graphic, oids.slice(at + 1));
    },
    sent,
    send: (graphic, oid) => {
      const all = sent();
      write(sentKey(showId), all, graphic, [...(entryOf(all, graphic) ?? []), oid].slice(-KEPT_SENT));
    },
  };
}

/** A production page open in its tab: the Web Lock its follow holds (`holdTabAlone`), and its close. */
export interface TabPage {
  lock: string;
  close: () => void;
}

const freshLockId = () => mintOid().replace(/[^a-z0-9]/g, '').slice(0, 16);
const LOCK_ID = /^[a-z0-9]{8,32}$/;

/**
 * A production page opens in its tab: before the boot restores anything. A duplicated tab starts
 * with a copy of the tab's memory, of its follow-lock id, and of the mark an open page keeps beside
 * them; a page going takes its mark with it (a reload too). So a page that finds the mark is a copy
 * of a page still open: it drops the memory, which its tab never aired, and takes a fresh lock id,
 * so its own reload later finds its own lock free. Any other page keeps the tab's id. Storage that
 * throws keeps nothing: an id for this page alone. A copy whose storage reads but cannot write
 * keeps the copied id, and the lock decides between the two pages as before #3098.
 */
export function openTabPage(showId: string, tab: TabStorage | null = browserTab()): TabPage {
  const key = memoryKey(showId);
  const name = (id: string) => `${key}:${id}`;
  if (!tab) return { lock: name(freshLockId()), close: () => {} };
  const open = `${key}:open`;
  const lockKey = `${key}:lock`;
  const mark = () => tryIt(() => tab.storage.setItem(open, '1'), undefined);
  const unmark = () => tryIt(() => tab.storage.removeItem(open), undefined);
  const copy = tryIt(() => tab.storage.getItem(open) === '1', false);
  // A copy that could not drop the memory keeps the copied id: the lock still refuses it.
  const dropped = copy && tryIt(() => (tab.storage.removeItem(key), tab.storage.removeItem(sentKey(showId)), true), false);
  const kept = dropped ? null : tryIt(() => tab.storage.getItem(lockKey), null);
  const id = kept && LOCK_ID.test(kept) ? kept : freshLockId();
  if (id !== kept) tryIt(() => tab.storage.setItem(lockKey, id), undefined);
  mark();
  // Into the back-forward cache and out again: the same page, open again.
  const offs = [tab.on('pagehide', unmark), tab.on('pageshow', mark)];
  return {
    lock: name(id),
    close: () => {
      for (const off of offs) off();
      unmark();
    },
  };
}

function browserTab(): TabStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return {
      storage: window.sessionStorage,
      on: (event, listener) => {
        window.addEventListener(event, listener);
        return () => window.removeEventListener(event, listener);
      },
    };
  } catch {
    return null;
  }
}

/**
 * The boot's restore: each graphic the tab's memory names, read from its kept row to `upTo` (the
 * head the boot resolved; the live follow starts there). A read that failed, that does not start at
 * the kept row, or that stopped short of `upTo` restores nothing for that graphic, unless this tab
 * sent for it and never heard the row back: then its newest rows (`after` null) say.
 */
export async function restoreTab(
  follow: TypedFollow,
  memory: TabMemory,
  upTo: number,
  /** Null when the read failed: that graphic is not restored (not known, never "no rows"). */
  read: (graphic: string, after: number | null) => Promise<readonly { graphic: string; msg: unknown; id: number }[] | null>,
): Promise<void> {
  const kept = memory.kept();
  const sent = memory.sent();
  await Promise.all(
    remembered(memory).map(async (graphic) => {
      const id = entryOf(kept, graphic);
      if (id !== undefined) {
        if (id > upTo) return;
        const rows = await read(graphic, id - 1);
        if (rows?.[0]?.id === id && (rows.length < CONTROL_TAIL_PAGE || rows[rows.length - 1].id >= upTo)) {
          follow.restore(graphic, rows.filter((row) => row.id <= upTo));
          return;
        }
      }
      if (!entryOf(sent, graphic)?.length) return;
      const newest = await read(graphic, null);
      if (newest) follow.restore(graphic, newestRows(newest, graphic, upTo));
    }),
  );
}

/** The graphics a tab's memory names: a row of its own kept, or a command sent and not heard back. */
const remembered = (memory: TabMemory) => [
  ...new Set([
    ...Object.keys(memory.kept()),
    ...Object.entries(memory.sent())
      .filter(([, oids]) => oids.length > 0)
      .map(([graphic]) => graphic),
  ]),
];

/** A graphic's newest rows as a restore takes them: oldest first, none past the boot's head. */
const newestRows = <Row extends { graphic: string; id: number }>(rows: readonly Row[], graphic: string, upTo: number) =>
  rows.filter((row) => row.graphic === graphic && row.id <= upTo).sort((a, b) => a.id - b.id);

/**
 * A reloaded page learns which typed graphics on air the server follows: the tab memory never
 * keeps a marked command (`heard`), so `restoreTab` reads nothing for them, and without this the
 * page would not say why the newest tree cannot go to such a graphic. For each graphic in `onAir`
 * the memory does not hold, its newest rows (`read`) are decided as another screen's: a marked
 * command hands the graphic to the server, any other leaves it to nobody on this page, as before.
 * It never makes this page a writer. A read that failed (null) learns nothing.
 */
export async function restoreServed(
  follow: TypedFollow,
  memory: TabMemory | null,
  onAir: readonly string[],
  upTo: number,
  read: (graphic: string) => Promise<readonly { graphic: string; msg: unknown; id: number }[] | null>,
): Promise<void> {
  const known = new Set(memory ? remembered(memory) : []);
  await Promise.all(
    onAir
      .filter((graphic) => !known.has(graphic))
      .map(async (graphic) => {
        const rows = await read(graphic);
        if (rows) follow.restore(graphic, newestRows(rows, graphic, upTo));
      }),
  );
}

/**
 * Holds a Web Lock named `name` while `until` is not aborted, and answers whether it got it within
 * `waitMs`. A reloaded page gets it once the page it replaces has gone (the wait covers the moment
 * between); a duplicated tab that kept the copied id (`openTabPage`) finds it held by the page it
 * copied. No Locks API proves nothing: false.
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
