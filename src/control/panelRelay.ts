// HARDWARE PANELS, THE PAGE'S WIRE (docs/work-specs/hardware-panel-control/protocol.md §4 to §6):
// the calls a page makes on its control slug, and the answering page itself - claim, the press
// topic, the feedback topic, and running a relayed press through the page's own dispatcher.
//
// Nothing here runs unless the operator switches "Answer the panel on this page" on: a page with
// the switch off makes no subscription and publishes nothing (spec, preserved behaviour).

import { showFetch } from '../backend/practiceGuard';
import { pageSession } from '../model/practicePage';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { loadBackendConfig } from '../backend/config';
import { oneAtATime } from '../backend/pacing';
import { getSupabase } from '../backend/supabase';
import { mintOid } from './commandRoads';
import { workerInterval, workerTimeout } from './workerTicker';
import { ATTEMPT_TIMEOUT_MS, RESEND_WINDOW_MS } from './failedSends';
import {
  PANEL_PROTOCOL,
  PRESS_DRAW_MS,
  PressMemory,
  PressOrder,
  SnapshotRing,
  TAKE_CHANGED,
  VersionRing,
  judgePress,
  readPress,
  rowsChanged,
  snapshotChanged,
  wireRows,
  wireState,
  type PanelPress,
  type PanelSnapshot,
  type PanelVerb,
  type PressVerdict,
} from './panelFeedback';
import {
  ACTIONS_PROTOCOL,
  ACTION_VERB,
  ActionsRing,
  NO_ACTIONS,
  judgeAction,
  readActionPress,
  wireActions,
  type ActionPress,
  type PanelActions,
  type PanelOffer,
  type PressDone,
} from './panelActions';
import { createTaps, DECK_PAGE, NO_DECK, OWN_PICK_MS, PRESSED_TWICE, deckChanged, isDeckPress, judgeDeck, wireDeck, type DeckOffer, type DeckPages } from './deckPages';

// ── The page's calls ───────────────────────────────────────────────────────────────────────────

export interface PanelKeyRow {
  id: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
  /** The module's last liveness report, in seconds before the list was read, with the version and
   *  status it reported (0128). Absent from a database before that; null for a module that never
   *  reported. */
  seen_s?: number | null;
  module_version?: string | null;
  module_status?: string | null;
}

export interface PanelList {
  claim: number;
  answering: { page: string; where: 'production' | 'control'; label: string; at: string } | null;
  panels: PanelKeyRow[];
  /** Seconds since a revoked key of this production reported after its revoke, or null (0128). */
  refused_s?: number | null;
  /** When this page read the list, on its own clock: what `seen_s` and `refused_s` count back from. */
  readAt: number;
}

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const sb = await getSupabase();
  if (!sb) throw new Error('No NoaCG backend is configured');
  const { data, error } = await sb.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** A one-time pairing code for this production, or the sentence why not. */
export async function panelPairStart(slug: string): Promise<{ code: string; expiresAt: number } | { refused: string }> {
  const a = await call<{ ok: boolean; code?: string; expires_at?: string; note?: string }>('panel_pair_start', { p_slug: slug });
  return a.ok && a.code ? { code: a.code, expiresAt: Date.parse(a.expires_at ?? '') } : { refused: a.note ?? 'No code could be made.' };
}

export async function panelList(slug: string): Promise<PanelList> {
  const a = await call<PanelList & { ok: boolean }>('panel_list', { p_slug: slug });
  return { claim: a.claim, answering: a.answering, panels: a.panels ?? [], refused_s: a.refused_s ?? null, readAt: Date.now() };
}

export async function panelRevoke(slug: string, keyId: string): Promise<void> {
  await call('panel_revoke', { p_slug: slug, p_key_id: keyId });
}

// ── The answering page ─────────────────────────────────────────────────────────────────────────

/** How often the answering page says it is still there (a panel gives up after 12 s of silence)
 *  and renews its lease (which lapses after 15 s: supabase/migrations/0081_panel_lease.sql). */
