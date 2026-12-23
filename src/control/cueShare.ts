/**
 * ONE SET OF VALUES ACROSS PRODUCTION PAGES (issue #783).
 *
 * Two operators on one published production: one fixes the quiz's answer key on a phone, the other
 * presses Reveal on the dashboard. Reveal's payload is the on-air cue's values as the dashboard holds
 * them (graphicVerbs.ts `airValues`), and the dashboard only learns of the phone's edit on its next
 * sync pass: a window focus at most every 30 s for a personal production, a 15 s poll for a team one.
 * A dashboard that stays focused could reveal the old key.
 *
 * So each page announces on the live log that its saved copy moved, and every other page pulls at
 * once. The announcement carries no values: the saved production stays the one record, and sync
 * stays its only writer, with its own merge, undo and author checks. A live press made while a pull
 * is owed waits for it, so Reveal sends what the other page saved.
 *
 * The announcement rides `control_stage` under a graphic name no graphic has (`SHARE_GRAPHIC`): a
 * `staged` row every page follows and every renderer ignores (outputRecovery.ts, livePath.ts). It
 * carries a short hash of the production's cues (`cuesHash`). A page announces after its sync
 * confirms, and only when its cues differ from the last hash seen on the log; a page that hears a
 * hash matching what it holds does not pull. So a change a page pulled is never announced again,
 * whoever wrote it and however it arrived, and a write made during a pull is announced all the
 * same. At most one announcement a second, so typing costs little of the command budget.
 *
 * Plain module with injected io, so `scripts/cue-share.test.mjs` runs it in Node.
 */
import { canonicalJson } from '../model/ografTyped.ts';
import type { JsonValue } from '../model/productionData.ts';

/** The `staged` buffer's key for the announcement: no graphic name starts with '@'. */
export const SHARE_GRAPHIC = '@share';

/** The shortest gap between two announcements of one page. */
export const ANNOUNCE_GAP_MS = 1000;

/** The longest a live press waits for an owed pull before it goes with what the page holds. */
export const PRESS_WAIT_MS = 2000;

/** A pull that has not answered by then is given up, so a stalled link cannot hold every later
 *  press for the full wait; an announcement heard after it pulls afresh. */
export const PULL_GIVE_UP_MS = 15_000;

export interface CueShareIo {
  /** Write the announcement to the live log. Unpublished, nothing to write to: return null. */
  stage: (data: Record<string, string>) => Promise<unknown> | null;
  /** Pull the production's saved copy (account or team sync). */
  pull: () => Promise<unknown>;
  /** Resolves once the page has rendered what the pull brought, so a verb reads it. */
  rendered: () => Promise<void>;
  /** `cuesHash` of the production's cues as this page holds them now. */
  hash: () => string;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  /** The clock; `Date.now` when not given. */
  now?: () => number;
}

export interface CueShare {
  /** This page's sync has confirmed: announce its cues if the log has not seen them. */
  saved: () => void;
  /** A row from the live log. */
  heard: (graphic: string, msg: { t: string; data?: Record<string, string> }) => void;
  /** Resolves when no pull is owed (true), or after `PRESS_WAIT_MS` (false), whichever comes
   *  first: a pull that takes longer lets the press go with what the page holds rather than hold
   *  the show, and the page says so. */
  settled: () => Promise<boolean>;
  /** Drop an announcement still waiting for its gap (the page is going). */
  dispose: () => void;
}

