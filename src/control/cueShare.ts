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
 * A READ OR AN ANNOUNCEMENT THAT FAILS IS TRIED AGAIN (#5059, whose rules these are): one failed
 * request otherwise left this page on the old text with nothing said. Three tries each, `TRY_MS`
 * apart, and only where nothing else tries: a read the cloud did not answer is sync's own to repeat,
 * and a team read is its poll's (`PullOutcome` 'away').
 *
 * A LOG ENDS WITH ITS PUBLICATION (#5070, whose rules these are). Stop publishing deletes it, and the
 * next Publish starts an empty one at the same address. So a page forgets what an ended log held, and
 * cues count as announced only once they were sent: the page that publishes announces what it holds
 * when the save of the publication confirms. A page that followed all along, having never noticed the
 * stop, may miss a save made in between. When it learns that its log is a new one it waits for that
 * announcement, a press with it, and reads by itself if none comes (the publisher may be closed).
 * Not before: the record names no address until that save, so the page would take itself for not
 * published in the middle of the press.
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

/** The waits before the tries that follow a failed read or announcement, each counted from the
 *  failure before it and spread by a quarter either way. */
export const TRY_MS = [1000, 4000, 15_000] as const;

/** The wait before the one more read after an answered read that did not bring the announced cues. */
export const LOOK_AGAIN_MS = 4000;

/** The wait before a page reads by itself for a new log on which nothing was announced: well over the
 *  few seconds in which the publisher's record is saved (its answer, the debounce and a sync pass). */
export const NEW_LOG_WAIT_MS = 10_000;

/** What a read came to: it brought this production in; it failed, and nothing else brings the save;
 *  or it failed or is still out, and something else does (sync's own retry, the team poll). */
export type PullOutcome = 'read' | 'refused' | 'away';

export interface CueShareIo {
  /** Write the announcement to the live log. Unpublished, nothing to write to: return null. */
  stage: (data: Record<string, string>) => Promise<unknown> | null;
  /** Pull the production's saved copy (account or team sync). */
  pull: () => Promise<PullOutcome>;
  /** Whether a read that started at `at` or later brought this production in, whoever asked for it. */
  readSince: (at: number) => boolean;
  /** Whether this page may look again after an answered read: a personal production, with no edit
   *  of its own unsaved (its cues then differ from the announced ones by right). */
  mayLookAgain: () => boolean;
  /** An announcement failed for good: other open pages may not have this page's last save. */
  unsaid: () => void;
  /** Resolves once the page has rendered what the pull brought, so a verb reads it. */
  rendered: () => Promise<void>;
  /** `cuesHash` of the production's cues as this page holds them now. */
  hash: () => string;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  /** The clock; `Date.now` when not given. */
  now?: () => number;
  random?: () => number;
}

export interface CueShare {
  /** This page's sync has confirmed: announce its cues if the log has not seen them. */
  saved: () => void;
  /** A row from the live log. */
  heard: (graphic: string, msg: { t: string; data?: Record<string, string> }) => void;
  /** True when no announced save is missing here. A press while a read is out, or while a failed
   *  one waits for its next try (which then starts now), waits for it, at most `PRESS_WAIT_MS`.
   *  False when the press goes without the save: the page says so, and never holds the show. Once a
   *  read has failed, one press that waited in full is enough: the next ones go at once. */
  settled: () => Promise<boolean>;
  /** This production is not published any more: what its log held is gone with it. */
  logEnded: () => void;
  /** The log this page follows was replaced by a new one: what was saved meanwhile may be missing. */
  logReplaced: () => void;
  /** Drop every announcement and read still waiting for its time (the page is going). */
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
  const spread = (ms: number) => Math.round(ms * (0.75 + (io.random ?? Math.random)() * 0.5));

  /** The announced save this page does not hold yet; null when it holds what it heard of. */
  interface Owed {
    hash: string | null;
    /** When it was announced, by this page's clock. */
    at: number;
    /** The last read of it failed, or none was made: one that anybody makes after it settles it. */
    failed: boolean;
    /** A read brought this production in after it: a press waits for it no more, and says nothing. */
    read: boolean;
    tries: number;
    lookedAgain: boolean;
    /** A press has waited in full for it. */
    waited: boolean;
    /** Nothing was announced yet: the log is new, and what was saved before it is not known. */
    unheard: boolean;
  }
  const owing = (hash: string | null, unheard = false): Owed =>
    ({ hash, at: now(), failed: unheard, read: false, tries: 0, lookedAgain: false, waited: false, unheard });
  let owed: Owed | null = null;
  let tryTimer: unknown = null;
  const dropTry = () => {
    if (tryTimer !== null) io.clearTimeout(tryTimer);
    tryTimer = null;
  };
  /** Nothing is missing: these are the announced cues, or a read made after a failed one has them
   *  (while one is out it answers itself, once the page has rendered what it brought). */
  const holds = (): boolean => {
    if (owed && ((owed.hash !== null && owed.hash === look()) || (owed.failed && !pulling && io.readSince(owed.at)))) {
      owed = null;
      dropTry();
    }
    return owed === null;
  };

  /** The read that is out, then the render of what it brought; null when none is. */
  let pulling: Promise<void> | null = null;
  /** Presses waiting for a read to end, or for the announcement on a new log. */
  const presses: (() => void)[] = [];
  const answerPresses = () => {
    for (const answer of presses.splice(0)) answer();
  };
  let pullAgain = false;
  let reads = 0;

  const tryLater = (ms: number, may = () => true) => {
    dropTry();
    tryTimer = io.setTimeout(() => {
      tryTimer = null;
      if (!holds() && may()) pull();
    }, spread(ms));
  };
  /** What the last read came to, for the save still owed. */
  const conclude = (outcome: PullOutcome) => {
    if (holds() || !owed) return;
    owed.unheard = false;
    owed.failed = outcome !== 'read';
    owed.read ||= outcome === 'read';
    if (outcome === 'refused' && owed.tries < TRY_MS.length) tryLater(TRY_MS[owed.tries++]);
    else if (outcome === 'read' && !owed.lookedAgain && owed.hash !== null && io.mayLookAgain()) {
      owed.lookedAgain = true;
      tryLater(LOOK_AGAIN_MS, io.mayLookAgain);
    } else if (outcome === 'read') owed = null;
  };

  const pull = () => {
    if (pulling) {
      pullAgain = true;
      return;
    }
    const run = async () => {
      let outcome: PullOutcome;
      let mine: number;
      do {
        pullAgain = false;
        const read = (mine = ++reads);
        let giveUp: unknown;
        let givenUp = false;
        const answer = io.pull().catch((): PullOutcome => 'refused');
        outcome = await Promise.race([
          answer,
          new Promise<PullOutcome>((resolve) => (giveUp = io.setTimeout(() => {
            givenUp = true;
            resolve('away');
          }, PULL_GIVE_UP_MS))),
        ]);
        io.clearTimeout(giveUp);
        // Given up, it still ends one day: what it came to then counts, unless a newer read is out.
        if (givenUp) void answer.then(async (late) => {
          await io.rendered();
          if (read === reads) conclude(late);
        });
        await io.rendered();
      } while (pullAgain);
      if (mine === reads) conclude(outcome);
    };
    pulling = run().finally(() => {
      pulling = null;
      if (!owed?.unheard) answerPresses();
    });
  };

  /** This page's newest announcement. Only its failure and its echo count. */
  interface Said {
    rev: number;
    hash: string;
    tries: number;
    /** Heard on the log: it arrived, whatever its answer says. */
    arrived: boolean;
  }
  let said: Said | null = null;
  let sayTimer: unknown = null;
  const dropSay = () => {
    if (sayTimer !== null) io.clearTimeout(sayTimer);
    sayTimer = null;
  };
  const say = (mine: Said) => {
    const sent = io.stage({ '@by': pageId, '@rev': `${pageId}:${mine.rev}`, '@hash': mine.hash });
    if (!sent) return;
    lastAnnounced = now();
    lastLog = mine.hash;
    ownAnnounced = mine.hash;
    void Promise.resolve(sent).catch(() => {
      if (said !== mine || mine.arrived) return;
      // Whether it arrived is not known, so neither is what the log holds.
      if (lastLog === mine.hash) lastLog = null;
      if (ownAnnounced === mine.hash) ownAnnounced = null;
      if (mine.tries < TRY_MS.length) sayTimer = io.setTimeout(() => sayAgain(mine), spread(TRY_MS[mine.tries++]));
      else io.unsaid();
    });
  };
  const sayAgain = (mine: Said) => {
    sayTimer = null;
    if (said !== mine || mine.arrived) return;
    // Another page's save is being read: what this page holds after it decides.
    if (pulling) return void pulling.then(() => sayAgain(mine));
    if (look() === mine.hash && lastLog !== mine.hash) say(mine);
  };

  const announce = () => {
    announceTimer = null;
    const hash = look();
    if (hash === lastLog || hash === ownAnnounced) return;
    rev += 1;
    dropSay();
    said = { rev, hash, tries: 0, arrived: false };
    say(said);
  };

  /** An announcement still being tried keeps its tries, for the log that is there by then. */
  const forget = () => {
    lastLog = null;
    ownAnnounced = null;
  };

  return {
    logEnded: forget,
    logReplaced: () => {
      forget();
      owed = owing(null, true);
      // One that is out started too early to count, and one queued behind it would.
      reads += 1;
      pullAgain = false;
      tryLater(NEW_LOG_WAIT_MS);
    },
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
      const n = Number(at?.slice(at.lastIndexOf(':') + 1));
      if (!by || !Number.isFinite(n)) return;
      if (by === pageId) {
        // This page's own echo: it arrived.
        if (said?.rev === n && !said.arrived) {
          said.arrived = true;
          dropSay();
          lastLog ??= said.hash;
          if (look() === said.hash) ownAnnounced = said.hash;
        }
        return;
      }
      // A row heard on both roads, or a replay after a reconnect.
      if (n <= (heardRevs.get(by) ?? 0)) return;
      heardRevs.set(by, n);
      const hash = msg.data?.['@hash'] ?? null;
      lastLog = hash;
      dropTry();
      owed = owing(hash);
      // Already what this page holds: nothing to pull.
      if (!holds()) pull();
      else if (!pulling) answerPresses();
    },
    settled: () => {
      if (holds() || !owed || owed.read) return Promise.resolve(true);
      if (owed.failed && owed.waited) return Promise.resolve(false);
      if (!pulling && !owed.unheard) {
        if (tryTimer === null) return Promise.resolve(false);
        dropTry();
        pull();
      }
      const waitingFor = owed;
      return new Promise<boolean>((resolve) => {
        const timer = io.setTimeout(() => {
          waitingFor.waited = true;
          resolve(holds());
        }, PRESS_WAIT_MS);
        presses.push(() => {
          io.clearTimeout(timer);
          resolve(!owed?.failed || holds());
        });
      });
    },
    dispose: () => {
      if (announceTimer !== null) io.clearTimeout(announceTimer);
      announceTimer = null;
      dropTry();
      dropSay();
      // What is still out finds nothing waiting for it. The page may come back to this one (React's
      // development remount), so nothing here is for good.
      owed = null;
      said = null;
      pullAgain = false;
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
