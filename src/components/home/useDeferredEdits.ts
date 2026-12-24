import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { canAuthorAccount, landOnCommit as onCommit } from '../../model/durableStore';

/** True under a team production's page: what is typed there is saved to the team, not the personal
 *  library, so a keystroke does not ask library sync for a pass (durableStore `changeTeamOnly`).
 *  Only boxes that write the production itself (or nothing the library syncs) belong under it. */
export const TeamProductionEdits = createContext(false);

/**
 * ONE EDIT, ONE WRITE — where the text a person is typing lives until the edit is over.
 *
 * A text box CONTROLLED by something persisted and shared - a production's live data tree, a show
 * record - costs a write per `input` event, which is a write per CHARACTER. On a published
 * production that is one HTTP PATCH per character against an ingest budget of 25 per 5 s, so
 * retyping an eleven-character team name spent half the budget and then started being refused -
 * and the refusal handler pulls the server's older tree back in, which lands in the box still
 * being typed into. A path box is worse in kind: it persists every PREFIX of the path.
 *
 * So a keystroke stops here. An edit is committed when it is OVER, and it is over on blur, on
 * Enter, after {@link EDIT_SETTLE_MS} of quiet, when the window loses focus, or when the component
 * goes away - the quiet, the window and the leaving are what an operator who types the new score
 * and turns back to the desk relies on.
 *
 * THE RULE FOR A BOX BEING TYPED INTO (the revert hazard): while a box holds an uncommitted edit,
 * nothing the store says changes what that box shows. A feed tick, a second operator and a page's
 * own recovery after a refused write all move the store, and all of them land mid-word otherwise.
 * The edit wins its own key when it commits, and everything else keeps whatever arrived meanwhile,
 * because the commit writes ONE key rather than the whole store it was typed against. Mark a box
 * in this state with `data-dirty` so the state is on screen and assertable, not a claim about
 * internals.
 *
 * ONE edit at a time, deliberately: only one box can hold the caret, so a second key means the
 * first edit is finished. Taking a new box over lands the old one rather than dropping it.
 *
 * WHAT THIS DOES NOT PROMISE: when the commit is a network call, one started as the tab is being
 * torn down is a fetch the browser is free to cancel. The settle timer is what makes that rare;
 * the unload doors below are the last net, not a guarantee.
 *
 * WHERE ELSE THIS BELONGS. One surface in this directory still writes once per keystroke and is
 * the same failure: the broadcast rows on the Audience workspace (a backend round trip per
 * character). The cue draft in `ProductionPage` is another copy of this idea at 300 ms, without the
 * unload doors or the stale-closure guard. Rewiring either changes what reaches air, so each is its
 * own change - but they call this, they do not copy it. The Data workspace's table boxes are on it
 * (#792).
 */
export const EDIT_SETTLE_MS = 500;

type PendingEdit = { key: string; text: string };

export type DeferredEdits = {
  /** What a box shows: its uncommitted edit if it has one, otherwise the stored text. */
  text: (key: string, stored: string) => string;
  /** Whether a box holds an edit nothing has been told about yet. */
  dirty: (key: string) => boolean;
  /** Whether any box does, now: for a reader outside a render. */
  pending: () => boolean;
  /** A keystroke. Schedules the commit rather than making it. */
  type: (key: string, text: string) => void;
  /** Land whatever is in the box now - blur, Enter, or anywhere the edit is plainly over. */
  flush: () => void;
};

/** Closing commits must capture text synchronously before account pause or teardown. */
/** `settle: false`: no commit after a pause, only when the edit is over (blur, Enter, leaving), for a
 *  box whose half-typed value would act (a size of 8 % on the way to 84 %). */
/** `teamKey`: for a list of productions, whether the box under this key is a team production's
 *  (TeamProductionEdits answers for a whole page of one production). */
/** `landOnCommit`: the held text is also written when anything awaits `commitDurableWrites`, so a
 *  wait for "everything saved" includes it. Only for a box whose half-typed value acts on nothing
 *  (a table cell), because a background save can ask mid-word. */
