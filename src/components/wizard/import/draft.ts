// The IMPORT-GRAPHIC road's part of the draft (docs/ARCHITECTURE.md §5): the
// erase, placed-field and SVG mapping state the raster and SVG import steps hold, the
// behaviour bindings and their gap checks, and the build passes that turn all of it into
// real placed fields and DesignSvg options. The SvgImportDraft record that carries this state
// is ./core.ts, which is the one caller of the build passes.

import type { AssetFile, SpxTemplate } from '../../../model/types';
import { addPlacedLine } from '../../../blocks/designLayout';
import { applyPlacedFieldSpecs } from '../../../blocks/designFields';
import type {
  DesignSvgClock,
  DesignSvgCredits,
  DesignArt,
  DesignSvg,
  DesignSvgAlign,
  DesignSvgBehaviour,
  DesignSvgExtra,
  DesignSvgGrowth,
  DesignSvgRecipeBehaviour,
  DesignSvgHidden,
} from '../../../model/wizard';
import { FONTS, fontNameKey, type CustomFont } from '../../../model/fonts';
import type { DraftPatch, WizardDraft } from '../draft/core';
import { inlineAssetRefs } from '../../../assets/assetUtils';
import type { EraseRect, RegionInk } from '../../../assets/eraseRegion';
import type { SvgArea } from '../../../assets/svgAreas';
import { dottedTime, looksNumeric, SVG_CANDIDATE_ATTR, type SvgImportResult } from '../../../assets/svgImport';
import { bestProposal, extraPrefixOf, proposeExtras, type ProposedBinding } from '../../../templates/behaviours/naming';
import { recipeById } from '../../../templates/behaviours/registry';
import { CLOCK_MODES, CLOCK_NAME, CLOCK_TIME } from '../../../templates/behaviours/clock';
import { quizHasNoLock } from '../../../templates/behaviours/quiz';
import { formatClockTarget, parseClockTarget, resolveClockTarget, type ClockTargetResolution } from '../../../control/clockTarget';
import { BEHAVIOUR_WORDS, rowKeys } from '../../../templates/behaviours/recipe';
import { svgSourceRevision, type SvgProposal, type SvgProposalComponent, type SvgProposalError, type SvgUnresolvedIntent } from '../../../ai/svgInterpretation/contract';
import { validateSvgProposal } from '../../../ai/svgInterpretation/validate';
import {
  SVG_DRAFT_CAPABILITIES,
  applySvgProposal,
  SVG_RECIPE_ROLES,
  type SvgRowAnswer,
} from '../../../ai/svgInterpretation/apply';
import { boxPicksOf, pickersOf, recipeIdOf, withBoxPicks, type FillLayer, type FillPicker } from './fieldAutoMap';
import { canonical } from '../../../model/publishedRecord';
import { parseAnimData, spliceAnimData } from '../../../blocks/animData';
import { allOperatorEvents } from '../../../blocks/animMachine';
import { eventButtons } from '../../../control/controlModel';
import { carrySvgIdentity } from '../../../blocks/svgIdentity';
import { duplicateGraphic, graphicById, graphicNameIndex, librarySaveEffect, updateGraphic, type LibraryNameEntry, type LibrarySaveEffect } from '../../../model/library';
import { freeName } from '../../../model/poolIdentity';
import type { LibraryIo, MadeGraphic, WalkMemory } from '../shell/walkState';
import { PREFIX } from '../../../templates/importedDesign/shared';
import { keepPlace } from './keepPlace';
import { fillFromReading, type TypeReading } from './typeReading';
import { artOf, carryKeys, carryTitles, matchReimport, parseHtml, renameFields, runsOldCountdown, sourceKey, type ReimportItem } from '../../../templates/importedDesign/reimport';
import { withLayoutLines, withSmallestText } from '../../../templates/importedDesign/svg';
import { readLayoutLines } from '../../../templates/importedDesign/svgLayout';

/**
 * THE IMPORT-GRAPHIC ROAD'S SLICE OF THE WIZARD DRAFT.
 *
 * Every field below is a shape THIS file declares, so it is declared here too: `SvgImportDraft`
 * (../draft/core.ts) extends this rather than restating it, and the capability's own passes
 * take `SvgImportDraft` rather than the whole record. That is what lets them say, in their
 * signature, exactly how much of the draft they read - and it is the slice a later split of
 * `WizardDraft` into one record per capability would nest.
 *
 * It stays a SUPERSET of what any one pass reads: the raster half (designArt, designOriginal,
 * designErases, designKeepBakedText, designFields) is the Prepare and Text steps' state and
 * belongs to the same road, so splitting it finer would draw a line no step stands on.
 */
export interface SvgImportDraft {
  /** The artwork the graphic IS, in the Import Graphic flow (measured at import). */
  designArt: DesignArt | null;
  /** The untouched upload, kept so an erase re-runs from clean pixels (never compounds). */
  designOriginal: AssetFile | null;
  /** The applied baked-text erases (Prepare step), in the order they were marked; [] = none.
   *  A design usually has more than one piece of baked text — a name AND a title, a scoreline
   *  AND a clock — so each marked region is its own erase, and each seeds its own field(s). */
  designErases: DesignEraseState[];
  /** The user's declared answer that the artwork's baked text is INTENTIONAL (a wordmark, a
   *  deliberate slogan) — or that there is none. It lives on the draft rather than in the
   *  Prepare step's state so the answer survives leaving the step: Prepare stops re-proposing
   *  and the Text step's still-baked note stands down. Cleared by a fresh drop and by
   *  answering "yes, mark it". */
  designKeepBakedText: boolean;
  /** The Text step's placed fields (Import Graphic). Ordered; each becomes a real placed
   *  field at build, AFTER the erase-seeded ones. */
  designFields: DesignFieldSpec[];
  /** The imported SVG (the SVG road, docs/SVG_IMPORT_PLAN.md): sanitized + inventoried at
   *  drop, width/height already fitted to the frame. null outside svg mode. */
  designSvg: SvgImportResult | null;
  /** The mapping step's working state, one row per detected text layer: which become
   *  operator fields, and their edited labels/samples. Initialized from the inventory
   *  (all ON — or only the `f:`-prefixed ones when any layer opted in by name). */
  svgFields: SvgFieldDraft[];
  /** The mapping step's picture rows, one per `<image>` layer: OFF by default (most
   *  pictures inside a design are the artwork, not a slot), ON = a filelist field whose
   *  value swaps the node's href. */
  svgImages: SvgImageDraft[];
  /** The mapping step's outlined-text rows, one per glyph-shaped group: OFF by default,
   *  ON = the group is hidden and a placed HTML field stands in for it (plan §1.A). */
  svgOutlines: SvgOutlineDraft[];
  /** The BEHAVIOUR bound to the artwork, or null for the ordinary in/out graphic the importer
   *  has always produced. Proposed from the layer names at drop, and freely re-picked. */
  svgBehaviour: SvgBehaviourDraft | null;
  /** What the drawing itself read as (typeReading.ts), set once per artwork: a sure reading is in
   *  `svgBehaviour`, and `offers` holds the rest until the author answers the type. Absent until
   *  the artwork is measured; every drop resets it. */
  svgTypeRead?: { offers: TypeReading[] };
  /** The SWITCHES and CHOICES on the artwork's hidden layers (docs/SVG_BEHAVIOUR_PLAN.md §7c),
   *  one entry per layer the reader gave a use. Proposed from `show:` / `choice:` names at
   *  drop; every hidden layer no recipe claimed is offered the same two answers in the step. */
  svgExtras: SvgExtraDraft[];
  /** THE CLOCK the author chose in the behaviour section (templates/behaviours/clock.ts): which
   *  ticked text row shows the time and how it counts. Beside any behaviour but the old
   *  countdown. Absent or null is no clock, and so is one chosen on other artwork. */
  svgClock?: SvgClockDraft | null;
  /** Does the graphic HUG its text — one rectangle widening so a longer value fits at full
   *  size (plan §3)? Off is the graphic that declares a STAGE, which is every board and
   *  every scorebug; on is the lower third whose banner is as wide as the name on it. */
  svgStretch: SvgStretchDraft;
  /** The smallest text not warned about, in px of a 1080 picture (`DesignSvg.smallest`). Absent =
   *  the runtime's own 24. */
  svgSmallest?: number;
  /** TEXT BOXES THE AUTHOR DREW on the preview with "Set text box", in fractions of the artwork
   *  (assets/svgAreas.ts). Only the ones a row or a growth rule still names reach the graphic. */
  svgAreas?: SvgArea[];
  /** Per referenced font family: how it resolves. Bundled faces auto-match by name at drop;
   *  the mapping step offers the Google fetch or an upload for the rest. An entry with
   *  neither source is UNRESOLVED — created anyway, with a warning. */
  svgFonts: SvgFontDraft[];
  /** What the last accepted SVG proposal left as ITS answers (docs/work-specs/jev-svg-import,
   *  row 5, rule A3): the reference a later proposal compares the draft against, so it may
   *  replace an earlier proposal's answer and never the author's. Draft-only - the build never
   *  reads it. Absent until a proposal is applied; every drop resets it. */
  svgApplied?: SvgAppliedReference;
}

/** The reference `svgDraftWithProposal` keeps (rules A3 and A8). */
export interface SvgAppliedReference {
  /** The artwork revision it belongs to; any other revision reads as no reference. */
  revision: string;
  /** Per row, the value that is the proposal's rather than a correction. */
  rows: Record<string, SvgRowAnswer>;
  /** The behaviour the proposal left, or the reference's own when the author's was kept. */
  behaviour: SvgBehaviourDraft | null;
  /** The behaviour's intent keys nobody has decided yet: the question the step still owes. */
  unresolved: SvgUnresolvedIntent[];
}

/** ONE applied baked-text erase: the marked rectangle (in the artwork's SOURCE pixels) and
 *  the sampling verdict it ran with. Its measured ink seeds a real text field per LINE it
 *  held, at create. */
export interface DesignEraseState {
  rect: EraseRect;
  /** Whether every filled area had a clean background model — flat, or a smooth gradient
   *  (assets/eraseRegion FLAT_BG_TOLERANCE). */
  uniform: boolean;
  maxDeviation: number;
  /** True when any area was rebuilt with a fitted gradient rather than one colour. */
  gradient?: boolean;
  /** The applied fill colour — the seeded field contrasts against exactly this. */
  fill: { r: number; g: number; b: number; a: number };
  /** Where the erased text ACTUALLY sat, measured from the pixels (SOURCE px). The seeded
   *  field is built from this rather than from the loose rectangle the user drew. Absent on
   *  a region that held only background — and on drafts made before it was measured. */
  ink?: RegionInk;
  /** Per-text-area verdicts when the region held several (assets/eraseRegion): how many of
   *  them had a clean background model. Carried so a PARTIAL success stays reported per area
   *  after the fill is applied, not flattened into one "average fill". */
  segments?: { clean: number; total: number };
}

/**
 * ONE editable text field placed on the imported artwork in the wizard's Text step
 * (docs/IMPORT_MVP.md). Coordinates are DESIGN px (the fitted artwork space addPlacedLine
 * speaks); the step's canvas maps pointer positions into it. At create (and in the live
 * preview, which is the same build) each spec becomes a REAL placed field through the exact
 * transforms the editor uses — addPlacedLine + setLineTextStyle + setLineFit — so the
 * wizard's placement, the editor, the preview, and the export can never disagree.
 */
export interface DesignFieldSpec {
  /** Draft-local id (selection + list keys); the real fN id is minted at build. */
  id: string;
  /** The operator-facing field name ("Name", "Title") — the control panel's label. */
  title: string;
  /** Representative preview text, shown on the artwork and seeded as the field default. */
  text: string;
  /** The text anchor in design px (which edge depends on `align`, addPlacedLine's idiom). */
  x: number;
  y: number;
  /** 'point' = click-placed free line; 'area' = dragged box whose width wraps the text;
   *  'image' = a dragged PICTURE SLOT the operator drops a file into. */
  kind: 'point' | 'area' | 'image';
  /** The box's slot width in design px (area and image). */
  width?: number;
  /** The image slot's height in design px (image only). */
  height?: number;
  /** How a long value meets the slot; absent = 'wrap', the dragged box's own behaviour on
   *  RASTER artwork. An imported SVG asks for 'shrink' instead: that design runs ONE fit and
   *  the ladder measures a `data-fit="shrink"` line (docs/SVG_IMPORT_PLAN.md §6b), so a
   *  wrapping line there would be the one field the operator's too-long warning cannot see. */
  fit?: 'wrap' | 'shrink';
  /** A bundled font id, or null = the design's default font (--font-heading). */
  fontId: string | null;
  fontSize: number;
  weight: number | null;
  color: string;
  align: 'left' | 'center' | 'right';
  lineHeight: number | null;
  /** Letter-spacing in design px; null = normal. */
  letterSpacing: number | null;
}

/** One detected SVG text layer in the mapping step (docs/SVG_IMPORT_PLAN.md §2). */
export interface SvgFieldDraft {
  /** The candidate's marker id in the sanitized markup (assets/svgImport.ts). */
  candidateId: string;
  /** Whether this layer becomes an operator field. */
  on: boolean;
  /** Operator-facing field label (editable; prefilled from the layer name). */
  title: string;
  /** The field's sample/default value (editable; prefilled from the layer's own text). */
  sample: string;
  /** A numeric-looking sample emits ftype "number". */
  numeric: boolean;
  /** A clock-shaped sample ("10:00") — the row then offers the countdown kind. */
  clock: boolean;
  /** How the layer binds: plain text (the default), or a COUNTDOWN — the node becomes the
   *  clock display and the operator field its length in minutes (plan P2 "clock ftype").
   *  One countdown per graphic: the shared clock runtime drives one display. */
  kind: 'text' | 'countdown';
  /**
   * This row's countdown kind was set FOR the author by `armTimerClock`, not by them.
   *
   * Draft-only bookkeeping - nothing downstream reads it, and `draftToOptions` never carries it
   * into the graphic. It exists so leaving the timer behaviour can undo exactly what picking it
   * did, and nothing an author chose themselves. Absent reads as false, so a draft from before
   * this existed behaves exactly as it did.
   */
  armedByTimer?: boolean;
  /**
   * WHAT UNTICKING THIS ROW MEANS FOR THE WORDS IT LEAVES BEHIND (owner walk, 2026-09-02:
   * "the logical thing here is to have a prompt that asks, what should we do?").
   *
   * 'keep' leaves the layer exactly as the designer drew it, unretypeable - the only thing
   * unticking used to mean, silently, which he found strange. 'remove' takes it off the
   * artwork. Never guessed: the step asks, and he was explicit that removal must not be the
   * automatic answer - "what if it's there for a reason anyway?" Absent means 'keep', so a
   * row that was never unticked and a draft from before this existed both read the same.
   */
  whenOff?: 'keep' | 'remove';
  /**
   * HOW THE BLOCK SITS IN ITS BOX, set on the row's nine-dot grid (docs/TEXT_BOX_BINDING.md,
   * "Alignment"). Absent = read from the drawing, which is what every row starts as and what a
   * draft from before the grid existed still means. Held in the runtime's own words so the value
   * travels to `DesignSvgField.align` unchanged; the row translates to left / centred / right.
   */
  align?: DesignSvgAlign;
  /**
   * KEEP THE NUDGE THE FILE RECORDED - the checkbox under the grid, offered only where the
   * drawing has one. Absent = false: the block snaps onto its anchor, the owner's default. A
   * Photoshop file's texts start with it set, since its artwork is to stand as it was drawn.
   */
  keepNudge?: boolean | 'file';
  /** STAYS ON ONE LINE - the too-long answer of a row with no box of its own, where nothing can
   *  grow. Absent = wraps into the room the drawing has, which is every row's start. */
  oneLine?: boolean;
  /** THE BOX THE AUTHOR SET for this line with "Set text box": a shape's or a drawn area's
   *  candidate id. Absent = the box the geometry finds, as before. */
  box?: string;
  /** THE MOST CHARACTERS the operator should type here; a longer value is warned about, never cut.
   *  Absent = no limit. */
  max?: number;
}

/**
 * The BEHAVIOUR the author bound to imported artwork, as the mapping step holds it
 * (docs/GRAPHIC_BEHAVIOUR_PLAN.md). Everything is a candidate id rather than a field index,
 * because the step lets rows be ticked and unticked underneath — indices are resolved once, at
 * `draftToOptions`, when the field order is finally known.
 *
 * Four members today: the QUIZ (the 2026-08-22 pilot), the POLL (plan §12), the SCORE tracker
 * (https://github.com/NoaCG/NoaCG-Studio/blob/01f6cfd26c21be5205177e7f2b540c7fb06f9bb4/docs/backlog/scoreboard-behaviour.md) and the TIMER (plan §13). The discriminant was already
 * where it belonged, which is the whole reason adding the second, third and fourth ones touched
 * nothing above this type.
 */
export type SvgBehaviourDraft = SvgQuizDraft | SvgPollDraft | SvgScoreDraft | SvgTimerDraft | SvgRecipeDraft;

/** Any other recipe, held generically (model/wizard.ts DesignSvgRecipeBehaviour): its roles are
 *  read off the declaration, so a recipe added tomorrow needs no new member here. Every value
 *  is a candidate id; indices are resolved at `svgBehaviourOption`, when the field order is known. */
