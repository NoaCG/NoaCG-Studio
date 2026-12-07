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
 * `staged` row every page follows and every renderer ignores (outputRecovery.ts, livePath.ts). It is
 * sent only after a save of this page's reached the server, at most once a second, so typing costs
 * no command budget beyond that.
 *
 * Plain module with injected io, so `scripts/cue-share.test.mjs` runs it in Node.
 */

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
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  /** The clock; `Date.now` when not given. */
  now?: () => number;
}

export interface CueShare {
  /** A save of this page's reached the server: announce it. */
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
  /** The owed pull, then the render of what it brought; null when none is owed. */
  let pulling: Promise<void> | null = null;
  let pullAgain = false;

  const announce = () => {
    announceTimer = null;
    lastAnnounced = now();
    rev += 1;
    const sent = io.stage({ '@by': pageId, '@rev': `${pageId}:${rev}` });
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

/**
 * WHEN THIS PAGE'S OWN SAVE HAS REACHED THE SERVER, from the signals the two sync roads give.
 * A team production: its save state went 'pending' and then cleared (every write to it is a team
 * save). A personal one: this production's record moved in this tab, then the account sync went
 * unconfirmed, then confirmed. Any write counts, not only typing: a Stop's result, an accepted live
 * value, an undo, a rundown edit (#3057 review). What this page's own pull brings in does not, and
 * neither does a pass that only pulled, or one already ending when the write came; a write made
 * during a pass ends that pass 'pending' (backend/syncController.ts), so the pass that carries it is
 * the one announced.
 */
export interface SaveWatch {
  /** This tab wrote something (`spx-data-changed`, `spx-account-edit-pending`). */
  wrote: () => void;
  /** This page's own pull starts and ends (`CueShareIo.pull`). */
  pullStarted: () => void;
  pullEnded: () => void;
  /** The account sync's phase, as it changes. */
  syncPhase: (phase: string) => void;
  /** This team production's save state, as it changes. */
  teamSaving: (state: 'pending' | 'failed' | undefined) => void;
}

/** `record` reads this production's stored record in a comparable form (a personal production). */
export function createSaveWatch(landed: () => void, record: () => string = () => ''): SaveWatch {
  let edit: 'none' | 'made' | 'owed' = 'none';
  let saving = false;
  let base = record();
  let pulls = 0;
  return {
    wrote: () => {
      // A write while this page's own pull is out is what the pull brought; the pull's end takes
      // the record as its new base.
      if (pulls > 0) return;
      const now = record();
      if (now === base) return;
      base = now;
      if (edit === 'none') edit = 'made';
    },
    pullStarted: () => {
      pulls += 1;
    },
    pullEnded: () => {
      pulls = Math.max(0, pulls - 1);
      if (pulls === 0) base = record();
    },
    syncPhase: (phase) => {
      if (edit === 'made' && phase !== 'synced') edit = 'owed';
      else if (edit === 'owed' && phase === 'synced') {
        edit = 'none';
        landed();
      }
    },
    teamSaving: (state) => {
      if (saving && state === undefined) landed();
      saving = state === 'pending';
    },
  };
}