export const PANEL_BEAT_MS = 4_000;

export type AnswerStatus =
  /** Taking the lease, or holding it while the press channel (re)joins: no press reaches the page. */
  | { kind: 'claiming' }
  | { kind: 'answering' }
  /** Another live page holds the panel; this page took nothing. */
  | { kind: 'held'; by: string }
  /** This page held the panel, and another page has it now. */
  | { kind: 'replaced'; by: string }
  | { kind: 'failed'; why: string };

export interface PanelPressReport {
  panel: string;
  verb: PanelVerb | typeof ACTION_VERB;
  /** A graphic action's own words ("Goal +1 on Scorebug"). */
  action?: string;
  verdict: PressVerdict;
  /** What a graphic action that ran came to, in a second report once the dispatcher answered. */
  settled?: PressDone;
  at: number;
}

/**
 * Whether this database's `panel_press` relays graphic actions (0103's `panel_relay`): true, false
 * for an older database (the function is not there), or null when it could not be asked.
 */
export async function panelRelayActions(): Promise<boolean | null> {
  const sb = await getSupabase();
  if (!sb) return null;
  const { data, error } = await sb.rpc('panel_relay', {});
  // Only "there is no such function" means an older database; anything else is asked again.
  if (error) return error.code === 'PGRST202' || /could not find the function/i.test(error.message) ? false : null;
  const verbs = (data as { verbs?: unknown } | null)?.verbs;
  return Array.isArray(verbs) && verbs.includes(ACTION_VERB);
}

export interface PanelAnswer {
  /** Call after every render: publishes when what a panel sees changed. */
  changed(): void;
  /** Stop answering: tell the panels, let go of the lease, leave both topics. */
  stop(): void;
}

/** The longest a panel Take holds its cue's later panel Takes when it never settles. */
export const TAKE_GUARD_MAX_MS = RESEND_WINDOW_MS + 2 * ATTEMPT_TIMEOUT_MS;

/** How long a change of the pages waits for others before it goes to the panels. */
const DECK_GAP_MS = 60;

/** One call of `fn` on a timer a hidden tab cannot starve (./workerTicker.ts). */
const afterUnstarved = workerTimeout;

/** Sixteen lowercase letters and digits, the page id panel_lease accepts. */
export function pageId(): string {
  let id = '';
  while (id.length < 16) id += mintOid().replace(/[^a-z0-9]/g, '');
  return id.slice(0, 16);
}

const tabPages = new Map<string, string>();

/**
 * THIS TAB'S PAGE ID for a production (panel lease L4): the lease is held by page id, and a reload
 * of the tab keeps it, so the reloaded page carries on under the same claim instead of losing the
 * panel or racing another page for it. It is handed to the next document of the tab only, on
 * `pagehide`, and taken out of storage as it is read: a tab duplicated from this one (which copies
 * session storage) gets an id of its own, so two tabs never answer as one page.
 */
export function tabPageId(slug: string): string {
  const known = tabPages.get(slug);
  if (known) return known;
  const key = `noacg-panel-page:${slug}`;
  let id = '';
  try {
    id = pageSession().getItem(key) ?? '';
    pageSession().removeItem(key);
  } catch {
    // no storage: a reload is a new page, whose lease waits for this one's to lapse
  }
  if (!/^[a-z0-9]{16}$/.test(id)) id = pageId();
  tabPages.set(slug, id);
  window.addEventListener('pagehide', () => {
    try {
      pageSession().setItem(key, id);
    } catch {
      // as above
    }
  });
  return id;
}

/** What an answering page hands the next document of its tab: the claim it answered under, and how
 *  far its state and rows versions had counted. */
interface HandedOn {
  claim: number;
  ver: number;
  rowsVer: number;
  actionsVer?: number;
  pagesVer?: number;
}

const handKey = (slug: string) => `noacg-panel-counts:${slug}`;

function handOn(slug: string, counts: HandedOn): void {
  try {
    pageSession().setItem(handKey(slug), JSON.stringify(counts));
  } catch {
    // no storage: the reloaded page counts from its claim's million, as a new claim does
  }
}