export interface SvgRecipeDraft {
  kind: 'recipe';
  recipe: string;
  /** Graphic-level LAYER role -> candidate id; empty = not picked. */
  layers: Record<string, string>;
  /** Graphic-level FIELD role -> the candidate id of the ticked text row the operator types. */
  fields?: Record<string, string>;
  /** One entry per row, in row order, for a recipe with rows: that row's field and layer picks. */
  rows?: SvgRecipeRow[];
  options: Record<string, boolean>;
  /** Credits only: the styled binding the Fields step read off the drawn role and name layers
   *  (`creditsPreview`), set only where the styled engine renders that layout. Absent saves the
   *  original-text roll, as every credits import did before. */
  credits?: DesignSvgCredits;
  /** Credits only: the layer picked as Credits when `credits` was read, so a binding read for
   *  another pick is never saved. */
  creditsFor?: string;
  /** Credits only: the author's answer where either drawn column could be the roles - the other
   *  column (`CreditsChoice.swap`). */
  creditsSwap?: true;
  /** Credits only: the author chose to keep credits that could be styled as fixed artwork. The
   *  reading in `credits` is kept: its layers are the block that scrolls (`artworkLayers`). */
  creditsArtwork?: true;
  /** Credits only: the author chose a still page (`static`) for styled credits, not the roll. */
  creditsStill?: true;
  /** Credits only: the author chose cards (`cards`) for styled credits, and, where stated, the
   *  seconds each card holds (`advance`); absent, a card changes on the operator's Next card. */
  creditsCards?: true;
  creditsAdvance?: number;
  /** Credits only, as fixed artwork: the author's Rolls answer - everything in the file (true) or
   *  the credits text (false). Absent, the drawing decides (`creditsRollsAll`). */
  creditsWhole?: boolean;
  /** Credits only: the Fields step found something other than the Credits text drawn outside the
   *  artboard, which only a whole roll can show (`CreditsListPreview`). */
  creditsOutside?: true;
}

/** Whether fixed-artwork credits roll everything in the file: the author's answer, or else the
 *  drawing's evidence that more than the text belongs to the roll - a picture layer that is a
 *  field, or something drawn outside the artboard (Rules R8,
 *  docs/work-specs/svg-template-library/evidence/full-roll.md). */
/** Whether a picture layer of the drawing is an operator field: half of R8's evidence. */
export function hasPictureField(draft: Pick<SvgImportDraft, 'svgImages'>): boolean {
  return draft.svgImages.some((f) => f.on);
}

export function creditsRollsAll(behaviour: Pick<SvgRecipeDraft, 'creditsWhole' | 'creditsOutside'>, pictures: boolean): boolean {
  return behaviour.creditsWhole ?? (pictures || !!behaviour.creditsOutside);
}

export interface SvgRecipeRow {
  fields: Record<string, string>;
  layers: Record<string, string>;
}

/** An empty row of a generic recipe - nothing picked yet. */
export function emptyRecipeRow(): SvgRecipeRow {
  return { fields: {}, layers: {} };
}

export interface SvgQuizDraft {
  kind: 'quiz';
  /** The recipe's options as ticked; absent = the recipe's defaults. */
  options?: Record<string, boolean>;
  /** Candidate id of the question text layer. Empty = not chosen. */
  question: string;
  /** Candidate ids of the answer text layers, in row order — A, B, C, … */
  answers: string[];
  /** Per answer row (parallel to `answers`), the DRAWN states as group candidate ids. Empty
   *  means the designer drew nothing for that moment, which is a valid board. */
  rows: { selected: string; correct: string; wrong: string; row?: string }[];
  /** The board-level "locked in" drawing, as a group candidate id. */
  locked: string;
}

/**
 * The POLL binding, as the mapping step holds it (plan §12): which drawn layers a live audience
 * vote paints into.
 *
 * NOTHING HERE IS AN OPERATOR FIELD, and that is the difference from the quiz above. A quiz's
 * answers are text somebody types, so they are fields; a poll's question, options and figures all
 * come from the round the operator opened, so the artwork's layers are display targets and the
 * content rides three behaviour-owned fields instead. That is also why picking a layer here
 * UNTICKS it as a field in the step — two writers on one node is a graphic whose operator can see
 * their typing being ignored.
 */
export interface SvgPollDraft {
  kind: 'poll';
  /** Candidate id of the question text layer. Empty = not chosen. */
  question: string;
  /** One row per option, in the order the artwork draws them. */
  rows: SvgPollRowDraft[];
  /** Candidate id of the drawn "1,204 votes" line. */
  total: string;
  /** Group candidate id of the VOTE NOW badge — a drawn state, shown while voting is open. */
  badge: string;
  /** A POLL RESULT (TL5): the figures show from the take. Absent or false: a live vote. */
  figures?: boolean;
  /** Candidate id of the drawn RING (a pie or a donut) the shares are painted into (#2344).
   *  Absent on a board without one, so it builds what it built before. */
  ring?: string;
}

/** One option row of a poll board, as the step holds it. Every member may be empty: a board with
 *  labels and no bars still reports the vote, and one with bars and no figures still shows it. */
export interface SvgPollRowDraft {
  /** Text candidate id of the option's label. */
  label: string;
  /** Shape or group candidate id of the bar whose length is this option's share. */
  bar: string;
  /** Text candidate id of the figure beside the bar. */
  value: string;
  /** Group candidate id of the winner mark for this row. */
  winner: string;
  /** Text candidate id of the row's own vote count, beside its share (TL5). Absent on a draft
   *  saved before it existed, which reads as not drawn. */
  count?: string;
}

/** An empty option row — one place, so the step's "add a row" and the proposal agree. */
export function emptyPollRow(): SvgPollRowDraft {
  return { label: '', bar: '', value: '', winner: '' };
}

/**
 * The SCORE binding, as the mapping step holds it (https://github.com/NoaCG/NoaCG-Studio/blob/01f6cfd26c21be5205177e7f2b540c7fb06f9bb4/docs/backlog/scoreboard-behaviour.md): which
 * text layers are each team's name and figure, and which drawn layer flashes when they score.
 *
 * TWO OR MORE TEAMS, discovered from the artwork. A row is a name and a score; the count is how
 * many the designer drew, capped where the poll caps its options.
 *
 * It is the MIXED binding, and the only one so far. The names and the figures stay operator
 * fields — a score board is a graphic somebody types into and bumps — so unlike the poll, picking
 * a layer here does not take it off the field list. The flashes are drawn moments, so they are
 * group candidate ids, exactly like the quiz's.
 */
export interface SvgScoreDraft {
  kind: 'score';
  /** One row per team, in the order the artwork draws them. */
  rows: SvgScoreRowDraft[];
  /** Group candidate id of the FULL TIME drawing — a drawn state, like the quiz's lock. */
  final: string;
}

/** One team's row of a score board, as the step holds it. */
export interface SvgScoreRowDraft {
  /** Text candidate id of the team's name. */
  name: string;
  /** Text candidate id of the team's figure. */
  score: string;
  /** Group or shape candidate id of the flash this team's point plays. */
  flash: string;
}

/** An empty team row — one place, so the step's team-count picker and the proposal agree. */
export function emptyScoreRow(): SvgScoreRowDraft {
  return { name: '', score: '', flash: '' };
}

/**
 * The TIMER binding, as the mapping step holds it (docs/GRAPHIC_BEHAVIOUR_PLAN.md §13): which
 * drawn layers a countdown shows at each moment.
 *
 * IT HOLDS NO CLOCK, AND THAT IS THE POINT. The clock is chosen one section higher up, in the
 * layer list, by setting a clock-shaped row's kind to Countdown — which is what makes that node
 * the readout and its field the length in minutes. Asking again here would be a second answer to
 * one question, and the two could then disagree. `timerBindingGaps` reads the row instead.
 *
 * Every member may be empty. A card with nothing drawn still starts, holds, resumes and resets —
 * the beginner path all three earlier behaviours keep.
 */
export interface SvgTimerDraft {
  kind: 'timer';
  /** Shape or group candidate id of the bar whose length is the time left. Drawn FULL. */
  bar: string;
  /** Group candidate id of the look the last seconds wear. */
  warning: string;
  /** Group candidate id of the mark that says the clock is being held. */
  paused: string;
  /** Group candidate id of the plate for the moment it runs out. */
  expired: string;
  /** The Take shows the full length and Start begins the count. Absent: it starts on the Take. */
  manualStart?: boolean;
}

/** An empty timer binding — one place, so the step's seed and the proposal agree. */
export function emptyTimerDraft(): SvgTimerDraft {
  return { kind: 'timer', bar: '', warning: '', paused: '', expired: '' };
}

/**
 * ARM THE CLOCK a countdown needs, if the artwork has exactly one and nothing is armed yet.
 *
 * The one thing a timer behaviour cannot run without is a layer bound as a COUNTDOWN, and that
 * choice lives in the field list rather than in the behaviour's own pickers — so both doors into
 * the behaviour have to make it, or one of them hands the reader a binding that reports a gap the
 * moment it appears. This is that rule, written once: the DROP applies it to what
 * `proposeSvgBehaviour` proposed, and the mapping step's own picker applies it when somebody
 * chooses Countdown by hand.
 *
 * TWO CONDITIONS, AND EACH REFUSES RATHER THAN GUESSES.
 *
 *  - **Nothing is armed yet.** A ticked countdown row is an answer the author already gave, and a
 *    graphic has one clock; theirs is the one that counts.
 *  - **The artwork draws exactly ONE clock-shaped layer.** Two is where guessing starts, and the
 *    guess would be wrong on the ordinary case rather than on an exotic one: a break card reading
 *    "Back at 22:40" above a 5:00 counter draws the time of day FIRST, so "the first one in
 *    document order" would make the wall clock the ticking readout and freeze the counter. With
 *    two, nothing is armed and `timerBindingGaps` asks - which is the same refusal every proposal
 *    here makes, for the same reason.
 *
 * IT MARKS WHAT IT ARMED (`armedByTimer`), so `disarmTimerClock` can undo exactly this and
 * nothing else.
 */
export function armTimerClock(fields: SvgFieldDraft[], behaviour: SvgBehaviourDraft | null): SvgFieldDraft[] {
  if (behaviour?.kind !== 'timer') return fields;
  if (fields.some((f) => f.on && f.kind === 'countdown')) return fields;
  const clocks = fields.filter((f) => f.on && f.clock);
  if (clocks.length !== 1) return fields;
  const only = clocks[0];
  return fields.map((f) =>
    f.candidateId === only.candidateId ? { ...f, kind: 'countdown' as const, armedByTimer: true } : f,
  );
}

/**
 * PUT BACK what `armTimerClock` armed, when the author leaves the countdown behind.
 *
 * The arming has to be symmetric or it is a trap. A designer who picks Countdown to see what it
 * offers, changes their mind back to "Nothing. It comes on and off." and ships would otherwise
 * ship a graphic whose clock layer ticks down on air and whose text field has silently become a
 * length in minutes - because nothing downstream reads the BEHAVIOUR to decide that, it reads the
 * row (`draftToOptions`, then `countdownIndex` in importedDesign/svg.ts).
 *
 * ONLY EVER A ROW THIS ARMED. That is what the marker is for: an author who chose Countdown
 * themselves before picking the behaviour keeps their choice, because taking it away would be the
 * same silent overrule in the other direction.
 */
export function disarmTimerClock(fields: SvgFieldDraft[]): SvgFieldDraft[] {
  const armed = (f: SvgFieldDraft): boolean => f.armedByTimer === true;
  if (!fields.some(armed)) return fields;
  // Still a countdown, or the author has since said otherwise on the row itself - and their answer
  // stands either way. The marker is cleared regardless, so a second pass has nothing to undo.
  return fields.map((f) =>
    armed(f) ? { ...f, kind: f.kind === 'countdown' ? ('text' as const) : f.kind, armedByTimer: false } : f,
  );
}

/** A credits draft's styled binding, while it still belongs to the layer picked as Credits (the
 *  step reads it again whenever the pick changes; until then nothing stale is saved). A binding
 *  without `creditsFor` was read for its first role. */
export function styledCreditsOf(behaviour: SvgRecipeDraft): DesignSvgCredits | undefined {
  const credits = behaviour.recipe === 'credits' ? behaviour.credits : undefined;
  const picked = behaviour.fields?.credits;
  const readFor = behaviour.creditsFor ?? credits?.anchors[0]?.candidateId;
  return credits && picked && readFor === picked && credits.anchors.some((a) => a.candidateId === picked) ? credits : undefined;
}

/** The drawn role, name and show-title layers a styled credits binding copies, other than the
 *  Credits field itself, with what each sets the look of. They are kept out of the field list
 *  (`pollDrivenLayers`) and the Text step says what each becomes. */
export function creditsSourceLayers(behaviour: SvgRecipeDraft): Map<string, CreditsSourceKind> {
  // Kept as fixed artwork, the layers are part of the artwork that scrolls, never copied.
  if (behaviour.creditsArtwork) return new Map();
  const credits = styledCreditsOf(behaviour);
  const anchors = credits?.anchors ?? [];
  const out = new Map<string, CreditsSourceKind>(anchors.filter((a) => a.candidateId !== behaviour.fields?.credits).map((a) => [a.candidateId, a.kind]));
  if (credits?.title) out.set(credits.title, 'title');
  return out;
}

/** What a drawn credits source layer sets the look of. */
export type CreditsSourceKind = 'role' | 'name' | 'title';

/**
 * The TEXT layers a bound poll writes into — the ones that must not also be operator fields.
 *
 * One function, read by the build (which drops them from the field list) and by the mapping step
 * (which says so out loud). Bars, winner marks and the badge are not here: they are shapes and
 * groups, and a shape was never a text field to begin with.
 */
export function pollDrivenLayers(behaviour: SvgBehaviourDraft | null): Set<string> {
  // ANY recipe's WRITE targets are driven the same way: a meter's percent layer is written by the
  // runtime, so an operator field on it would be the two-writers graphic the vote avoids.
  if (behaviour?.kind === 'recipe') {
    // A styled credits binding keeps ONE field, its Credits layer; the other drawn roles and names
    // are the engine's source layers, never fields (creditsRoll.ts, `field-per-name`).
    const sources = [...creditsSourceLayers(behaviour).keys()];
    const written = new Set(
      (recipeById(behaviour.recipe)?.roles ?? [])
        .filter((r) => r.kind === 'layer' && r.paint?.includes('write'))
        .map((r) => r.id),
    );
    const picks = [
      ...Object.entries(behaviour.layers),
      ...(behaviour.rows ?? []).flatMap((row) => Object.entries(row.layers)),
    ];
    return new Set([...picks.filter(([role, id]) => written.has(role) && !!id).map(([, id]) => id), ...sources]);
  }
  if (behaviour?.kind !== 'poll') return new Set();
  return new Set(
    [behaviour.question, behaviour.total, ...behaviour.rows.flatMap((r) => [r.label, r.value, r.count ?? ''])].filter(Boolean),
  );
}

/** One `<image>` layer offered as a swappable picture field (docs/SVG_IMPORT_PLAN.md P2). */
export interface SvgImageDraft {
  candidateId: string;
  /** OFF by default — a picture is usually the artwork, not a slot. */
  on: boolean;
  title: string;
}

/** One group of glyph shapes offered as OUTLINED TEXT (docs/SVG_IMPORT_PLAN.md §1.A): ON
 *  hides the group and places an HTML field over its measured box — the raster flow's
 *  recovery, because outlines carry no type to bind. */
export interface SvgOutlineDraft {
  candidateId: string;
  /** OFF by default — a logo is also a group of paths; only the user can tell. */
  on: boolean;
  title: string;
  /** The field's starting text. Outlines carry no text, so it starts as the label. */
  sample: string;
  /** The shapes' box in DESIGN px (the artwork's own space), measured by the mapping step
   *  on its rendered artwork — DOMParser has no layout. `capHeight` is the cap-top-to-
   *  baseline run read off the glyph shapes (most glyph bottoms sit on the baseline; the
   *  tallest top is the cap/ascender line), which is what a font size is derived from.
   *  null until the step has measured it. */
  box: { x: number; y: number; width: number; height: number; capHeight: number } | null;
  /** The shapes' own fill colour, read off the rendered group — so the replacement text
   *  arrives in the colour the outlined text was. null = the design default. */
  color: string | null;
  /** Does the measured shape cluster READ as a line of type (several glyphs on one baseline in
   *  a wide box) rather than as a logo or an icon? Ranks the rows in the mapping step and
   *  badges the rest; it never hides one. null until measured. */
  looksLikeText: boolean | null;
}

/**
 * THE HUG (docs/SVG_IMPORT_PLAN.md §3), as the mapping step holds it: does one rectangle grow
 * so a longer value fits at full size, and which rectangle is it?
 *
 * **The ordinary lower third works with NOTHING chosen** (owner, 2026-08-25 - docs/GOALS.md
 * NOW goal 5: "of course that text should be able to become longer and the background should
 * grow with it"). The mapping step MEASURES the artwork and turns growth on by itself where
 * the geometry is unambiguous - one banner-shaped rectangle with stacked, start-anchored text
 * drawn inside it and room to grow before the safe margin. Where it is genuinely ambiguous
 * (side-by-side text on one plate, a quiz behaviour, a full-frame backplate) the default stays
 * shrink and the step asks, exactly as before. The earlier ruling that ARTBOARD SIZE cannot
 * separate a banner from a board still stands - the shipped lower third is a full-frame
 * artboard and the shipped scorebug a small floating object - which is why the rule below
 * measures containment and arrangement, never size against the frame.
 */
/**
 * The four rungs of the too-long ladder, as a person picks between them. `shrink` is the
 * ABSENCE of a growth rule rather than a fifth behaviour: text always wraps into the room its
 * own box offers and always shrinks last, so the only thing this chooses is whether the plate
 * behind the text may grow, and which way (owner's order, 2026-08-26: wider, then the next
 * line, and smaller last "because that changes the design more").
 *
 * Declared here rather than in the step because a `perPanel` answer is DRAFT state now.
 */
export type SvgStretchMode = 'grow-x' | 'grow-xy' | 'grow-y' | 'shrink';