export function useDeferredEdits(
  commit: (key: string, text: string, closing: boolean) => void,
  { settle = true, teamKey, landOnCommit = false }: { settle?: boolean; teamKey?: (key: string) => boolean; landOnCommit?: boolean } = {},
): DeferredEdits {
  const teamPage = useContext(TeamProductionEdits);
  const teamKeyRef = useRef(teamKey);
  teamKeyRef.current = teamKey;
  const [edit, setEdit] = useState<PendingEdit | null>(null);
  // The ref, not the state, is what the timer and the unload listeners read: they are registered
  // once and would otherwise hold the first render's `edit` for ever. `type` and `flush` are the
  // only two things that change an edit, and each writes the ref itself - there is deliberately
  // no render-phase mirror, which would suggest the ref follows the state on its own.
  const editRef = useRef<PendingEdit | null>(null);
  // The commit runs LATER than the keystroke that scheduled it, so it must never be the closure
  // that keystroke captured: that one holds the store as it was before whatever arrived in
  // between, and writing it back is the very revert this exists to stop. A ref repointed on every
  // render is how the commit stays the current one.
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopTimer = () => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };

  const flush = useCallback((closing = false) => {
    stopTimer();
    const pending = editRef.current;
    if (!pending) return;
    if (!canAuthorAccount()) return;
    // Cleared BEFORE the commit, so the box goes back to reading the store in the same render the
    // commit's write lands in and never blinks through the old value.
    editRef.current = null;
    setEdit(null);
    commitRef.current(pending.key, pending.text, closing);
  }, []);
  const flushCurrent = useCallback(() => flush(), [flush]);
  const pending = useCallback(() => editRef.current !== null, []);

  const type = useCallback(
    (key: string, text: string) => {
      if (!canAuthorAccount()) return;
      const teamOnly = teamPage || teamKeyRef.current?.(key) === true;
      window.dispatchEvent(new CustomEvent('spx-account-edit-pending', { detail: { teamOnly } }));
      // A different box: land the edit that one holds before this one takes over. Clicking away
      // blurs first in practice; this is what makes it not matter if something ever does not.
      if (editRef.current && editRef.current.key !== key) flush();
      const next = { key, text };
      editRef.current = next;
      setEdit(next);
      stopTimer();
      if (settle) timer.current = setTimeout(() => flush(), EDIT_SETTLE_MS);
    },
    [flush, settle, teamPage],
  );

  useEffect(() => {
    // LEAVING WITH A BOX STILL DIRTY commits it, through four doors that answer different
    // departures: the component being replaced (the cleanup), the document being hidden -
    // switching browser tab, or the OS taking the window - the window losing focus while it stays
    // on screen (a Data window beside the Playout one; boxes that settle only), and the document being torn down.
    // `visibilitychange` is there because it fires while the page is still alive and able to
    // finish work, which `pagehide` cannot promise.
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    const closing = () => flush(true);
    const requested = () => flush();
    const leaveCommit = landOnCommit ? onCommit(requested) : undefined;
    document.addEventListener('visibilitychange', onHidden);
    // Only where a pause already lands a half-typed value: a `settle: false` box would act on it.
    if (settle) window.addEventListener('blur', requested);
    window.addEventListener('pagehide', closing);
    window.addEventListener('noacg-account-authoring-pausing', closing);
    window.addEventListener('noacg-account-authoring-flush', requested);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('blur', requested);
      window.removeEventListener('pagehide', closing);
      window.removeEventListener('noacg-account-authoring-pausing', closing);
      window.removeEventListener('noacg-account-authoring-flush', requested);
      leaveCommit?.();
      closing();
    };
  }, [flush, landOnCommit, settle]);

  return {
    text: (key, stored) => (edit && edit.key === key ? edit.text : stored),
    dirty: (key) => !!edit && edit.key === key,
    pending,
    type,
    flush: flushCurrent,
  };
}