/** The counts the document before this one handed on, taken out as they are read (as the page id). */
function handedOn(slug: string): HandedOn | null {
  try {
    const raw = pageSession().getItem(handKey(slug));
    pageSession().removeItem(handKey(slug));
    const counts = raw ? (JSON.parse(raw) as Partial<HandedOn>) : null;
    return counts && typeof counts.claim === 'number' && typeof counts.ver === 'number' && typeof counts.rowsVer === 'number'
      ? { claim: counts.claim, ver: counts.ver, rowsVer: counts.rowsVer, ...(typeof counts.actionsVer === 'number' ? { actionsVer: counts.actionsVer } : {}), ...(typeof counts.pagesVer === 'number' ? { pagesVer: counts.pagesVer } : {}) }
      : null;
  } catch {
    return null;
  }
}

/** Releases sent and not yet answered, from every page of this document. */
const releasing = new Set<Promise<void>>();

/**
 * Resolves once every lease release this document has sent has been answered, or after `maxMs`.
 * The permanent dock waits for it before the next production's page starts, so the old production's
 * lease is let go first (obs-scene-operations AC-9).
 */
export function panelReleasesSettled(maxMs: number): Promise<void> {
  if (releasing.size === 0) return Promise.resolve();
  return Promise.race([Promise.all([...releasing]).then(() => {}), new Promise<void>((done) => setTimeout(done, maxMs))]);
}

/**
 * ANSWER THE PANEL ON THIS PAGE (docs/work-specs/panel-ownership-lease/spec.md). Takes the
 * production's panel lease, when it is free or already this tab's, or moves it here (`move`, "Use
 * here"); keeps it with a renewal on every beat; listens for presses stamped with its claim, runs
 * each through `run` - the page's own dispatcher - after the page-side checks, and publishes what
 * the keys draw from. Held by another live page and not moved, it takes nothing and says who.
 */