export interface SvgStretchDraft {
  /** ON = the picked rectangle grows with its text; OFF = today's behaviour, nothing moves. */
  on: boolean;
  /** True once the AUTHOR has touched any growth control (mode, panel, a canvas gesture, a
   *  follower edit). While false the value is the measured proposal and the step may
   *  re-derive it as rows are ticked or a behaviour is attached; an authored answer is never
   *  recomputed. Session state only - the emitted graphic carries the growth rule, not this. */
  authored?: boolean;
  /** Candidate id ("sN") of the rectangle that grows. Null = none picked, which reads as off. */
  shapeId: string | null;
  /** Which way it grows (docs/SVG_IMPORT_PLAN.md §6c). 'x' widens it, so the type stays the
   *  size it was drawn - the lower third's banner. 'y' makes it taller, so a long value WRAPS
   *  into new height instead of shrinking - what a board or a card wants, where the panel has
   *  room below it and the type may not get smaller. 'xy' is the LADDER (owner, 2026-08-26:
   *  "first I want it to get wider, and then it should go to the next line") - both, in that
   *  order, because the runtime already spends width before it wraps. Absent = 'x', the hug as
   *  it shipped. */
  axis?: 'x' | 'y' | 'xy';
  /**
   * WHAT TRAVELS with the growing element (plan §6c). Absent/null = the author has not touched
   * the set, so the runtime's own geometric derivation stands and nothing is emitted - which is
   * exactly the behaviour the horizontal hug has always had. An ARRAY is the author's own
   * answer and is emitted verbatim, even when empty ("nothing travels" is a decision too).
   *
   * The first edit MATERIALIZES the whole proposal into this list, the idiom the node editor
   * already uses for a derived machine (docs/STATE_MACHINE_SCHEMA.md §6a): behaviourally a
   * no-op at the moment it happens, and from then on what the reader SEES is what ships.
   */
  followers?: SvgFollowerDraft[] | null;
  /**
   * WHERE ONE TEXT LAYER ANSWERS THE TOO-LONG QUESTION DIFFERENTLY (owner walk, 2026-09-03:
   * "What if you want it to react differently between the question and the answer? What's our
   * solution for that?").
   *
   * Absent or empty means every layer inherits the graphic-wide answer above, which is the
   * shape this had before overrides existed and the bytes an untouched import still emits.
   *
   * KEYED BY THE PLATE, PRESENTED PER LAYER. Growth is something a rectangle does, and the
   * runtime grows it for whatever text sits inside it - so two lines sharing one plate cannot
   * be given opposite answers, and a map keyed by layer would let a reader ask for that and
   * then silently pick one. The step lists a row per bound text layer and names the plate
   * beside it, so lines sharing a plate visibly share an answer.
   *
   * A key whose shape the current file no longer has is dropped on emit, exactly as the
   * graphic-wide `shapeId` is. An answer whose LAYER was merely unticked is KEPT: the plate has
   * no bound line to grow so the rule grants zero either way, and ticking the row back on brings
   * the answer back with it. Losing a ladder choice to an unrelated edit is the exact complaint
   * this feature was written under (owner walk, 2026-09-03, on the answer count).
   */
  perPanel?: Record<string, SvgStretchMode>;
  /**
   * HOW FAR A BOX MAY GROW, per box and per axis (docs/TEXT_BOX_BINDING.md, rung 4).
   *
   * The value is the margin the growing edge must LEAVE on the side it grows towards, as a
   * fraction of the frame on that axis - the same number `DesignSvgGrowth.cap` carries, because
   * the step writes it and the runtime reads it and a second spelling is how the cap line on the
   * preview and the limit on air drift apart.
   *
   * Absent means the design's own margin mirrored, which is what the runtime has always derived
   * (`svgGrowCap`) - so an import nobody dragged a cap line on emits the bytes it always did.
   * Keyed by the BOX for the reason `perPanel` is: growth is something a rectangle does for
   * whatever text sits inside it. Keyed by AXIS under it because a box told to get wider AND
   * taller is two rules, and a cap belongs to one of them - the reader who pulls the bottom
   * limit in has said nothing about how wide the box may get.
   */
  caps?: Record<string, { x?: number; y?: number }>;
  /**
   * WHERE A WIDENING BOX CUTS THE ARTWORK, per box, as a fraction of the artwork's width
   * (`DesignSvgGrowth.cut`): for artwork that cannot move as separate layers, such as a ticket
   * whose paper and stub are one picture. Absent = what travels is the follower list, as before.
   */
  cuts?: Record<string, number>;
  /** THE BOXES THAT FIT THEIR TEXT: a widening box named here closes up for a shorter value too
   *  (`DesignSvgGrowth.hug`). The measured proposal names every box it grows. */
  hug?: string[];
}

/** Does this marker still name something in the file? A follower the reader declared and then
 *  dropped a NEW file over must not travel into the graphic as a rule pointing at nothing. */
function svgCandidateExists(draft: SvgImportDraft, candidateId: string): boolean {
  const s = draft.designSvg;
  if (!s) return false;
  return [...s.candidates, ...s.images, ...s.outlines, ...s.groups, ...s.shapes, ...(draft.svgAreas ?? [])].some(
    (c) => c.id === candidateId,
  );
}

/** Can this id be a text BOX - a drawn shape, or an area the author drew? */
export function svgBoxExists(draft: SvgImportDraft, boxId: string): boolean {
  return !!draft.designSvg?.shapes.some((s) => s.id === boxId) || !!draft.svgAreas?.some((a) => a.id === boxId);
}

/** Is this text layer taken off the artwork? Off, answered 'remove', and not written by a
 *  behaviour (`written`, from `pollDrivenLayers`): a layer a behaviour writes stays drawn. The one
 *  spelling of the rule, for the emitted hidden list and the mapping step alike. */
export function takenOff(f: Pick<SvgFieldDraft, 'on' | 'whenOff' | 'candidateId'>, written: Set<string>): boolean {
  return !f.on && f.whenOff === 'remove' && !written.has(f.candidateId);
}

/**
 * THE LAYERS THE AUTHOR TOOK OFF THE ARTWORK (owner walk, 2026-09-02).
 *
 * Only a row that is BOTH off and answered 'remove' - the step asks on every untick and keeping
 * the words is the safe default, so this is empty on every graphic where nobody said otherwise.
 * `undefined` rather than `[]` in that case, because an untouched import has to emit the bytes
 * it emitted before the question was ever asked.
 *
 * A layer a behaviour WRITES is never taken off (#784): hidden, it would take the vote's words
 * and figures and air a blank row with nothing saying why. The step does not offer that pair
 * (the pickers leave such a layer out and its row loses the remove answer once it is bound), so
 * this only decides a draft that reached it some other way, and the binding is the later answer.
 */
function hiddenSvgLayers(draft: SvgImportDraft, written: Set<string>): DesignSvgHidden[] | undefined {
  const gone = draft.svgFields
    .filter((f) => takenOff(f, written))
    .map((f) => ({ candidateId: f.candidateId }));
  return gone.length > 0 ? gone : undefined;
}

/**
 * THE GROWTH ROWS a draft emits (docs/SVG_IMPORT_PLAN.md §6c).
 *
 * One row per PLATE per AXIS, which is what makes the LADDER expressible without a second
 * format: the owner's order is wider, then wrap, then shrink, and the runtime already spends
 * width before the fit and height after it - so "both" is two ordinary rows on one element
 * rather than a new kind of rule.
 *
 * MORE THAN ONE PLATE CAN ANSWER DIFFERENTLY (owner walk, 2026-09-03, on his quiz board: "What
 * if you want it to react differently between the question and the answer?"). The graphic-wide
 * answer is the default, `svgStretch.perPanel` overrides it plate by plate, and the runtime has
 * always taken a LIST of rules - so this is more rows in a format that already held them, not a
 * new shape. Nothing is emitted where no plate ends up with a rule, which is every board, every
 * scorebug, and every import from before any of this existed.
 */
function svgGrowthOptions(draft: SvgImportDraft): DesignSvgGrowth[] | undefined {
  // A drawn area grows like any drawn plate, after the file's own shapes.
  const shapes: { id: string }[] = [...(draft.designSvg?.shapes ?? []), ...(draft.svgAreas ?? [])];
  if (shapes.length === 0) return undefined;
  const graphicWide = draft.svgStretch.on ? draft.svgStretch.shapeId : null;
  // WHICH WAY EACH PLATE GROWS, one entry per plate. The graphic-wide answer writes first and a
  // per-plate override writes over it, which is what makes the section's promise true: the
  // dropdown at the top is the default every layer inherits until somebody overrides it.
  const axesOf = new Map<string, ('x' | 'y')[]>();
  const apply = (candidateId: string, mode: SvgStretchMode) => {
    if (!shapes.some((s) => s.id === candidateId)) return;
    // Shrink is the ABSENCE of a rule, so an override picking it takes the plate's rule away
    // rather than adding a fourth kind of row.
    if (mode === 'shrink') axesOf.delete(candidateId);
    else axesOf.set(candidateId, mode === 'grow-xy' ? ['x', 'y'] : mode === 'grow-y' ? ['y'] : ['x']);
  };
  if (graphicWide) apply(graphicWide, modeOfAxis(draft.svgStretch.axis));
  for (const [candidateId, mode] of Object.entries(draft.svgStretch.perPanel ?? {})) {
    apply(candidateId, mode);
  }
  if (axesOf.size === 0) return undefined;
  // Only a set the author actually EDITED travels as data. Untouched, the field is left off and
  // the runtime derives it, which is the behaviour every hugging graphic already shipped with.
  const followers = draft.svgStretch.followers
    ? {
        followers: draft.svgStretch.followers.filter((f) => svgCandidateExists(draft, f.candidateId)),
      }
    : {};
  // Emitted in the INVENTORY'S order rather than the map's, so the bytes depend on the artwork
  // and on the answers, never on which control the reader happened to touch first.
  // The declared FOLLOWERS ride exactly ONE row: the graphic-wide plate's, on the axis the step
  // measured them against (`growAxis` - the downward edge only where the plate grows downward
  // and nothing else, else the sideways one). A plate carrying BOTH rows derives its downward
  // travellers itself, which is what a caption under a panel wants either way.
  // Where an override has since changed that plate's AXIS, the set rides whatever row the plate
  // still has: it was measured against the PLATE, and dropping it because the axis moved would
  // stop a declared traveller travelling without saying so. Where an override has taken that
  // plate's rule away entirely, nothing carries the set and none is emitted - the plate does not
  // move, so there is nothing left for anything to travel with.
  const wideAxes = (graphicWide ? axesOf.get(graphicWide) : null) ?? [];
  const preferred = draft.svgStretch.axis === 'y' ? 'y' : 'x';
  const carrier = wideAxes.includes(preferred) ? preferred : wideAxes[0];
  const rows: DesignSvgGrowth[] = [];
  for (const shape of shapes) {
    for (const axis of axesOf.get(shape.id) ?? []) {
      const carries = shape.id === graphicWide && axis === carrier;
      // THE CAP RIDES ITS OWN ROW, and only where the reader moved it: a box whose limit is
      // still the design's own margin mirrored emits no `cap` at all, and the runtime derives
      // the same number it always derived.
      const cap = draft.svgStretch.caps?.[shape.id]?.[axis];
      // A CUT replaces the follower list on the sideways row: everything right of it travels.
      const cut = axis === 'x' ? draft.svgStretch.cuts?.[shape.id] : undefined;
      rows.push({
        candidateId: shape.id,
        axis,
        ...(cap != null ? { cap } : {}),
        ...(cut != null ? { cut } : carries ? followers : {}),
        ...(axis === 'x' && cut == null && draft.svgStretch.hug?.includes(shape.id) ? { hug: true as const } : {}),
      });
    }
  }
  return rows;
}

/** The ladder rung a stored axis means. The draft has always held the axis; the rung is how a
 *  person picks, and a per-plate override is stored as the rung it was picked as. Exported so
 *  the step reads one box's answer with the same function the emitter writes it with. */
export function modeOfAxis(axis: 'x' | 'y' | 'xy' | undefined): SvgStretchMode {
  return axis === 'y' ? 'grow-y' : axis === 'xy' ? 'grow-xy' : 'grow-x';
}

/** One layer declared to travel with a growing element. */
export interface SvgFollowerDraft {
  /** The layer's `data-noacg-candidate` marker. */
  candidateId: string;
  /**
   * 'move' translates it by the growth; 'grow' stretches it by the same amount instead.
   *
   * THE WIZARD ONLY EVER WRITES 'move' (owner, 2026-09-05: "everything else should just move out
   * of the way"). The mapping step's per-row picker is gone - measured across the SVG corpus, it
   * asked 79 rows a question whose second answer was right on none of them, because a row in that
   * list is a layer drawn PAST the growing edge and a layer that must stretch is one drawn TO BOTH
   * of the panel's edges. The runtime finds and grows those itself (`svgCollectSpanners`).
   *
   * The FIELD stays, and stays two-valued, for the two readers that still need it: a template
   * saved while the picker existed carries 'grow' and must keep stretching, and a pro editing
   * `NOACG_LAYOUT` in the generated code writes it by hand - the road the removed control was
   * standing in front of. Neither is a shape change, so nothing here needs a migration.
   */
  mode: 'move' | 'grow';
}

/** How one font family the SVG references resolves (plan §4). */
export interface SvgFontDraft {
  /** The family name the artwork asks for, verbatim — what every emitted `@font-face` is
   *  declared as, whatever file ends up behind it. */
  family: string;
  /** The same face as a real family name, for the bundled library and Google Fonts
   *  (assets/svgImport.ts `fontLookup`: "Archivo-Bold" looks up as "Archivo" at 700). */
  lookup: string;
  /** The weight the name implied, or null. Used when fetching a face, and when declaring a
   *  bundled VARIABLE file under the artwork's name, which has to be pinned to it. */
  weight: number | null;
  /** A bundled face whose family name matches. */
  fontId: string | null;
  /** A fetched (Google) or uploaded face — embedded like any custom font. */
  customFont: CustomFont | null;
}

/**
 * The erased region's field (Import Graphic, Prepare step). An imported design creates BARE
 * — with ONE exception: erasing baked-in text is an explicit "editable text goes here", so
 * the erased rectangle seeds the first field, through the same addPlacedLine transform the
 * Data tab and canvas text tools use. The rect is in the artwork's SOURCE pixels; placement
 * is design px, so the fitToFrame ratio maps between them (the retina case).
 */
function withEraseSeedFields(template: SpxTemplate, draft: SvgImportDraft): SpxTemplate {
  const art = draft.designArt;
  if (!art || draft.designErases.length === 0) return template;
  const k = art.width / (art.sourceWidth ?? art.width);
  // Every line of every erased region becomes a field, in reading order: a user who marked a
  // name and a title got two pieces of text back, not one field over both.
  let next = template;
  let seeded = 0;
  for (const erase of draft.designErases) {
    // The field sits ON the erased fill, so contrast against exactly that: dark ink on a
    // light fill, white on a dark one (a transparent fill reads as the dark broadcast frame).
    const f = erase.fill;
    const luminance = f.a < 64 ? 0 : (0.2126 * f.r + 0.7152 * f.g + 0.0722 * f.b) / 255;
    const color = luminance > 0.5 ? '#16181c' : '#ffffff';
    // Build the replacement from what was MEASURED, not from the lasso the user drew: the
    // rectangle is deliberately loose (you draw it around text, with air), so its edges say
    // nothing about where the type sat. The ink does.
    //
    // Nothing here reconstructs the font — flattened pixels don't carry one. It reproduces the
    // things that ARE in the pixels: each line's bounds, which edge it was set from, how tall
    // it was, and where its top was. That is what makes the field land on the erased text
    // instead of near it; the user restyles from there.
    for (const line of erase.ink?.lines ?? []) {
      const box = { x: line.x * k, width: line.width * k };
      // Cap-top to baseline is ~0.72 em in every face the product bundles (and close to it in
      // anything a broadcast design is set in), which is why the measurement stops at the
      // baseline: the FULL ink run is 0.72 em for a word without descenders and 0.94 em for
      // one with them, so a size read off it would be right for "Riva" and 30% out for "Gray".
      // Verified against real typeset text, not a stand-in bar (e2e/import-canvas.spec.ts).
      // Bounded, too: a region marked over a logo has ink but no type in it at all.
      // …and never so large that the field arrives already overflowing its own slot. A region
      // marked over a LOGO or an illustration has ink as tall as it is wide, and cap height
      // read off that is type the width could never hold: the fit runtime floors its shrink at
      // 55% and then CLIPS, so the field would open showing "Tex". Roughly half an em per
      // glyph of the value it starts with is the bound that never binds on a real line of
      // text (which is many times wider than it is tall) and always binds on a block.
      const title = seedTitle(seeded);
      const fits = (line.width * k) / (0.55 * Math.max(4, title.length));
      const fontSize = Math.max(
        10,
        Math.min(Math.round((line.capHeight * k) / 0.72), Math.round(fits), Math.round(art.height * 0.5)),
      );
      // Which edge the type was set from. Centred is a real design decision (a title card, a
      // badge) and worth detecting: text whose middle sits on the artwork's middle was almost
      // certainly centred, and seeding it left-anchored would drift the moment the operator
      // types a name of a different length — the one thing this field exists to survive.
      const centre = box.x + box.width / 2;
      const align =
        Math.abs(centre - art.width / 2) <= art.width * 0.045 ? 'center' as const
        : centre < art.width / 2 ? 'left' as const
        : 'right' as const;
      const anchorX = align === 'center' ? centre : align === 'right' ? box.x + box.width : box.x;
      const added = addPlacedLine(next, {
        color,
        title,
        ftype: 'textfield',
        // line-height 1 makes the box exactly one em tall, so the glyphs land predictably
        // inside it: the ink starts about a tenth of an em below the box top.
        lineHeight: 1,
        at: { x: Math.round(anchorX), y: Math.round(line.top * k - fontSize * 0.1) },
        fontSize,
        align,
        // The slot is the room the erased text had, measured from its own anchor — plus the
        // side bearings, which is the difference between what type PAINTS and the width it
        // OCCUPIES. Without that margin the slot is a hair narrower than the very text it was
        // measured from, and the fit runtime shrinks the seed on arrival: the field would open
        // ~10% under the size the design was set in, every time.
        maxWidth: Math.max(64, Math.round((align === 'center' ? box.width * 2 : box.width) + fontSize * 0.12)),
      });
      if (added) {
        next = added.template;
        seeded++;
      }
    }
    // No measurable ink (a region marked over blank background): fall back to the rectangle,
    // sized from its box — ~72% of the height (the box wraps ascenders/descenders with air),
    // CAPPED by width/7, since a name is roughly a dozen glyphs at ~half an em each and a tall
    // script original would otherwise seed type twice the size the design was drawn with.
    if (!erase.ink) {
      const r = erase.rect;
      const added = addPlacedLine(next, {
        color,
        title: seedTitle(seeded),
        ftype: 'textfield',
        at: { x: Math.round(r.x * k), y: Math.round(r.y * k) },
        fontSize: Math.max(10, Math.round(Math.min(r.height * k * 0.72, (r.width * k) / 7))),
        maxWidth: Math.max(64, Math.round(r.width * k)),
      });
      if (added) {
        next = added.template;
        seeded++;
      }
    }
  }
  return next;
}

