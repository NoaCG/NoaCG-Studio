// AUTHORING THE RUNDOWN of the playout dashboard (home/ProductionPage.tsx): its edits, the
// selection's range, the clipboard, the pictures upload and the cloud refresh (parent spec
// docs/work-specs/production-page-refactor/spec.md, phase 8). Nothing here airs: a removal takes
// what it removes off air first through the page's `offAir(graphic, part)` and `serverOut(cue)`, asking when
// viewers would see it go (control/removalRun.ts), and every write waits for the cue being typed
// through `flush`.
//
// Two parts, as home/useProductionPublish.ts has, because the page returns early while its
// production is missing and a hook cannot be called after that return. `useRundownAuthoring`
// holds the state and is called where that state always stood, so the page's hooks keep their
// order. `rundownActions` is called by the page after the return on every render, so each handler
// closes over that render's values exactly as the inline code did.

import { keptWrite } from '../../model/keptWrite';
import { useRef, useState } from 'react';
import { COMMAND } from '../../app/commandKey';
import {
  addShowCues,
  addEmptyFolder,
  addFolderFromSelection,
  loadShows,
  moveInRundown,
  newGraphicCueIntoRefusal,
  pasteInRundown,
  removeFolder,
  removePlayoutItemChecked,
  removeShowCuesChecked,
  removeShowGraphicChecked,
  takeCuesOutOfFolders,
  updateShowCueChecked,
  type Show,
  type ShowCue,
  type ShowFolder,
} from '../../model/shows';
import { folderMode, type Movable, type Place } from '../../model/showFolders';
import { rangeCueIds, rowTestId, type RundownView } from '../../model/rundownRows';
import { clipSize, copyClip, cutClip, type CueClip } from '../../model/cueClipboard';
import { boundQuizFields, quizFields, readSheetFile, sheetCueAuto } from '../../control/quizSheet';
import { sheetFields } from '../../control/cueSheet';
import { readGraphicSheet, withNote } from '../../control/sheetCues';
import { canAuthorAccount, commitDurableKey } from '../../model/durableStore';
import { productionStage } from '../../model/foreignPackage';
import { templateForSavedGraphic, type loadGraphics } from '../../model/library';
import { askedOf, removalLeaves, type Removal, type RemovalAir, type RemovalAsk } from '../../control/removalAir';
import { removalRun, type PartOf } from '../../control/removalRun';
import { workerTimeout } from '../../control/workerTicker';
import { addReadyGraphicToShow as addGraphicToShow } from '../../control/productionAdmission';
import { importImageFile } from '../../assets/imageImport';
import {
  addPictureToTemplate,
  createPictureTemplate,
  MAX_PICTURES,
  PICTURE_FIELD,
  PICTURE_GRAPHIC_NAME,
  pictureLabel,
} from '../../templates/picture';
import { newPictureLayer } from '../../model/staysOn';
import { pictureUploadRefusal, pictureUploadTarget } from '../../templates/pictureTarget';
import { flushTeamProduction, refreshTeams, getTeamState, teamNoteText } from '../../backend/teamProductions';
import { syncNow, getSyncState } from '../../backend/syncController';
import { revealCue, stepSelection, type PlayoutVerb } from '../playoutKeys';
import type { AuthUiState } from '../auth/useAuthState';
import type { useAuthUi } from '../auth/authUi';
import type { useRundownHistory } from './useRundownHistory';

/** The rundown's authoring state: the range, the clipboard, what authoring last said, and the
 *  refresh in flight. Page memory, never saved. `owner` is who the page is for in this render: a
 *  refresh whose answer arrives for another is dropped. */
