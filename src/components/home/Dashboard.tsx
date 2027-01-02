import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type Ref } from 'react';
import type { Show, ShowCue } from '../../model/shows';
import { uuid } from '../../model/id';
import { cueUsed, goesWith, type CueStays, type MadeStep, type NewCue } from '../../model/buttonCue';
import { asksFirst } from '../../model/askFirst';
import { onlyPressed } from '../../model/onlyPressed';
import { buttonKey, countsTo, pointKey, previewsFirst, toPreview, type ButtonPoint, type DashboardButton, type DashboardColor, type DashboardPage } from '../../model/dashboardPages';
import { addButton, addGroup, addGroupOf, addPage, fillFromRundown, hasButtons, isBoardCue, isBoardFolder, moveButton, moveGroup, nearestPage, pointButton, removePage, renamePage, setPress, stepPage, takeBack, type GroupOf, type PagesEdit, type PagesStep } from '../../model/dashboardEdit';
import { BUTTON_COLORS, buttonState, type ButtonFacts, type ButtonPressIo, type ButtonState } from '../../control/buttonPress';
import { folderName } from '../../model/rundownRows';
import { readDashboardView, writeDashboardView } from '../../model/dashboardView';
import { hearKeys, useCueShortcutSet } from '../playoutKeys';
import { groupWord, quickPart, quickState, type QuickGraphic, type QuickRun } from '../../control/quickButton';
import { addedAtOnce, filledIn, quickPoint, type QuickControl } from '../../control/quickControls';
import type { PressDone } from '../../control/panelActions';
import type { ListOffer, ListRow, ListState } from '../../control/listButton';
import type { QuickPart } from '../../control/quickPress';
import { useBoardDrag } from './useBoardDrag';
import { useBoardPresses } from './useBoardPresses';
import type { DashboardState } from './useDashboard';
import DashboardArrange, { NameBox, type ArrangePart, type Chosen } from './DashboardArrange';
import type { NewCueServers } from './NewButtonPart';
import LibMenu from './LibMenu';
import { boardVerbState, type BoardVerb, type BoardVerbFacts, type OnPreview } from '../../control/boardVerbs';
import { TURN_HOLD_MS } from '../../control/takeTurned';
import VerbKey from './VerbKey';
import QuickKey, { halfOf } from './QuickKey';
import ListKey, { sendOf } from './ListKey';
import DashboardList from './DashboardList';
import './Dashboard.css';

const NO_PAGES: readonly DashboardPage[] = [];
const NO_CUES: readonly ShowCue[] = [];
const ARRANGING = 'Arranging: nothing was sent.';
const CHANGED_SINCE = 'Some of it was changed on another screen since, and stays as it is there.';

/** One graphic of the show, with what of it can be a button. */
export interface QuickOffer {
  id: string;
  name: string;
  list: readonly QuickControl[];
  /** A cue plays it. */
  played: boolean;
}
/** What *Add all* makes of it (quick-rules.md Q7). */
export const groupOfOffer = ({ id, name, list }: Pick<QuickOffer, 'id' | 'name' | 'list'>): GroupOf => ({ name, points: addedAtOnce(list).map((c) => quickPoint(id, c)) });

/** The lists of the board (docs/work-specs/dashboard-pages/list-rules.md): what one shows, and its writes and sends. */
export interface BoardLists {
  state: (b: DashboardButton) => ListState;
  update: (b: DashboardButton) => Promise<PressDone>;
  rows: (b: DashboardButton, find: string) => { rows: ListRow[]; more: number };
  choose: (b: DashboardButton, rowId: string) => void;
  /** What takes the last choice back, or null. */
  undo: (b: DashboardButton) => (() => void) | null;
  offers: () => ListOffer[];
}

/** A cue made for a button that is gone, and what would leave the show with it. */
export interface CueLeft {
  id: string;
  label: string;
  also: string | null;
}

/** PREVIEW and the verbs, for the board (docs/work-specs/dashboard-pages/preview-rules.md). */
export interface BoardPreview {
  on: OnPreview | null;
  /** Select it and put it on PREVIEW, drawn before this returns. */
  put: (of: OnPreview) => void;
  /** Why a Take of it, pressed at `at`, may be meant for what was there a moment before; or null. */
  turned: (target: string, at: number) => string | null;
  /** A press that was to put something there did nothing. */
  missed: () => void;
  facts: Pick<BoardVerbFacts, 'view' | 'folder' | 'waits'>;
  /** Any verb but Take. */
  run: (verb: Exclude<BoardVerb, 'take'>, at: number) => void;
}

/** What the page hears from the board. */
export interface BoardHandle {
  /** This cue's Take that was not confirmed is over (control/takesOut.ts `ended`). */
  over: (cueId: string) => void;
  /** A finger is down on a cue that goes to PREVIEW: TAKE and SPACE wait for it (preview-rules.md P8). */
  picking: () => boolean;
}

/** A second click this soon is the same press twice. */
const DOUBLE_MS = 500;

/**
 * PAGES OF BUTTONS in the place of the cue editor (docs/work-specs/dashboard-pages/board-rules.md): the
 * page strip, the open page's groups, and Arrange. What a button says and what a press does is
 * control/buttonPress.ts; every edit is one of model/dashboardEdit.ts, run on the newest saved pages.
 * Nothing here knows what is on air, and nothing here is sent but through `send`.
 */