/** What a seeded field is called. The first two get the words a lower third actually uses —
 *  the overwhelmingly common shape is a name over a title — and anything past that is
 *  numbered. Every one is renamed in a click from the Inspector's Style tab. */
/** A text with no usable layer name is named after its OWN WORDS when they are short and read as
 *  a name ("Namn", "Title"), never as "Text 1": the reader recognises the field at once. A figure,
 *  a clock or a sentence keeps the numbered fallback, which is the honest name for a value. Only
 *  the row's title changes; the matcher still reads the layer name (`naming.ts`), so what the
 *  words say never proposes a graphic type on its own. */
export function titleOfCandidate(c: { id: string; label: string; sample: string; numeric: boolean; clock: boolean }): string {
  const fallback = /^t(\d+)$/.exec(c.id);
  if (!fallback || c.label !== `Text ${Number(fallback[1]) + 1}`) return c.label;
  const words = c.sample.trim();
  if (c.numeric || c.clock || !words || words.length > 24 || /\n/.test(words) || !/\p{L}/u.test(words)) return c.label;
  return words;
}

/** Every candidate's seeded title, UNIQUE: a title taken from a text's words that another row
 *  would also carry keeps the numbered fallback, because two operator inputs with one label is a
 *  control page nobody can read. */
export function seededTitles(candidates: readonly Parameters<typeof titleOfCandidate>[0][]): Map<string, string> {
  const words = new Map(candidates.map((c) => [c.id, titleOfCandidate(c)]));
  const count = new Map<string, number>();
  for (const t of words.values()) count.set(t, (count.get(t) ?? 0) + 1);
  return new Map(candidates.map((c) => {
    const t = words.get(c.id)!;
    return [c.id, t !== c.label && (count.get(t) ?? 0) > 1 ? c.label : t];
  }));
}

function seedTitle(index: number): string {
  return index === 0 ? 'Name' : index === 1 ? 'Title' : `Text ${index + 1}`;
}

/**
 * PREVIEW-ONLY: a sample line for the Prepare step's stretch demo. With stretch picked but
 * nothing erased, the created template is bare — there is no field for the content-width
 * slider to widen — so the preview build (and only it) places one demo line in the middle
 * band, through the same addPlacedLine transform as everything else. This is the ONE
 * sanctioned deviation from preview == created code (docs/IMPORT_MVP.md): the demo exists
 * exactly so the user can verify the guides before creating.
 */
function withStretchDemoLine(template: SpxTemplate, draft: SvgImportDraft): SpxTemplate {
  const art = draft.designArt;
  const hz = art?.stretch?.horizontal;
  if (!art || !hz || draft.designErases.length > 0) return template; // the erase-seeded fields are the demo
  const added = addPlacedLine(template, {
    title: 'Sample',
    ftype: 'textfield',
    text: 'Alexandra Riva',
    at: { x: Math.round(hz.left + art.width * 0.03), y: Math.round(art.height * 0.4) },
    fontSize: Math.min(64, Math.max(12, Math.round(art.height * 0.12))),
  });
  return added ? added.template : template;
}

/**
 * WHAT THE BINDING IS STILL MISSING, in the reader's words — empty means it will run.
 *
 * The mapping step can leave a half-made binding lying around: untick an answer's row and the
 * answer it points at is gone. A half-made behaviour is worse than none, because the buttons
 * would appear on the control page and act on rows that are not there — so it is dropped. It
 * used to be dropped SILENTLY, which is the same failure `missingParts` exists to prevent on
 * the catalog side: the reader picks Quiz, walks on, and gets a graphic that comes on and off.
 * Naming the gap is the whole point of returning a list rather than a boolean.
 *
 * ONE DECIDER FOR BOTH BEHAVIOURS, because there is one rule: the step's sentence and
 * `svgBehaviourOption`'s refusal must never be able to disagree about what will happen.
 */
export function behaviourBindingGaps(draft: SvgImportDraft): string[] {
  const behaviour = draft.svgBehaviour;
  if (!behaviour) return [];
  if (behaviour.kind === 'poll') return pollBindingGaps(behaviour);
  if (behaviour.kind === 'score') return scoreBindingGaps(draft, behaviour);
  if (behaviour.kind === 'timer') return timerBindingGaps(draft, behaviour);
  if (behaviour.kind === 'recipe') return recipeBindingGaps(draft, behaviour);
  const on = draft.svgFields.filter((f) => f.on);
  const bound = (candidateId: string): boolean => on.some((f) => f.candidateId === candidateId);
  const gaps: string[] = [];
  if (!bound(behaviour.question)) gaps.push('which layer is the question');
  const loose = behaviour.answers.filter((a) => !bound(a)).length;
  if (loose > 0) gaps.push(loose === 1 ? 'one answer layer' : `${loose} answer layers`);
  if (behaviour.answers.length < 2) gaps.push('at least two answers');
  return gaps;
}

/**
 * A generic recipe asks for what its declaration marks REQUIRED and nothing more: a required
 * field role has to name a ticked text row (it becomes an operator field), a required layer role
 * has to be picked, per row where the role repeats, and a recipe with rows needs at least its
 * minimum. Everything optional stays the beginner path: a survey with no strikes drawn still
 * reveals and adds up.
 */
function recipeBindingGaps(draft: SvgImportDraft, behaviour: SvgRecipeDraft): string[] {
  const recipe = recipeById(behaviour.recipe);
  if (!recipe) return [`a behaviour NoaCG knows (“${behaviour.recipe}” is not one)`];
  const on = draft.svgFields.filter((f) => f.on);
  const ticked = (candidateId: string): boolean => on.some((f) => f.candidateId === candidateId);
  const gaps: string[] = [];
  const rows = behaviour.rows ?? [];
  if (recipe.rows && rows.length < recipe.rows.min) gaps.push(`at least ${recipe.rows.min} ${recipe.rows.role} rows`);
  for (const role of recipe.roles) {
    if (!role.required || role.countdown) continue;
    const label = role.label.toLowerCase();
    if (role.perRow) {
      const missing = rows.filter((row) => !(role.kind === 'field' ? ticked(row.fields[role.id] ?? '') : row.layers[role.id])).length;
      if (missing > 0) gaps.push(missing === 1 ? `the ${label} layer for one row` : `the ${label} layer for ${missing} rows`);
    } else {
      const picked = role.kind === 'field' ? behaviour.fields?.[role.id] ?? '' : behaviour.layers[role.id] ?? '';
      if (!(role.kind === 'field' ? ticked(picked) : picked)) gaps.push(`which layer is the ${label}`);
    }
  }
  // ONE LAYER, ONE JOB - the poll's rule, for the poll's reason: the second stamp is silent.
  const picked = [
    ...Object.values(behaviour.layers),
    ...Object.values(behaviour.fields ?? {}),
    ...rows.flatMap((row) => [...Object.values(row.fields), ...Object.values(row.layers)]),
  ].filter(Boolean);
  if (new Set(picked).size !== picked.length) gaps.push('one layer is picked for two things');
  return gaps;
}

/**
 * A poll asks for less than a quiz, and deliberately.
 *
 * The wire (`Question` / `Options` / `Vote count`) exists whatever is bound, so a board that
 * points at nothing still opens, closes and reaches its result — it simply paints nothing, which
 * is the same beginner path the quiz keeps. What it cannot be is a vote with fewer than two
 * options, or a row nothing can be shown ON: a row with neither a label nor a bar is a row the
 * counts have nowhere to go, and silently dropping it would misreport the vote by one option.
 */
function pollBindingGaps(poll: SvgPollDraft): string[] {
  const gaps: string[] = [];
  if (poll.rows.length < 2) gaps.push('at least two options');
  const blind = poll.rows.filter((r) => !r.label && !r.bar).length;
  if (blind > 0) {
    gaps.push(blind === 1 ? 'a label or a bar for one option' : `a label or a bar for ${blind} options`);
  }
  // ONE LAYER, ONE JOB. Every picker offers the same inventory, so the same layer can be chosen
  // for two roles - and a layer carries ONE id, so the second stamp overwrites the first and the
  // role that lost is simply never painted. Silently. Naming it is the same rule as every other
  // gap here: a half-made binding is worse than none.
  const picked = [
    poll.question,
    poll.total,
    poll.badge,
    poll.ring,
    ...poll.rows.flatMap((r) => [r.label, r.bar, r.value, r.winner, r.count]),
  ].filter(Boolean);
  if (new Set(picked).size !== picked.length) gaps.push('one layer is picked for two things');
  return gaps;
}

/**
 * A score board asks for exactly what a score board IS: two or more rows, each with a name and a
 * figure, and every one of them a real bound field.
 *
 * THE FIGURE IS THE STRICT ONE, and it is strict twice. It has to be BOUND, because a "+1" press
 * carries `current + 1` to an `fN` that has to exist; and it has to be a NUMBER field, because
 * `compileControls` refuses a delta on anything else - which would throw at create time rather
 * than degrade, so it is caught here, in the reader's own words, while the picker is still in
 * front of them. A layer holding "2 - 1" or "10 pts" is text however it looks, exactly as
 * docs/SVG_AUTHORING.md section 3 says.
 *
 * The flash and the full-time mark are not asked for at all: a board that drew neither still
 * scores, corrects and resets - it simply plays nothing while it does, which is the beginner path
 * the quiz and the poll both keep.
 */
function scoreBindingGaps(draft: SvgImportDraft, score: SvgScoreDraft): string[] {
  const gaps: string[] = [];
  const on = draft.svgFields.filter((f) => f.on);
  const field = (candidateId: string) => on.find((f) => f.candidateId === candidateId);
  if (score.rows.length < 2) gaps.push('at least two teams');
  const nameless = score.rows.filter((r) => !field(r.name)).length;
  if (nameless > 0) gaps.push(nameless === 1 ? 'one team’s name layer' : `${nameless} team name layers`);
  const scoreless = score.rows.filter((r) => !field(r.score)).length;
  if (scoreless > 0) gaps.push(scoreless === 1 ? 'one team’s score layer' : `${scoreless} team score layers`);
  const wordy = score.rows
    .map((r) => field(r.score))
    .filter((f) => f !== undefined && (!f.numeric || f.kind === 'countdown'))
    .map((f) => f!.title.trim() || 'that layer');
  if (wordy.length > 0) {
    gaps.push(
      wordy.length === 1
        ? `a plain figure in “${wordy[0]}” (a + and − button can only move a number)`
        : `plain figures in ${wordy.length} of the score layers (a + and − button can only move a number)`,
    );
  }
  // ONE LAYER, ONE JOB - the poll's rule, and it bites harder here: a layer picked as two rows'
  // score would take both teams' points, and the second stamp is silent.
  const picked = [score.final, ...score.rows.flatMap((r) => [r.name, r.score, r.flash])].filter(Boolean);
  if (new Set(picked).size !== picked.length) gaps.push('one layer is picked for two things');
  return gaps;
}

/**
 * A countdown asks for exactly one thing, and it is not one of its own pickers.
 *
 * THE CLOCK IS THE WHOLE REQUIREMENT. Every drawn moment is optional — a card with none still
 * starts, holds, resumes and resets, which is the beginner path the other three keep — but
 * without a layer bound as the COUNTDOWN there is nothing to start: no readout, no length, and
 * no runtime, because `assembleImportedSvg` emits the shared clock only when a field asks for it.
 * The buttons would appear on the control page and hold a clock that is not there.
 *
 * The gap is phrased as the CLICK that closes it rather than as the fact that is missing. The
 * choice is one section higher up, on the clock layer's own row, and a reader told "which layer
 * is the clock" would look for a picker in front of them that does not exist.
 */
function timerBindingGaps(draft: SvgImportDraft, timer: SvgTimerDraft): string[] {
  const gaps: string[] = [];
  const on = draft.svgFields.filter((f) => f.on);
  if (!on.some((f) => f.kind === 'countdown')) {
    gaps.push('which layer is the clock (set it to “Countdown” in the list above)');
  }
  // ONE LAYER, ONE JOB — the poll's rule, for the poll's reason: a layer carries ONE id, so the
  // second stamp overwrites the first and the role that lost is simply never painted. Silently.
  const picked = [timer.bar, timer.warning, timer.paused, timer.expired].filter(Boolean);
  if (new Set(picked).size !== picked.length) gaps.push('one layer is picked for two things');
  return gaps;
}

/** One hidden layer's use as a switch or as an option of a choice, as the mapping step holds it. */
export interface SvgExtraDraft {
  /** The group candidate id. */
  candidateId: string;
  use: 'switch' | 'choice';
  /** The switch's name, or the choice OPTION's label - the operator's word for it. */
  name: string;
  /** The choice's name (the section its buttons sit under). Switches carry none. */
  group?: string;
}

/** The clock as the step holds it. */
export interface SvgClockDraft {
  /** The text row that shows the time. */
  candidateId: string;
  mode: DesignSvgClock['mode'];
  /** The artwork revision it was chosen on (`svgSourceRevision`). Row ids are positions in that
   *  markup, so on any other artwork the clock reads as none: a drop never carries it onto a
   *  layer the author did not pick, and the same file dropped again keeps it. */
  revision: string;
  /** A target time's resolved instant (control/clockTarget.ts `formatClockTarget`). Picking
   *  Target time proposes one (the next whole hour), so the picker never offers a clock with
   *  nothing to count to. */
  target?: string;
  /** The target's date was proposed, never typed: a time typed alone takes its next occurrence. */
  targetProposed?: boolean;
}

/** The switches and choices the drop proposes from the two prefixes, named by their layers. */
function proposeSvgExtras(svg: SvgImportResult): SvgExtraDraft[] {
  return proposeExtras(svg).map(({ candidateId, prefix }) =>
    prefix.kind === 'switch'
      ? { candidateId, use: 'switch' as const, name: prefix.name }
      : { candidateId, use: 'choice' as const, name: prefix.option, group: prefix.group },
  );
}

/** The graphic's default name from the dropped file's: `quiz-board.svg` is "Quiz board". A
 *  second unnamed import used to be called "Imported SVG design" like the first and replace it
 *  in the production by name (row E's walk, 2026-09-21); the file's own name is the one thing the
 *  student already chose. Blank when the file has no name to give. */
export function graphicNameFromFile(fileName: string): string {
  const stem = fileName.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return stem ? stem.charAt(0).toUpperCase() + stem.slice(1) : '';
}

/** A hidden layer's display name for the extras section: the prefix stripped, else the label. */
export function extraLayerName(label: string): string {
  const prefix = extraPrefixOf(label);
  if (!prefix) return label;
  return prefix.kind === 'switch' ? prefix.name : prefix.option;
}

/**
 * The switches and choices as the generator wants them. A switch needs its layer; a choice needs
 * a name and at least two options - one option is a switch spelled longer, and it is dropped
 * rather than compiled into a choice with one button. Absent when there are none, so an untouched
 * import builds the bytes it built before the question existed.
 */
function svgExtrasOptions(draft: SvgImportDraft): DesignSvgExtra[] | undefined {
  const exists = (id: string) => draft.designSvg?.groups.some((g) => g.id === id) ?? false;
  const out: DesignSvgExtra[] = [];
  // ONE NAME PER PART. Each extra's buttons and group are named after it, case and punctuation
  // aside, so two hidden layers both called "Sponsor" would be one name twice, which the compiler
  // refuses. The later one is numbered, as a choice's options are (`optionKey`). The clock is
  // named first: a choice called "Clock" with a Start option would otherwise share its button.
  const token = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const clock = svgClockOption(draft);
  const taken = new Set<string>(clock ? [token(clock.name)] : []);
  const unique = (name: string): string => {
    let next = name;
    for (let n = 2; taken.has(token(next)); n++) next = `${name} ${n}`;
    taken.add(token(next));
    return next;
  };
  for (const e of draft.svgExtras) {
    if (e.use === 'switch' && exists(e.candidateId) && e.name.trim()) out.push({ kind: 'switch', name: unique(e.name.trim()), layer: e.candidateId });
  }
  const groups = new Map<string, { label: string; layer: string }[]>();
  for (const e of draft.svgExtras) {
    if (e.use !== 'choice' || !exists(e.candidateId) || !e.group?.trim() || !e.name.trim()) continue;
    const list = groups.get(e.group.trim()) ?? [];
    list.push({ label: e.name.trim(), layer: e.candidateId });
    groups.set(e.group.trim(), list);
  }
  // The option drawn VISIBLE is where the choice starts (an alert level's resting level), so it is
  // never empty on air. Only when exactly one is: all hidden is the empty start every choice had,
  // and two or more shown is artwork left open for editing, which says nothing.
  const shown = (id: string) => draft.designSvg?.groups.find((g) => g.id === id)?.hidden === false;
  for (const [name, options] of groups) {
    if (options.length < 2) continue;
    const visible = options.filter((o) => shown(o.layer));
    out.push({ kind: 'choice', name: unique(name), options, ...(visible.length === 1 ? { initial: visible[0].layer } : {}) });
  }
  if (clock) out.push(clock);
  return out.length > 0 ? out : undefined;
}

/**
 * The rows a CLOCK may show its time on: the ticked text rows whose sample reads as a time. None
 * at all beside the old countdown, whether it is the behaviour, the moments the file drew for it
 * (the names propose it) or a row bound as one: one clock engine per graphic. The mapping step
 * offers exactly these, and the graphic carries a clock only on one of them, so a clock the step
 * no longer shows is never built behind the author's back.
 */
export function svgClockRows(draft: SvgImportDraft): SvgFieldDraft[] {
  if (draft.svgBehaviour?.kind === 'timer' || svgCountdownDrawn(draft.designSvg)) return [];
  if (draft.svgFields.some((f) => f.on && f.kind === 'countdown')) return [];
  const driven = pollDrivenLayers(draft.svgBehaviour);
  return draft.svgFields.filter((f) => f.on && f.clock && svgClockTakes(f) && !driven.has(f.candidateId));
}

/** Whether the file drew the moments only the countdown paints: its names propose it, read the way
 *  the drop reads them. */
export function svgCountdownDrawn(svg: SvgImportResult | null): boolean {
  return !!svg && bestProposal({ ...svg, candidates: svg.candidates.filter((c) => !c.outsideCanvas) })?.recipe === 'countdown';
}

