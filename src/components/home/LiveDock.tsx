import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Show, ShowCue } from '../../model/shows';
import { hasReaderLine } from '../../model/shows';
import { overlayCues, sceneCueMap } from '../../model/obsScenes';
import { pageLocal } from '../../model/practicePage';
import type { SourceStatusStore } from '../../control/sheetSource';
import { TONE_DOT } from '../../control/readiness';
import type { SceneRow } from '../../control/obsSceneRows';
import { hms } from '../../control/playoutStatus';
import { deadlineAtLocal, deadlineIn, deadlineOf, deadlinePaths, dockBlocks, hasCountdownStart, holdBlocks, lateFirst, sceneHealth, type DeadlinePath, type DockBlocks } from '../../control/liveDock';
import { useOperatorHere } from './useOperatorHere';
import LiveCard from './LiveCard';
import type { LiveBlockView } from './LiveControls';
import type { DockUpdateOffer } from '../../control/dockUpdate';
import { liveArm, readyPress, type ReadyArm, type ReadyView } from '../../control/sceneReady';
import { instanceWords, seenWords } from '../../control/multiview';
import { dockRow, type DockAction, type DockPresses } from '../../control/dockPress';
import { panelChip, panelTone, type PanelAnswerState } from '../control/PanelControl';
import { SAMPLE_ANSWER_MS, sampleMark } from '../../control/sampleName';
import { clockText } from '../../control/serverState';
import { NO_LINKS, type DockChoice } from '../../control/dockPick';
import { OwnReaderLine, SourceLine, type CurrentMatchControl, type OwnSheetReader } from './SourcesLine';
import './LiveDock.css';

const NO_CARDS: readonly LiveBlockView[] = [];

/**
 * THE LIVE DOCK (docs/work-specs/obs-scenes/spec.md OS6): the production page drawn as a 300 px
 * column for an OBS Custom Browser Dock. Props only: the page hands it what it shows and its own
 * verbs (K1), so nothing here decides what airs. The scenes come last, so a program change moves
 * none of the other controls (K5).
 */