export function useRundownAuthoring(owner: { id: string; userId: string | undefined }) {
  /** THE SHIFT-CLICK RANGE (owner, 2026-09-28), by cue id as it was when clicked: what New folder
   *  takes. No on-air verb reads it, so a stray shift-click changes nothing that airs. */
  const [rangeIds, setRangeIds] = useState<readonly string[]>([]);
  /** The far end of the range Shift with Up or Down walks, by row id; the cursor is the other end. */
  const [rangeEnd, setRangeEnd] = useState<string | null>(null);
  /** THE RUNDOWN'S CLIPBOARD (docs/CLIP_PLAYBACK_PLAN.md §20.2): what Ctrl+C or Ctrl+X last took, in
   *  this page's memory only (model/cueClipboard.ts). */
  const [clip, setClip] = useState<CueClip | null>(null);
  const pendingClip = useRef<Promise<CueClip | null> | null>(null);
  /** What the rundown's authoring last said: a refused drop, or a folder write that did not land. */
  const [rundownNote, setRundownNote] = useState<string | null>(null);
  const rundownFeedback = useRef<HTMLDivElement>(null);
  const [refreshingRundown, setRefreshingRundown] = useState(false);
  const refreshingId = useRef<string | null>(null);
  /** The delete that would take something off air, until it is answered (control/removalAir.ts). */
  const [removalAsk, setRemovalAsk] = useState<RemovalAsk | null>(null);
  const pageOwner = useRef(owner);
  pageOwner.current = owner;
  return {
    rangeIds, setRangeIds, rangeEnd, setRangeEnd, clip, setClip, pendingClip,
    rundownNote, setRundownNote, rundownFeedback, refreshingRundown, setRefreshingRundown, refreshingId, pageOwner,
    removalAsk, setRemovalAsk,
  };
}

export type RundownAuthoringState = ReturnType<typeof useRundownAuthoring>;

/** What the handlers read of the page's render: its values as they stand, and the page's own verbs. */
export interface RundownActionsIo {
  id: string;
  show: Show;
  setShows: (shows: Show[]) => void;
  /** The same for this operator's own edit; what the cloud brought is not one. */
  setOwnShows: (shows: Show[]) => void;
  setNote: (note: string | null) => void;
  /** Whether something typed in the cue editor is not saved yet. */
  typingOwed: () => boolean;
  /** The cue editor's draft: a removal drops it. */
  setDraft: (draft: null) => void;
  library: ReturnType<typeof loadGraphics>;
  graphicByPoolId: ReadonlyMap<string, Show['graphics'][number]>;
  /** What is on air as the page's live state has it now, not as this render drew it. */
  removalAir: () => RemovalAir;
  rundown: RundownView;
  range: ReadonlySet<string>;
  cursorRow: string | null;
  selectedCue: ShowCue | null;
  selectedFolder: ShowFolder | null;
  heldMembers: readonly ShowCue[];
  inRundownOrder: (ids: Iterable<string>) => string[];
  selectCue: (cueId: string) => void;
  history: ReturnType<typeof useRundownHistory>;
  /** Land the cue being typed; false when it did not. */
  flush: () => Promise<boolean>;
  /** The production this page is on now, for an answer that arrives after a switch. */
  draftOwner: { readonly current: string };
  backendConfigured: boolean;
  user: AuthUiState['user'];
  openSignIn: ReturnType<typeof useAuthUi.getState>['openSignIn'];
  /** Take a graphic off air. True when the Out went through. `part`: for some of its cues only
   *  (control/removalRun.ts `RemovalIo.out`). */
  offAir: (graphic: string, part?: PartOf) => Promise<boolean>;
  /** A server cue's own Out (the page's `playoutVerb(cue, 'out', 'Out')`), the same. */
  serverOut: (cue: ShowCue) => Promise<boolean>;
  /** Told the ids of the cues a Duplicate or a paste of copies just made (issue #3421). */
  onCopies: (ids: readonly string[]) => void;
  /** Open or close a folder in this browser only (home/useFolderCollapse.ts). */
  toggleCollapse: (folderId: string) => void;
}