/**
 * WHETHER THE OLD COUNTDOWN IS IN USE, so a clock-shaped row still offers its kind (#1876). A new import has one clock
 * choice, the Clock; the row-level Countdown is the old engine, kept only where it is already in
 * use: a row of this draft is bound as one, the countdown behaviour is held, the file drew the
 * moments only it paints (`svgCountdownDrawn`), or the name this walk saves under holds a saved
 * graphic that runs it (`savedOver`, read by `svgSavedOver`), so a reimport can bind it again.
 * An unticked countdown row counts: unticking is not a change of mind about the engine.
 */
export function svgCountdownInUse(
  draft: SvgImportDraft,
  savedOver: SpxTemplate | null,
  /** `svgCountdownDrawn(draft.designSvg)`, which a caller re-rendering on every row edit caches. */
  drawn: boolean = svgCountdownDrawn(draft.designSvg),
): boolean {
  return (
    draft.svgFields.some((f) => f.kind === 'countdown') ||
    draft.svgBehaviour?.kind === 'timer' ||
    drawn ||
    (!!savedOver && runsOldCountdown(savedOver))
  );
}

/** Whether the Clock can show this row's time: minutes and seconds only (`CLOCK_TIME`). A
 *  clock-shaped row it cannot take ("1:05:00") keeps the old Countdown kind as its one clock
 *  choice, so no clock-shaped layer is left without one (#1876). */
export function svgClockTakes(f: Pick<SvgFieldDraft, 'sample'>): boolean {
  return CLOCK_TIME.test(f.sample.trim());
}

/** The saved graphic a save under `name` would write over, as Finish reads it (`librarySaveEffect`
 *  with no record made yet), or null. Read without the walk's own record on purpose: a walk that
 *  already saved and is then renamed onto a countdown graphic's name is offered the kind it would
 *  not need, never denied one it does. */
export function svgSavedOver(name: string): SpxTemplate | null {
  if (!name.trim()) return null;
  const target = librarySaveEffect(graphicNameIndex(), name, null).targetId;
  return target ? graphicById(target)?.template ?? null : null;
}

/** Whether the save would write over an imported graphic with no buttons of its own (a Clock's
 *  aside, which is a part beside any type). */
export function savedOverRunsNothing(name: string): boolean {
  const saved = svgSavedOver(name);
  if (!saved || !artOf(parseHtml(saved.html))) return false;
  const machine = parseAnimData(saved.js)?.machine;
  return !machine || allOperatorEvents(machine).every((e) => e.startsWith(`${CLOCK_NAME}_`));
}

/**
 * T10: the target a clock would store at `now`. A dated one is a fixed instant as stored (T2: a past
 * one stays expired). An undated one (the first proposal, or a time typed alone: `targetProposed`)
 * is a wall time until the graphic is built: once its stored instant is behind `now`, it moves to
 * the next occurrence. One the clocks skip or repeat by then keeps its stored instant (T4: no
 * silent choice), which the import step shows as past; a repeat is asked again on Finish
 * (`svgClockFold`), and a skipped time is corrected on Finish (`svgClockGap`). No door builds
 * either unresolved target.
 */
export function svgClockTarget(clock: Pick<SvgClockDraft, 'target' | 'targetProposed'>, now: number): string | undefined {
  const stored = parseClockTarget(clock.target);
  if (!stored) return undefined;
  if (!clock.targetProposed || stored.at > now) return clock.target;
  const r = resolveClockTarget({ time: stored.time, zone: stored.zone }, now);
  return r.kind === 'resolved' ? formatClockTarget(r) : clock.target;
}

/** The clock as the graphic carries it, or null. A target time carries its instant once resolved,
 *  as of `now` (T10): the build's own moment, unless a caller pins one. */
export function svgClockOption(draft: SvgImportDraft, now: number = Date.now()): DesignSvgClock | null {
  const clock = draft.svgClock;
  if (!clock || !draft.designSvg || clock.revision !== svgSourceRevision(draft.designSvg.markup)) return null;
  if (!svgClockRows(draft).some((f) => f.candidateId === clock.candidateId)) return null;
  const option: DesignSvgClock = { kind: 'clock', name: CLOCK_NAME, field: clock.candidateId, mode: clock.mode };
  const target = clock.mode === 'target-time' ? svgClockTarget(clock, now) : undefined;
  return target ? { ...option, target } : option;
}

/** The undated target's stored wall time, for a clock that counts to one; or null. */
function undatedTarget(draft: SvgImportDraft): ReturnType<typeof parseClockTarget> {
  const clock = draft.svgClock;
  return clock?.mode === 'target-time' && clock.targetProposed ? parseClockTarget(clock.target) : null;
}

/** #1898: the DST fold an UNDATED target has passed into by `now`: its stored instant is gone and
 *  the next occurrence of its wall time happens twice. Finish asks which (owner: never pick one
 *  silently, never build the passed instant), so this is null for any other clock. */
export function svgClockFold(draft: SvgImportDraft, now: number): Extract<ClockTargetResolution, { kind: 'fold' }> | null {
  const stored = undatedTarget(draft);
  if (!stored || stored.at > now || !svgClockOption(draft, now)) return null;
  const r = resolveClockTarget({ time: stored.time, zone: stored.zone }, now);
  return r.kind === 'fold' ? r : null;
}

/** #2118: a skipped next occurrence needs a new time, rather than the passed stored instant. */
export function svgClockGap(draft: SvgImportDraft, now: number): Extract<ClockTargetResolution, { kind: 'gap' }> | null {
  const stored = undatedTarget(draft);
  if (!stored || stored.at > now || !svgClockOption(draft, now)) return null;
  const r = resolveClockTarget({ time: stored.time, zone: stored.zone }, now);
  return r.kind === 'gap' ? r : null;
}

/** The next moment an undated target's question or readback can change: its next resolved
 *  occurrence, or, while a fold is asked, when the earlier one has gone (T1). A skipped time is
 *  rechecked while its local date can advance. Null when nothing will change. */
export function svgClockFoldWake(draft: SvgImportDraft, now: number): number | null {
  const stored = undatedTarget(draft);
  if (!stored) return null;
  if (stored.at > now) return stored.at;
  const fold = svgClockFold(draft, now);
  if (fold) return fold.earlier;
  if (svgClockGap(draft, now)) return now + 15_000;
  const next = resolveClockTarget({ time: stored.time, zone: stored.zone }, now);
  return next.kind === 'resolved' && next.at > now ? next.at : null;
}

/** The clock with a fold answered, still undated as the import step stores it. Null unless the
 *  chosen instant is still one of the two offered and still ahead: an answer is never swapped for
 *  the other. Like any undated target it is a wall time, so once the earlier one has gone its
 *  next occurrence is the repeat (T1), as on the import step. */
export function svgClockWithFold(clock: SvgClockDraft, at: number, now: number): SvgClockDraft | null {
  const stored = parseClockTarget(clock.target);
  if (!stored) return null;
  const fold = resolveClockTarget({ time: stored.time, zone: stored.zone }, now);
  if (fold.kind !== 'fold' || (at !== fold.earlier && at !== fold.later)) return null;
  const r = resolveClockTarget({ time: stored.time, zone: stored.zone, fold: at === fold.earlier ? 'earlier' : 'later' }, now);
  return r.kind === 'resolved' && !r.expired ? { ...clock, target: formatClockTarget(r), targetProposed: r.proposed } : null;
}

/** What a behaviour does, in the words the summaries print: the recipe's own verbs, except a
 *  countdown that waits for Start, whose Take does not start it. */
export function behaviourVerbs(behaviour: SvgBehaviourDraft, verbs: string): string {
  return behaviour.kind === 'timer' && behaviour.manualStart ? 'it waits for Start, and you hold it' : verbs;
}

/** One line saying what the graphic DOES, for the Finish step and the mapping step's summary. */
export function behaviourSummary(draft: SvgImportDraft): string {
  const parts: string[] = [];
  const behaviour = draft.svgBehaviour;
  if (behaviour) {
    const recipeId = behaviour.kind === 'poll' ? 'vote' : behaviour.kind === 'timer' ? 'countdown' : behaviour.kind === 'recipe' ? behaviour.recipe : behaviour.kind;
    const words = BEHAVIOUR_WORDS[recipeId];
    parts.push(words ? `${words.name.toLowerCase()}: ${behaviourVerbs(behaviour, words.verbs)}` : behaviour.kind);
    if (behaviour.kind === 'quiz') {
      // The moments a quiz can show, and how many the designer drew - the rest wear NoaCG's own
      // look (docs/SVG_STATES_FROM_ARTWORK.md §5.2 asked for exactly this row).
      // A no-Lock board never reaches its Locked in moment, so it is not one of them.
      const lock = quizHasNoLock(behaviour.options) ? 0 : 1;
      const drawn = behaviour.rows.reduce((n, r) => n + [r.selected, r.correct, r.wrong].filter(Boolean).length, 0) + (lock && behaviour.locked ? 1 : 0);
      const total = behaviour.rows.length * 3 + lock;
      parts.push(drawn === total ? 'every moment drawn' : `${drawn} of ${total} moments drawn, the rest use NoaCG’s own look`);
    }
  }
  const extras = svgExtrasOptions(draft) ?? [];
  const switches = extras.filter((e) => e.kind === 'switch');
  const choices = extras.filter((e) => e.kind === 'choice');
  if (switches.length > 0) parts.push(`${switches.length} ${switches.length === 1 ? 'switch' : 'switches'}`);
  for (const c of choices) if (c.kind === 'choice') parts.push(`a choice, ${c.name} (${c.options.map((o) => o.label).join(', ')})`);
  const clock = extras.find((e) => e.kind === 'clock');
  if (clock?.kind === 'clock') parts.push(CLOCK_MODES.find((m) => m.mode === clock.mode)?.summary ?? 'a clock');
  return parts.join(' · ');
}

/**
 * The bound behaviour as the generator wants it.
 *
 * The quiz resolves its candidate ids to FIELD INDICES against the rows that are actually on; the
 * poll and the timer pass candidate ids straight through, because none of their layers is an
 * operator field.
 *
 * Returns null unless the binding is usable — `behaviourBindingGaps` is the one place that
 * decides, so the step can SAY what is missing with the same rule that drops it.
 */
function svgBehaviourOption(draft: SvgImportDraft): DesignSvgBehaviour | null {
  const behaviour = draft.svgBehaviour;
  if (!behaviour) return null;
  if (behaviourBindingGaps(draft).length > 0) return null;
  if (behaviour.kind === 'poll') {
    return {
      kind: 'poll',
      question: behaviour.question || undefined,
      rows: behaviour.rows.map((r) => ({
        label: r.label || undefined,
        bar: r.bar || undefined,
        value: r.value || undefined,
        winner: r.winner || undefined,
        // Additive: a row with no count drawn writes no key, so a board without one builds the
        // bytes it built before the count existed.
        ...(r.count ? { count: r.count } : {}),
      })),
      total: behaviour.total || undefined,
      badge: behaviour.badge || undefined,
      ...(behaviour.ring ? { ring: behaviour.ring } : {}),
      ...(behaviour.figures ? { options: { figures: true } } : {}),
    };
  }
  if (behaviour.kind === 'timer') {
    return {
      kind: 'timer',
      bar: behaviour.bar || undefined,
      warning: behaviour.warning || undefined,
      paused: behaviour.paused || undefined,
      expired: behaviour.expired || undefined,
      ...(behaviour.manualStart ? { options: { manualStart: true } } : {}),
    };
  }
  // The SAME list `svgDesignOptions` mints field ids from: ticked, less the layers the behaviour
  // writes. Counted over every ticked row instead, a standings table's points index past its
  // position numbers and lands on the next row's name.
  const driven = pollDrivenLayers(behaviour);
  const on = draft.svgFields.filter((f) => f.on && !driven.has(f.candidateId));
  const indexOf = (candidateId: string): number => on.findIndex((f) => f.candidateId === candidateId);
  if (behaviour.kind === 'recipe') {
    const recipe = recipeById(behaviour.recipe);
    const rows = behaviour.rows ?? [];
    // Positional keys, as the quiz's letters and the score's numbers are: the row's place in the
    // list is its key, whatever the layer was called.
    const keys = recipe?.rows ? rowKeys(recipe.rows.keys, rows.length) : [];
    const picked = (map: Record<string, string> | undefined): Record<string, string> =>
      Object.fromEntries(Object.entries(map ?? {}).filter(([, id]) => !!id));
    const perRow = <T,>(pick: (row: SvgRecipeRow) => Record<string, T>): Record<string, Record<string, T>> => {
      const out: Record<string, Record<string, T>> = {};
      rows.forEach((row, i) => {
        for (const [role, value] of Object.entries(pick(row))) {
          (out[role] ??= {})[keys[i]] = value;
        }
      });
      return out;
    };
    const fields: NonNullable<DesignSvgRecipeBehaviour['fields']> = {
      ...Object.fromEntries(Object.entries(picked(behaviour.fields)).map(([role, id]) => [role, indexOf(id)])),
      ...perRow((row) => Object.fromEntries(Object.entries(picked(row.fields)).map(([role, id]) => [role, indexOf(id)]))),
    };
    const styled = styledCreditsOf(behaviour);
    // Fixed-artwork credits only: the whole file rolls as one picture (Rules R8). Additive, so an
    // answer of the credits text saves the binding it always did.
    const wholeArtwork = creditsRollsAll(behaviour, hasPictureField(draft)) ? { wholeArtwork: true as const } : {};
    return {
      kind: 'recipe',
      recipe: behaviour.recipe,
      layers: { ...picked(behaviour.layers), ...perRow((row) => picked(row.layers)) },
      ...(Object.keys(fields).length > 0 ? { fields } : {}),
      ...(keys.length > 0 ? { rows: keys } : {}),
      // New Credits imports preserve the complete text artwork. An old saved DesignSvg without
      // this additive marker still assembles its editable roll; no second import option is shown.
      // Credits drawn as separate role and name layers, in a layout the styled engine renders,
      // save that binding instead (the step read it off the drawing): never both. Kept as fixed
      // artwork by the author's choice, they save the artwork roll naming every other layer of
      // the block, so the whole drawing scrolls (#1958).
      ...(styled && !behaviour.creditsArtwork
        ? { credits: styled, ...(Object.keys(behaviour.options).length > 0 ? { options: behaviour.options } : {}) }
        : styled
        ? { options: { ...behaviour.options, artwork: true }, artworkLayers: styled.anchors.map((a) => a.candidateId).filter((id) => id !== behaviour.fields?.credits), ...wholeArtwork }
        : behaviour.recipe === 'credits'
        ? { options: { ...behaviour.options, artwork: true }, ...wholeArtwork }
        : Object.keys(behaviour.options).length > 0 ? { options: behaviour.options } : {}),
    };
  }
  if (behaviour.kind === 'score') {
    return {
      kind: 'score',
      rows: behaviour.rows.map((r) => ({
        name: indexOf(r.name),
        score: indexOf(r.score),
        flash: r.flash || undefined,
      })),
      final: behaviour.final || undefined,
    };
  }
  const question = indexOf(behaviour.question);
  const answers = behaviour.answers.map(indexOf);
  return {
    kind: 'quiz',
    question,
    answers,
    rows: behaviour.rows.slice(0, answers.length).map((r) => ({
      selected: r.selected || undefined,
      correct: r.correct || undefined,
      wrong: r.wrong || undefined,
      // Only where a Row is drawn, so a board without one saves exactly what it did.
      ...(r.row ? { row: r.row } : {}),
    })),
    locked: behaviour.locked || undefined,
    ...(behaviour.options && Object.keys(behaviour.options).length > 0 ? { options: behaviour.options } : {}),
  };
}

/**
 * The drawings a behaviour's moments may be picked from: named groups AND rectangles.
 *
 * THE NAME IS THE SCORE BOARD'S ONLY BECAUSE IT GOT HERE FIRST. The countdown's four pickers read
 * exactly this list too, and so would any behaviour after it: "every drawing in the file" is not
 * a score-board question. Left as it is rather than renamed in this pass, because the rename
 * would touch the mapping step in a dozen places while another session held that file
 * (2026-09-05; that session's handoff was drained on 2026-09-08).
 *
 * ONE POOL, READ BY BOTH DOORS. The mapping step's picker offers exactly this list and the
 * proposal above searches exactly this list, because a proposal that can pick something the
 * picker cannot show is a lie the author cannot correct: the row binds a layer, the select
 * renders "not drawn", and touching the select loses the binding for good. A point flash drawn as
 * one coloured `<rect>` is the ordinary case that hits it - the poll's bar picker offers both
 * inventories for the same reason.
 */
export function scoreDrawnPool(svg: Pick<SvgImportResult, 'groups' | 'shapes'>): { id: string; label: string; hidden?: boolean }[] {
  return [...svg.groups, ...svg.shapes];
}

/** The text layers a behaviour may bind: every one the file draws but those the author took off
 *  the artwork (#784), since the vote would write into a layer nobody can see. */
export function svgBehaviourTextLayers(
  draft: Pick<SvgImportDraft, 'designSvg' | 'svgFields' | 'svgBehaviour'>,
): SvgImportResult['candidates'] {
  const written = pollDrivenLayers(draft.svgBehaviour);
  const gone = new Set(draft.svgFields.filter((f) => takenOff(f, written)).map((f) => f.candidateId));
  return (draft.designSvg?.candidates ?? []).filter((c) => !gone.has(c.id));
}

/**
 * WHAT THE FILL MAY DRAW ON (fieldAutoMap.ts), read by the mapping step and by `noacg scaffold
 * --svg` alike so the two cannot offer different layers. EXACTLY what the step's pickers offer,
 * for the reason `scoreDrawnPool` gives: a guess that picks something a box cannot show is a
 * binding the reader cannot correct. The quiz's and the score board's text is the ticked rows; the
 * vote's and any generic recipe's is every text layer; the quiz's drawings are groups only. A
 * hidden group already declared a switch or a choice is in use (`taken`), whatever the pickers say.
 */