export default function Dashboard({ show, state, facts, ask, send, preview, quick, runQuick, lists, quickOffers, note, edit, makeCue, takeBackMade, servers, onRemoveCue, colorOf, readOnly, live, olderPage, shown, onEditCue, handle }: {
  show: Show;
  state: DashboardState;
  /** What the page knows of a button now: of its cue, or its folder. `judged`: with why its Take would not go. */
  facts: (of: Pick<DashboardButton, 'kind' | 'target'>, judged: boolean) => ButtonFacts;
  ask: ButtonPressIo['ask'];
  send: ButtonPressIo['send'];
  preview: BoardPreview;
  /** A graphic's own controls, by its pool id; undefined once it is out of the show. */
  quick: (graphicId: string) => QuickGraphic | undefined;
  runQuick: (graphicId: string, what: QuickRun) => Promise<PressDone>;
  lists: BoardLists;
  quickOffers: () => QuickOffer[];
  note: (text: string | ((now: string | null) => string | null)) => void;
  /** Run one edit on the newest saved pages. `error`: why nothing was changed. */
  edit: (change: PagesEdit) => { step: PagesStep | null; error: string | null };
  /** Make a cue and a button of it in one save. */
  makeCue: (make: NewCue, place: (cueIds: readonly string[]) => PagesEdit) => Promise<{ step: MadeStep | null; error: string | null }>;
  /** Take a step that made cues back, or put it back. */
  takeBackMade: (step: MadeStep) => Promise<{ step: MadeStep | null; error: string | null; lost: boolean; stays: CueStays[] }>;
  servers: NewCueServers;
  /** The rundown's own Remove. */
  onRemoveCue: (cueId: string) => void;
  /** The cue's own colour in the rundown, where one was chosen that could not be taken for live. */
  colorOf: (cue: ShowCue) => string | null;
  readOnly: boolean;
  /** Up reaches an output: only then is it red. */
  live: boolean;
  /** Another open page is too old to put a press on Preview. */
  olderPage: boolean;
  /** False behind the Data or Interaction page. */
  shown: boolean;
  onEditCue: (cueId: string) => void;
  handle: Ref<BoardHandle>;
}) {
  const pages = show.dashboardPages ?? NO_PAGES;
  const cues = useMemo(() => new Map((show.cues ?? []).map((c) => [c.id, c])), [show.cues]);
  const folders = useMemo(() => new Map((show.folders ?? []).map((f) => [f.id, f])), [show.folders]);
  // Not `readOnly`: editing that pauses under Arrange must not turn its board into one that sends.
  const arranging = state.side === 'arrange' || state.side === 'arrange-cue';
  const { change: remember, setSide } = state;
  /** The show's own cue keys, which come before Page Up and Page Down. */
  const shortcuts = useCueShortcutSet(show.cues ?? NO_CUES).bindings;

  // ── The open page ────────────────────────────────────────────────────────
  /** The pages as last drawn, so that one deleted by somebody else leaves its nearest open. */
  const drawnPages = useRef<{ ids: string[]; id: string | null; name: string }>({ ids: [], id: null, name: '' });
  /** This page made the last change itself. */
  const ownEdit = useRef(false);
  const [kept, setKept] = useState(() => readDashboardView(show.id).page);
  const keep = (id: string | null) => { setKept(id); writeDashboardView(show.id, { page: id }); };
  const openId = nearestPage(pages, kept, drawnPages.current.ids);
  const at = pages.findIndex((p) => p.id === openId);
  const page = at < 0 ? null : pages[at];
  useEffect(() => {
    const was = drawnPages.current;
    drawnPages.current = { ids: pages.map((p) => p.id), id: openId, name: page?.name ?? '' };
    if (was.id && !ownEdit.current && !pages.some((p) => p.id === was.id)) note(`${was.name || 'The open page'} was deleted on another screen.`);
    // Kept as soon as it is drawn: a page moved on another screen turns none here.
    if (openId !== null && openId !== kept) keep(openId);
    ownEdit.current = false;
  });

  // ── The buttons ──────────────────────────────────────────────────────────
  const targets = useMemo(() => {
    const byButton = new Map<string, string>();
    const byTarget = new Map<string, DashboardButton>();
    /** The parts of a graphic's own controls that can be pressed: a figure's two halves, or the whole. */
    const controls = new Map<string, { button: DashboardButton; half: -1 | 1 | 0 }>();
    /** Each list, by its own id and by its Update's. */
    const byList = new Map<string, DashboardButton>();
    const verbs = new Map<string, string>();
    /** The cues and folders whose presses go to PREVIEW. */
    const picks = new Map<string, OnPreview>();
    /** Where each half of a figure counts. */
    const counts = new Map<string, ReturnType<typeof countsTo>>();
    for (const p of pages) for (const g of p.groups) for (const b of g.buttons) {
      if (b.kind === 'verb') {
        verbs.set(b.id, b.target);
        continue;
      }
      if (b.kind === 'list') {
        byList.set(b.id, b).set(sendOf(b.id), b);
        continue;
      }
      if (b.kind === 'control') {
        for (const half of [-1, 1] as const) counts.set(halfOf(b.id, half), countsTo(b));
        for (const half of [-1, 1, 0] as const) controls.set(half ? halfOf(b.id, half) : b.id, { button: b, half });
        continue;
      }
      if ((b.kind === 'cue' || b.kind === 'folder') && toPreview(p, b)) picks.set(b.id, { kind: b.kind, target: b.target });
      else byButton.set(b.id, buttonKey(b));
      byTarget.set(buttonKey(b), b);
    }
    return { byButton, byTarget, controls, byList, verbs, picks, counts };
  }, [pages]);
  /** Once one press goes to PREVIEW, every cue's button says where its own goes (preview-rules.md P2). */
  const marked = targets.picks.size > 0 || [...targets.counts.values()].includes('preview');
  const openTargets = new Set(page?.groups.flatMap((g) => g.buttons.map(buttonKey)));
  /** Every page's, not only the open one's: a button that turned a moment ago is held back also just after its page is opened. */
  const drawn = new Map<string, ButtonState>();
  for (const [target, button] of targets.byTarget) drawn.set(target, buttonState(facts(button, openTargets.has(target))));
  const partOf = ({ button, half }: { button: DashboardButton; half: -1 | 1 | 0 }) => quickPart(quick(button.target), button, half, (what) => runQuick(button.target, what));
  const updateOf = (b: DashboardButton): QuickPart => {
    const s = lists.state(b);
    // What waits is what the finger went down on: with another text by the up, nothing is sent.
    return { key: pointKey(b), name: s.name, about: null, set: JSON.stringify(s.waits), counts: false, refused: s.refused, run: () => lists.update(b) };
  };
  const verbFacts = (): BoardVerbFacts => {
    const { on } = preview;
    const of = on && facts(on, true);
    return { ...preview.facts, preview: of && { id: of.cueId, label: of.name, state: buttonState(of) } };
  };
  const takePreview = async (at: number): Promise<PressDone> => {
    const id = preview.on!.target;
    const turned = preview.turned(id, at);
    if (turned) return { outcome: 'refused', note: turned };
    const asked = ask(id, at);
    if (asked === 'held') return { outcome: 'accepted' };
    const done = await send(id, 'take', asked === 'yes');
    if (done.ok || done.replaced) return { outcome: 'accepted' };
    return { outcome: done.uncertain ? 'unknown' : 'failed', note: done.note };
  };
  /** The figures that wait, as an Update would send them: none where no button lets one wait. */
  const waitingFigures = () => [...targets.controls].flatMap(([id, { button }]) => (targets.counts.get(id) === 'preview' ? [`${button.target} ${quick(button.target)?.waits?.[button.control?.slice('step:'.length) ?? '']}`] : [])).join();
  const verbPart = (verb: string): QuickPart => {
    const s = boardVerbState(verb, verbFacts());
    return {
      key: `verb ${verb}`, verb: true, name: s.name || s.text, about: s.about, counts: verb === 'next', refused: s.refused,
      // What is in a folder is part of what a Take of it is for, as with the folder's own button.
      ...(verb === 'take' ? { takes: true as const, set: (preview.on && facts(preview.on, false).target) ?? undefined } : {}),
      ...(verb === 'update' ? { sends: waitingFigures() } : {}),
      run: verb === 'take' ? takePreview : async (at) => { preview.run(verb as Exclude<BoardVerb, 'take'>, at); return { outcome: 'accepted' }; },
    };
  };
  /** A cue or a folder that goes to PREVIEW: whatever its own Take or Out would say. */
  const pickPart = (of: OnPreview): QuickPart => {
    const f = facts(of, false);
    return {
      key: `preview ${of.target}`, name: f.name, about: f.target, counts: true, picks: true,
      refused: f.target === null ? `${buttonState(f).word}.` : null,
      run: async () => { preview.put(of); return { outcome: 'accepted' }; },
    };
  };
  const quickOf = (part: string) => {
    const verb = targets.verbs.get(part), pick = targets.picks.get(part);
    if (verb !== undefined) return verbPart(verb);
    if (pick) return pickPart(pick);
    const pressed = targets.controls.get(part), list = part.endsWith(sendOf('')) ? targets.byList.get(part) : undefined;
    if (list) return updateOf(list);
    return pressed ? partOf(pressed) : null;
  };
  const drawnPicks = useRef<{ id: string | null; picks: ReadonlyMap<string, unknown>; all: ReadonlyMap<string, unknown>; counts: ReadonlyMap<string, string> } | null>(null);
  /** When each button was drawn that somebody else had changed between air and PREVIEW. */
  const changedAt = useRef(new Map<string, number>());
  const presses = useBoardPresses({ drawn, facts: (target) => facts(targets.byTarget.get(target) ?? { kind: 'cue', target }, true), ask, send, note, cueOf: (button) => targets.byButton.get(button) ?? null, quickOf,
    heldBack: (button, at) => (at < (changedAt.current.get(button) ?? -Infinity) + TURN_HOLD_MS ? 'What this button does was just changed on another screen, so nothing was sent.' : null), missed: preview.missed });
  useImperativeHandle(handle, () => ({ over: presses.over, picking: presses.picking }), [presses.over, presses.picking]);
  // The page turned, whoever turned it, or Arrange opened under a finger.
  const { cancel } = presses;
  const cancelNow = useRef(cancel);
  cancelNow.current = cancel;
  useLayoutEffect(() => cancelNow.current(), [openId, arranging]);
  // A press that now goes elsewhere than it did, by somebody else's hand (preview-rules.md P7).
  useLayoutEffect(() => {
    const was = drawnPicks.current;
    drawnPicks.current = { id: openId, picks: targets.picks, all: targets.byButton, counts: targets.counts };
    if (ownEdit.current || !was) return;
    const open = new Set(page?.groups.flatMap((g) => g.buttons.map((b) => b.id)));
    // The open page went, and this one stands in its place: the page kept is then still the one before.
    const instead = was.id !== null && was.id !== openId && openId !== kept;
    const turned = [
      ...[...targets.picks.keys(), ...targets.byButton.keys()].filter((id) => (targets.picks.has(id) ? was.all : was.picks).has(id)),
      ...[...targets.counts].filter(([id, to]) => was.counts.has(id) && was.counts.get(id) !== to).map(([id]) => id),
    ];
    for (const id of instead ? [...turned, ...[...open].flatMap((id) => [id, halfOf(id, -1), halfOf(id, 1), sendOf(id)])] : turned) changedAt.current.set(id, performance.now());
    if (turned.some((id) => open.has(id) || open.has(targets.controls.get(id)?.button.id ?? ''))) cancelNow.current();
  }, [targets, page, openId, kept]);

  const onAir = (p: DashboardPage) => live && p.groups.some((g) => g.buttons.some((b) => drawn.get(buttonKey(b))?.look === 'air'));

  // ── Edits, and Undo over this Arrange ────────────────────────────────────
  const [undos, setUndos] = useState<MadeStep[]>([]);
  const [redos, setRedos] = useState<MadeStep[]>([]);
  const [part, setPart] = useState<ArrangePart>('cues');
  /** The cue whose button was removed last. */
  const [leftCue, setLeftCue] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Chosen>(null);
  const [listed, setListed] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  /** A press outside takes the list away before its box is left, which is when the name is saved. */
  const closeList = () => {
    const at = document.activeElement;
    if (at instanceof HTMLElement && list.current?.contains(at)) at.blur();
    setListed(false);
  };
  /** Also the way back from the text of a cue that Arrange opened. */
  const choose = (next: Chosen) => { setChosen(next); setLeftCue(null); setSide('arrange'); };
  // A long list opens at the open page.
  useEffect(() => { if (listed) list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [listed]);
  /** The group a cue pressed in the list goes to. */
  const [into, setInto] = useState<string | null>(null);
  useEffect(() => {
    if (arranging) return;
    setUndos([]);
    setRedos([]);
    setChosen(null);
    setPart('cues');
    setLeftCue(null);
  }, [arranging]);
  const arrangingNow = useRef(arranging);
  arrangingNow.current = arranging;
  const run = (change: PagesEdit): PagesStep | null => {
    ownEdit.current = true;
    const { step, error } = edit(change);
    if (error) note(error);
    return step;
  };
  const change = (made: PagesEdit): boolean => {
    const step = run(made);
    if (!step) return false;
    setUndos((list) => [...list, step]);
    setRedos([]);
    return true;
  };
  /** A cue is being made or taken back: a second press waits for nothing and does nothing. */
  const making = useRef(false);
  const make = async (what: NewCue): Promise<string | null> => {
    const group = page?.groups.find((g) => g.id === into) ?? page?.groups[page.groups.length - 1];
    if (making.current || !group) return 'One moment.';
    making.current = true;
    ownEdit.current = true;
    const { step, error } = await makeCue(what, (ids) => (now) => ids.reduce<DashboardPage[] | null>((list, target) => list && addButton(group.id, { kind: 'cue', target }, uuid())(list), [...now])).finally(() => { making.current = false; });
    if (!step) {
      const why = error ?? 'Nothing was made.';
      note(why);
      return why;
    }
    if (arrangingNow.current) {
      setUndos((list) => [...list, step]);
      setRedos([]);
      setLeftCue(null);
      if (step.made?.cues.length === 1) onEditCue(step.made.cues[0]);
    }
    return null;
  };
  const backMade = async (last: MadeStep, setFrom: typeof setUndos, setTo: typeof setUndos) => {
    if (making.current) return;
    making.current = true;
    ownEdit.current = true;
    const { step, error, lost, stays } = await takeBackMade(last).finally(() => { making.current = false; });
    // Nothing changed, so the step is still there to press again: it holds the only copy of what was typed.
    if (error) return note(error);
    if (stays.length) note(stays.map((s) => `${s.label} stays in the rundown: ${s.why}.`).join(' '));
    else if (lost) note(CHANGED_SINCE);
    if (!arrangingNow.current) return;
    // The form of a cue that is gone, or has no button now, is not left open for another one.
    setSide('arrange');
    setFrom((list) => list.filter((s) => s !== last));
    if (step) setTo((list) => [...list, step]);
  };
  const back = (from: MadeStep[], setFrom: typeof setUndos, setTo: typeof setUndos) => {
    const last = from[from.length - 1];
    if (!last || making.current || readOnly) return;
    if (last.made) return void backMade(last, setFrom, setTo);
    const { edit: taken, lost } = takeBack(last);
    const step = run(taken);
    setFrom((list) => list.slice(0, -1));
    if (step) setTo((list) => [...list, step]);
    if (lost()) note(CHANGED_SINCE);
  };
  const undo = () => back(undos, setUndos, setRedos);
  const redo = () => back(redos, setRedos, setUndos);
  const { editKeyRef } = state;
  useLayoutEffect(() => {
    editKeyRef.current = arranging ? (key) => (key === 'undo' ? undo() : key === 'redo' ? redo() : undefined) : null;
    return () => { editKeyRef.current = null; };
  });

  // ── Turning the page ─────────────────────────────────────────────────────
  const open = (id: string | null) => {
    setChosen(null);
    setLeftCue(null);
    setInto(null);
    keep(id);
  };
  const turn = (by: -1 | 1) => {
    const next = pages[at + by];
    if (next) open(next.id);
  };
  const keys = useRef({ turn, shortcuts });
  keys.current = { turn, shortcuts };
  // Off screen the keys are the other view's.
  useEffect(() => {
    if (!shown) return;
    return hearKeys((k, e) => {
      if (k.owner !== 'turn') return;
      e.preventDefault();
      if (k.act) keys.current.turn(k.step);
    }, () => keys.current.shortcuts);
  }, [shown]);
  const drag = useBoardDrag({
    on: arranging,
    turn,
    drop: (what, to) => { if (what.kind === 'button') change(moveButton(what.id, to.group!, to.before)); else if (openId) change(moveGroup(what.id, openId, to.before, uuid)); },
  });
  const plus = () => {
    const id = uuid();
    const step = run(addPage(openId, id, uuid));
    if (!step) return;
    // `first` where there was none (dashboardEdit.ts).
    open(step.now.find((p) => !step.was.some((w) => w.id === p.id))?.id ?? id);
    setSide('arrange');
    setUndos((list) => (arranging ? [...list, step] : [step]));
    setRedos([]);
  };
  /** Arrange, from a page with nothing on it, at the kind of buttons that was asked for. */
  const start = (at: ArrangePart) => {
    if (page) setSide('arrange');
    else plus();
    setPart(at);
  };
  const fill = () => {
    const { edit: made, left } = fillFromRundown(show.cues ?? [], show.folders, openId, uuid, quickOffers().filter((o) => o.played && filledIn(o.list)).map(groupOfOffer));
    const step = run(made);
    if (step) { setUndos((all) => (arranging ? [...all, step] : [step])); setRedos([]); }
    if (step && left) note(`${left} ${left === 1 ? 'cue has' : 'cues have'} no button: this version cannot read ${left === 1 ? 'it' : 'them'}.`);
  };
  const removeOpen = () => {
    if (!page) return;
    const next = pages[at + 1] ?? pages[at - 1] ?? null;
    if (change(removePage(page.id))) open(next?.id ?? null);
    setListed(false);
  };
  /** `instead`: the button that is for this from now on. */
  const add = (point: ButtonPoint, instead: string | null) => {
    const folder = point.kind === 'folder' && folders.get(point.target);
    if (folder && !isBoardFolder(folder)) return note(`${folderName(folder)} plays one by one, so each press of it would play another cue. Add its cues instead.`);
    if (instead) return void change(pointButton(instead, point));
    const group = page?.groups.find((g) => g.id === into) ?? page?.groups[page.groups.length - 1];
    if (group) change(addButton(group.id, point, uuid()));
  };
  const addAll = (offer: QuickOffer) => {
    if (openId) change(addGroupOf(openId, groupOfOffer(offer), into, uuid));
  };
  /** Of one of a graphic's controls: its own button. */
  const quickKey = (b: DashboardButton, group: DashboardPage['groups'][number], quiet: boolean) => {
    const g = quick(b.target);
    const s = quickState(g, b);
    return (
      <QuickKey
        key={b.id}
        button={b}
        size={b.size ?? group.size}
        state={s}
        quiet={quiet && (b.size ?? group.size) === 'S'}
        mark={{ key: pointKey(b), about: partOf({ button: b, half: s.kind === 'figure' ? 1 : 0 }).about }}
        color={b.color ?? null}
        marks={presses.quickMarks}
        chosen={chosen?.kind === 'button' && chosen.id === b.id}
        onChoose={arranging ? () => { choose({ kind: 'button', id: b.id }); note(ARRANGING); } : null}
      />
    );
  };

  /** The verbs' facts, for this drawing. */
  let verbsNow: BoardVerbFacts | null = null;
  const verbKey = (b: DashboardButton, group: DashboardPage['groups'][number]) => {
    const s = boardVerbState(b.target, (verbsNow ??= verbFacts()));
    const takes = !arranging && !s.refused && (b.target === 'retake' || (b.target === 'take' && preview.on?.kind === 'cue')) ? s.about : null;
    const taken = takes === null ? undefined : cues.get(takes);
    return (
      <VerbKey
        key={b.id}
        button={b}
        size={b.size ?? group.size}
        state={s}
        // Their Take is held for a second where the cue asks first (useAskHold.ts).
        takes={takes}
        asks={!!taken && asksFirst(taken)}
        color={b.color ?? null}
        marks={presses.quickMarks}
        chosen={chosen?.kind === 'button' && chosen.id === b.id}
        onChoose={arranging ? () => { choose({ kind: 'button', id: b.id }); note(ARRANGING); } : null}
      />
    );
  };

  // ── A list's rows ────────────────────────────────────────────────────────
  const [openList, setOpenList] = useState<string | null>(null);
  const rowsOf = state.side === 'list' && openList ? targets.byList.get(openList) : undefined;
  // Its button is gone, or the board was left: nothing stands open for it.
  const listGone = state.side === 'list' && !rowsOf;
  useEffect(() => { if (listGone) setSide(null); }, [listGone, setSide]);
  /** When its rows were opened: the second click of a double one leaves them open. */
  const listOpened = useRef(0);
  const closeRows = () => {
    // Its person closes it: its *Find* box did not vanish under their hands (components/playoutKeys.ts).
    const at = document.activeElement;
    if (at instanceof HTMLElement && at.closest('.pd-side')) at.blur();
    setOpenList(null);
    setSide(null);
  };
  const toggleList = (id: string, at: number) => {
    const shut = state.side === 'list' && openList === id;
    if (shut && at - listOpened.current < DOUBLE_MS) {
      // The second click took the focus from *Find*, and what is typed next would be the show's keys.
      if (!window.matchMedia('(pointer: coarse)').matches) document.querySelector<HTMLElement>('.pd-side .pd-side-find')?.focus();
      return;
    }
    if (shut) { closeRows(); return; }
    listOpened.current = at;
    setOpenList(id);
    setSide('list');
  };
  const listKey = (b: DashboardButton, group: DashboardPage['groups'][number]) => (
    <ListKey
      key={b.id}
      button={b}
      size={b.size ?? group.size}
      state={lists.state(b)}
      color={b.color ?? null}
      marks={presses.quickMarks}
      open={rowsOf?.id === b.id}
      onOpen={(at) => toggleList(b.id, at)}
      chosen={chosen?.kind === 'button' && chosen.id === b.id}
      onChoose={arranging ? () => { choose({ kind: 'button', id: b.id }); note(ARRANGING); } : null}
    />
  );

  const left = ((): CueLeft | null => {
    const cue = leftCue === null ? undefined : cues.get(leftCue);
    if (!cue || !onlyPressed(cue) || cueUsed(show, pages, cue.id)) return null;
    const source = goesWith(show, cue.id);
    const own = source ? pages.flatMap((p) => p.groups.flatMap((g) => g.buttons)).filter((b) => b.kind === 'control' && b.target === source.id).length : 0;
    return { id: cue.id, label: cue.label, also: source && `${source.name}${own ? ` and its ${own} ${own === 1 ? 'button' : 'buttons'}` : ''}` };
  })();
  const empty = !hasButtons(pages);
  const canFill = empty && !readOnly && (show.cues ?? []).some(isBoardCue);
  const cueOf = (b: DashboardButton) => (b.kind === 'cue' ? cues.get(b.target) : undefined);
  const nameOfButton = (b: DashboardButton) => {
    const folder = b.kind === 'folder' && folders.get(b.target);
    return folder ? folderName(folder) : (cueOf(b)?.label ?? '');
  };
  const nameOf = (p: DashboardPage | null) => p?.name || 'Untitled page';
  const dotted = (side: readonly DashboardPage[]) => (side.some(onAir) ? ' pd-airs' : '');

  return (
    <section className={`pd-board${arranging ? ' arranging' : ''}`} aria-label="Dashboard" data-testid="dashboard" data-page={openId ?? undefined}>
      <header className="pd-strip">
        <div className="pd-strip-pages">
          <button type="button" className={`pd-strip-arrow${dotted(pages.slice(0, Math.max(at, 0)))}`} disabled={at <= 0} onClick={() => turn(-1)} aria-label={`Previous page${dotted(pages.slice(0, Math.max(at, 0))) && ', on air there'}`} title="Previous page (Page Up)" data-turns={-1} data-testid="dashboard-prev">‹</button>
          <div className="pd-strip-host">
            <button type="button" className={`pd-strip-name${page && onAir(page) ? ' pd-airs' : ''}`} aria-label={page ? `${nameOf(page)}, ${at + 1} of ${pages.length}${onAir(page) ? ', on air' : ''}` : undefined} aria-haspopup="menu" aria-expanded={listed} disabled={!page} onClick={() => setListed((o) => !o)} data-testid="dashboard-page">
              <span>{page ? nameOf(page) : 'No page yet'}</span>
              {page && <small>{at + 1} of {pages.length}</small>}
            </button>
            <LibMenu open={listed && !!page} onClose={closeList} surface="pd-strip-list" role={arranging ? 'group' : 'menu'} testid="dashboard-pages">
              <div ref={list} data-holds-keys="">
                {pages.map((p, i) => (
                  <button key={p.id} type="button" role={arranging ? undefined : 'menuitem'} aria-current={p.id === openId ? 'page' : undefined} aria-label={onAir(p) ? `${i + 1}. ${nameOf(p)}, on air` : undefined} className={onAir(p) ? 'pd-airs' : undefined} onClick={() => { open(p.id); if (!arranging) setListed(false); }} data-testid="dashboard-page-item">
                    {i + 1}. {nameOf(p)}
                  </button>
                ))}
                {arranging && page && (
                  <div className="pd-strip-edit">
                    <NameBox key={page.id} label="Name of this page" value={page.name} onCommit={(name) => change(renamePage(page.id, name))} testid="dashboard-page-name" />
                    <div className="pd-side-row">
                      <button type="button" data-held-runs="" disabled={at <= 0} onClick={() => change(stepPage(page.id, -1))}>← Earlier</button>
                      <button type="button" data-held-runs="" disabled={at === pages.length - 1} onClick={() => change(stepPage(page.id, 1))}>Later →</button>
                      <button type="button" onClick={removeOpen} data-testid="dashboard-page-delete">Delete page</button>
                    </div>
                  </div>
                )}
              </div>
            </LibMenu>
          </div>
          <button type="button" className={`pd-strip-arrow${dotted(pages.slice(at + 1))}`} disabled={at < 0 || at === pages.length - 1} onClick={() => turn(1)} aria-label={`Next page${dotted(pages.slice(at + 1)) && ', on air there'}`} title="Next page (Page Down)" data-turns={1} data-testid="dashboard-next">›</button>
          {!readOnly && <button type="button" className="pd-strip-arrow" onClick={plus} aria-label="Add a page" title="Add a page" data-testid="dashboard-add-page">+</button>}
        </div>
        {page && arranging && !readOnly && (
          <span className="pd-strip-choice" role="group" aria-label="Buttons on this page go" data-testid="dashboard-press-choice">
            <span>Buttons:</span>
            {[false, true].map((to) => <button key={String(to)} type="button" aria-pressed={previewsFirst(page) === to} onClick={() => { if (previewsFirst(page) !== to) change(setPress(page.id, to)); }}>{to ? 'To Preview' : 'Straight to air'}</button>)}
          </span>
        )}
        {page && arranging && !readOnly && olderPage && <span className="pd-strip-older" title="This show is also open in an older NoaCG page, where every press goes straight to air. Reload that page first." data-testid="dashboard-older">Older page open</span>}
        <span className="pd-strip-space" />
        {arranging ? (
          <>
            {state.side === 'arrange-cue' && <button type="button" aria-pressed onClick={() => setSide('arrange')} data-testid="dashboard-edit-cue">Edit cue</button>}
            <button type="button" disabled={readOnly || !undos.length} onClick={undo} title="Undo (Ctrl+Z)" data-testid="dashboard-undo">Undo</button>
            <button type="button" disabled={readOnly || !redos.length} onClick={redo} title="Redo (Ctrl+Y)" data-testid="dashboard-redo">Redo</button>
          </>
        ) : (
          <>
            <button type="button" aria-pressed={state.side === 'cue'} onClick={() => setSide(state.side === 'cue' ? null : 'cue')} data-testid="dashboard-edit-cue">Edit cue</button>
            <button type="button" className="pd-strip-fold" onClick={() => remember({ folded: !state.folded })} data-testid="dashboard-fold">{state.folded ? 'Show rundown' : 'Hide rundown'}</button>
          </>
        )}
        {(arranging || !readOnly) && <button type="button" className="pd-strip-arrange" aria-pressed={arranging} disabled={!page && !arranging} onClick={() => { setListed(false); if (arranging) note((now) => (now === ARRANGING ? '' : now)); setSide(arranging ? null : 'arrange'); }} data-testid="dashboard-arrange">{arranging ? 'Done' : 'Arrange'}</button>}
      </header>
      <div
        ref={drag.surface}
        className="pd-board-page"
        data-testid="dashboard-buttons"
        onPointerDown={arranging ? drag.onPointerDown : presses.onPointerDown}
        onKeyDown={arranging ? chooseBySpace : presses.onKeyDown}
        onClick={arranging ? undefined : presses.onClick}
      >
        {page?.groups.map((group, g) => {
          const chosenHere = chosen?.kind === 'group' && chosen.id === group.id;
          const name = group.name || (arranging ? `Group ${g + 1}` : '');
          const word = groupWord(group, quick);
          const title = <>{name && <span>{name}</span>}{word && <small data-testid="dashboard-group-word">{word}</small>}</>;
          return (
            <section
              key={group.id}
              className={`pd-group${chosenHere ? ' chosen' : ''}`}
              style={group.color ? ({ '--pd-group': BUTTON_COLORS[group.color] } as CSSProperties) : undefined}
              aria-label={group.name || `Group ${g + 1}`}
              data-group={group.id}
              data-testid="dashboard-group"
              onClick={arranging ? () => { choose({ kind: 'group', id: group.id }); setInto(group.id); } : undefined}
            >
              {(name || word) && (arranging
                ? <button type="button" className="pd-group-name" aria-pressed={chosenHere} data-group-name={group.id} data-testid="dashboard-group-name">{title}</button>
                : <h3 className="pd-group-name">{title}</h3>)}
              <div className="pd-group-buttons">
                {group.buttons.map((b) => b.kind === 'verb' ? verbKey(b, group) : b.kind === 'control' ? quickKey(b, group, !!word) : b.kind === 'list' ? listKey(b, group) : (
                  <BoardButton
                    key={b.id}
                    button={b}
                    size={b.size ?? group.size}
                    name={nameOfButton(b)}
                    state={drawn.get(buttonKey(b))!}
                    color={b.color ?? null}
                    edge={(() => { const cue = cueOf(b); return cue && !b.color ? colorOf(cue) : null; })()}
                    said={presses.marks.get(buttonKey(b))?.note ?? null}
                    asks={(() => { const cue = cueOf(b); return !!cue && asksFirst(cue); })()}
                    picks={targets.picks.has(b.id)}
                    marked={marked && (b.kind === 'cue' || b.kind === 'folder')}
                    previewed={marked && preview.on?.kind === b.kind && preview.on.target === b.target}
                    chosen={chosen?.kind === 'button' && chosen.id === b.id}
                    onChoose={arranging ? () => { choose({ kind: 'button', id: b.id }); note(ARRANGING); } : null}
                  />
                ))}
                {arranging && <button type="button" className="pd-key-add" onClick={(e) => { e.stopPropagation(); choose(null); setInto(group.id); }} data-testid="dashboard-add-buttons">+ Add buttons</button>}
              </div>
            </section>
          );
        })}
        {arranging && page && <button type="button" className="pd-group-add" onClick={() => { const id = uuid(); if (change(addGroup(page.id, id))) { choose({ kind: 'group', id }); setInto(id); } }} data-testid="dashboard-add-group">+ Add group</button>}
        {empty && (
          <div className="pd-board-empty" data-testid="dashboard-empty">
            <p>{page ? 'This page is empty.' : 'No buttons yet.'}</p>
            {canFill && <button type="button" onClick={fill} data-testid="dashboard-fill">Fill from the rundown</button>}
            {!arranging && !readOnly && quickOffers().length > 0 && <button type="button" onClick={() => start('quick')} data-testid="dashboard-start-quick">Quick buttons</button>}
            {!arranging && !readOnly && <button type="button" onClick={() => start('new')} data-testid="dashboard-start-new">New button</button>}
          </div>
        )}
        {!empty && page && !arranging && page.groups.every((g) => g.buttons.length === 0) && <p className="pd-board-empty">This page is empty.</p>}
      </div>
      <div ref={drag.line} className="pd-drag-line" hidden data-testid="dashboard-drag-line" />
      <div ref={drag.name} className="pd-drag-name" hidden aria-hidden="true" data-testid="dashboard-drag-name" />
      {rowsOf && (
        <DashboardList
          key={rowsOf.id}
          button={rowsOf}
          state={lists.state(rowsOf)}
          rows={(find) => lists.rows(rowsOf, find)}
          live={live}
          marks={presses.quickMarks}
          press={presses}
          onChoose={(rowId) => lists.choose(rowsOf, rowId)}
          onUndo={lists.undo(rowsOf)}
          onClose={closeRows}
        />
      )}
      {state.side === 'arrange' && page && (
        <DashboardArrange
          show={show}
          olderPage={olderPage}
          pages={pages}
          page={page}
          chosen={chosen}
          into={page.groups.find((x) => x.id === into)?.id ?? page.groups[page.groups.length - 1]?.id ?? null}
          onInto={setInto}
          onChoose={(next, removed) => { setChosen(next); setLeftCue(removed ?? null); }}
          onChange={change}
          offers={quickOffers()}
          lists={lists.offers()}
          onAdd={add}
          onAddAll={addAll}
          onEditCue={onEditCue}
          part={part}
          onPart={setPart}
          onMake={make}
          servers={servers}
          readOnly={readOnly}
          left={left}
          onRemoveCue={onRemoveCue}
        />
      )}
    </section>
  );
}

/** In Arrange, Space on a button chooses it as Enter does, and is not TAKE. */
function chooseBySpace(e: ReactKeyboardEvent) {
  const button = e.key === ' ' && (e.target as Element).closest<HTMLElement>('[data-board-button]');
  if (!button) return;
  e.preventDefault();
  if (!e.repeat) button.click();
}

/** One button. It is never disabled: a press that can do nothing says why. */
function BoardButton({ button, size, name, state, color, edge, said, asks, picks, marked, previewed, chosen, onChoose }: {
  button: DashboardButton;
  size: 'S' | 'N' | 'L';
  name: string;
  state: ButtonState;
  color: DashboardColor | null;
  /** The cue's own colour, where the button has none. */
  edge: string | null;
  /** Why the last press came to nothing, while that is said. */
  said: string | null;
  /** Its cue asks first: a Take of it is held for a second. */
  asks: boolean;
  /** A press puts it on PREVIEW and sends nothing. */
  picks: boolean;
  /** It says where a press goes. */
  marked: boolean;
  /** It is there. */
  previewed: boolean;
  chosen: boolean;
  /** In Arrange a press chooses, and sends nothing. */
  onChoose: (() => void) | null;
}) {
  const why = said ?? state.refused;
  // Off, its name alone says enough; every other state has its word.
  const word = state.look === 'off' ? (said ? 'Not sent' : previewed ? 'In preview' : '') : state.word;
  const style = { ...(color && state.own ? { '--pd-own': BUTTON_COLORS[color] } : {}), ...(edge && state.own ? { '--pd-edge': edge } : {}) } as CSSProperties;
  return (
    <button
      type="button"
      className={`pd-key pd-key-${size} is-${state.look}${chosen ? ' chosen' : ''}${said ? ' said' : ''}${state.refused ? ' refused' : ''}${previewed ? ' previewed' : ''}${marked ? ' marked' : ''}`}
      style={style}
      data-board-button={button.id}
      data-cue={button.target}
      data-takes={state.offer === 'take' && !onChoose && !picks ? button.target : undefined}
      data-look={state.look}
      data-offer={state.offer ?? undefined}
      data-testid="dashboard-button"
      aria-pressed={onChoose ? chosen : undefined}
      aria-label={[`${asks && state.offer === 'take' && !onChoose && !picks ? 'Hold: ' : ''}${name || state.word}`, picks ? 'Preview' : state.offer === 'out' ? 'Out' : state.offer === 'take' ? (state.sends ? 'Send' : 'Take') : null, name && state.look !== 'off' ? state.word : null, previewed ? 'in preview' : null, picks ? null : state.also].filter(Boolean).join(', ')}
      title={why ?? state.also}
      onClick={onChoose ? (e) => { e.stopPropagation(); onChoose(); } : undefined}
    >
      <span>{name || state.word}</span>
      {name && word && <i>{word}</i>}
      {marked && <b className={picks ? 'pd-goes pvw' : 'pd-goes'} aria-hidden="true">{picks ? '→ PVW' : '→ AIR'}</b>}
    </button>
  );
}