export function answerPanel(opts: {
  slug: string;
  where: 'production' | 'control';
  /** Move the panel here from whichever page holds it ("Use here"). */
  move: boolean;
  /** How the panels and the other pages name this page. */
  label: string;
  /** What the page shows now; read at publish and at every press. */
  snapshot: () => PanelSnapshot;
  /** The verbs this surface runs at all; the rest are refused `not-here`. */
  runs: ReadonlySet<PanelVerb>;
  /** The page's dispatcher, as a key press reaches it: a Take it starts answers that Take's promise, and one
   *  that the page asks about first answers in words, with nothing sent. */
  run: (verb: PanelVerb, target: string) => string | undefined | Promise<unknown>;
  /** The graphic actions this page offers and runs (control/panelActions.ts), read at publish and
   *  at every press; null on a page that runs none, which publishes an empty list so a panel drops
   *  what an earlier page offered, and refuses a press `not-here`. */
  actions?: () => PanelOffer | null;
  /** The pages of the dashboard (control/deckPages.ts), read at publish and at every press; null where there are none. */
  deck?: () => DeckOffer | null;
  /** Whether the database relays graphic actions, once known. */
  onRelay?: (relays: boolean) => void;
  onStatus: (status: AnswerStatus) => void;
  onPress: (report: PanelPressReport) => void;
}): PanelAnswer {
  const page = tabPageId(opts.slug);
  const memory = new PressMemory();
  const order = new PressOrder(afterUnstarved);
  const ring = new SnapshotRing();
  const actionRing = new ActionsRing();
  let actionsVer = 0;
  /** The offer last published, and its JSON, which the next one is compared with. */
  let shownActions: PanelActions | null = null;
  let shownActionsJson = '';
  /** The pages as last published, which count like the offer. */
  const deckRing = new VersionRing<DeckPages>();
  const deckTaps = createTaps();
  /** What each panel put on PREVIEW last, and when. */
  const picked = new Map<string, { target: string; at: number }>();
  let pagesVer = 0;
  let shownDeck: DeckPages | null = null;
  let deckSoon: (() => void) | null = null;
  /** Whether `panel_press` relays graphic actions; null until asked. */
  let relays: boolean | null = null;
  let claim = 0;
  let stopped = false;
  let pressChannel: RealtimeChannel | null = null;
  let feedChannel: RealtimeChannel | null = null;
  let feedJoined = false;
  /** Whether the press channel is joined: until it is (at the start, and again after a network or
   *  Realtime drop, while the lease may well hold) a press reaches no page, so the page says it is
   *  connecting rather than answering (issue #2521). */
  let pressJoined = false;
  /** The lease is taken and the beat runs. */
  let leased = false;
  let told: AnswerStatus['kind'] = 'claiming';
  /** Answering only with the lease held and the press channel joined; connecting otherwise. */
  const tell = () => {
    const kind = leased && pressJoined ? 'answering' : 'claiming';
    if (stopped || kind === told) return;
    told = kind;
    opts.onStatus({ kind });
  };
  let ver = 0;
  let rowsVer = 0;
  let shown: PanelSnapshot | null = null;
  let shownRows: PanelSnapshot['rows'] | null = null;
  /** Stops the beat and the renewal, which run on a timer a hidden tab cannot starve. */
  let beat: (() => void) | null = null;
  /** The cues a panel's Take is still taking (protocol §6.2): whether each was on air when that Take
   *  started, and the first state published with it otherwise. A Take saves an edit and settles the
   *  cue's box before the page draws it, which can outlast the draw gap, so until one draw gap after
   *  it settles, another panel Take of that cue from a key drawn before that state is refused. The
   *  page's own Take and Re-take are not held to this. */
  const taking = new Map<string, { live: boolean; drawnAt?: number }>();

  const send = (event: string, payload: object) => {
    if (feedChannel && feedJoined) void feedChannel.send({ type: 'broadcast', event, payload });
  };
  const meta = () => ({ ver, rowsVer, page, claim, where: opts.where, label: opts.label, at: Date.now() });
  const actionsNow = (): PanelActions => ({ ...(opts.actions?.()?.list() ?? NO_ACTIONS), relay: relays === true });
  /** Publish the graphic actions when they changed, or always when `force` (protocol §10.2). */
  const publishActions = (force: boolean) => {
    const next = actionsNow();
    const json = JSON.stringify(next);
    if (json !== shownActionsJson) {
      actionsVer++;
      shownActions = next;
      shownActionsJson = json;
      actionRing.put(actionsVer, next);
    } else if (!force) return;
    send('actions', wireActions(shownActions ?? next, { actionsVer, page, claim }));
  };
  const deckNow = (): DeckPages => opts.deck?.()?.read() ?? NO_DECK;
  /** Publish the pages that changed, or every page when `force` (protocol §11.2). */
  const publishDeck = (force: boolean) => {
    deckSoon?.();
    deckSoon = null;
    if (stopped || !claim) return;
    const next = deckNow();
    const base = pagesVer;
    if (deckChanged(shownDeck, next)) deckRing.put(++pagesVer, next);
    else if (!force) return;
    const was = force ? null : shownDeck;
    shownDeck = next;
    for (const message of wireDeck(was, next, { pagesVer, base, page, claim })) send('pages', message);
  };
  /** A page of many buttons is worked out after what is being handled, once for all that changes meanwhile (K9). */
  const deckLater = () => { if (opts.deck) deckSoon ??= afterUnstarved(DECK_GAP_MS, () => publishDeck(false)); };
  /** Publish the state (and the rows) when they changed, or always when `force`. */
  const publish = (force = false) => {
    if (stopped || !claim) return;
    publishActions(force);
    if (force) publishDeck(true);
    else deckLater();
    const snap = opts.snapshot();
    if (rowsChanged(shownRows, snap.rows) || force) {
      if (rowsChanged(shownRows, snap.rows)) rowsVer++;
      shownRows = snap.rows;
      send('rows', wireRows(snap.rows, rowsVer));
    }
    if (snapshotChanged(shown, snap)) {
      ver++;
      shown = snap;
      ring.put(ver, snap);
      for (const [cue, mark] of taking) if (mark.drawnAt === undefined && snap.live.includes(cue) !== mark.live) mark.drawnAt = ver;
    } else if (!force) return;
    send('state', wireState(shown ?? snap, meta()));
  };

  /** Every press, before it is judged (protocol §6.2 steps 1 and 2): another claim's is not this
   *  page's (a higher one replaced it), and a press id handled lately is answered `duplicate` and
   *  runs nothing. False when the press goes no further. */
  const admit = (press: { claim: number; pressId: string; panel: { id: string } }, now: number): boolean => {
    if (stopped) return false;
    if (press.claim !== claim) {
      if (press.claim > claim) replaced('another page');
      return false;
    }
    const done = memory.get(press.pressId, now);
    if (done) send('result', { v: PANEL_PROTOCOL, id: press.pressId, panel: press.panel.id, outcome: 'duplicate', note: done.note });
    return !done;
  };
  /** Remember what a press came to and answer it (`result`, protocol 1, which every module reads). */
  const answer = (press: { pressId: string; panel: { id: string } }, verdict: PressVerdict, now: number) => {
    memory.remember(press.pressId, verdict, now);
    send('result', { v: PANEL_PROTOCOL, id: press.pressId, panel: press.panel.id, outcome: verdict.outcome, ...(verdict.note ? { note: verdict.note } : {}) });
  };

  /** A GRAPHIC ACTION (protocol §10.4): admitted as every press, then the page's judgement against
   *  what it advertises, then the one dispatcher; `result` says it ran, `settled` what it came to. */
  const onActionMessage = (payload: unknown) => {
    const press = readActionPress(payload);
    const now = Date.now();
    if (!press || !admit(press, now)) return;
    if (!('invalid' in press) && press.target.startsWith(DECK_PAGE)) {
      const deck = opts.deck?.() ?? null, pages = deck?.read() ?? NO_DECK, drawn = deckRing.get(press.seen);
      if (isDeckPress(press, pages, drawn)) return onDeckPress(press, deck, pages, drawn, now);
    }
    const offer = opts.actions?.() ?? null;
    // The offer as it stands, read once for the judgement and the words.
    const current = actionsNow();
    const judged =
      'invalid' in press
        ? { refused: 'invalid' as const, note: `the press is out of bounds (${press.invalid})` }
        : offer
          ? judgeAction(press, current, actionRing.get(press.seen))
          : { refused: 'not-here' as const, note: 'Graphic actions are not on this page' };
    const verdict: PressVerdict = 'run' in judged ? { outcome: 'ran' } : { outcome: judged.refused, note: judged.note };
    answer(press, verdict, now);
    // The control's own words where the page still offers it, else its id.
    const named = 'invalid' in press ? null : press;
    const label = named && current.graphics.find((g) => g.graphic === named.target)?.caps.find((c) => c.id === named.cap)?.label;
    const words = named ? `${label || named.cap.slice(named.cap.indexOf(':') + 1)} on ${named.target}` : 'A graphic action';
    const report: PanelPressReport = { panel: press.panel.label, verb: ACTION_VERB, action: words, verdict, at: now };
    opts.onPress(report);
    if (!('run' in judged) || !offer) return;
    settles(press, report, offer.act(judged.run));
  };

  /** Say what a press that ran came to, to the panel and in the page's own record. */
  const settles = (press: { pressId: string; panel: { id: string } }, report: PanelPressReport, ran: Promise<PressDone>) => {
    const settle = (d: PressDone) => {
      if (!stopped) send('settled', { av: ACTIONS_PROTOCOL, id: press.pressId, panel: press.panel.id, outcome: d.outcome, ...(d.note ? { note: d.note } : {}) });
      // The page's own record says what it came to too, a refusal after the wait included.
      opts.onPress({ ...report, settled: d, at: Date.now() });
      // The press moved what the keys show.
      setTimeout(() => publish(), 0);
    };
    ran.then(settle, (err: unknown) => settle({ outcome: 'failed', note: (err as Error)?.message ?? 'failed' }));
  };

  /** A press of a button of a page (protocol §11.3), as a graphic action is: judged, answered, run once, and settled. */
  const onDeckPress = (press: ActionPress, deck: DeckOffer | null, pages: DeckPages, drawn: DeckPages | undefined, now: number) => {
    const pick = picked.get(press.panel.id);
    const judged = judgeDeck(press, pages, drawn, pick && now - pick.at < OWN_PICK_MS ? pick.target : undefined);
    const run = 'run' in judged ? judged.run : null;
    let verdict: PressVerdict = 'run' in judged ? { outcome: 'ran' } : { outcome: judged.refused, note: judged.note };
    let ran: Promise<PressDone> | null = null;
    if (run && deck) {
      if (run.takes !== undefined && taking.has(run.takes)) verdict = TAKE_CHANGED;
      else if (deckTaps.twice(run.once, now)) verdict = { outcome: 'stale', note: PRESSED_TWICE };
      else {
        const did = deck.act(run, press.panel.id);
        if (typeof did === 'string') verdict = { outcome: 'not-allowed', note: did };
        else {
          ran = did;
          deckTaps.sent(run.once, now);
          if (run.picks !== undefined) picked.set(press.panel.id, { target: run.picks, at: now });
          if (run.takes !== undefined) guardTake(run.takes, shown?.live.includes(run.takes) ?? false, did);
        }
      }
    }
    answer(press, verdict, now);
    const at = pages.pages.find((p) => p.id === press.target.slice(DECK_PAGE.length));
    const button = pages.pages.flatMap((p) => p.buttons).find((b) => b.id === press.cap.slice(press.cap.indexOf(':') + 1));
    const report: PanelPressReport = { panel: press.panel.label, verb: ACTION_VERB, action: [button?.name ?? 'A button', at && `on ${at.name}`].filter(Boolean).join(' '), verdict, at: now };
    opts.onPress(report);
    if (ran) settles(press, report, ran);
    if (verdict.outcome === 'ran') setTimeout(() => publish(), 0);
  };

  /** While a panel's Take of this cue runs, another panel's Take of it is refused (`taking`). */
  const guardTake = (id: string, live: boolean, took: Promise<unknown>) => {
    const running = { live };
    taking.set(id, running);
    // Let go a draw gap after it settles, so the page draws what it came to first.
    const release = () => {
      if (taking.get(id) === running) taking.delete(id);
    };
    // A Take that never settles must not lock this cue's panel Takes until a reload: let go
    // after the longest a press is ever owed an answer (graphicVerbs' own bound).
    const bound = afterUnstarved(TAKE_GUARD_MAX_MS, release);
    const settled = () => {
      bound();
      afterUnstarved(PRESS_DRAW_MS, release);
    };
    took.then(settled, settled);
  };

  const runPress = (payload: unknown) => {
    if ((payload as { verb?: unknown } | null)?.verb === ACTION_VERB) {
      onActionMessage(payload);
      return;
    }
    const press = readPress(payload);
    const now = Date.now();
    if (!press || !admit(press, now)) return;
    const takes = press.verb === 'take' || press.verb === 'take-cue';
    const snap = opts.snapshot();
    const then = ring.get(press.seen);
    const mark = takes ? taking.get(press.target) : undefined;
    const early = !!mark && press.seen < (mark.drawnAt ?? Infinity);
    // A press refused for its own reason keeps that reason; the guard refuses only what would run.
    let verdict: PressVerdict = judgePress(press, snap, then, opts.runs) ?? (early ? TAKE_CHANGED : { outcome: 'ran' as const });
    if (verdict.outcome === 'ran') {
      const took = opts.run(press.verb, press.target);
      if (typeof took === 'string') verdict = { outcome: 'not-allowed', note: took };
      else if (takes && took instanceof Promise) guardTake(press.target, snap.live.includes(press.target), took);
    }
    answer(press, verdict, now);
    opts.onPress({ panel: press.panel.label, verb: press.verb, verdict, at: now });
    // The press moved what the keys show; publish as soon as the page has drawn it.
    if (verdict.outcome === 'ran') setTimeout(() => publish(), 0);
  };

  /** Every press heard: this claim's run in press order (protocol §6.2); another claim's is not in
   *  that order, and `admit` says what it means at once. */
  const onPressMessage = (payload: unknown) => {
    if (stopped) return;
    const heard = (payload ?? {}) as { claim?: unknown; press_id?: unknown };
    if (heard.claim === claim && typeof heard.press_id === 'string') order.arrive(heard.press_id, () => runPress(payload));
    else runPress(payload);
  };

  const leave = async (ch: RealtimeChannel | null) => {
    if (!ch) return;
    const sb = await getSupabase();
    await sb?.removeChannel(ch);
  };

  const joinFeed = async (topic: string) => {
    const sb = await getSupabase();
    if (!sb || stopped) return;
    const ch = sb.channel(topic, { config: { private: true, broadcast: { self: false } } });
    feedChannel = ch;
    feedJoined = false;
    ch.subscribe((s) => {
      if (feedChannel !== ch || stopped) return;
      feedJoined = s === 'SUBSCRIBED';
      // Joined (or joined again): everything a panel draws, at once.
      if (feedJoined) publish(true);
    });
  };

  const replaced = (by: string) => {
    if (stopped) return;
    stopped = true;
    beat?.();
    order.stop();
    deckSoon?.();
    void leave(pressChannel);
    void leave(feedChannel);
    opts.onStatus({ kind: 'replaced', by });
  };

  const start = async () => {
    opts.onStatus({ kind: 'claiming' });
    const sb = await getSupabase();
    if (!sb) {
      opts.onStatus({ kind: 'failed', why: 'No NoaCG backend is configured' });
      return;
    }
    let answer: {
      ok: boolean;
      claim: number;
      press_topic: string;
      feedback_topic: string;
      answering?: { label?: string } | null;
      /** Each panel's last press the relay took (0110); absent from an older database. */
      last_presses?: unknown;
    };
    try {
      answer = await call('panel_lease', { p_slug: opts.slug, p_page: page, p_where: opts.where, p_label: opts.label, p_move: opts.move });
    } catch (err) {
      opts.onStatus({ kind: 'failed', why: (err as Error).message });
      return;
    }
    if (!answer.ok) {
      // Held by another live page: never taken from it (L5).
      stopped = true;
      opts.onStatus({ kind: 'held', by: answer.answering?.label || 'Another page' });
      return;
    }
    if (stopped) {
      releaseNow(answer.claim);
      return;
    }
    claim = answer.claim;
    // Versions start at the claim's own million, so a key drawn under an earlier page's claim can
    // never match one of this page's states by number and be judged against the wrong one. A reload
    // of this tab carries on under the same claim (L4), so it carries on counting from where the
    // page before it stopped, for the same reason.
    const before = handedOn(opts.slug);
    const same = !!before && before.claim === claim;
    const resumed = (count: number | undefined) => (same ? Math.max(claim * 1_000_000, count ?? 0) : claim * 1_000_000);
    ver = resumed(before?.ver);
    if (same) rowsVer = before.rowsVer;
    // The graphic actions count the same way, for the same reason.
    actionsVer = resumed(before?.actionsVer);
    pagesVer = resumed(before?.pagesVer);
    // Where each panel's presses start, before the first of them can arrive (issue #2140).
    if (Array.isArray(answer.last_presses)) order.counted(answer.last_presses);
    const ch = sb.channel(answer.press_topic, { config: { private: true } });
    pressChannel = ch;
    ch.on('broadcast', { event: 'press' }, (m: { payload: unknown }) => onPressMessage(m.payload));
    ch.on('broadcast', { event: 'want' }, () => publish(true));
    ch.on('broadcast', { event: 'claim' }, (m: { payload: { claim?: number; label?: string } }) => {
      if (typeof m.payload?.claim === 'number' && m.payload.claim > claim) replaced(m.payload.label || 'another page');
    });
    ch.on('broadcast', { event: 'rotated' }, (m: { payload: { feedback_topic?: string } }) => {
      const topic = m.payload?.feedback_topic;
      if (!topic) return;
      // Tell the panels on the old topic to ask again, then move: a revoked key cannot follow.
      send('moved', { v: PANEL_PROTOCOL });
      const old = feedChannel;
      void leave(old);
      void joinFeed(topic);
    });
    ch.subscribe((s) => {
      if (pressChannel !== ch || stopped) return;
      pressJoined = s === 'SUBSCRIBED';
      tell();
    });
    await joinFeed(answer.feedback_topic);
    /** Asked at the start, and again every 15 beats (a minute) until it says yes: 0103 may be
     *  applied while this page answers. */
    let relayAsked = 0;
    const askRelay = () => {
      if (relays === true || stopped || (relays === false && ++relayAsked % 15 !== 0)) return;
      void panelRelayActions().then((r) => {
        if (r === null || stopped) return;
        relays = r;
        opts.onRelay?.(r);
        publish();
      });
    };
    askRelay();
    // A hung backend must not collect one open request every beat. Past 10 s the beat tries again,
    // so the third beat always goes, inside the 15 s lease: one lost answer cannot cost the panel.
    const renewal = oneAtATime(10_000);
    const renew = async () => {
      const end = renewal.begin();
      if (!end) return;
      try {
        const kept = await call<{ ok: boolean; answering?: { label?: string } | null }>('panel_renew', { p_slug: opts.slug, p_page: page, p_claim: claim });
        // The claim moved on: another page took the panel ("Use here" there, or after this lease lapsed).
        if (!kept.ok) replaced(kept.answering?.label || 'another page');
      } catch {
        // Not answered: the next beat renews. A lapsed lease nobody took is still this page's.
      } finally {
        end();
      }
    };
    beat = workerInterval(PANEL_BEAT_MS, () => {
      // `actionsVer` and `pagesVer` too, so a panel that missed an offer asks again (an older module ignores it).
      send('beat', { v: PANEL_PROTOCOL, page, claim, ver, rowsVer, actionsVer, pagesVer });
      void renew();
      // Not answered yet (offline at the start): asked again on the beat.
      askRelay();
    });
    leased = true;
    tell();
  };

  /** Let go of a claim with a request that outlives the page (pagehide), best effort. */
  const releaseNow = (which: number) => {
    const { url, anonKey } = loadBackendConfig();
    if (!url || !anonKey || !which) return;
    const released: Promise<void> = showFetch(`${url}/rest/v1/rpc/panel_release`, {
      method: 'POST',
      keepalive: true,
      headers: { apikey: anonKey, authorization: `Bearer ${anonKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ p_slug: opts.slug, p_claim: which }),
    }).then(
      () => {},
      () => {},
    );
    releasing.add(released);
    void released.finally(() => releasing.delete(released));
  };

  /** `release`: let go of the lease. A page going away (`pagehide`) keeps it, since that is also a
   *  reload, and a reload carries on under it (L4); a closed tab's lease lapses in 15 s. */
  const stop = (release = true) => {
    if (stopped) return;
    send('gone', { v: PANEL_PROTOCOL, page, claim });
    stopped = true;
    beat?.();
    order.stop();
    deckSoon?.();
    window.removeEventListener('pagehide', onHide);
    if (release) releaseNow(claim);
    void leave(pressChannel);
    void leave(feedChannel);
  };
  const onHide = () => {
    // Handed to the next document of this tab, which resumes the lease (L4) and its counts.
    if (claim) handOn(opts.slug, { claim, ver, rowsVer, actionsVer, pagesVer });
    stop(false);
  };
  window.addEventListener('pagehide', onHide);

  void start();
  return { changed: () => publish(), stop: () => stop() };
}

export type { PanelPress };