export function svgFillInventory(
  draft: Pick<SvgImportDraft, 'designSvg' | 'svgFields' | 'svgBehaviour' | 'svgExtras'>,
  textLayers: SvgImportResult['candidates'],
): { text: FillLayer[]; drawn: FillLayer[]; taken: string[]; pickers: FillPicker[] } {
  const behaviour = draft.svgBehaviour;
  const rowsAreFields = behaviour?.kind === 'quiz' || behaviour?.kind === 'score';
  const text: FillLayer[] = rowsAreFields
    ? draft.svgFields.filter((f) => f.on).map((f) => ({ id: f.candidateId, label: f.title, numeric: f.numeric }))
    : textLayers.map((c) => ({ id: c.id, label: c.label, numeric: c.numeric }));
  const drawn: FillLayer[] = (
    behaviour?.kind === 'quiz' ? (draft.designSvg?.groups ?? []) : scoreDrawnPool(draft.designSvg ?? { groups: [], shapes: [] })
  ).map((g) => ({ id: g.id, label: g.label, hidden: g.hidden }));
  const taken = draft.svgExtras.map((e) => e.candidateId);
  // The credits' box is the roll's own frame, never a picker (BehaviourSection `genericRoles`).
  const pickers = behaviour
    ? pickersOf(behaviour, text).filter((p) => recipeIdOf(behaviour) !== 'credits' || p.role !== 'box')
    : [];
  return { text, drawn, taken, pickers };
}

/**
 * PROPOSE a behaviour from the layer names - the accelerator, never the requirement
 * (templates/behaviours/naming.ts: one tokenizer, one scorer over every recipe's words).
 *
 * The mapping step's pickers are the road anyone can walk; this is door B sitting behind them: a
 * designer who names layers the obvious way ("Question", "Answer A", "A selected", "Team 1",
 * "Bar 1") opens the step with every picker already filled and nothing to do. Naming NOTHING
 * costs a few clicks per row and no correctness, which is the line the MXMZ lesson draws - a
 * convention may pay you, it may never gate you (docs/private/competitors/COMPETITOR_MXMZ.md §3).
 *
 * Returns null when the names carry no distinctive evidence of any behaviour, so an ordinary
 * import is never nudged toward one it does not want. The four DRAFT shapes below are the mapping
 * step's own vocabulary; the proposal itself is one binding, whichever recipe won.
 */
export function proposeSvgBehaviour(svg: SvgImportResult): SvgBehaviourDraft | null {
  const best = bestProposal(svg);
  if (!best) return null;
  const one = (map: ProposedBinding['fields'], role: string): string => (typeof map[role] === 'string' ? (map[role] as string) : '');
  const per = (map: ProposedBinding['fields'], role: string, key: string): string => {
    const value = map[role];
    return value && typeof value === 'object' ? (value[key] ?? '') : '';
  };
  const keys = best.rows;
  if (best.recipe === 'quiz') {
    return {
      kind: 'quiz',
      question: one(best.fields, 'question'),
      answers: keys.map((key) => per(best.fields, 'answer', key)),
      rows: keys.map((key) => {
        const row = per(best.layers, 'answer.row', key);
        return {
          selected: per(best.layers, 'answer.selected', key),
          correct: per(best.layers, 'answer.correct', key),
          wrong: per(best.layers, 'answer.wrong', key),
          ...(row ? { row } : {}),
        };
      }),
      locked: one(best.layers, 'locked'),
    };
  }
  if (best.recipe === 'score') {
    return {
      kind: 'score',
      rows: keys.map((key) => ({
        name: per(best.fields, 'team', key),
        score: per(best.fields, 'score', key),
        flash: per(best.layers, 'team.flash', key),
      })),
      final: one(best.layers, 'final'),
    };
  }
  if (best.recipe === 'countdown') {
    return {
      kind: 'timer',
      bar: one(best.layers, 'bar'),
      warning: one(best.layers, 'warning'),
      paused: one(best.layers, 'paused'),
      expired: one(best.layers, 'expired'),
    };
  }
  if (best.recipe !== 'vote') {
    // Every other recipe is held generically - the meter, the survey board, whatever comes next:
    // its graphic-level picks by role, and one row per key the proposal found.
    const layers: Record<string, string> = {};
    const fields: Record<string, string> = {};
    for (const [role, value] of Object.entries(best.layers)) if (typeof value === 'string') layers[role] = value;
    for (const [role, value] of Object.entries(best.fields)) if (typeof value === 'string') fields[role] = value;
    const rows: SvgRecipeRow[] = keys.map((key) => ({
      fields: Object.fromEntries(Object.entries(best.fields).flatMap(([role, value]) => (typeof value === 'object' && value[key] ? [[role, value[key]]] : []))),
      layers: Object.fromEntries(Object.entries(best.layers).flatMap(([role, value]) => (typeof value === 'object' && value[key] ? [[role, value[key]]] : []))),
    }));
    return {
      kind: 'recipe',
      recipe: best.recipe,
      layers,
      ...(Object.keys(fields).length > 0 ? { fields } : {}),
      ...(rows.length > 0 ? { rows } : {}),
      options: {},
    };
  }
  const ring = one(best.layers, 'ring');
  return {
    kind: 'poll',
    question: one(best.layers, 'question'),
    rows: keys.map((key) => ({
      label: per(best.layers, 'option', key),
      bar: per(best.layers, 'bar', key),
      value: per(best.layers, 'percent', key),
      winner: per(best.layers, 'winner', key),
      // Only where a count is drawn, so a board without one proposes exactly what it did.
      ...(per(best.layers, 'count', key) ? { count: per(best.layers, 'count', key) } : {}),
    })),
    total: one(best.layers, 'total'),
    badge: one(best.layers, 'badge'),
    // Only where a ring is drawn, so a board without one proposes exactly what it did.
    ...(ring ? { ring } : {}),
  };
}

/**
 * The Text step's placed fields, realized. Runs after the erase seeds so field numbering
 * reads top of the flow first; every spec goes through the editor's own transforms, which
 * is what keeps "the position shown in the wizard" and "the final editor/preview/export"
 * one and the same thing by construction.
 */
function withDesignFieldSpecs(template: SpxTemplate, draft: SvgImportDraft): SpxTemplate {
  if (draft.designFields.length === 0) return template;
  // The shared applier (blocks/designFields.ts) - the same sequence the Pro reconstruction
  // compiler runs, so a placed spec means one thing everywhere.
  return applyPlacedFieldSpecs(template, draft.designFields);
}

/**
 * The outlined-text stand-ins of an imported SVG (docs/SVG_IMPORT_PLAN.md §1.A). The
 * generator has already hidden each chosen group; here the HTML field that replaces it is
 * placed over the group's measured box through the SAME addPlacedLine transform the erase
 * seeds and the Data tab use — so the field is an ordinary placed line (draggable, restylable,
 * fit-capped) and the preview, the editor and every export agree on it by construction.
 *
 * The measurements are the mapping step's (SvgOutlineDraft.box): the glyph shapes' bounds,
 * cap height and fill. Nothing reconstructs the typeface — outlines carry none — so the
 * text arrives in the project's heading face, at the size, place, colour and alignment the
 * shapes had. The sizing rules are withEraseSeedFields's, for the same reasons it states.
 */
function withSvgOutlineFields(
  template: SpxTemplate,
  draft: SvgImportDraft,
  // PREVIEW ONLY (see WizardOptions.previewMarkers): the stand-in wears the replaced group's
  // candidate marker, so the mapping step's hover highlight points at the live text rather
  // than at shapes the template has hidden. The group itself gives its marker up for this
  // (templates/importedDesign/svg.ts `bindSvgMarkup`), so exactly one node ever answers.
  markers = false,
): SpxTemplate {
  const svg = draft.designSvg;
  if (!svg) return template;
  let next = template;
  for (const row of draft.svgOutlines) {
    if (!row.on || !row.box) continue;
    const box = row.box;
    const title = row.title.trim() || 'Text';
    const sample = row.sample.trim() || title;
    // Cap-top to baseline is ~0.72 em; bounded by the width (a logo-shaped group would seed
    // type its slot could never hold) and by half the artwork's height. The width bound is
    // judged against the short field NAME, as the raster seed does — never the sample: a
    // long sample is the shrink runtime's business at play time, and sizing the design down
    // for it would make every real outlined title arrive small.
    const fits = box.width / (0.55 * Math.max(4, title.length));
    const fontSize = Math.max(
      10,
      Math.min(Math.round(box.capHeight / 0.72), Math.round(fits), Math.round(svg.height * 0.5)),
    );
    // Centred text drifts the moment a name of another length arrives unless it is anchored
    // at its middle — the centre rule withEraseSeedFields uses, against the artwork's width.
    const centre = box.x + box.width / 2;
    const align =
      Math.abs(centre - svg.width / 2) <= svg.width * 0.045 ? 'center' as const
      : centre < svg.width / 2 ? 'left' as const
      : 'right' as const;
    const anchorX = align === 'center' ? centre : align === 'right' ? box.x + box.width : box.x;
    const added = addPlacedLine(next, {
      title,
      // A sample the user typed as a plain figure (a score, a year) becomes a number field,
      // the same proposal a bound text layer gets from its own content.
      ftype: looksNumeric(sample) && !dottedTime(sample, title) ? 'number' : 'textfield',
      text: sample,
      ...(row.color ? { color: row.color } : {}),
      // line-height 1 makes the box exactly one em tall; the ink starts ~0.1 em below its top.
      lineHeight: 1,
      at: { x: Math.round(anchorX), y: Math.round(box.y - fontSize * 0.1) },
      fontSize,
      align,
      // The slot is the room the outlined text had, from its own anchor, plus the side
      // bearings — type occupies a hair more than it paints.
      maxWidth: Math.max(64, Math.round((align === 'center' ? box.width * 2 : box.width) + fontSize * 0.12)),
    });
    if (!added) continue;
    next = added.template;
    if (markers) {
      const wrapperId = `fw${added.fieldId.slice(1)}`;
      next = {
        ...next,
        html: next.html.replace(
          `id="${wrapperId}"`,
          `id="${wrapperId}" ${SVG_CANDIDATE_ATTR}="${row.candidateId}"`,
        ),
      };
    }
  }
  return next;
}

// ── THE DROP AND THE CLEAR ──────────────────────────────────────────────────────────────────
// What the wizard shell patches into its draft when an SVG is dropped and when it is taken
// back. One function each, so the shell, the corpus harness (scripts/svg-import-passes.test.mjs)
// and every test that builds an import "as the wizard would" build the same draft.

/** The draft as it stood before a drop or a clear: what decides the graphic's name. */
/** What a drop is told about the draft it lands on. The answers are optional: only a drop of
 *  the SAME artwork reads them (`svgKeptOnRedrop`), and a caller with none gets a fresh drop. */
type SvgDropPrevious = Pick<WizardDraft, 'name' | 'designSvg'> &
  Partial<Pick<WizardDraft, Extract<keyof SvgImportDraft, `svg${string}`> | 'designFields' | 'animation'>>;

/** Every key a drop sets, so leaving one out does not compile: the whole slice but the raster
 *  road's baked-text answer, and the wizard-level keys that make the draft an imported design. */
type SvgDropPatch = Omit<SvgImportDraft, 'designKeepBakedText'> &
  Required<Pick<DraftPatch, 'importedImages' | 'name' | 'category' | 'variantId' | 'lines' | 'zone' | 'animation'>>;

/** The SVG road's own keys: the artwork and each `svg*` answer the mapping step gives. */
type SvgSlice = Pick<SvgImportDraft, 'designSvg' | Extract<keyof SvgImportDraft, `svg${string}`>>;

/** Every key a clear resets: the whole SVG slice and the keys that made the draft an imported
 *  design. */
type SvgClearPatch = SvgSlice & Required<Pick<DraftPatch, 'name' | 'category' | 'variantId'>>;

/** THE EMPTY SVG SLICE: no artwork and no answers. A fresh draft, a clear and a raster drop all
 *  start from it, so a new `svg*` key does not compile until it has an empty value here, and
 *  none of the three can keep a stale one. Fresh arrays on every call, so no two drafts share
 *  one. */
export function emptySvgSlice(): SvgSlice {
  return { designSvg: null, svgFields: [], svgImages: [], svgOutlines: [], svgBehaviour: null, svgExtras: [], svgStretch: { on: false, shapeId: null }, svgSmallest: undefined, svgFonts: [] };
}

/**
 * THE ANSWERS A DROP GIVES this artwork: its rows, ticked as the reader offers them, and the
 * behaviour proposed from the layer names. Pure over the reader's result, and the width and
 * height the drop fits play no part, so `svgDraftWithProposal` recomputes exactly these from
 * `designSvg` as the reference an untouched draft equals (docs/work-specs/jev-svg-import, row 5).
 */
function svgDropAnswers(result: SvgImportResult): Pick<SvgImportDraft, 'svgFields' | 'svgImages' | 'svgOutlines' | 'svgBehaviour'> {
  // A behaviour PROPOSED from the layer names, never required
  // (docs/GRAPHIC_BEHAVIOUR_PLAN.md). Proposed before the fields because the FIELDS
  // have to be able to see it: a proposed countdown needs its clock layer bound as
  // one, which is a choice in the field list rather than in the behaviour's own
  // pickers (`armTimerClock`, and it is the same call the mapping step's picker
  // makes). Every other behaviour leaves the fields exactly as they were.
  const proposed = proposeSvgBehaviour({ ...result, candidates: result.candidates.filter(c => !c.outsideCanvas) });
  const written = pollDrivenLayers(proposed);
  const furniture = (c: { id: string; drawing: boolean }) => c.drawing && !written.has(c.id);
  const titles = seededTitles(result.candidates);
  return {
    // EVERY detected text starts ON (plan §2, zero clicks). The `f:` prefix
    // says "this is definitely a field" and names it — it never says "and
    // nothing else is": one layer exported as `f:Competition` used to turn the
    // other six off, which reads as detection having missed them. The one
    // exception is the opposite prefix: `static:` is the designer saying this
    // text is furniture, so the row is offered UNTICKED with its words left as
    // drawn (a top ten's ten rank numerals, a bingo grid's numbers).
    // FURNITURE LAST: the drawn rows are listed after every field, in their own
    // order, so the Fields step opens on what the operator can change rather
    // than on four letter tiles under four plate headings (row E's walk,
    // 2026-09-21). Field ids are minted from the ticked rows, so nothing
    // downstream moves. A one-letter text the proposed behaviour WRITES (a
    // puzzle's tiles) is not furniture: it stays ticked and in place, so the
    // mapping step keeps showing it as the board's, never as "stays as drawn".
    svgFields: armTimerClock(
      [...result.candidates.filter((c) => !furniture(c)), ...result.candidates.filter(furniture)].map((c) => ({
        candidateId: c.id,
        on: !furniture(c) && !c.outsideCanvas,
        ...(c.outsideCanvas ? { whenOff: 'keep' as const } : {}),
        title: titles.get(c.id) ?? c.label,
        sample: c.sample,
        numeric: c.numeric,
        clock: c.clock,
        // Text until the user says otherwise — "22:40" may be the time of day.
        kind: 'text',
        ...(c.place ? { keepNudge: 'file' as const, ...c.place } : {}),
      })),
      proposed,
    ),
    // Pictures start OFF — inside a design they are usually the artwork
    // itself — unless the layer opted in by name (`f:`).
    svgImages: result.images.map((c) => ({
      candidateId: c.id,
      on: c.marked,
      title: c.label,
    })),
    // Outlined-text suspects start OFF (a logo is a group of paths too) —
    // unless named `f:`; the mapping step measures their boxes on its own
    // render, and the generator hides whichever the user ticks (plan §1.A).
    svgOutlines: result.outlines.map((c) => ({
      candidateId: c.id,
      on: c.marked,
      title: c.label,
      sample: c.label,
      box: null,
      color: null,
      looksLikeText: null,
    })),
    // Every picker in the mapping step is re-pickable, and a file that looks like
    // nothing in particular proposes nothing at all.
    svgBehaviour: proposed,
  };
}

/**
 * THE DRAFT A DROPPED SVG STARTS FROM: every answer the mapping step then opens on. The brand
 * is the shell's, as on every other road, and is patched over this.
 */
export function svgDraftFromImport(
  result: SvgImportResult,
  context: { resolution: { width: number; height: number }; previous: SvgDropPrevious },
): SvgDropPatch {
  const { resolution: res, previous } = context;
  // Fit-to-frame like the raster path: a larger canvas scales DOWN to the
  // frame (vector — nothing is lost); the viewBox in the markup is untouched,
  // only the design-space size the box is sized by changes.
  // A drawing of the frame's own shape from 720p up is the whole frame, whatever its size: the
  // empty space in it says where the graphic stands, so a smaller one scales UP to cover.
  const least = Math.min(res.width / 1.5, res.width > res.height ? 1280 : 720);
  const wholeFrame = result.width >= least && Math.abs((result.width * res.height) / (result.height * res.width) - 1) < 0.005;
  const fit =
    wholeFrame || result.width > res.width || result.height > res.height
      ? Math.min(res.width / result.width, res.height / result.height)
      : 1;
  // The rows and the behaviour: the answers a proposal may later replace (svgDropAnswers).
  const answers = svgDropAnswers(result);
  const fresh: SvgDropPatch = {
    designSvg: {
      ...result,
      width: wholeFrame ? res.width : Math.round(result.width * fit),
      height: wholeFrame ? res.height : Math.round(result.height * fit),
    },
    ...answers,
    // The switches and choices the names declare outright (`show:`, `choice:`).
    svgExtras: proposeSvgExtras(result),
    // THE HUG (plan §3) starts OFF here with the widest rectangle proposed;
    // the mapping step then MEASURES the rendered artwork and turns growth on
    // by itself where it is unambiguous (GOALS goal 5 - MapSvgFieldsStep
    // proposeBannerGrowth). The measurement needs layout, which a drop handler
    // does not have, so the decision lives there rather than here.
    svgStretch: { on: false, shapeId: result.shapes[0]?.id ?? null },
    // Boxes drawn on the previous file belong to it.
    svgAreas: undefined,
    // The step measures this drawing anew.
    svgTypeRead: undefined,
    // Bundled faces auto-match by family name; the mapping step offers the
    // Google fetch or an upload for the rest (plan §4).
    svgFonts: result.fonts.map((f) => ({
      family: f.family,
      lookup: f.lookup,
      weight: f.weight,
      // Matched on the LOOKUP name, so Illustrator's "Archivo-Bold" finds the
      // bundled Archivo it plainly is. The template still declares the face
      // under `family` — the name the artwork's own CSS asks for.
      fontId:
        FONTS.find((b) => fontNameKey(b.family) === fontNameKey(f.lookup))?.id ?? null,
      customFont: null,
    })),
    // A fresh drop answers nothing a proposal said about the artwork it replaces.
    svgApplied: undefined,
    // A fresh drop replaces any raster state from this walk.
    designArt: null,
    importedImages: [],
    designOriginal: null,
    designErases: [],
    designFields: [],
    // NAMED AFTER THE FILE until the Finish step is given a name: a name the
    // reader typed stays, and a name an earlier drop gave is replaced by this
    // drop's, so swapping quiz.svg for scoreboard.svg does not ship a scoreboard
    // called Quiz. Blank still falls back to the catalog name in `draftName`.
    name:
      previous.name.trim() && previous.name !== graphicNameFromFile(previous.designSvg?.fileName ?? '')
        ? previous.name
        : graphicNameFromFile(result.fileName ?? ''),
    category: 'imported-design',
    variantId: 'svg01',
    lines: [],
    zone: null,
    animation: { presetId: null, outPresetId: null },
  };
  return previous.svgFields?.length && previous.designSvg?.markup === result.markup ? svgKeptOnRedrop(fresh, previous) : fresh;
}