/** The rundown's authoring handlers, over one render of the page. */
export function rundownActions(state: RundownAuthoringState, io: RundownActionsIo) {
  const { clip, setClip, pendingClip, rangeEnd, setRangeIds, setRangeEnd, setRundownNote, setRefreshingRundown, refreshingId, pageOwner, removalAsk, setRemovalAsk } = state;
  const {
    id, show, setShows, setOwnShows, typingOwed, setNote, setDraft, library, graphicByPoolId, removalAir, rundown, range, cursorRow,
    selectedCue, selectedFolder, heldMembers, inRundownOrder, selectCue, history, flush: flushDraft, draftOwner,
    backendConfigured, user, openSignIn, offAir: takeOffAir, serverOut, toggleCollapse,
  } = io;

  /** Whether the page is still for this production and account: an answer that arrives after a
   *  switch is dropped. */
  const stillFor = (o: { id: string; userId: string | undefined }) => pageOwner.current.id === o.id && pageOwner.current.userId === o.userId;

  const refreshRundown = async () => {
    if (refreshingId.current) return;
    if (!backendConfigured) { setRundownNote('This is a local workspace. There is no cloud rundown to refresh.'); return; }
    if (!user || !canAuthorAccount()) { openSignIn('Sign in to refresh your rundown. Pending work is preserved.', 'resume'); return; }
    const owner = { id, userId: user.id };
    refreshingId.current = id;
    setRefreshingRundown(true);
    setRundownNote('Refreshing rundown…');
    try {
      window.dispatchEvent(new CustomEvent('noacg-account-authoring-flush'));
      await history.settle();
      const storageError = await commitDurableKey(show.teamId ? 'spx-gfx-team-outbox' : 'spx-gfx-shows');
      if (storageError) throw new Error(storageError);
      if (show.teamId) {
        const saveError = await flushTeamProduction(id);
        if (saveError) throw new Error(saveError);
        await refreshTeams();
        const fresh = getTeamState();
        if (fresh.loadError || fresh.saving[id]) throw new Error(fresh.loadError ?? teamNoteText(fresh.notes[id]) ?? 'Saving is not yet confirmed.');
        if (!fresh.heads[id]) throw new Error('This production is no longer available to your account.');
      } else {
        // Applying a cloud pull announces a durable change and schedules a confirmation
        // pass. Await that pass too; receiving new cues must not itself look like failure.
        for (let pass = 0; pass < 3; pass++) {
          await syncNow();
          if (getSyncState().phase !== 'pending') break;
        }
        const fresh = getSyncState();
        if (fresh.phase !== 'synced') throw new Error(fresh.detail ?? 'The current cloud revision could not be confirmed.');
      }
      if (!stillFor(owner)) return;
      setShows(loadShows());
      setRundownNote('Rundown refreshed from cloud.');
    } catch (error) {
      if (stillFor(owner)) setRundownNote(`Refresh failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally { refreshingId.current = null; setRefreshingRundown(false); }
  };

  /**
   * Upload pictures into the production (the PICTURE graphic — src/templates/picture.ts).
   *
   * ONE picture graphic per production, holding every uploaded still, with one CUE per picture.
   * That is the cue model as designed: many cues over one pool graphic means taking picture 3
   * replaces picture 1 on the same layer instead of stacking a second still over it.
   *
   * It is deliberately NOT a library graphic. The production page may not write into a document
   * it only references (the rule the cue editor's image picker states), so the picture graphic
   * belongs to the pool instead — which also means `templateForSavedGraphic` resolves the POOL
   * copy, the one this handler updates. A picture graphic pooled FROM the library is left alone,
   * and a new one is named so no lookup by name can capture it (templates/pictureTarget.ts).
   */
  const uploadPictures = async (files: File[], into?: string) => {
    if (files.length === 0) return;
    // The production's OWN picture graphic, never one pooled from the library (pictureTarget.ts).
    const { existing, name } = pictureUploadTarget(show.graphics, library.map((d) => d.name), PICTURE_GRAPHIC_NAME);
    // The stage the pictures are drawn on, derived the way the output payload derives it, so an
    // upload into a 4K production keeps 4K pixels instead of being capped at 1080.
    const stage = productionStage(show.graphics.map((g) => templateForSavedGraphic(g, library)));
    let template = existing ? existing.template : { ...createPictureTemplate('', stage), name };
    const room = MAX_PICTURES - template.assets.length;
    if (room <= 0) {
      setNote(`This production already holds ${MAX_PICTURES} pictures. Remove one before adding another.`);
      return;
    }
    const chosen = files.slice(0, room);
    const added: { path: string; label: string }[] = [];
    for (const file of chosen) {
      // Downscaled here, in the browser, before the bytes ever leave the tab: every picture is
      // base64'd into the published output row, so an untouched phone photo would cost megabytes
      // on every renderer AND operator page load.
      const { data } = await importImageFile(file, Math.max(stage.width, stage.height));
      const result = addPictureToTemplate(template, { fileName: file.name, data });
      template = result.template;
      added.push({ path: result.path, label: pictureLabel(file.name, added.length) });
    }
    // Replacing by NAME keeps the pool id, the layer and every cue already prepared against it.
    // Each step waits for its durable write, so no cue is written over a picture graphic that did
    // not land and the ✓ below is never said over a refused save
    // (components/surface-reports-save-only-once-storage).
    // With a folder held the pictures' cues go in it (#3398). Refused there as a drop of them would
    // be, it is asked before the first write, so a refused upload leaves the production as it was.
    const refused = into === undefined ? null : newGraphicCueIntoRefusal(show.id, into, added[0]?.label ?? template.name);
    if (refused) {
      setNote(refused);
      return;
    }
    setNote(null);
    const held = () => loadShows().find((s) => s.id === show.id)?.graphics.find((g) => g.name === template.name)?.template.assets.length ?? 0;
    const had = held();
    // One write, so one Undo takes the pictures back whole.
    const saved = await writeNow(() => {
      // Read when the write runs, since a picture takes a while to come in. Photos go under a picture
      // that stays on, and never into its graphic, also when it was ticked meanwhile.
      const shows = loadShows();
      const now = shows.find((s) => s.id === show.id) ?? show;
      const changed = pictureUploadRefusal(now.graphics, { existing, name: template.name });
      if (changed) return { shows, error: changed };
      const layer = now.graphics.some((g) => g.name === template.name) ? undefined : newPictureLayer(now);
      if (layer === null) return { shows, error: 'No layer is free below the picture that stays on. Give it a higher layer first, under Advanced.' };
      let next: { shows: Show[]; error: string | null } = addGraphicToShow(show.id, template, { into, layer });
      const pooled = next.shows.find((s) => s.id === show.id);
      const poolId = pooled?.graphics.find((g) => g.name === template.name)?.id;
      if (next.error || !poolId) return next;
      if (!existing && added.length > 0) {
        // A NEW graphic arrives with one cue seeded from its field defaults, and the first picture IS that default.
        // It is labelled after the GRAPHIC ("Pictures"), which is the right default for a lower third and the wrong
        // one here: an operator scanning the rundown is looking for the picture's own name.
        const seeded = pooled?.cues?.find((c) => c.sourceId === poolId);
        if (seeded) next = updateShowCueChecked(show.id, seeded.id, { label: added[0].label });
      }
      // So only the pictures after it need cues of their own.
      const needCues = existing ? added : added.slice(1);
      if (!next.error && needCues.length > 0) {
        next = addShowCues(show.id, poolId, needCues.map((picture) => ({
          label: picture.label,
          values: { [PICTURE_FIELD]: picture.path },
        })), into);
      }
      return next;
    }, 'Add pictures', () => (held() > had ? 'The pictures were added, but not all of their cues were saved' : 'The pictures were not added'));
    if (!saved) return;
    const skipped = files.length - chosen.length;
    setNote(
      `✓ ${chosen.length} picture${chosen.length === 1 ? '' : 's'} added` +
        (skipped > 0 ? `, ${skipped} skipped (${MAX_PICTURES} per production)` : '') +
        // Assets are pinned at publish, so a picture does not reach a running renderer until
        // the production is published again — said here rather than discovered on air. An
        // unpublished production has nothing to re-publish, so it is not told to.
        (show.outputSlug ? '. Publish again to put them on the output.' : '.'),
    );
  };

  /** The write a removal ends in. A graphic whose LAST cue goes leaves with it (shows.ts
   *  removeShowCuesChecked): the rundown is the only list of what a production holds, so nothing may
   *  survive out of sight of it. */
  const writeRemoval = async ({ cueIds, sourceId }: Removal, may: () => boolean): Promise<void> => {
    const write = (go: () => { shows: Show[]; error: string | null }) => () => (may() ? go() : { shows: loadShows(), error: null });
    setDraft(null);
    if (sourceId === undefined) {
      if (cueIds.length > 1) setRangeIds([]);
      await writeRundown(write(() => removeShowCuesChecked(show.id, cueIds)), cueIds.length > 1 ? 'Delete cues' : 'Delete cue');
    } else if (graphicByPoolId.has(sourceId)) await writeRundown(write(() => removeShowGraphicChecked(show.id, sourceId)), 'Delete source');
    else await writeRundown(write(() => removePlayoutItemChecked(show.id, sourceId)), 'Delete source');
  };
  /** The page's live state over the rundown as saved, which a write before this one may have moved. */
  const airNow = (): RemovalAir => {
    const air = removalAir();
    return { ...air, cues: loadShows().find((s) => s.id === show.id)?.cues ?? air.cues };
  };
  /** Every delete of the rundown, and what it asks first (control/removalRun.ts). */
  const { remove, confirm } = removalRun({
    showId: show.id,
    air: airNow,
    out: (l, part) => (l.graphic !== undefined ? takeOffAir(l.graphic, part) : l.cue ? serverOut(l.cue) : Promise.resolve(true)),
    wait: (ms) => new Promise((resolve) => { workerTimeout(ms, resolve); }),
    ask: setRemovalAsk,
    askLater: (next) => setRemovalAsk((now) => now ?? next),
    write: writeRemoval,
  });
  /** The question's yes. */
  const confirmRemoval = async () => {
    if (!removalAsk) return;
    if (!canAuthorAccount()) { setNote('Account editing is paused. Sign in again; playout remains available.'); return; }
    await confirm(removalAsk);
  };
  const removeCue = (cue: ShowCue) => remove({ cueIds: [cue.id] });
  const removeCues = (ids: readonly string[]) => remove({ cueIds: ids });
  /** Remove a graphic and every cue prepared against it: the one gesture for getting a graphic out of
   *  the production without deleting its rows one by one. */
  const removeGraphic = (poolId: string) => remove({ cueIds: [], sourceId: poolId });
  /** Whether a delete would ask, so the row's menu does not ask the same first. */
  const removalAsks = (what: Removal) => askedOf(removalLeaves(what, airNow())).length > 0;

  // ── THE RUNDOWN'S FOLDERS, as authored (plan §7). Making, moving and removing one tells the operator
  // only once the durable write has landed (components/surface-reports-save-only-once-storage). ──
  /** One authoring write of the rundown, said only once it lands. True when it did. */
  const writeRundown = async (write: () => { shows: Show[]; error: string | null; refused?: string | null }, label: string, failed = 'The edit was not saved'): Promise<boolean> => {
    const at = Date.now();
    if (!(await flushDraft())) return false;
    return history.write(write, label, failed, at);
  };

  /**
   * An edit that is made at the press, whatever else is out: a step of Undo when the history can take it now. While a
   * team save or an earlier edit is on its way, or the history dropped it, it is written beside the history instead,
   * which then ends. Waiting could lose it: the operator may leave, or a teammate's change may come first.
   * True once this browser holds it. `undoable: false`: it also changes what Undo does not bring back.
   */
  const writeNow = async (mutation: () => { shows: Show[]; error: string | null }, label: string, failed: string | (() => string), undoable = true): Promise<boolean> => {
    let flushed = true;
    if (undoable && (!show.teamId || (history.idle() && !typingOwed()))) {
      const at = Date.now();
      let ran = false;
      const once = () => {
        ran = true;
        const { shows, error } = mutation();
        return { shows, error, refused: error };
      };
      flushed = await flushDraft();
      if (flushed) {
        const saved = await new Promise<boolean>((done) => { void history.write(once, label, failed, at, () => done(true)).then(done); });
        if (ran) return saved;
      }
    }
    const { shows, error, kept } = keptWrite(mutation);
    setOwnShows(shows);
    const failure = error ?? await kept;
    // What was typed and not saved has its own note, which stays.
    if (draftOwner.current === show.id && (failure || flushed)) setRundownNote(failure && !error ? `${typeof failed === 'string' ? failed : failed()}: ${failure}` : failure);
    return !failure;
  };

  // ── EDITING THE RUNDOWN (docs/CLIP_PLAYBACK_PLAN.md §20.2): the selection's menu actions, and copy,
  // cut and paste. Nothing here airs, and none of it moves the cursor or PREVIEW. ──
  /** The production as saved once the edit being typed has landed: what a copy is made of. */
  const freshShow = async () => {
    await flushDraft(); await history.settle();
    return loadShows().find((s) => s.id === show.id) ?? show;
  };
  /** The production as saved, or null when what is being typed could not be. */
  const savedShow = async (): Promise<Show | null> => {
    if (!(await flushDraft())) return null;
    return freshShow();
  };
  /** The cues an edit takes: the selection, else the held folder's cues, else the cursor's cue. */
  const editIds = (): string[] =>
    range.size ? inRundownOrder(range) : selectedFolder ? heldMembers.map((c) => c.id) : selectedCue ? [selectedCue.id] : [];
  /** Where a paste lands: after the cursor's cue, joining its folder; last in a held folder; at the end. */
  const pastePlace = (): Place => (selectedFolder ? { into: selectedFolder.id } : selectedCue ? { after: selectedCue.id } : { end: true });
  /** Paste a clip at a place, one write; what landed becomes the selection. */
  const pasteAt = async (what: CueClip, place: Place, failed: string, selectSingle = false, copies = false): Promise<boolean> => {
    let landed: string[] = [];
    const ok = await writeRundown(() => {
      const r = pasteInRundown(show.id, what, place);
      landed = r.cueIds;
      return r;
    }, failed);
    if (!ok) return false;
    if (what.kind === 'cut') setClip(null);
    if (copies && what.kind === 'copy' && landed.length) io.onCopies(landed);
    if (selectSingle && landed.length === 1) selectCue(landed[0]);
    else setRangeIds(landed);
    setRangeEnd(null);
    return true;
  };
  /** CUES FROM A SPREADSHEET (issue #764): one cue per row of the file, after this cue, in file
   *  order, as ONE paste, so one undo takes them all back. A quiz board reads questions
   *  (control/quizSheet.ts), any other graphic fills its fields by column name (control/cueSheet.ts).
   *  The file is read and checked whole first: a wrong row refuses it and nothing is written. */
  const importSheet = async (cue: ShowCue, file: File) => {
    const entry = graphicByPoolId.get(cue.sourceId);
    if (!entry) return;
    const quiz = quizFields(entry.template);
    const bound = show.bindings?.[entry.name];
    if (quiz && boundQuizFields(quiz, bound).length) {
      setRundownNote(`${entry.name} takes its question from production data, so imported questions would not air. Unbind its fields first.`);
      return;
    }
    const owner = pageOwner.current;
    const read = await readSheetFile(file);
    // The page moved to another production while the file was read: this one is not on screen.
    if (!stillFor(owner)) return;
    if (!read.ok) { setRundownNote(read.error); return; }
    const sheet = withNote(readGraphicSheet(read.rows, entry.template, read.noValue), read.note);
    if (!sheet.ok) { setRundownNote(sheet.error); return; }
    const { cues: rows, ignored } = sheet;
    // A quiz's pick and audience result start empty and are often data: only what the file fills counts.
    const filled = new Set(rows.flatMap((r) => Object.keys(r.values)).filter((key) => !quiz?.clear.includes(key)));
    const taken = sheetFields(entry.template).filter((d) => filled.has(d.key) && bound?.[d.key]).map((d) => d.label);
    if (taken.length) {
      setRundownNote(`${entry.name} takes ${taken.join(', ')} from production data, so the file's would not air. Unbind first.`);
      return;
    }
    // Each row is a copy of the cue as saved, as Duplicate makes one: its place and size, accent and
    // any other field stay; only what the file gives changes. They join its folder, never a new one,
    // except an All together folder, which takes one cue of a graphic: there they go after it.
    const saved = await freshShow();
    const copied = copyClip(saved, [cue.id]);
    const base = copied?.kind === 'copy' ? copied.cues[0] : undefined;
    if (!base || !stillFor(owner)) return;
    const { folderKey: _loose, ...template } = base;
    const clip: CueClip = {
      kind: 'copy',
      showId: show.id,
      folders: [],
      cues: rows.map((r) => ({ ...template, label: r.label, values: { ...template.values, ...r.values }, auto: sheetCueAuto(template.auto, r) })),
    };
    const home = saved.folders?.find((f) => f.id === saved.cues?.find((c) => c.id === cue.id)?.folderId);
    const place: Place = home && folderMode(home) === 'together' ? { afterFolder: home.id } : { after: cue.id };
    if (!(await pasteAt(clip, place, quiz ? 'Import questions' : 'Import cues'))) return;
    const n = rows.length;
    setRundownNote(`✓ ${n} ${quiz ? 'question' : 'cue'}${n === 1 ? '' : 's'} added.${ignored.length ? ` Ignored column${ignored.length === 1 ? '' : 's'}: ${ignored.join(', ')}.` : ''}${sheet.note ? ` ${sheet.note}` : ''}`);
  };
  const duplicateCues = async (ids: readonly string[]) => {
    const copies = copyClip(await freshShow(), ids, (label) => `${label} copy`);
    const last = inRundownOrder(ids).pop();
    if (copies && last) await pasteAt(copies, { after: last }, 'Duplicate cues', ids.length === 1, true);
  };
  const takeOutOfFolders = async (ids: readonly string[]) => {
    await writeRundown(() => takeCuesOutOfFolders(show.id, ids), 'Move cues', 'The move was not saved');
  };
  /** The cues Ctrl+X marked, still in the rundown. */
  const cutIds = new Set(clip?.kind === 'cut' ? clip.ids : []);
  const newFolder = async (cueIds: readonly string[]) => {
    if (!cueIds.length) return;
    setRangeIds([]);
    await writeRundown(() => addFolderFromSelection(show.id, cueIds), 'Create folder', 'The folder was not saved');
  };
  /** A folder with no cue yet (#3382): the rundown can be laid out before its graphics exist. */
  const newEmptyFolder = () => writeRundown(() => addEmptyFolder(show.id), 'Create folder', 'The folder was not saved');
  const removeFolderOf = (folderId: string) => writeRundown(() => removeFolder(show.id, folderId), 'Remove folder', 'The folder was not removed');
  const moveRundown = (what: Movable, place: Place) => writeRundown(() => moveInRundown(show.id, what, place), 'Move cues', 'The move was not saved');
  /** Collapse or open a folder, on this screen only (show-control-surfaces AC-5): it writes nothing to
   *  the production, so it needs no account and a paused one may still do it. */
  const toggleFolder = (folderId: string) => {
    if (rundown.folders.has(folderId)) toggleCollapse(folderId);
  };

  /** The rundown-editing keys of the verb dispatcher (docs/CLIP_PLAYBACK_PLAN.md §20.2), which air
   *  nothing: true when `key` was one of them, whatever it then did. */
  const editVerb = (key: PlayoutVerb): boolean => {
    if (!canAuthorAccount() && ['copy', 'cut', 'paste', 'folder-new'].includes(key)) {
      setNote('Account editing is paused. Sign in again; playout remains available.');
      return true;
    }
    if (key === 'copy' || key === 'cut') {
      const ids = editIds();
      const copied = (async () => {
        const taken = key === 'copy' ? copyClip(await freshShow(), ids) : ids.length ? cutClip(show.id, ids) : null;
        if (!taken || draftOwner.current !== show.id) return null;
        setClip(taken);
        const n = clipSize(taken), what = `${n} cue${n === 1 ? '' : 's'}`;
        setNote(key === 'copy' ? `✓ ${what} copied. ${COMMAND}V pastes after the selected row.` : `✓ ${what} ready to move. Still in place until you paste. Select a row, then ${COMMAND}V to move after it, or select a folder to move into it. Esc cancels the move.`);
        return taken;
      })();
      pendingClip.current = copied;
      void copied.finally(() => { if (pendingClip.current === copied) pendingClip.current = null; });
      return true;
    }
    if (key === 'paste') {
      const copying = pendingClip.current, place = pastePlace();
      void (async () => {
        const taken = copying ? await copying : clip;
        if (taken && draftOwner.current === show.id) await pasteAt(taken, place, 'Paste cues', false, true);
      })();
      return true;
    }
    if (key === 'select-clear') {
      if (removalAsk) {
        setRemovalAsk(null);
        return true;
      }
      if (clip?.kind === 'cut') {
        setClip(null);
        setNote('✓ Move cancelled. The cues stayed in place.');
      }
      setRangeIds([]);
      setRangeEnd(null);
      return true;
    }
    if (key === 'extend-prev' || key === 'extend-next') {
      const from = range.size && rangeEnd && rundown.rows.some((r) => r.id === rangeEnd) ? rangeEnd : cursorRow;
      const next = stepSelection(rundown.rows, from, key === 'extend-next' ? 1 : -1);
      if (!next) return true;
      setRangeIds(rangeCueIds(rundown, cursorRow, next.id));
      setRangeEnd(next.id);
      revealCue(rowTestId(next));
      return true;
    }
    // A rundown's folders. New folder takes the range, or the cue the cursor is on.
    if (key === 'folder-new') {
      void newFolder(range.size ? [...range] : selectedCue && !selectedCue.folderId ? [selectedCue.id] : []);
      return true;
    }
    if (key === 'folder-toggle') {
      const row = cursorRow ? rundown.rows.find((r) => r.id === cursorRow) : undefined;
      const folderId = row?.kind === 'folder' ? row.folder.id : row?.kind === 'cue' ? row.folderId : undefined;
      if (folderId) toggleFolder(folderId);
      return true;
    }
    return false;
  };

  return {
    refreshRundown, uploadPictures, removeCue, removeGraphic, removalAsks, confirmRemoval, writeRundown, writeNow, savedShow, editIds,
    duplicateCues, importSheet, takeOutOfFolders, removeCues, cutIds, newFolder, newEmptyFolder, removeFolderOf, moveRundown, toggleFolder, editVerb,
  };
}
