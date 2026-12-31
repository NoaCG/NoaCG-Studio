import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { dockRecordDeleted, goneWords, LIST_LINE, readDockPick, resolveDockPick, writeDockPick, DOCK_PICK_KEY, type DockChoice, type DockPick } from '../../control/dockPick';
import { publishedProductions } from '../../control/hostedControl';
import { panelReleasesSettled } from '../../control/panelRelay';
import { productionWhenSynced } from '../../backend/graphicWhenSynced';
import { accountKey } from '../../model/accountScope';
import { loadAllShows, loadShows } from '../../model/shows';
import SignInPrompt from '../auth/SignInPrompt';
import { useAuthState } from '../auth/useAuthState';
import { useTeamState } from '../teams/useTeamState';
import ProductionPage from './ProductionPage';
import type { DockSwitchHost } from './LiveDock';
import { useProductionOpen } from './useProductionOpen';
import './LiveDock.css';

/** How long a switch waits for the old production's lease release to be answered. */
const RELEASE_WAIT_MS = 3000;
/** How often a failed read of the list is tried again. */
const LIST_RETRY_MS = 5000;

/**
 * THE PERMANENT DOCK LINK, bare `#/dock` (docs/work-specs/obs-scene-operations/spec.md AC-9): the
 * one link an OBS Custom Browser Dock keeps. Signed out it shows the sign-in prompt in place of the
 * dock. Signed in it opens the production this browser profile picked for the account, or lists the
 * account's published productions to pick from. The rules are control/dockPick.ts; this page holds
 * the pick, reads the list and performs a switch the production page has judged.
 */
export default function DockHome() {
  const { needsSignIn, status, user } = useAuthState();
  if (needsSignIn) {
    return (
      <Frame>
        <SignInPrompt feature="Sign in to open the Live dock" reason="The dock opens a production published in your account. Sign in and pick one." />
      </Frame>
    );
  }
  if (status !== 'signed-in' || !user?.id) return <Opening />;
  // One per account: another account on this profile starts from its own pick, and the page of the
  // account before ends with its session.
  return <AccountDock key={user.id} account={user.id} />;
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="live-dock" data-testid="dock-home">
      {children}
    </div>
  );
}

function Opening() {
  return (
    <Frame>
      <p className="hint" data-testid="dock-home-opening">Opening…</p>
    </Frame>
  );
}

function readStored(account: string): DockPick | null {
  try {
    return readDockPick(localStorage.getItem(accountKey(DOCK_PICK_KEY, account)), account);
  } catch {
    return null;
  }
}

/** The only writer of the pick: this page, for this account, on a pick or a switch. */
function storePick(pick: DockPick): void {
  try {
    localStorage.setItem(accountKey(DOCK_PICK_KEY, pick.account), writeDockPick(pick));
  } catch {
    // A profile that refuses storage keeps the pick for this load only.
  }
}