/**
 * THE SAME ARTWORK DROPPED AGAIN KEEPS THE READER'S DRAFT (docs/work-specs/jev-svg-import, row 6,
 * AC-20). The reader reads it again and finds exactly what it found before, so nothing it offers
 * is new, and every answer the reader gave stays: the rows, the behaviour, growth, fonts, the
 * fields they drew, the motion, and the reference a later proposal is measured against. A
 * proposal reaches the draft only through `svgDraftWithProposal`, which never overrides a
 * correction. Same markup is same revision: the reader's ids are positions in it, so every row
 * still names the layer it named, however alike two layers are. Different artwork is a fresh
 * drop; taking the SVG back first (`svgDraftCleared`) is how a reader starts this one over.
 */
function svgKeptOnRedrop(fresh: SvgDropPatch, previous: SvgDropPrevious): SvgDropPatch {
  return {
    ...fresh,
    svgFields: previous.svgFields ?? fresh.svgFields,
    svgImages: previous.svgImages ?? fresh.svgImages,
    svgOutlines: previous.svgOutlines ?? fresh.svgOutlines,
    svgBehaviour: previous.svgBehaviour ?? null,
    svgTypeRead: previous.svgTypeRead,
    svgExtras: previous.svgExtras ?? fresh.svgExtras,
    svgStretch: previous.svgStretch ?? fresh.svgStretch,
    svgFonts: previous.svgFonts ?? fresh.svgFonts,
    svgApplied: previous.svgApplied,
    designFields: previous.designFields ?? fresh.designFields,
    animation: previous.animation ?? fresh.animation,
  };
}

/**
 * THE DRAWING'S OWN TYPE, APPLIED ONCE (typeReading.ts), where the layer names gave nothing the
 * graphic can run. A sure reading becomes the behaviour and, like a proposal's, the reference
 * (rule A3): it is the importer's answer, never the author's correction. The rest wait as offers.
 */
export function svgTypeReadPatch(
  draft: SvgImportDraft,
  read: TypeReading[],
): Pick<SvgImportDraft, 'svgTypeRead'> & Partial<Pick<SvgImportDraft, 'svgBehaviour' | 'svgFields' | 'svgApplied'>> {
  const svg = draft.designSvg;
  const named = draft.svgBehaviour;
  if (!svg || (named && behaviourBindingGaps(draft).length === 0)) return { svgTypeRead: { offers: [] } };
  // Names that point at a type without completing it keep it: the drawing only fills what they
  // left empty, and any other type it reads as is an offer.
  const same = named && read.find((r) => r.recipe === recipeIdOf(named));
  const behaviour = named ? (same ? fillFromReading(named, same.behaviour) : null) : read.find((r) => r.sure)?.behaviour;
  if (!behaviour) return { svgTypeRead: { offers: read.filter((r) => r !== same).slice(0, 2) } };
  const svgFields = disarmTimerClock(draft.svgFields);
  const ref = svgReferenceOf(draft, svg);
  return {
    svgTypeRead: { offers: [] },
    svgBehaviour: behaviour,
    svgFields,
    svgApplied: { ...ref, behaviour, unresolved: [] },
  };
}

/** THE DRAFT WITH THE SVG TAKEN BACK: every answer the drop gave is cleared. The name the file
 *  gave goes with the file; a name the reader typed stays. */
export function svgDraftCleared(previous: SvgDropPrevious): SvgClearPatch {
  const fromFile = graphicNameFromFile(previous.designSvg?.fileName ?? '');
  return { ...emptySvgSlice(), variantId: null, category: null, name: previous.name === fromFile ? '' : previous.name };
}

// ── THE TWO DOORS THE SHARED DRAFT TAKES ────────────────────────────────────────────────────
// The drop and the clear above are what the shell calls; these two, with the empty slice a
// fresh draft starts from, are what `../draft/core.ts` calls, and deliberately the whole of it. Nine functions used to cross here, and the cost was
// not the count - it was that the CALLER held the knowledge joining them: which layers become
// numbered fields, and which order the template passes run in. Both facts now sit with the
// code that decides them, and adding a tenth answer to the mapping step changes one file.

/**
 * WHAT THE MAPPED SVG BECOMES (docs/SVG_IMPORT_PLAN.md): the whole `designSvg` option block,
 * or undefined outside the SVG road.
 *
 * THE FIELD LIST IS THE ONE THING HERE THAT IS ORDER-SENSITIVE. A field's id is its POSITION in
 * this filtered list, so the filter, the markup binding and the control page agree only while
 * exactly one place builds it. That is why the poll filter is applied here rather than by
 * unticking the row in the step: a layer a poll drives is a display target, and the round
 * writes its wording, its figure and its count. A second writer on the same node would have the
 * operator watching their own typing be overwritten.
 */
export function svgDesignOptions(draft: SvgImportDraft): DesignSvg | undefined {
  const svg = draft.designSvg;
  if (!svg) return undefined;
  const pollDriven = pollDrivenLayers(draft.svgBehaviour);
  return {
    markup: svg.markup,
    width: svg.width,
    height: svg.height,
    fields: draft.svgFields
      .filter((f) => f.on && !pollDriven.has(f.candidateId))
      .map((f) => ({
        candidateId: f.candidateId,
        title: f.title.trim() || 'Text',
        sample: f.sample,
        numeric: f.numeric,
        countdown: f.kind === 'countdown',
        // Both ABSENT unless set, for the same reason `hidden` is: an untouched import must
        // build the bytes it built before the alignment grid existed.
        ...(f.align ? { align: f.align } : {}),
        ...(f.keepNudge ? { nudge: f.keepNudge } : {}),
        ...(f.oneLine ? { oneLine: true } : {}),
        ...(f.max ? { max: f.max } : {}),
        ...(f.box && svgBoxExists(draft, f.box) ? { box: f.box } : {}),
      })),
    images: draft.svgImages
      .filter((f) => f.on)
      .map((f) => ({ candidateId: f.candidateId, title: f.title.trim() || 'Picture' })),
    // Only a MEASURED outline can be replaced: its field needs the box, and hiding the shapes
    // without a stand-in would simply lose the designer's text.
    outlines: draft.svgOutlines
      .filter((f) => f.on && f.box)
      .map((f) => ({ candidateId: f.candidateId })),
    // The layers the author said to take OFF the artwork. Left ABSENT where nobody said so,
    // rather than emitted empty: an untouched import must build the same bytes it built before
    // the question existed.
    hidden: hiddenSvgLayers(draft, pollDriven),
    behaviour: svgBehaviourOption(draft) ?? undefined,
    extras: svgExtrasOptions(draft),
    // A growth rule travels only when it is both ON and pointed at a shape that still exists:
    // a half-answered picker must never become a graphic that resizes at random.
    growth: svgGrowthOptions(draft),
    ...(draft.svgSmallest != null ? { smallest: draft.svgSmallest } : {}),
    areas: svgAreasOptions(draft),
    fonts: draft.svgFonts.map((f) => ({
      family: f.family,
      fontId: f.fontId ?? undefined,
      ...(f.weight !== null ? { weight: f.weight } : {}),
      customFont: f.customFont ?? undefined,
    })),
  };
}

/** The drawn areas something still names - a ticked row's box or a growth rule - and no others,
 *  so an area the reader drew and then left emits nothing. Absent where there are none. */
function svgAreasOptions(draft: SvgImportDraft): SvgArea[] | undefined {
  const named = new Set<string>(draft.svgFields.filter((f) => f.on && f.box).map((f) => f.box!));
  for (const rule of svgGrowthOptions(draft) ?? []) named.add(rule.candidateId);
  const areas = (draft.svgAreas ?? []).filter((a) => named.has(a.id));
  return areas.length ? areas : undefined;
}

/**
 * EVERY PLACED LINE THE IMPORT ROAD ADDS, in the one order that is correct.
 *
 * The order IS the contract, because each pass numbers its fields after the last one's: the
 * erase-seeded fields (what the Prepare step removed from the pixels) come first, then the
 * stand-ins for outlined glyph groups, then the lines the reader drew in the Text and mapping
 * steps. Run them the other way round and every id shifts, which moves the operator's inputs
 * under their fingers and re-points the markup bindings at the wrong layers.
 *
 * The demo line is LAST and is preview-only: `create()` never passes `stretchDemo`, so the
 * created project never carries it.
 */
export function withSvgImportPasses(
  template: SpxTemplate,
  draft: SvgImportDraft,
  opts: { stretchDemo?: boolean; previewMarkers?: boolean } = {},
): SpxTemplate {
  let next = withEraseSeedFields(template, draft);
  next = withSvgOutlineFields(next, draft, opts.previewMarkers);
  next = withDesignFieldSpecs(next, draft);
  if (opts.stretchDemo) next = withStretchDemoLine(next, draft);
  return next;
}

// ── AN SVG PROPOSAL, APPLIED THROUGH THIS DRAFT (docs/work-specs/jev-svg-import, row 5) ──────
// A proposal (src/ai/svgInterpretation/contract.ts) says which layers are fields and which
// behaviour binds them. It reaches the graphic only by becoming the ordinary answers below -
// rows ticked, titled and kinded, one behaviour - so the preview, the control renderer and
// Finish build it exactly as they build a hand-mapped import, and the author corrects it with
// the same step. The rules are A1-A11 in docs/work-specs/jev-svg-import/evidence/phase-05.md.

type SvgRows = Pick<SvgImportDraft, 'svgFields' | 'svgImages' | 'svgOutlines'>;

/** Every row, as a proposal decides it. */
function svgRowAnswers(d: SvgRows): Record<string, SvgRowAnswer> {
  return {
    ...Object.fromEntries(d.svgFields.map((f) => [f.candidateId, { on: f.on, kind: f.kind, title: f.title }])),
    ...Object.fromEntries([...d.svgImages, ...d.svgOutlines].map((f) => [f.candidateId, { on: f.on, title: f.title }])),
  };
}

/** A behaviour as ONE proposal component: its filled boxes as picks, a timer's clock as the
 *  ticked countdown row, its options as intent (rule A8, read backwards). */
function svgComponentOf(b: SvgBehaviourDraft, rows: Record<string, SvgRowAnswer>, open: readonly SvgUnresolvedIntent[]): SvgProposalComponent {
  const recipe = recipeIdOf(b);
  const picks: SvgProposalComponent['picks'] = boxPicksOf(b);
  // A countdown readout role is not a box: the ticked countdown row carries it.
  const readout = Object.entries(SVG_RECIPE_ROLES[recipe]?.roles ?? {}).find(([, r]) => r.countdown)?.[0];
  const clock = readout && Object.entries(rows).find(([, r]) => r.on && r.kind === 'countdown')?.[0];
  if (readout && clock) picks.unshift({ role: readout, layer: clock });
  const isOpen = (key: string) => open.some((u) => u.key === key);
  const intent: Record<string, string> = {};
  if (recipe === 'quiz') {
    // An option the author set answers its key, whatever was open before.
    const options = b.kind === 'quiz' ? b.options : undefined;
    // A no-Lock board also carries `lock: false`, so `noLock` is read first.
    intent.lock = quizHasNoLock(options) ? 'no-lock' : options?.lock === true ? 'lock' : options?.lock === false ? 'default' : isOpen('lock') ? 'unresolved' : 'default';
    intent.reveal = options?.autoReveal === true ? 'automatic' : options?.autoReveal === false ? 'manual' : isOpen('reveal') ? 'unresolved' : 'default';
  }
  if (recipe === 'credits') {
    intent.layout = isOpen('layout') ? 'unresolved' : 'default';
    intent.playback = isOpen('playback') ? 'unresolved' : 'default';
  }
  return { id: recipe, recipe, picks, intent };
}

/** A component as the draft shape of its recipe, every box set to its pick (rule A5). The
 *  timer's clock is not a box: the countdown row carries it. */
function svgBehaviourOfComponent(c: SvgProposalComponent, count: number): SvgBehaviourDraft {
  const n = <T,>(make: () => T): T[] => Array.from({ length: count }, make);
  let empty: SvgBehaviourDraft;
  if (c.recipe === 'quiz') {
    const options: Record<string, boolean> = {};
    if (c.intent.lock === 'lock') options.lock = true;
    // The true no-Lock board, written as the step's No lock tick writes it.
    if (c.intent.lock === 'no-lock') Object.assign(options, { lock: false, noLock: true });
    if (c.intent.reveal === 'manual') options.autoReveal = false;
    if (c.intent.reveal === 'automatic') options.autoReveal = true;
    empty = {
      kind: 'quiz',
      ...(Object.keys(options).length > 0 ? { options } : {}),
      question: '',
      answers: n(() => ''),
      rows: n(() => ({ selected: '', correct: '', wrong: '' })),
      locked: '',
    };
  } else if (c.recipe === 'score') empty = { kind: 'score', rows: n(emptyScoreRow), final: '' };
  else if (c.recipe === 'vote') empty = { kind: 'poll', question: '', rows: n(emptyPollRow), total: '', badge: '' };
  else if (c.recipe === 'countdown') empty = emptyTimerDraft();
  else empty = { kind: 'recipe', recipe: c.recipe, layers: {}, ...(count > 0 ? { rows: n(emptyRecipeRow) } : {}), options: {} };
  return withBoxPicks(empty, c.picks);
}

/** A type with every box empty and its fewest rows: what an import told its type starts from. */
export function emptyBehaviourOf(recipe: string): SvgBehaviourDraft {
  return svgBehaviourOfComponent({ id: 'told', recipe, picks: [], intent: {} }, recipeById(recipe)?.rows?.min ?? 0);
}

/** Deep equality that ignores key order: two drafts built by different paths name their keys
 *  in different orders. */
const sameValue = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);

/** What the import holds that a proposal compares against: the reference (rule A3). */
function svgReferenceOf(draft: SvgImportDraft, svg: SvgImportResult): SvgAppliedReference {
  const revision = svgSourceRevision(svg.markup);
  if (draft.svgApplied?.revision === revision) return draft.svgApplied;
  const drop = svgDropAnswers(svg);
  return { revision, rows: svgRowAnswers(drop), behaviour: drop.svgBehaviour, unresolved: [] };
}

export type SvgProposalApplied =
  | {
      ok: true;
      /** One draft update: the rows, the behaviour and the reference, nothing else. */
      patch: SvgRows & Pick<SvgImportDraft, 'svgBehaviour'> & { svgApplied: SvgAppliedReference };
      /** The behaviour intent nobody has decided: the one question the import still owes. */
      decisions: SvgUnresolvedIntent[];
      /** The author's corrections that won over the proposal. */
      kept: string[];
    }
  | { ok: false; errors: SvgProposalError[] };

/**
 * APPLY A PROPOSAL to this import, all or nothing (rules A1-A9).
 *
 * Refused - an invalid, stale, conflicting or inexpressible proposal - it returns the errors and
 * no patch, so the draft stays exactly as it was. Accepted, it returns ONE patch: each row value
 * and the behaviour the proposal may write (only where the author has not corrected it), and
 * the reference the next proposal compares against. Applying the same proposal to its own result
 * changes nothing.
 */