export default function LiveDock({
  show,
  setShows,
  store,
  currentMatch,
  ownReaders,
  panel,
  published,
  checking,
  owner,
  selected,
  note,
  question,
  stillSending = false,
  onStopSending,
  now,
  rows,
  scenes,
  cueOnAir,
  takeRefusal,
  presses,
  onPress,
  ready,
  onReady,
  deadlineValue,
  writeDeadline,
  noLinks = false,
  late = null,
  switcher,
  cards = NO_CARDS,
  cardLine = null,
  cardQuestion,
  pinnable = false,
  update = null,
  noUpdate = '',
  onUpdate,
}: {
  show: Show;
  setShows: (shows: Show[]) => void;
  store: SourceStatusStore;
  currentMatch: CurrentMatchControl;
  /** Graphics reading a Sheet in their own code, listed as the data panel lists them. */
  ownReaders: readonly OwnSheetReader[];
  panel: PanelAnswerState;
  /** Not published, the production has no panel lease (K1). */
  published: boolean;
  /** Not known yet whether it is published (#4989): what the line says instead, or null. */
  checking?: string | null;
  /** Whose production it is (obs-scene-operations AC-1): its team's name, or "Personal". */
  owner: string;
  /** What the page's own selection holds, which Companion's selection keys act on (K2). */
  selected: string | null;
  note: string | null;
  /** The question before a Take airs our sample name, beside the note (SampleNameQuestion.tsx). */
  question?: ReactNode;
  /** A Take sent until it lands has been out past the old 4 s window (#2655 R6). */
  stillSending?: boolean;
  /** Ends every press this page is still sending (hostedControl.ts `stopSending`). */
  onStopSending?: () => void;
  /** The page's own clock, ticking every second. */
  now: number;
  /** The OS3 scene rows, while the switch is on; null otherwise. */
  rows: readonly SceneRow[] | null;
  /** The scenes in rundown order; a shared collection (AC-7) says so. */
  scenes: readonly { id: string; name: string; shared?: true }[];
  /** Each scene's Ready (obs-scene-operations AC-8), by scene id; a scene without one shows none. */
  ready?: ReadonlyMap<string, ReadyView>;
  /** Send a scene's Ready as it was drawn (`key`): the page sends nothing if it has changed since. */
  onReady?: (sceneId: string, key: string) => Promise<void>;
  /** Whether a cue is on air. */
  cueOnAir: (cue: ShowCue) => boolean;
  /** Why a cue's Take would be refused, or null: asked only for the cues on show. */
  takeRefusal: (cue: ShowCue) => string | null;
  /** What each press of this dock came to (control/dockPress.ts). */
  presses: DockPresses;
  /** A bound press: the Take or the Out its button showed (obs-scene-operations AC-2). */
  onPress: (cueId: string, action: DockAction) => void;
  deadlineValue: (path: string) => unknown;
  writeDeadline: (path: string, value: string) => void;
  /** No link of the production reports (obs-scene-operations AC-9): the dock says so, and nothing
   *  about what OBS shows. */
  noLinks?: boolean;
  /** Presses reach an output late: the production page's words for it (AC-13). */
  late?: { words: string; why: string } | null;
  /** The permanent dock link's switch (AC-9), only on bare `#/dock`. */
  switcher?: DockSwitcher;
  /** The live controls pinned on the production page, a card each (AC-11). */
  cards?: readonly LiveBlockView[];
  /** What the cards' last press came to, when there is something to say. */
  cardLine?: string | null;
  /** The question of a card's press, over that place, so it moves nothing (SampleNameQuestion.tsx). */
  cardQuestion?: ReactNode;
  /** A graphic on air has live controls and may be pinned: with none pinned, the cards' place says how. */
  pinnable?: boolean;
  /** A saved text to send to the cue on air (AC-12), and the press that sends it. */
  update?: DockUpdateOffer | null;
  /** What Update's place says while there is none. */
  noUpdate?: string;
  onUpdate?: (offer: DockUpdateOffer) => void;
}) {
  // AC-1, #3367: OBS's browser dock shows no `title` tooltip, so a shortened name is drawn whole by
  // the dock itself, over what is below it, on hover and keyboard focus.
  const titleRef = useRef<HTMLElement>(null);
  const [shortened, setShortened] = useState(false);
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    const check = () => setShortened(el.scrollWidth > el.clientWidth);
    check();
    const watch = new ResizeObserver(check);
    watch.observe(el);
    return () => watch.disconnect();
  }, [show.name]);
  const { arm, readying, pressReady } = useReadyPresses(ready, onReady);
  const rowOf = new Map(rows?.map((r) => [r.id, r] as const) ?? []);
  /** The unmarked scenes the operator opened (AC-3): this dock's session only. */
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  // Each scene's cues (K4) and the deadline paths (K7), read again only when what they read changes.
  const sceneCues = useMemo(() => sceneCueMap(show), [show]);
  /** Without a scene the whole production's link is the source: one Overlay block of the rundown's
   *  graphic cues (obs-overlay-default AC-8), the same condition as the panel's Browser source row. */
  const overlay = useMemo(() => (scenes.length === 0 ? overlayCues(show) : null), [show, scenes.length]);
  const paths = useMemo(() => deadlinePaths(show.graphics, show.bindings, (show.sources ?? []).map((s) => s.id)), [show.graphics, show.bindings, show.sources]);
  /** A production with no countdown start time has no deadline line at all. */
  const countdowns = useMemo(() => hasCountdownStart(show.graphics), [show.graphics]);
  // The scenes whose block reads Not ready (`ReadyLine`), so the line never counts one ready (#3378).
  const notReady = new Map([...(ready ?? [])].flatMap(([id, view]) => (view.steps.length > 0 || readying.has(id) ? [[id, view.words] as const] : [])));
  const health = rows ? sceneHealth(rows, notReady) : null;
  // While the operator points at the dock or has keyboard focus in it, a cut moves and folds nothing
  // (AC-3, #3365): the blocks keep the places they were drawn in and only their marks follow OBS.
  // Once both have left, the latest positions show.
  const rootRef = useRef<HTMLDivElement>(null);
  const here = useOperatorHere(rootRef);
  /** The blocks as last drawn. */
  const drawn = useRef<DockBlocks | null>(null);
  const fresh = rows ? dockBlocks(scenes, rows, open) : null;
  const layout = fresh && here ? holdBlocks(fresh, drawn.current) : fresh;
  useEffect(() => {
    drawn.current = layout;
  });
  /** Each block's place in the column, by scene id. */
  const orderOf = new Map(layout?.blocks.map((b, i) => [b.id, i] as const) ?? []);
  const tone = panelTone(panel);
  const chip = panelChip(panel);
  const sources = (show.sources ?? []).filter(hasReaderLine);
  /** Open or fold a block as it is drawn: a held block may show folding that OBS's latest
   *  positions would not (a Program scene still folded), and the press acts on what it showed. */
  const toggle = (id: string, opening: boolean) => {
    if (drawn.current) drawn.current = { ...drawn.current, blocks: drawn.current.blocks.map((b) => (b.id === id ? { ...b, folded: !opening } : b)) };
    setOpen((was) => {
      const next = new Set(was);
      if (opening) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const marks = useSyncExternalStore(presses.subscribe, presses.get);
  // A press that landed, or one not confirmed whose command the log carried, is done once the air
  // the page draws says so (control/dockPress.ts `reconcile`).
  const cueById = useMemo(() => new Map([...sceneCues.values(), overlay ?? []].flat().map((c) => [c.id, c] as const)), [sceneCues, overlay]);
  useEffect(() => {
    if (marks.size === 0) return;
    presses.reconcile((cueId) => {
      const cue = cueById.get(cueId);
      return cue ? cueOnAir(cue) : null;
    });
  });
  return (
    <div className="live-dock" ref={rootRef} data-testid="live-dock" data-here={here}>
      <header className="live-dock-head">
        {/* What it controls (AC-1): the name, shortened with the whole of it shown on hover and
            focus, and whose it is, and whether it is published. */}
        <div className="live-dock-id">
          <strong ref={titleRef} className="live-dock-title" title={show.name} tabIndex={shortened ? 0 : undefined} data-testid="dock-title">
            {show.name}
          </strong>
          {shortened && (
            <span className="live-dock-fullname" aria-hidden="true" data-testid="dock-title-full">
              {show.name}
            </span>
          )}
          <span className="live-dock-owner" data-testid="dock-owner" title={owner}>
            {owner}
            {!published && !checking && (
              <>
                {' · '}
                <span data-testid="dock-unpublished">Not published</span>
              </>
            )}
          </span>
        </div>
        {!published ? null : tone === 'held' ? (
          <button
            type="button"
            className="pd-panel-status pd-panel-status--held"
            onClick={panel.useHere}
            title={`${panel.holder} answers the Stream Deck panel. Press to answer it here.`}
            data-testid="panel-header-use-here"
          >
            Use panel here
          </button>
        ) : (
          chip && (
            <span
              className={`pd-panel-status pd-panel-status--${chip.tone}`}
              title={chip.title}
              data-testid="panel-header-status"
              data-state={tone}
              data-health={chip.health}
            >
              {chip.words}
            </span>
          )
        )}
      </header>
      {switcher && <SwitchRow switcher={switcher} currentId={show.id} />}
      <div className="live-dock-dim live-dock-selected" title="What Companion's Select, Take and Next keys act on" data-testid="dock-selected">
        Selected: {selected ?? 'nothing'}
      </div>
      {/* It keeps its room while empty, so no button moves as a line comes and goes (AC-13). */}
      <div className="live-dock-line">
        {checking ? (
          <div className="live-dock-health live-dock-tone--idle" data-testid="dock-checking">
            {checking}
          </div>
        ) : published && late && (noLinks || lateFirst(rows ?? [])) ? (
          <div className="live-dock-health live-dock-tone--warn" title={late.why} data-testid="dock-late">
            <span className="live-dock-late-dot" aria-hidden="true">{TONE_DOT.warn}</span> {late.words}
          </div>
        ) : noLinks ? (
          <div className="live-dock-health live-dock-tone--idle" data-testid="dock-no-links">
            {NO_LINKS}
          </div>
        ) : health && (
          <div className={`live-dock-health live-dock-tone--${health.tone}`} title={health.title} data-testid="dock-health" data-tone={health.tone}>
            <span aria-hidden="true">{TONE_DOT[health.tone]}</span> {health.words}
          </div>
        )}
      </div>
      {(paths.length > 0 || countdowns) && <DeadlineSection paths={paths} value={deadlineValue} write={writeDeadline} now={now} off={!!checking} />}
      {sources.length + ownReaders.length > 0 && (
        <section className="live-dock-section" data-testid="dock-sources">
          {sources.map((source) => (
            <SourceLine key={source.id} show={show} setShows={setShows} source={source} store={store} currentMatch={currentMatch} matchOff={!!checking} />
          ))}
          {ownReaders.map((reader) => (
            <OwnReaderLine key={reader.graphic} reader={reader} />
          ))}
        </section>
      )}
      <Cards key={show.id} cards={cards} here={here} pinnable={pinnable} />
      {onUpdate && <UpdatePlace offer={update} none={noUpdate} onUpdate={onUpdate} line={cardLine} question={cardQuestion} />}
      {overlay && <OverlayBlock cues={overlay} cueOnAir={cueOnAir} takeRefusal={takeRefusal} marks={marks} now={now} onPress={onPress} />}
      {layout && (
        <section className="live-dock-section live-dock-scenes" data-testid="dock-scenes">
          {layout.positionUnknown && !noLinks && (
            <div className="live-dock-dim live-dock-unknown" data-testid="dock-obs-unknown" title="No scene link has reported where OBS has it. Cut to a scene once.">
              OBS position unknown
            </div>
          )}
          {/* Every scene in rundown order in the document, placed by CSS `order` (AC-3): a block that
              moves on a cut moves no element, so focus stays where it is and a press started on one
              cue's button never ends on another's. */}
          <div className="live-dock-blocks">
            {scenes.map((scene) => {
              const at = orderOf.get(scene.id);
              if (at === undefined) return null;
              const block = layout.blocks[at];
              const cues = sceneCues.get(scene.id) ?? [];
              const airs = new Map(cues.map((c) => [c.id, cueOnAir(c)] as const));
              const on = cues.filter((c) => airs.get(c.id)).length;
              const view = ready?.get(scene.id);
              const row = rowOf.get(scene.id);
              return (
                <div
                  key={scene.id}
                  className={`live-dock-scene${block.mark ? ` live-dock-scene--${block.mark}` : ''}`}
                  style={{ order: at }}
                  data-testid="dock-scene"
                  data-scene={scene.id}
                  data-mark={block.mark ?? 'none'}
                  data-order={at}
                >
                  <button
                    type="button"
                    className="live-dock-scene-head"
                    onClick={block.mark && !block.folded ? undefined : () => toggle(scene.id, block.folded)}
                    aria-expanded={!block.folded}
                    aria-disabled={block.mark && !block.folded ? true : undefined}
                    title={block.mark && !block.folded ? `OBS reports this scene on ${block.mark === 'program' ? 'Program' : 'Preview'}` : block.folded ? 'Show its graphics' : 'Fold it'}
                    data-testid="dock-scene-head"
                  >
                    {block.mark ? <span className="pd-dot" aria-hidden="true" /> : <span className="live-dock-fold" aria-hidden="true">{block.folded ? '▸' : '▾'}</span>}
                    {block.mark && (
                      <span className="live-dock-mark" data-testid="dock-scene-mark">
                        {block.mark === 'program' ? 'PROGRAM' : 'PREVIEW'}
                      </span>
                    )}
                    <span className="live-dock-scene-name" title={scene.name}>
                      {scene.name}
                    </span>
                    {on > 0 && <span className="live-dock-scene-on">{on} on</span>}
                  </button>
                  {view && <ReadyLine view={view} off={!!checking} armed={!!liveArm(arm, scene.id, view.key)} sending={readying.has(scene.id)} onPress={() => pressReady(scene.id, view)} />}
                  {scene.shared && <SharedLines seen={row?.seen ?? []} instances={row?.loaded ?? 0} />}
                  {!block.folded &&
                    cues.map((cue) => {
                      const onAir = airs.get(cue.id) ?? false;
                      // A cue that lives in another scene (obs-overlay-default D4) says where.
                      const home = cue.folderId && cue.folderId !== scene.id ? scenes.find((s) => s.id === cue.folderId)?.name : undefined;
                      return <DockCue key={cue.id} cue={cue} home={home} onAir={onAir} takeRefusal={takeRefusal(cue)} row={dockRow(marks.get(cue.id), onAir, now)} onPress={onPress} />;
                    })}
                </div>
              );
            })}
          </div>
        </section>
      )}
      {/* Last, so a note coming and going moves no control (K5). */}
      {stillSending && onStopSending && (
        <p className="live-dock-note status-bad" data-testid="dock-still-sending">
          Still sending{' '}
          <button type="button" onClick={onStopSending} data-testid="stop-sending">
            Stop sending
          </button>
        </p>
      )}
      {question}
      {note && (
        <p className={`live-dock-note ${note.startsWith('✓') ? 'status-ok' : 'status-bad'}`} data-testid="production-note">
          {note}
        </p>
      )}
    </div>
  );
}

/** Whether this dock's cards are folded, kept in its browser profile. */
const FOLDED_KEY = 'spx-gfx-dock-cards-folded';
const readFolded = (): boolean => {
  try {
    return pageLocal().getItem(FOLDED_KEY) === '1';
  } catch {
    return false;
  }
};
const keepFolded = (folded: boolean) => {
  try {
    if (folded) pageLocal().setItem(FOLDED_KEY, '1');
    else pageLocal().removeItem(FOLDED_KEY);
  } catch {
    // A profile that refuses storage keeps the choice for this load only.
  }
};
const noPin = { pinned: true, disabled: true, toggle: () => {} };

/**
 * THE PINNED LIVE CONTROLS (AC-11), the production page's own card for each. The cue rows are under
 * them, so nothing here changes height by itself (K5): a pin that arrives or goes while the operator is
 * at the dock shows once both the pointer and the focus have left.
 */
function Cards({ cards, here, pinnable }: { cards: readonly LiveBlockView[]; here: boolean; pinnable: boolean }) {
  const [folded, setFolded] = useState(readFolded);
  /** The cards as last drawn. */
  const drawn = useRef(cards);
  const shown = here ? drawn.current.map((was) => cards.find((b) => b.graphic === was.graphic) ?? was) : cards;
  const hinted = useRef(pinnable);
  const hint = here ? hinted.current : pinnable;
  useEffect(() => {
    drawn.current = shown;
    hinted.current = hint;
  });
  if (shown.length === 0) return hint ? <div className="live-dock-hint" data-testid="dock-cards-none">Pin a graphic’s buttons on the production page to have them here.</div> : null;
  return (
    <section className="live-dock-section" data-testid="dock-cards">
      <button
        type="button"
        className="live-dock-scene-head"
        aria-expanded={!folded}
        onClick={() => {
          keepFolded(!folded);
          setFolded(!folded);
        }}
        data-testid="dock-cards-fold"
      >
        <span className="live-dock-fold" aria-hidden="true">{folded ? '▸' : '▾'}</span>
        <span className="live-dock-scene-name">Live controls</span>
      </button>
      {!folded && (
        <div className="pd-card-stack">
          {shown.map((b) => b.card && (
            // One unpinned while the operator is at the dock keeps its room, and nothing of it can be pressed.
            <div key={b.graphic} className="live-dock-card" inert={!cards.some((c) => c.graphic === b.graphic)}>
              <LiveCard block={b} card={b.card} pin={noPin} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * UPDATE (AC-12): one place of one height above the cue rows. First what the last press of a card or of
 * Update came to; then which saved text waits to be sent, and to which cue.
 */
function UpdatePlace({ offer, none, onUpdate, line, question }: { offer: DockUpdateOffer | null; none: string; onUpdate: (offer: DockUpdateOffer) => void; line: string | null; question?: ReactNode }) {
  const says = offer ? `${offer.label}${offer.more > 0 ? ` (and ${offer.more} more)` : ''}. ${offer.says}` : none;
  return (
    <section className="live-dock-section live-dock-update" data-testid="dock-update">
      <p className="status-warn" role="status" data-testid="dock-card-line">{line}</p>
      <p className={offer ? undefined : 'hint'} title={says} data-testid="dock-update-says">{says}</p>
      <button type="button" disabled={!offer?.can} onClick={() => offer && onUpdate(offer)} data-testid="dock-update-press" data-sends-first>
        Update
      </button>
      {question}
    </section>
  );
}

/** The scenes' Ready buttons as an operator presses them: the one waiting for its confirm, and those
 *  being sent. The dock and Operate press through it. */
export function useReadyPresses(ready: ReadonlyMap<string, ReadyView> | undefined, onReady: ((sceneId: string, key: string) => Promise<void>) | undefined) {
  /** A Ready waiting for its confirm (AC-8, D3): void as soon as its key is not the scene's. */
  const [arm, setArm] = useState<ReadyArm | null>(null);
  const armedAt = useRef(0);
  // A void confirm stays void (D3): dropped as soon as its scene's key moves, so a scene that comes
  // back to the same list, position and air (cut away and back) asks again rather than sending.
  useEffect(() => {
    if (arm && ready?.get(arm.scene)?.key !== arm.key) setArm(null);
  }, [arm, ready]);
  /** The scenes whose Ready is being sent. */
  const [readying, setReadying] = useState<ReadonlySet<string>>(() => new Set());
  const pressReady = (sceneId: string, view: ReadyView) => {
    const step = readyPress(arm, sceneId, view.key, view.steps, view.confirm);
    if (step === 'none' || !onReady) return;
    // A double click is no answer to a confirm that names our sample name, or a cue that asks first.
    if (step === 'send' && (view.samples || view.asks) && performance.now() - armedAt.current < SAMPLE_ANSWER_MS) return;
    if (step === 'arm') {
      armedAt.current = performance.now();
      setArm({ scene: sceneId, key: view.key });
      return;
    }
    setArm(null);
    setReadying((was) => new Set(was).add(sceneId));
    void onReady(sceneId, view.key).finally(() =>
      setReadying((was) => {
        const next = new Set(was);
        next.delete(sceneId);
        return next;
      }),
    );
  };
  return { arm, readying, pressReady };
}

/** The permanent dock link's switch, as the page offers it (obs-scene-operations AC-9, R2). */
export interface DockSwitcher {
  /** The account's published productions, each with whose it is; null while they are read. */
  choices: readonly (DockChoice & { owner: string })[] | null;
  /** Read the list again. */
  refresh: () => void;
  /** Why a switch is refused now, or null. */
  refusal: () => string | null;
  /** The one question a switch to `to` asks. */
  question: (to: DockChoice) => string;
  /** Switch to `to`, the conditions read again first: why it was refused, or null once it starts. */
  confirm: (to: DockChoice) => string | null;
}

/** What bare `#/dock` hands the production page: its list and the switch itself, which the page calls
 *  only once it has judged the switch allowed. */
export interface DockSwitchHost {
  choices: DockSwitcher['choices'];
  refresh: () => void;
  go: (to: DockChoice) => void;
  /** The open production has no record in this account: `wasHeld`, it was open here and went away
   *  (deleted, or its team left); otherwise it never arrived. The host reads the list again and names
   *  the pick with the list. */
  lost: (id: string, wasHeld: boolean) => void;
}

type SwitchStep = { step: 'list' } | { step: 'refused'; why: string } | { step: 'ask'; to: DockChoice; words: string };

/**
 * Switch production (AC-9): refused with the reason in the cases of R2; otherwise the list, then one
 * question naming both productions. A switch sends nothing; the page ends this production's session
 * and lets its panel lease go before the next one starts.
 *
 * A refusal is read again at every draw, so its words never outlast their reason. Only a press opens
 * or closes the line, and it keeps the height it opened with whatever it says since: the cue rows are
 * under it, and none may move under a pointer or between two taps (K5).
 */
function SwitchRow({ switcher, currentId }: { switcher: DockSwitcher; currentId: string }) {
  const [at, setAt] = useState<SwitchStep | null>(null);
  const begin = () => {
    // Every press reads the list again: it is what is offered, and whether this production is still
    // published (one that is not can be left without reading its air).
    switcher.refresh();
    const why = switcher.refusal();
    if (why) {
      setAt({ step: 'refused', why });
      return;
    }
    setAt({ step: 'list' });
  };
  const others = switcher.choices?.filter((c) => c.id !== currentId) ?? null;
  const why = at?.step === 'refused' ? switcher.refusal() : null;
  /** The refusal on show is over: the button starts a switch again, which reads the conditions anew. */
  const over = at?.step === 'refused' && !why;
  return (
    <section className="live-dock-switch" data-testid="dock-switch" data-step={at?.step ?? 'closed'}>
      <div className="live-dock-row">
        <button type="button" onClick={at && !over ? () => setAt(null) : begin} aria-expanded={!!at} data-testid="dock-switch-open">
          {at && !over ? 'Cancel' : 'Switch production'}
        </button>
      </div>
      {at?.step === 'refused' && (
        <p className={`live-dock-note live-dock-switch-why ${over ? 'status-ok' : 'status-warn'}`}>
          <span data-testid="dock-switch-refused">{over ? 'You can switch now.' : why === at.why ? `Cannot switch now. ${why}` : 'Cannot switch now.'}</span>
          {/* Unseen: the words it opened with, which hold its height. */}
          <span className="live-dock-switch-held" aria-hidden="true">Cannot switch now. {at.why}</span>
        </p>
      )}
      {at?.step === 'list' &&
        (others === null ? (
          <p className="live-dock-note hint" data-testid="dock-switch-reading">Reading your productions…</p>
        ) : others.length === 0 ? (
          <p className="live-dock-note hint" data-testid="dock-switch-empty">No other published production.</p>
        ) : (
          <div className="live-dock-switch-list">
            {others.map((c) => (
              <button type="button" key={c.id} onClick={() => setAt({ step: 'ask', to: c, words: switcher.question(c) })} data-testid="dock-switch-choice" data-id={c.id}>
                <span className="live-dock-switch-name">{c.name}</span>
                <span className="live-dock-owner">{c.owner}</span>
              </button>
            ))}
          </div>
        ))}
      {at?.step === 'ask' && (
        <div className="live-dock-switch-ask">
          <p className="live-dock-note" data-testid="dock-switch-question">{at.words}</p>
          <div className="live-dock-row">
            <button
              type="button"
              className="primary"
              onClick={() => {
                const why = switcher.confirm(at.to);
                if (why) setAt({ step: 'refused', why });
              }}
              data-testid="dock-switch-confirm"
            >
              Switch
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * A scene's Ready (obs-scene-operations AC-8): "Ready" with no difference and no button; otherwise
 * "Not ready" and one button that states its list. A scene on Program or at an unknown position asks
 * for a second press, which confirms exactly that list; any change voids it and the new list shows.
 */
export function ReadyLine({ view, armed, sending, off = false, onPress }: { view: ReadyView; armed: boolean; off?: boolean; sending: boolean; onPress: () => void }) {
  if (view.steps.length === 0 && !sending) {
    return (
      <div className="live-dock-ready live-dock-dim" data-testid="dock-ready" data-ready="true">
        Ready
      </div>
    );
  }
  return (
    <div className="live-dock-ready" data-testid="dock-ready" data-ready="false" data-confirm={view.confirm ? 'true' : 'false'} data-armed={armed ? 'true' : 'false'}>
      <span className="live-dock-not-ready status-warn" data-testid="dock-not-ready">
        Not ready
      </span>
      <button type="button" className={armed ? 'live-dock-ready-confirm' : undefined} onClick={onPress} disabled={sending || off} data-testid="dock-ready-press">
        {sending ? 'Sending' : armed ? `Confirm ${view.words}` : `Ready: ${view.words}`}
      </button>
      {armed && view.asks && <span className="status-warn" data-testid="dock-ready-asks">Takes {view.asks.join(', ')}</span>}
      {armed && view.samples && (
        <span className="status-warn" data-testid="dock-ready-sample">{sampleMark(view.samples[0].name)}</span>
      )}
      {view.others && (
        <span className="live-dock-dim" data-testid="dock-ready-others">
          also {view.others.join(', ')}
        </span>
      )}
    </div>
  );
}

/** A shared collection's lines (AC-7): its link's history, labelled as such, and how many instances
 *  report when more than one does. */
function SharedLines({ seen, instances }: { seen: readonly string[]; instances: number }) {
  const history = seenWords({ shared: true, seen });
  const count = instanceWords(instances);
  return (
    <div className="live-dock-shared live-dock-dim" data-testid="dock-shared">
      <span>Shared collection{count ? ` · ${count}` : ''}</span>
      {history && <span data-testid="dock-shared-seen">{history}</span>}
    </div>
  );
}

/** The overlay's one block (obs-overlay-default AC-8): every graphic cue of the rundown with its own
 *  Take and Out, as a scene block draws them, never folded. */
function OverlayBlock({ cues, cueOnAir, takeRefusal, marks, now, onPress }: {
  cues: readonly ShowCue[];
  cueOnAir: (cue: ShowCue) => boolean;
  takeRefusal: (cue: ShowCue) => string | null;
  marks: ReturnType<DockPresses['get']>;
  now: number;
  onPress: (cueId: string, action: DockAction) => void;
}) {
  const airs = new Map(cues.map((c) => [c.id, cueOnAir(c)] as const));
  const on = cues.filter((c) => airs.get(c.id)).length;
  return (
    <section className="live-dock-section live-dock-scenes" data-testid="dock-overlay">
      <div className="live-dock-scene">
        <div className="live-dock-scene-head live-dock-overlay-head">
          <span className="live-dock-scene-name">Overlay</span>
          {on > 0 && <span className="live-dock-scene-on">{on} on</span>}
        </div>
        {cues.length === 0 && <div className="live-dock-dim live-dock-ready" data-testid="dock-overlay-empty">No graphics in the rundown</div>}
        {cues.map((cue) => {
          const onAir = airs.get(cue.id) ?? false;
          return <DockCue key={cue.id} cue={cue} onAir={onAir} takeRefusal={takeRefusal(cue)} row={dockRow(marks.get(cue.id), onAir, now)} onPress={onPress} />;
        })}
      </div>
    </section>
  );
}

const STATE_WORDS = { sending: 'Sending', refused: 'Refused', unconfirmed: 'Not confirmed' } as const;

/**
 * One cue's row (obs-scene-operations AC-2): Take and Out each in its own place, so a press is the
 * action under the pointer whatever the cue does meanwhile; the row's state beside the name. A
 * refusal's whole sentence is in the tooltip and, from the page, in the note line at the foot.
 */
export function DockCue({ cue, home, onAir, takeRefusal, row, onPress, selected = false, onSelect }: {
  cue: ShowCue;
  home?: string;
  onAir: boolean;
  takeRefusal: string | null;
  row: ReturnType<typeof dockRow>;
  onPress: (cueId: string, action: DockAction) => void;
  /** Operate: the cue on PREVIEW, and the press that puts this one there. */
  selected?: boolean;
  onSelect?: (cueId: string) => void;
}) {
  const state = row.state === 'idle' ? null : row.state;
  const name = (
    <>
      {cue.label}
      {home && (
        <span className="live-dock-dim" data-testid="dock-cue-home">
          {' '}
          ▤ {home}
        </span>
      )}
    </>
  );
  return (
    <div
      className={`live-dock-cue${onAir ? ' live-dock-cue--on' : ''}${selected ? ' live-dock-cue--selected' : ''}`}
      data-testid="dock-cue"
      data-cue={cue.id}
      data-on={onAir ? 'true' : 'false'}
      data-state={row.state}
      title={row.note ?? undefined}
    >
      {onSelect ? (
        <button type="button" className="live-dock-cue-name live-dock-cue-select" title={takeRefusal ?? cue.label} aria-pressed={selected} onClick={() => onSelect(cue.id)} data-testid="dock-cue-select">
          {name}
        </button>
      ) : (
        <span className="live-dock-cue-name" title={takeRefusal ?? (home ? `${cue.label}, from ${home}` : cue.label)}>
          {name}
        </span>
      )}
      <span className={`live-dock-cue-state${state ? ` live-dock-cue-state--${state}` : ''}`} data-testid="dock-cue-state">
        {state ? STATE_WORDS[state] : onAir ? 'On' : ''}
      </span>
      <button type="button" className="primary" onClick={() => onPress(cue.id, 'take')} disabled={row.action !== 'take' || !!takeRefusal} title={takeRefusal ?? undefined} data-takes={cue.id} data-testid="dock-take" data-sends-first>
        Take
      </button>
      <button type="button" onClick={() => onPress(cue.id, 'out')} disabled={row.action !== 'out'} data-testid="dock-out">
        Out
      </button>
    </div>
  );
}

/** The break deadline (K7): In 2 min, In 5 min and Set, each a whole time written to the path. */
function DeadlineSection({ paths, value, write, now, off }: { paths: readonly DeadlinePath[]; value: (path: string) => unknown; write: (path: string, value: string) => void; now: number; /** Nothing is taken yet (#4989). */ off: boolean }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  /** A refused Set: the time typed, and the value the path held then. The warning shows only while
   *  the path still holds that value, so any later write (here, a key, another page) ends it. */
  const [skipped, setSkipped] = useState<{ path: string; typed: string; was: string } | null>(null);
  const path = paths.find((p) => p.path === chosen)?.path ?? paths[0]?.path ?? null;
  const raw = path ? JSON.stringify(value(path) ?? null) : '';
  const held = path ? deadlineOf(value(path)) : null;
  if (!path) {
    return (
      <section className="live-dock-section hint" data-testid="dock-deadline-none">
        To set the break time here, bind the countdown&apos;s start time to a value you type, under Data, Advanced, on the production page.
      </section>
    );
  }
  const left = held === null ? null : Math.max(0, Math.ceil((held - now) / 1000));
  const warning = skipped && skipped.path === path && skipped.was === raw ? skipped.typed : null;
  /** Every write shows what it wrote: a skipped-time warning from an earlier Set goes. */
  const put = (at: string) => {
    write(path, at);
    setSkipped(null);
  };
  const set = () => {
    const at = deadlineAtLocal(typed, Date.now());
    // A time the clocks skip that day (summer time) has no instant: nothing is written, and it says so.
    if (at) put(at);
    else setSkipped({ path, typed, was: raw });
  };
  return (
    <section className="live-dock-section" data-testid="dock-deadline">
      <div className="live-dock-row">
        <span className="live-dock-label">Break</span>
        {paths.length > 1 ? (
          <select value={path} onChange={(e) => setChosen(e.target.value)} aria-label="Deadline path" data-testid="dock-deadline-path">
            {paths.map((p) => (
              <option key={p.path} value={p.path}>
                {p.graphics.join(', ')}
              </option>
            ))}
          </select>
        ) : (
          <span className="live-dock-dim" title={path}>{paths[0].graphics.join(', ')}</span>
        )}
      </div>
      <div className="live-dock-row live-dock-held" data-testid="dock-deadline-value" data-value={held === null ? undefined : String(value(path))}>
        {/* A time the clocks skip says so here, in the value's own row, so nothing below moves (K5). */}
        {warning ? (
          <span className="status-warn" data-testid="dock-deadline-skipped">The clocks skip {warning} that day.</span>
        ) : held === null ? 'No deadline set' : `Until ${hms(held)} · ${left === 0 ? 'reached' : `${clockText(left!)} left`}`}
      </div>
      <div className="live-dock-row">
        <button type="button" onClick={() => put(deadlineIn(Date.now(), 2))} disabled={off} data-testid="dock-deadline-2">
          In 2 min
        </button>
        <button type="button" onClick={() => put(deadlineIn(Date.now(), 5))} disabled={off} data-testid="dock-deadline-5">
          In 5 min
        </button>
        <input type="time" value={typed} onChange={(e) => {
            setTyped(e.target.value);
            setSkipped(null);
          }} aria-label="Deadline time" data-testid="dock-deadline-time" />
        <button type="button" onClick={set} disabled={off || !/^\d{1,2}:\d{2}$/.test(typed)} data-testid="dock-deadline-set">
          Set
        </button>
      </div>
    </section>
  );
}