function AccountDock({ account }: { account: string }) {
  const [pick, setPick] = useState<DockPick | null>(() => readStored(account));
  const [listed, setListed] = useState<DockChoice[] | null>(null);
  const listedRef = useRef(listed);
  listedRef.current = listed;
  const [listFailed, setListFailed] = useState(false);
  const team = useTeamState();
  const reads = useRef(0);
  /** Productions whose record went away while open here: left out of the list even if the server
   *  still names them, since a page for them has nothing to show. */
  const lostIds = useRef(new Set<string>());
  /** The production whose record had not arrived when it was opened (#4774). It stays in the list,
   *  and picking anything, itself too, clears this and opens what was picked. */
  const [missing, setMissing] = useState<string | null>(null);
  const refresh = useCallback(() => {
    const read = ++reads.current;
    void publishedProductions().then((rows) => {
      if (read !== reads.current) return;
      if (!rows) {
        setListFailed(true);
        return;
      }
      setListFailed(false);
      // The name this library holds, else the one it was published under.
      const names = new Map(loadShows().map((s) => [s.id, s.name] as const));
      setListed(rows.filter((r) => !lostIds.current.has(r.id)).map((r) => ({ id: r.id, name: names.get(r.id) || r.title || 'Untitled production', teamId: r.teamId })));
    });
  }, []);
  useEffect(refresh, [refresh]);
  // A dock opened before the network is up (OBS at boot) reads again by itself, so a stored pick
  // opens without a press inside OBS.
  useEffect(() => {
    if (!listFailed) return;
    const timer = setInterval(refresh, LIST_RETRY_MS);
    window.addEventListener('online', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', refresh);
    };
  }, [listFailed, refresh]);

  const teams = team.loaded ? new Set(team.teams.map((t) => t.id)) : team.loadError ? 'unread' : null;
  /** Whether this account holds the picked production's record, asked once the list says it is not
   *  published: null until the cloud has answered. */
  const [held, setHeld] = useState<{ id: string; held: boolean } | null>(null);
  const pickedListed = !!pick && !!listed?.some((c) => c.id === pick.id);
  // A team production is held when its team lists it (the team fetch); the personal sync pass alone
  // would answer "no" before that fetch lands.
  const teamPick = !!pick?.teamId;
  const teamHeld = teamPick && team.loaded ? !!team.heads[pick!.id] : null;
  useEffect(() => {
    if (!pick || teamPick || !listed || pickedListed || held?.id === pick.id) return;
    let live = true;
    void productionWhenSynced(pick.id).then((found) => {
      if (live) setHeld({ id: pick.id, held: found.status === 'found' });
    });
    return () => {
      live = false;
    };
  }, [pick, teamPick, listed, pickedListed, held]);
  // Revoked access is read from the teams alone, so a team pick waits only for the team fetch.
  const heldKnown = !pick || pickedListed || (teamPick ? teams !== null : held?.id === pick.id);
  const resolution = resolveDockPick({
    pick,
    listed: heldKnown ? listed : null,
    teams,
    held: (id) => (teamPick ? !!teamHeld : held?.id === id && held.held),
    missing,
  });

  // A pick resolves when the dock opens and at a switch only: once open, a later read of the list
  // (the switch row's) never closes the page under the operator.
  const [opened, setOpened] = useState<string | null>(null);
  const resolvedOpen = resolution.kind === 'open' ? resolution.id : null;
  const openId = resolvedOpen ?? (pick && opened === pick.id ? pick.id : null);
  useEffect(() => {
    if (resolvedOpen) setOpened(resolvedOpen);
  }, [resolvedOpen]);

  /** A switch under way: the old page is gone, and the next starts once its lease is let go. */
  const [leaving, setLeaving] = useState<DockChoice | null>(null);
  // Also between two productions, and before the first.
  useProductionOpen();
  useEffect(() => {
    if (!leaving) return;
    let live = true;
    // The old page unmounted in the commit that set `leaving`; its session ends one task later
    // (ProductionPage's deferred dispose), so wait past that task, then for its release.
    const timer = setTimeout(() => {
      void panelReleasesSettled(RELEASE_WAIT_MS).then(() => {
        if (!live) return;
        const next = { account, id: leaving.id, name: leaving.name, teamId: leaving.teamId };
        storePick(next);
        setPick(next);
        setLeaving(null);
      });
    });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [leaving, account]);

  const ownerOf = useCallback((teamId: string | null) => (teamId ? (team.teams.find((t) => t.id === teamId)?.name ?? 'Team') : 'Personal'), [team.teams]);
  const choices = useMemo(() => listed?.map((c) => ({ ...c, owner: ownerOf(c.teamId) })) ?? null, [listed, ownerOf]);
  // No record for the open production: forget that it was open and read the list again, so the pick
  // resolves afresh (named, with the list) instead of reopening a page with nothing to show.
  const lost = useCallback(
    (id: string, wasHeld: boolean) => {
      const teamId = listedRef.current?.find((c) => c.id === id)?.teamId ?? null;
      const marked = loadAllShows().some((s) => s.id === id && !!s.deleted);
      if (dockRecordDeleted({ wasHeld, teamId, marked })) lostIds.current.add(id);
      else setMissing(id);
      setOpened((was) => (was === id ? null : was));
      setListed(null);
      refresh();
    },
    [refresh],
  );
  const host: DockSwitchHost = useMemo(() => ({ choices, refresh, go: (to) => setLeaving(to), lost }), [choices, refresh, lost]);

  if (leaving) {
    return (
      <Frame>
        <p className="hint" data-testid="dock-home-switching">Opening {leaving.name}…</p>
      </Frame>
    );
  }
  if (openId) {
    return <ProductionPage key={`dock:${openId}`} id={openId} dock dockSwitch={host} />;
  }
  // The list, or what the pick needs besides it, is still being read.
  if (listed ? resolution.kind === 'reading' : !listFailed) return <Opening />;
  // No pick, or one that cannot be opened: the list. A pick of it is stored and opens at once; no
  // production was open, so there is nothing to leave.
  return (
    <Frame>
      <header className="live-dock-head">
        <div className="live-dock-id">
          <strong className="live-dock-title">Live dock</strong>
          <span className="live-dock-owner">Pick the production this dock controls</span>
        </div>
      </header>
      {resolution.kind === 'gone' && (
        <p className="live-dock-note status-warn" data-testid="dock-home-gone" data-why={resolution.why}>
          {goneWords(resolution)}
        </p>
      )}
      {listFailed && !listed ? (
        <p className="live-dock-note status-bad" data-testid="dock-home-list-failed">
          Your productions could not be read.{' '}
          <button type="button" onClick={refresh}>
            Try again
          </button>
        </p>
      ) : (
        <section className="live-dock-switch-list" data-testid="dock-home-list">
          {(choices ?? []).map((c) => (
            <button
              type="button"
              key={c.id}
              onClick={() => {
                const next = { account, id: c.id, name: c.name, teamId: c.teamId };
                storePick(next);
                setMissing(null);
                setPick(next);
              }}
              data-testid="dock-home-choice"
              data-id={c.id}
            >
              <span className="live-dock-switch-name">{c.name}</span>
              <span className="live-dock-owner">{c.owner}</span>
            </button>
          ))}
          {choices?.length === 0 && <p className="live-dock-note hint" data-testid="dock-home-empty">No published production yet.</p>}
        </section>
      )}
      <p className="live-dock-note hint" data-testid="dock-home-why">
        {LIST_LINE}
      </p>
    </Frame>
  );
}