export function svgDraftWithProposal(draft: SvgImportDraft, proposal: unknown): SvgProposalApplied {
  const svg = draft.designSvg;
  if (!svg) return { ok: false, errors: [{ code: 'invalid-shape', at: '', detail: 'no imported artwork' }] };
  const ref = svgReferenceOf(draft, svg);
  const rows = svgRowAnswers(draft);
  const result = applySvgProposal(proposal, {
    inventory: svg,
    current: { rows, component: draft.svgBehaviour ? svgComponentOf(draft.svgBehaviour, rows, ref.unresolved) : null },
    reference: ref.rows,
    behaviourCorrected: !sameValue(draft.svgBehaviour, ref.behaviour),
    open: ref.unresolved,
  });
  if (!result.ok) return result;

  // A5: the component as the draft's own shape; every pick must land in a box.
  let behaviour = draft.svgBehaviour;
  if (result.replaceBehaviour) {
    const c = result.component;
    behaviour = c ? svgBehaviourOfComponent(c, result.rowCount) : null;
    if (c && behaviour) {
      const landed = new Set(boxPicksOf(behaviour).map((l) => `${l.role}#${l.row ?? ''}=${l.layer}`));
      const roles = SVG_RECIPE_ROLES[c.recipe]?.roles ?? {};
      const lost = c.picks.findIndex((p) => !roles[p.role]?.countdown && !landed.has(`${p.role}#${p.row ?? ''}=${p.layer}`));
      if (lost >= 0) return { ok: false, errors: [{ code: 'invalid-value', at: `components[0].picks[${lost}]`, detail: 'the draft has no box for this pick' }] };
    }
  }
  const replaced = !sameValue(behaviour, draft.svgBehaviour);

  // A4: write only what the merge allowed. A6: the countdown machinery runs around it, and
  // never over a kind the author corrected: that row keeps exactly what the merge left it.
  const byLayer = new Map<string, Record<string, unknown>>();
  for (const w of result.writes) byLayer.set(w.layer, { ...byLayer.get(w.layer), [w.attr]: w.value });
  const write = <T extends { candidateId: string }>(list: T[]): T[] =>
    list.map((row) => (byLayer.has(row.candidateId) ? { ...row, ...byLayer.get(row.candidateId) } : row));
  const merged = write(draft.svgFields);
  // The machinery fills only what nobody decided: a kind the author corrected or the proposal
  // decides is never armed or disarmed, so the same proposal gives the same rows every time.
  const corrected = (id: string) => rows[id]?.kind !== ref.rows[id]?.kind;
  const proposed = (id: string) => result.writes.some((w) => w.layer === id && w.attr === 'kind');
  const decided = (id: string) => corrected(id) || proposed(id);
  // It sees every row, so a decided countdown still counts as the one there is.
  const machined = replaced ? armTimerClock(write(disarmTimerClock(draft.svgFields)), behaviour) : merged;
  // A decided row keeps its decided kind, and its marker says only this, whether or not the
  // behaviour changed: the proposal's countdown under a timer belongs to that timer, so leaving the
  // timer puts it back (the trap `disarmTimerClock` exists for). The author's own countdown, or one
  // under any other behaviour, carries none, so no later disarm takes it back.
  const timerOwns = (i: number, id: string) => proposed(id) && !corrected(id) && merged[i].kind === 'countdown' && behaviour?.kind === 'timer';
  const svgFields = machined.map((f, i) => {
    if (!decided(f.candidateId)) return f;
    const row = replaced ? { ...f, kind: merged[i].kind } : merged[i];
    // Written only where it changes, so an untouched row keeps the exact shape it had.
    if (timerOwns(i, f.candidateId)) return row.armedByTimer ? row : { ...row, armedByTimer: true };
    return row.armedByTimer ? { ...row, armedByTimer: false } : row;
  });
  // The machinery's own change is the proposal's, not a correction: it joins the reference. Sound
  // only because it never touches a decided row, whose reference is its decided value.
  const referenceRows = { ...result.referenceRows };
  svgFields.forEach((f, i) => {
    if (merged[i].kind !== f.kind) referenceRows[f.candidateId] = { ...referenceRows[f.candidateId], kind: f.kind };
  });
  // A8: open are the keys the behaviour it holds still leaves open; an option answers one.
  const held = behaviour ? svgComponentOf(behaviour, svgRowAnswers({ ...draft, svgFields }), result.decisions) : null;
  const decisions = result.decisions.filter((u) => held?.intent[u.key] === 'unresolved');
  return {
    ok: true,
    patch: {
      svgFields,
      svgImages: write(draft.svgImages),
      svgOutlines: write(draft.svgOutlines),
      svgBehaviour: behaviour,
      svgApplied: {
        revision: ref.revision,
        rows: referenceRows,
        behaviour: result.replaceBehaviour ? behaviour : ref.behaviour,
        unresolved: decisions,
      },
    },
    decisions,
    kept: result.kept,
  };
}

/**
 * THIS IMPORT AS A PROPOSAL (rule A10): the deterministic reader's answers in the contract's
 * words, so the name-based import and any later proposer speak one language and the round trip
 * can be proved. A decision the contract would refuse as contradicting the draft's own picks (a
 * display-target text layer still ticked, an unticked layer a field role picks) or a title it
 * refuses is left out, and `omitted` names each: that row stays as the reader offered it.
 */
export function svgProposalOfDraft(draft: SvgImportDraft): { proposal: SvgProposal; omitted: string[] } | null {
  const svg = draft.designSvg;
  if (!svg) return null;
  const rows = svgRowAnswers(draft);
  const revision = svgSourceRevision(svg.markup);
  const open = draft.svgApplied?.revision === revision ? draft.svgApplied.unresolved : [];
  const text = new Set(svg.candidates.map((c) => c.id));
  const fields: SvgProposal['fields'] = Object.entries(rows).map(([layer, r]) => ({
    layer,
    on: r.on,
    ...(text.has(layer) ? { kind: r.kind ?? 'text' } : {}),
    ...(r.title ? { title: r.title } : {}),
  }));
  let proposal: SvgProposal = {
    version: 1,
    sourceRevision: revision,
    fields,
    components: draft.svgBehaviour ? [svgComponentOf(draft.svgBehaviour, rows, open)] : [],
  };
  const omitted: string[] = [];
  const context = { inventory: svg, recipes: SVG_RECIPE_ROLES, capabilities: SVG_DRAFT_CAPABILITIES };
  const verdict = validateSvgProposal(proposal, context);
  if (!verdict.ok) {
    // Only two refusals are the draft contradicting itself, and each has one answer: a pick's
    // ownership conflict leaves out that layer's decision, a refused title leaves out the title.
    // Anything else stays refused, so a real defect is never hidden.
    const drop = new Set<number>();
    const untitle = new Set<number>();
    const picks = proposal.components[0]?.picks ?? [];
    for (const e of verdict.errors) {
      const title = /^fields\[(\d+)\]\.title$/.exec(e.at);
      const pick = /^components\[0\]\.picks\[(\d+)\]\.layer$/.exec(e.at);
      if (title && e.code === 'invalid-value') untitle.add(Number(title[1]));
      else if (pick && e.code === 'conflicting-ownership') {
        const at = fields.findIndex((f) => f.layer === picks[Number(pick[1])]?.layer);
        if (at >= 0) drop.add(at);
      }
    }
    proposal = {
      ...proposal,
      fields: fields.flatMap((f, i) => {
        if (drop.has(i)) { omitted.push(`${f.layer} decision`); return []; }
        if (untitle.has(i)) { omitted.push(`${f.layer} title`); const { title: _title, ...rest } = f; return [rest]; }
        return [f];
      }),
    };
  }
  return { proposal, omitted };
}

/** What reimporting a build over a saved SVG graphic gives: the template to save, its new Reset
 *  target, and the earlier work it could not carry (spec "Reimport"; evidence/phase-27.md). */
export interface SvgReimport {
  template: SpxTemplate;
  baseline: SpxTemplate;
  unresolved: ReimportItem[];
  /** The earlier graphic's operator actions the new build no longer answers, by their control
   *  labels (#1987 point 4). Not unresolved work: where the save goes is unchanged, but production
   *  cues that send these stop doing anything, so Finish says it in one line. */
  silenced: string[];
}

/** The actions `prior` answered that `now` does not, named as their controls are. */
function silencedActions(prior: SpxTemplate, now: SpxTemplate): string[] {
  const machine = parseAnimData(now.js)?.machine;
  const kept = new Set(machine ? allOperatorEvents(machine) : []);
  const was = parseAnimData(prior.js)?.machine;
  if (!was) return [];
  const labels = new Map(eventButtons(prior.js).map((b) => [b.event, b.label]));
  return [...new Set(allOperatorEvents(was).filter((e) => !kept.has(e)).map((e) => labels.get(e) || e))];
}

/**
 * REIMPORT CHANGED ARTWORK over a saved graphic, keeping its work: every verified-match layer
 * keeps its field id (so production bindings, cue values and control entries still address it),
 * keys and labels made after the earlier import come across, and an identity the editor minted on
 * a keyed artwork layer moves to the same layer. Whatever has no verified target is returned in
 * `unresolved`, for the caller to keep the earlier graphic instead of writing over it. Null when
 * either side is not an SVG import: nothing here applies, and the save is the ordinary one.
 */
export function svgReimported(prior: { template: SpxTemplate; baseline?: SpxTemplate }, built: SpxTemplate): SvgReimport | null {
  // Layers are compared with the earlier graphic's pictures put back: one that a save moved into a
  // file (assets/embeddedMedia.ts) is still the picture the new artwork carries.
  const priorHtml = inlineAssetRefs(prior.template.html, prior.template.assets);
  const priorDoc = parseHtml(priorHtml);
  const priorArt = artOf(priorDoc);
  if (!priorArt || !artOf(parseHtml(built.html))) return null;
  const match = matchReimport({ ...prior.template, html: priorHtml }, prior.baseline, built);
  const unresolved = [...match.unresolved];
  let template = keepPlace(renameFields(built, match.rename), prior.template);
  const baseline = template;
  const priorData = parseAnimData(prior.template.js);
  const firstData = prior.baseline ? parseAnimData(prior.baseline.js) : null;
  const builtData = parseAnimData(template.js);
  // Action identities ride on the recipe, which names its events: a verified build answers the
  // same ones. Which actions the new build answers is decided by the walk's current behaviour (a
  // quiz with no Lock, or a proposal that missed the recipe), so a dropped action is not listed as
  // unresolved; Finish names it in one line instead (`silenced`).
  if (priorData && builtData) {
    const keys = carryKeys(priorData, firstData, builtData);
    unresolved.push(...keys.unresolved);
    // A key with no verified target is not written: on a field with no match (named with the
    // field), or on a positional selector, which names a place rather than a layer.
    const drop = (selector: string) => {
      for (const step of [...keys.data.steps, ...(keys.data.machine?.groups ?? []).flatMap((g) => g.states.flatMap((st) => (st.timeline ? [st.timeline] : [])))]) {
        delete step.layers[selector];
      }
    };
    for (const id of match.gone) drop(`#${id}`);
    for (const selector of keys.selectors) {
      if (match.gone.some((id) => selector === `#${id}`)) continue;
      // Only an id names one layer; the build's own `.imported-design-*` structure is stable, a
      // designer's class may now gather other layers.
      if (!selector.startsWith('#') && !selector.startsWith(`.${PREFIX}-`)) {
        drop(selector);
        unresolved.push({ kind: 'key', label: selector });
        continue;
      }
      const doc = parseHtml(template.html);
      let found: Element | null = null;
      try { found = doc.querySelector(selector); } catch { /* not a selector this document answers */ }
      // Told apart by SHAPE, not provenance (#1987 point 8, a documented limit): a designer who
      // named a layer `artwork-1` gets this stricter check too, so if that layer moved or has a
      // twin its keys are listed and the save is separate. Never lost work, and rare enough that
      // recording who wrote each id is not worth its code.
      const minted = /^#artwork-\d+$/.test(selector);
      // A designer's own id names its layer in both versions; an identity the editor MINTED is
      // ours, so a node of the new artwork wearing it proves nothing until its source key agrees.
      if (found && !minted) continue;
      // The same drawn layer, verified by its source key, takes the identity back.
      const was = minted ? priorDoc.querySelector(selector) : null;
      const art = artOf(doc);
      const key = was && priorArt.contains(was) ? sourceKey(was, priorArt) : null;
      const alike = (root: Element | null) => (key && root ? Array.from(root.querySelectorAll('*')).filter((el) => sourceKey(el, root) === key) : []);
      // Verified only when the key occurs once on EACH side (R2): a twin in the earlier artwork
      // may be the very layer the keys were on.
      const twins = alike(art);
      const verified = twins.length === 1 && alike(priorArt).length === 1;
      if (found && verified && twins[0] === found) continue;
      const carried = !found && verified ? carrySvgIdentity(template, twins[0], selector.slice(1)) : null;
      if (carried) template = carried;
      else {
        drop(selector);
        unresolved.push({ kind: 'key', label: selector });
      }
    }
    template = { ...template, js: spliceAnimData(template.js, keys.data) ?? template.js };
  } else if (priorData && firstData && canonical(priorData) !== canonical(firstData)) {
    unresolved.push({ kind: 'key', label: 'animation' });
  }
  // WHAT THE READER SET ON EACH LINE comes across with it (review of 2026-11-20): a matched
  // field keeps its wrap, its alignment and its nudge, as it keeps its title, unless the new walk
  // said something of its own. A table the build cannot take is named rather than lost.
  const said = readLayoutLines(prior.template.js).filter((l) => match.matched.has(l.el));
  if (said.length) {
    const titleOf = (el: string) => template.fields.find((f) => f.field === el)?.title || el;
    const js = withLayoutLines(template.js, said, titleOf);
    if (js) template = { ...template, js };
    else unresolved.push(...said.map((l) => ({ kind: 'key' as const, label: titleOf(l.el) })));
  }
  template = { ...template, js: withSmallestText(template.js, prior.template, template.resolution) };
  template = carryTitles(template, prior.template, prior.baseline, match.matched);
  // A key is named by what the reader knows it as: the field's title, else the designer's
  // nearest named group, never a selector.
  const named = (u: ReimportItem): ReimportItem => {
    if (u.kind !== 'key' || u.label === 'animation') return u;
    const field = prior.template.fields.find((f) => `#${f.field}` === u.label);
    if (field) return { ...u, label: field.title || field.field };
    let el: Element | null = null;
    try { el = priorDoc.querySelector(u.label); } catch { /* not a selector */ }
    for (let up = el?.parentElement; up && up !== priorArt; up = up.parentElement) {
      const id = up.getAttribute('id');
      if (id && !/^(?:f\d+|artwork-\d+)$/.test(id)) return { ...u, label: id.replace(/^layer-/, '') };
    }
    return { ...u, label: 'artwork' };
  };
  // Keys on a field already named as gone are said once, with the field.
  const gone = new Set(match.unresolved.map((u) => u.label));
  const seen = new Set<string>();
  return {
    template,
    baseline,
    silenced: silencedActions(prior.template, template),
    unresolved: unresolved
      .map(named)
      .filter((u) => !(u.kind === 'key' && gone.has(u.label)))
      .filter((u) => !seen.has(u.kind + u.label) && !!seen.add(u.kind + u.label)),
  };
}

/** The working document as the reimport seam reads and writes it (the template store). */
interface ReimportStore {
  getState(): { template: SpxTemplate };
  setState(patch: { template: SpxTemplate; baseline?: SpxTemplate; sampleData?: Record<string, string> }): void;
}

/** The library seam's reimport half (shell/walkState.ts `LibraryIo`): the working document is the
 *  build, and `apply` makes the reconciled build the working document and its Reset target. */
export function reimportIo(
  store: ReimportStore,
  sampleData: (template: SpxTemplate, existing: Record<string, string>) => Record<string, string>,
): Pick<LibraryIo, 'reconcile' | 'keepCopy' | 'nameWorking'> {
  return {
    nameWorking: (name) => store.setState({ template: { ...store.getState().template, name } }),
    reconcile: (id) => {
      const held = graphicById(id);
      const done = held ? svgReimported({ template: held.template, baseline: held.baseline }, store.getState().template) : null;
      if (!done) return null;
      return {
        unresolved: done.unresolved,
        apply: () => store.setState({ template: done.template, baseline: done.baseline, sampleData: sampleData(done.template, {}) }),
      };
    },
    keepCopy: (id) => {
      const copy = duplicateGraphic(id);
      if (!copy.doc || copy.error) return false;
      const name = freeName(graphicNameIndex().filter((g) => g.id !== copy.doc!.id).map((g) => g.name), copy.doc.name);
      return name === copy.doc.name || !updateGraphic(copy.doc.id, { name }).error;
    },
  };
}

/** The Finish step's read of a reimport, cached on what it reads: the build and the held record. */
let reviewCache: { built: SpxTemplate; id: string; at: string; result: SvgReimport | null } | null = null;

/** What Finish says about a reimport over the graphic `name` holds (FinishStep `reimport`), or
 *  null when the save is the ordinary one or carries everything. */
export function finishReimport(built: SpxTemplate | null, name: string, library: LibraryNameEntry[], madeId: string | null, memory: WalkMemory) {
  // The save's own test (`reimportTarget`), so Finish and the save agree.
  const target = reimportTarget(librarySaveEffect(library, name, madeId), memory.made, library);
  const held = built && target ? graphicById(target) : null;
  if (!built || !held) return null;
  if (reviewCache?.built !== built || reviewCache.id !== held.id || reviewCache.at !== held.updatedAt) {
    reviewCache = { built, id: held.id, at: held.updatedAt, result: svgReimported({ template: held.template, baseline: held.baseline }, built) };
  }
  const unresolved = reviewCache.result?.unresolved ?? [];
  const silenced = reviewCache.result?.silenced ?? [];
  if (unresolved.length === 0 && silenced.length === 0) return null;
  // A Replace anyway tick belongs to the list it was given for, on this target. With no list
  // shown the tick is left as it was, and the save honours it only when its own list carries the
  // same signature (shell/walkState.ts `saveBuiltGraphic`, #1987 point 1), so a tick can never
  // outlive its list; clearing it here would leave the box FinishStep keeps ticked disagreeing.
  const sig = reimportSig(held.id, held.updatedAt, unresolved);
  if (unresolved.length && memory.replaceFor !== sig) {
    memory.replaceFor = sig;
    memory.replaceOver = false;
  }
  return {
    sig,
    unresolved,
    silenced,
    separateName: freeName(library.map((g) => g.name), name),
    copyName: freeName(library.map((g) => g.name), `${name} copy`),
    replace: !!memory.replaceOver,
    onReplace: (replace: boolean) => { memory.replaceOver = replace; },
  };
}

/** The identity of one unresolved list over one version of a record: the Finish review and the
 *  save (shell/walkState.ts `saveBuiltGraphic`) compare it, so a Replace anyway tick is honoured
 *  only for the list the reader saw. */
export function reimportSig(id: string, at: string | undefined, unresolved: ReimportItem[]): string {
  return JSON.stringify([id, at ?? null, unresolved]);
}

/**
 * THE RECORD A SAVE RECONCILES AGAINST, or null for a plain write (spec "Reimport", AC-15). Each
 * door rebuilds the raw, positionally numbered build first, so reconciliation follows the RECORD,
 * not the press: a save reconciles against any record it would write over, unless that record is
 * still exactly what this walk last wrote by a plain write (its own fresh graphic, untouched).
 * Whether the record is an SVG import at all is the reconcile's own question. The Finish review
 * (`finishReimport`) and the save (shell/walkState.ts `saveBuiltGraphic`) ask this same function,
 * so the sentence and the save decide alike.
 */
export function reimportTarget(effect: LibrarySaveEffect, made: MadeGraphic | null, index: LibraryNameEntry[]): string | null {
  const target = effect.targetId;
  if (!target) return null;
  const plainOwn = made?.graphicId === target && !made.reconciled && made.at === index.find((g) => g.id === target)?.updatedAt;
  return plainOwn ? null : target;
}