export function createCueShare(pageId: string, io: CueShareIo): CueShare {
  const now = io.now ?? (() => Date.now());
  let rev = 0;
  let lastAnnounced = -Infinity;
  let announceTimer: unknown = null;
  /** Each announcing page's newest announcement heard: its own count only grows. */
  const heardRevs = new Map<string, number>();
  /** The newest cues hash seen on the log, this page's own included. Null at first: a page that
   *  opens holding edits not yet pushed announces them once they confirm, and a page that holds
   *  what the others hold costs them no pull, since the hash matches. */
  let lastLog: string | null = null;
  /** The last hash this page announced, kept while its cues stay as they were. Two pages whose
   *  hashes never agree (a value stored differently) would otherwise answer each other's pulls
   *  with announcements for ever; one that has not changed announces nothing new. */
  let ownAnnounced: string | null = null;
  /** This page's cues hash when last looked at, to see that they changed. */
  let looked: string | null = null;
  const look = () => {
    const hash = io.hash();
    if (hash !== looked) ownAnnounced = null;
    looked = hash;
    return hash;
  };
  /** The owed pull, then the render of what it brought; null when none is owed. */
  let pulling: Promise<void> | null = null;
  let pullAgain = false;

  const announce = () => {
    announceTimer = null;
    const hash = look();
    if (hash === lastLog || hash === ownAnnounced) return;
    lastLog = hash;
    ownAnnounced = hash;
    lastAnnounced = now();
    rev += 1;
    const sent = io.stage({ '@by': pageId, '@rev': `${pageId}:${rev}`, '@hash': hash });
    // An announcement that fails is a pull the other page makes later on its own; nothing to report.
    if (sent) void Promise.resolve(sent).catch(() => {});
  };

  const pull = () => {
    if (pulling) {
      pullAgain = true;
      return;
    }
    const run = async () => {
      do {
        pullAgain = false;
        let giveUp: unknown;
        await Promise.race([
          io.pull().catch(() => {}),
          new Promise<void>((resolve) => (giveUp = io.setTimeout(resolve, PULL_GIVE_UP_MS))),
        ]);
        io.clearTimeout(giveUp);
        await io.rendered();
      } while (pullAgain);
    };
    pulling = run().finally(() => {
      pulling = null;
    });
  };

  return {
    saved: () => {
      if (announceTimer !== null) return;
      const wait = lastAnnounced + ANNOUNCE_GAP_MS - now();
      if (wait <= 0) announce();
      else announceTimer = io.setTimeout(announce, wait);
    },
    heard: (graphic, msg) => {
      if (graphic !== SHARE_GRAPHIC || msg.t !== 'staged') return;
      const by = msg.data?.['@by'];
      const at = msg.data?.['@rev'];
      // This page's own echo, a row heard on both roads, or a replay after a reconnect.
      const n = Number(at?.slice(at.lastIndexOf(':') + 1));
      if (!by || !Number.isFinite(n) || by === pageId || n <= (heardRevs.get(by) ?? 0)) return;
      heardRevs.set(by, n);
      const hash = msg.data?.['@hash'] ?? null;
      lastLog = hash;
      // Already what this page holds: nothing to pull.
      if (hash !== null && hash === look()) return;
      pull();
    },
    settled: () => {
      if (!pulling) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        const timer = io.setTimeout(() => resolve(false), PRESS_WAIT_MS);
        void pulling!.then(() => {
          io.clearTimeout(timer);
          resolve(true);
        });
      });
    },
    dispose: () => {
      if (announceTimer !== null) io.clearTimeout(announceTimer);
      announceTimer = null;
    },
  };
}

/** A short, stable hash of a production's cues as a press reads them (id, label, values, typed data,
 *  place, size and style), the same on every page that holds the same cues. 32-bit FNV-1a over their
 *  JSON, in hex. What a cue or graphic does not carry adds nothing, so a page of an older version,
 *  which hashes the values alone, agrees with this one until something is adjusted (#3998). */
export function cuesHash(
  cues: readonly { id: string; label?: string; values?: Record<string, string>; typed?: unknown; adjust?: unknown }[],
  graphics: readonly { id: string; adjust?: unknown }[] = [],
): string {
  const adjusted = graphics.filter((g) => g.adjust !== undefined).map((g) => [g.id, canonicalJson(g.adjust as JsonValue)]);
  const text = JSON.stringify([
    ...cues.map((c) => [
      c.id,
      c.label ?? '',
      Object.entries(c.values ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ...(c.typed === undefined && c.adjust === undefined ? [] : [canonicalJson([(c.typed ?? null) as JsonValue, (c.adjust ?? null) as JsonValue])]),
    ]),
    ...(adjusted.length > 0 ? [adjusted] : []),
  ]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * WHEN THIS PAGE'S SYNC HAS CONFIRMED, so what it holds is on the server and may be announced
 * (`CueShare.saved`, which announces only cues the log has not seen). A team production: its save
 * state went 'pending' and then cleared. A personal one: the account sync went from unconfirmed to
 * confirmed. Any write counts, not only typing (a Stop's result, an accepted live value, an undo),
 * and a write made during a pass ends that pass 'pending' (backend/syncController.ts), so the pass
 * that carries it is the one that confirms it.
 */
export interface SaveWatch {
  /** The account sync's phase, as it changes. */
  syncPhase: (phase: string) => void;
  /** This team production's save state, as it changes. */
  teamSaving: (state: 'pending' | 'failed' | undefined) => void;
}

export function createSaveWatch(confirmed: () => void): SaveWatch {
  let unconfirmed = false;
  let saving = false;
  return {
    syncPhase: (phase) => {
      if (phase === 'synced') {
        if (unconfirmed) confirmed();
        unconfirmed = false;
      } else if (phase === 'pending' || phase === 'syncing') unconfirmed = true;
    },
    teamSaving: (state) => {
      if (saving && state === undefined) confirmed();
      saving = state === 'pending';
    },
  };
}
