// The Import-graphic road's option shapes (docs/SVG_IMPORT_PLAN.md,
// docs/GRAPHIC_BEHAVIOUR_PLAN.md): the imported SVG with its bound layers, behaviours, extras and
// layout rules, and the raster road's DesignArt / DesignStretch. They exist for the Import-graphic
// road alone; the template contract (templates/contract.ts) carries them only as the `designSvg`
// and `designArt` members of WizardOptions.

import type { CustomFont } from '../../model/fonts';
import type { CREDITS_LAYOUTS, CREDITS_PLAYBACKS } from '../behaviours/credits';
import type { SvgArea } from '../../assets/svgAreas';

/**
 * An imported SVG graphic: the sanitized markup (candidates tagged with
 * data-noacg-candidate — assets/svgImport.ts) plus the text layers the user chose to bind
 * as operator fields. The markup is inlined VERBATIM into the template; binding adds
 * id="fN" to the chosen nodes and nothing else, which is what keeps the pixels exactly the
 * designer's (plan §1, architecture B).
 */
export interface DesignSvg {
  /** Sanitized SVG markup from assets/svgImport.ts, candidate markers still in place. */
  markup: string;
  /** Design-space size in px — the viewBox size, fitted to the frame when larger. */
  width: number;
  height: number;
  /** The text layers becoming operator fields, in field order (index i binds as fN). */
  fields: DesignSvgField[];
  /** The `<image>` layers becoming picture fields (filelist), numbered after the text
   *  fields. update() swaps the node's href; an empty value restores the drawn picture. */
  images: DesignSvgImage[];
  /** Outlined-text groups the user chose to REPLACE (plan §1.A): the generator hides each
   *  one; the HTML field that stands in for it is placed afterwards through the raster
   *  flow's placed-line transform (components/wizard/import/draft.ts withSvgOutlineFields), which
   *  is why only the identity travels here — the placement is a draft concern. */
  outlines: DesignSvgOutline[];
  /**
   * Text layers the author said should COME OFF the artwork (owner walk, 2026-09-02: "what
   * should we do?"). Unticking a layer means it stays as the designer drew it and the operator
   * cannot retype it; this is the other answer, and it is only ever reached by saying so. The
   * shapes stay in the file and are hidden by one CSS rule, exactly like a replaced outline
   * group, so nothing the designer exported is thrown away.
   */
  hidden?: DesignSvgHidden[];
  /** Every font family the SVG references, with how each one was resolved. */
  fonts: DesignSvgFont[];
  /** The BEHAVIOUR the author bound to this artwork, if any (docs/GRAPHIC_BEHAVIOUR_PLAN.md).
   *  Absent means the ordinary in/out graphic the importer has always produced. */
  behaviour?: DesignSvgBehaviour;
  /**
   * The SWITCHES and CHOICES bound to the artwork beside (or instead of) a behaviour
   * (docs/SVG_BEHAVIOUR_PLAN.md §7c): a hidden layer the operator shows and hides, or a set of
   * hidden layers of which one shows at a time - and at most one CLOCK. Each compiles as its own
   * parallel group under its own name. Absent = none, which every import before this had.
   */
  extras?: DesignSvgExtra[];
  /**
   * THE LAYOUT RELATIONSHIPS (plan §6c): which elements may grow, which way, and what travels
   * with them. Absent or empty = the graphic declares a STAGE and nothing moves, which is
   * every board, every scorebug, and everything the importer produced before this existed.
   *
   * `stretch` is the ONE-RECTANGLE, always-horizontal shape this replaced (plan §3, the hug).
   * It is still read so a draft or a saved wizard option from before this change still builds
   * the graphic it described - `layoutRules` normalizes the two into one shape, and nothing
   * downstream sees the old one.
   */
  growth?: DesignSvgGrowth[];
  /**
   * TEXT BOXES THE AUTHOR DREW where the file has no shape to hold a line (owner, 2026-11-23: the
   * name area of a ticket whose paper is one picture). Each becomes an unpainted rectangle in
   * the artwork (`injectSvgAreas`) that the fit measures a line in and a growth rule can widen,
   * and that every other measurement skips. Absent = none, the bytes every import emitted before.
   */
  areas?: SvgArea[];
  /** THE SMALLEST TEXT that is not reported as too long, in px of a 1080 picture. Absent = 24
   *  (`SVG_SMALLEST_TEXT`); 0 = never reported for its size. */
  smallest?: number;
  /** @deprecated The hug's original one-rectangle form; read through `layoutRules`. */
  stretch?: DesignSvgStretch;
}

/**
 * ONE LAYOUT RELATIONSHIP: an element that may grow, which way, how far, and what travels
 * with its moving edge (docs/SVG_IMPORT_PLAN.md §6c).
 *
 * **Never universally elastic** (owner, 2026-08-23): the author says which element may grow.
 * A board and any deliberately fixed composition carry no rules at all, which is every graphic
 * the importer produced before this existed.
 */
/** @deprecated The hug's original shape: one rectangle, always widening, followers derived.
 *  Superseded by `DesignSvgGrowth[]`; `layoutRules` reads it as one axis-'x' rule. */
export interface DesignSvgStretch {
  candidateId: string;
}

export interface DesignSvgGrowth {
  /** The element's data-noacg-candidate marker value in the markup. */
  candidateId: string;
  /** Which way it grows. 'x' widens it (the lower third's banner, the hug of plan §3);
   *  'y' makes it taller so a wrapped value has somewhere to go. Absent = 'x'. */
  axis?: 'x' | 'y';
  /**
   * HOW FAR IT MAY REACH: the margin the growing edge must leave on the side it grows towards,
   * as a fraction of the frame on this rule's own axis (docs/TEXT_BOX_BINDING.md, rung 4).
   *
   * Absent = the design's own margin mirrored, which is what every graphic emitted before this
   * existed gets and what the wizard leaves untouched unless somebody drags the cap line.
   *
   * A cap REPLACES that mirrored margin rather than tightening it, so it moves the limit either
   * way - a plate drawn hard under something has almost no margin to mirror, and a smaller number
   * here is how it is given room. It is still floored at the rule's `safe` margin, so "we cannot
   * have templates outgrow the screen" stays structural rather than becoming a number an author
   * could get wrong.
   *
   * ADDITIVE, so version 1 survives (`root/version-every-persisted-format-ship-breaking`): a
   * runtime from before this field simply never looks for it and derives the margin as it did.
   */
  cap?: number;
  /**
   * What travels with the moving edge, DECLARED. Absent = derived from geometry at runtime
   * ("anything past the growing edge"), which is what the horizontal hug has always done and
   * is usually right sideways. It is NOT right downwards: below a panel sits a mix of things
   * that should move, things that should stretch, and things pinned to the frame that must
   * stay - and no geometry rule separates them, so a vertical rule declares its set and the
   * derivation is only ever the proposal the author edited (plan §6c).
   */
  followers?: DesignSvgFollower[];
  /**
   * A CUT LINE, sideways rules only: where the artwork is split when the box widens, as a
   * fraction of the artwork's width. Everything drawn right of it slides by the growth, artwork
   * drawn across it is split there and the gap filled with copies of the strip beside the line,
   * alternate copies mirrored so the seams meet. For artwork that cannot be moved as separate
   * layers - a ticket whose paper and stub are one picture. Absent = followers as before.
   */
  cut?: number;
  /**
   * THE PANEL FITS ITS TEXT, sideways rules only: a shorter value closes it up as a longer one
   * widens it (owner, 2026-12-23, for imported lower thirds). Absent = never narrower than drawn,
   * which is every rule from before this. Without effect on a rule with a cut.
   */
  hug?: true;
}

/** One declared follower of a growth rule. */
export interface DesignSvgFollower {
  /** The element's data-noacg-candidate marker value in the markup. */
  candidateId: string;
  /** 'move' translates it by the growth; 'grow' stretches it by the same amount instead,
   *  which is what a background band behind a growing block wants. Absent = 'move'. */
  mode?: 'move' | 'grow';
}

/**
 * A behaviour bound to imported artwork: the QUIZ (the 2026-08-22 pilot), the POLL
 * (docs/GRAPHIC_BEHAVIOUR_PLAN.md §12), the SCORE tracker and the TIMER (§13). The union is the
 * discriminated seam the pilot left behind, and adding the second, third and fourth members cost
 * nothing above this type — which is the evidence §6 asked for before anything more general is
 * built.
 */
export type DesignSvgBehaviour =
  | DesignSvgQuizBehaviour
  | DesignSvgPollBehaviour
  | DesignSvgScoreBehaviour
  | DesignSvgTimerBehaviour
  | DesignSvgRecipeBehaviour;

/**
 * Any OTHER recipe without rows (docs/SVG_BEHAVIOUR_PLAN.md §7): the meter, the alert, and every
 * recipe after them. One shape for all of them - the recipe's id, its layer roles as candidate
 * ids, and its options - so a new recipe never grows this union again. The four members above
 * are the shapes the wizard grew one at a time and still holds.
 */
export interface DesignSvgRecipeBehaviour {
  kind: 'recipe';
  recipe: string;
  /** Layer role -> the candidate id bound to it; a per-row role maps the row's key to it. */
  layers: Record<string, string | Record<string, string>>;
  /** Field role -> index into `DesignSvg.fields` (what the operator types); per row, key -> index.
   *  ADDITIVE: a recipe whose roles are all layers (the meter) carries none. */
  fields?: Record<string, number | Record<string, number>>;
  /** The row keys in row order, for a recipe with rows (a survey's answers, a lineup's guests).
   *  Positional - numbers or letters as the recipe spells them - exactly as the quiz's are. */
  rows?: string[];
  /** The recipe's structural options as chosen (a checkbox each). */
  options?: Record<string, boolean>;
  /** The credits recipe only: credits written into the artwork's own repeated role and name
   *  styling. ADDITIVE: absent keeps the editable roll or, with `options.artwork`, the original
   *  artwork roll, exactly as saved. The two engines never combine. */
  credits?: DesignSvgCredits;
  /** The credits recipe with `options.artwork` only: the other text layers that scroll with the
   *  Credits text as one block, as candidate ids - the role and name layers of credits drawn as
   *  separate layers, kept as fixed artwork by the author's choice. ADDITIVE: absent, the Credits
   *  text scrolls alone, exactly as saved. */
  artworkLayers?: string[];
  /** The credits recipe with `options.artwork` only: EVERYTHING the file draws rolls as one
   *  picture (texts, pictures, shapes, groups), not the Credits text alone - the owner's "a
   *  template that scrolls anything that is in the svg" (2026-11-23). ADDITIVE: absent, the Credits
   *  text (and `artworkLayers`) roll exactly as saved. */
  wholeArtwork?: true;
}

/**
 * IMPORTED CREDITS IN THE ARTWORK'S OWN STYLING (templates/importedDesign/creditsRoll.ts
 * `analyseCreditsStyle`). The designer draws a few roles and names as separate text layers; their
 * looks and spacing are the style, and the operator's credits are ONE list in the native format
 * (docs/END_CREDITS.md), carried by the recipe's one `credits` field, never a field per name.
 *
 * Only the author's choices and the source anchors are stored. Looks, alignment and spacing are
 * read off the markup again on every build, so they cannot drift from the artwork they describe.
 */
export interface DesignSvgCredits {
  /** The shape's version. */
  v: 1;
  /** How a role sits against its names, as the drawing shows it and the author confirmed. */
  layout: CreditsLayout;
  /** How the list plays. Chosen by the author: artwork does not say. */
  playback: CreditsPlayback;
  /** Cards only: seconds each card holds before the next. Absent = the operator's Next. */
  advance?: number;
  /** The drawn role and name layers the style is read from, in reading order. */
  anchors: DesignSvgCreditsAnchor[];
  /** The drawn SHOW TITLE above the roles, in a look of its own: the list's first line, when it
   *  is not a role, is painted in this layer's look where it was drawn (owner walk 2026-11-10:
   *  "First line of the list is the topic/name of the show"). Absent = no title look. */
  title?: string;
}

export type CreditsLayout = (typeof CREDITS_LAYOUTS)[number];
export type CreditsPlayback = (typeof CREDITS_PLAYBACKS)[number];

/** One drawn layer the credits style is read from. */
export interface DesignSvgCreditsAnchor {
  /** The text layer's data-noacg-candidate marker value in the markup. */
  candidateId: string;
  /** What the layer shows in the sample. */
  kind: 'role' | 'name';
}

/**
 * The quiz binding: which text layers are the question and the answers, and which DRAWN layers
 * show each state (model L2 — the designer says what a state looks like, NoaCG says when).
 *
 * Every layer here is optional. A board with no drawn states still works: it selects, locks and
 * reveals as machine states, and simply shows nothing extra while it does. That is what keeps
 * the beginner path honest — bind two answers and press the buttons, then draw the looks later.
 */
export interface DesignSvgQuizBehaviour {
  kind: 'quiz';
  /** The quiz recipe's options as chosen: `lock` (require lock before reveal, on by default),
   *  `autoReveal` (a timer reveals a few seconds after the lock, off). */
  options?: Record<string, boolean>;
  /** Index into `DesignSvg.fields` of the question line. */
  question: number;
  /** Indices into `DesignSvg.fields` of the answer lines, in row order — A, B, C, … */
  answers: number[];
  /** Per answer row (parallel to `answers`), the drawn states as candidate ids. */
  rows: DesignSvgQuizRow[];
  /** The board-level "locked in" drawing, as a candidate id. */
  locked?: string;
}

/**
 * The poll binding: which drawn layers the live vote paints into
 * (docs/GRAPHIC_BEHAVIOUR_PLAN.md §12).
 *
 * EVERY MEMBER IS A CANDIDATE ID, NEVER A FIELD INDEX, and that is the difference from the quiz
 * above. A quiz's answers are things an operator TYPES, so they are operator fields; a poll's
 * question, options and figures all come from the round the operator opened, so the artwork's
 * layers are DISPLAY TARGETS the runtime writes into — the same posture as a countdown's drawn
 * readout, which is also driven rather than typed. The content itself rides three behaviour-owned
 * fields (`Question`, `Options`, `Vote count`), which is the wire the audience plane already
 * writes (`tallyValues` in ProductionAudienceWorkspace).
 *
 * Every layer is optional. A board with nothing bound still opens, closes and shows a result —
 * it simply paints nothing, which is what keeps the beginner path honest.
 */
export interface DesignSvgPollBehaviour {
  kind: 'poll';
  /** The drawn question line. */
  question?: string;
  /** One row per option, in the order the artwork draws them. */
  rows: DesignSvgPollRow[];
  /** The drawn "1,204 votes" line. */
  total?: string;
  /** The drawn VOTE NOW badge — shown while voting is open, hidden the moment it closes.
   *  This one IS the quiz's drawn-state model (plan §4, L2) reused unchanged. */
  badge?: string;
  /** `figures`: a POLL RESULT (svg-template-library TL5), whose typed figures show from the take.
   *  Absent on every vote made before, which waits for Show result as it always did. */
  options?: { figures?: boolean };
  /** The drawn RING the shares are painted into (#2344): a filled circle for a pie, a stroked one
   *  for a donut, each option an arc in its bar's colour. Absent on every board without one. */
  ring?: string;
}

/** One option row of a poll board. */
export interface DesignSvgPollRow {
  /** The drawn option label ("Kyllä"). Written from the round's own options. */
  label?: string;
  /**
   * The drawn BAR, whose length is this option's share.
   *
   * The bar is the piece no drawn state can express (plan §4): a bar has one pose per possible
   * share, so the designer draws it at its FULL length and the runtime interpolates. That is a
   * different answer to §4 from the quiz's, and it is the finding the third behaviour was for.
   */
  bar?: string;
  /** The drawn figure beside the bar ("43%"). Appears with the result, not before it. */
  value?: string;
  /** The drawn winner mark for this row — shown only once a winner is called, and never on a
   *  tie. A drawn state, exactly like the quiz's. */
  winner?: string;
  /** The drawn count beside the bar ("12"): the row's own votes, shown with the result like the
   *  figure (svg-template-library TL5). Absent on every board made before it. */
  count?: string;
}

/**
 * The SCORE binding: which text layers are each team's name and figure, and which drawn layer
 * flashes when that team scores (https://github.com/NoaCG/NoaCG-Studio/blob/01f6cfd26c21be5205177e7f2b540c7fb06f9bb4/docs/backlog/scoreboard-behaviour.md).
 *
 * IT IS THE THIRD SHAPE, AND THE FIRST MIXED ONE. A quiz's answers are things an operator TYPES,
 * so they are field INDICES; a poll's layers are things the audience plane WRITES, so they are
 * candidate ids. A score board is both at once: the team name and the score figure are typed and
 * bumped by the operator, so they are the artwork's own fields, while the flash and the full-time
 * mark are moments the designer drew, so they are candidate ids. Nothing had to be invented for
 * that — the seam already carried both vocabularies, one per behaviour, and this is the first
 * module to want them together.
 *
 * TWO OR MORE TEAMS, NEVER TWO (owner, 2026-09-03: *"a simple score tracker with two or more
 * teams"*). A row is a name and a score, and the count is how many the designer drew: a quiz show
 * with four contestants, a class split into six groups and a two-team match are one graphic with a
 * different row count.
 */
export interface DesignSvgScoreBehaviour {
  kind: 'score';
  /** One row per team, in the order the artwork draws them. */
  rows: DesignSvgScoreRow[];
  /** The board-level FULL TIME drawing, as a candidate id — a drawn state, like the quiz's lock. */
  final?: string;
}

/** One team's row of a score board. */
export interface DesignSvgScoreRow {
  /** Index into `DesignSvg.fields` of the team NAME line — what the operator types. */
  name: number;
  /** Index into `DesignSvg.fields` of the SCORE figure. A number field, which is what lets one
   *  press carry `current + 1` with the event (`adjust`, templates/types/scoreboard.ts). */
  score: number;
  /** The drawn flash for this row — the GOAL! plate, shown while this team's point is the one
   *  that just landed. Optional: a board that drew none still scores, it simply plays nothing. */
  flash?: string;
}

/** The drawn states of one answer row, each a `SvgGroupCandidate` id. */
export interface DesignSvgQuizRow {
  /** Shown while this row is the contestant's pick. */
  selected?: string;
  /** Shown on this row by the reveal when it is the correct answer. */
  correct?: string;
  /** Shown on this row by the reveal when it is NOT the correct answer. */
  wrong?: string;
  /** The row's own drawing (`Row A`: its plate and letter), shown while its Answer holds text, so
   *  one board plays two, three or four answers (svg-template-library TL5). Absent on every board
   *  made before it, which shows every row as drawn. */
  row?: string;
}

/**
 * The TIMER binding: which drawn layers a countdown shows at each moment
 * (docs/GRAPHIC_BEHAVIOUR_PLAN.md §13).
 *
 * IT BINDS NO CLOCK, AND THAT IS THE POINT. The clock is already a field: a text layer whose
 * sample reads as `M:SS` can be bound as a COUNTDOWN in the mapping step, which makes that node
 * the readout and its field the length in minutes (`DesignSvgField.countdown`, and the shared
 * runtime in templates/shared/clock.ts). The behaviour finds it rather than asking for it a
 * second time, so there is one answer to "which layer is the clock" and no way for two to
 * disagree. What it does ask for is the moments, and every one of them is optional: a board that
 * drew none still counts, pauses, resumes and resets — it simply shows nothing extra while it
 * does, which is the beginner path all three earlier behaviours keep.
 *
 * THE BAR IS THE VOTE BOARD'S MODEL, REACHING A SECOND BEHAVIOUR (§12's L4). A drain bar has one
 * pose per remaining second, so there is nothing to draw and nothing to pick: the designer draws
 * it at its FULL length and the runtime reads that as the whole duration.
 */
export interface DesignSvgTimerBehaviour {
  kind: 'timer';
  /** The drawn bar whose length is the time left, as a candidate id. Drawn FULL. */
  bar?: string;
  /** The drawn last-stretch look — shown once the count is inside the warning threshold. */
  warning?: string;
  /** The drawn HELD mark, shown while the operator has the clock paused. */
  paused?: string;
  /** The drawn TIME UP plate, shown once the count reaches zero. */
  expired?: string;
  /** `manualStart`: the Take shows the full length and Start begins the count. Absent on every
   *  countdown made before, which starts on the Take as it always did. */
  options?: { manualStart?: boolean };
}

/** A switch or a choice on the artwork's own hidden layers (docs/SVG_BEHAVIOUR_PLAN.md §7c). */
export type DesignSvgExtra =
  | {
      kind: 'switch';
      /** The operator's word for it - the button reads "Show <name>". */
      name: string;
      /** The hidden layer, as a group candidate id. */
      layer: string;
    }
  | {
      kind: 'choice';
      /** The operator's word for the set - the buttons' section. */
      name: string;
      /** Two or more options, each a hidden layer with the word the operator presses. */
      options: { label: string; layer: string }[];
      /** The option that shows from the take, by its layer: the one option the designer drew
       *  VISIBLE (an alert level's resting level, svg-template-library TL5). With it the choice is
       *  never empty: no "none" state and no empty value. Absent on every choice made before,
       *  which starts empty as it always did. */
      initial?: string;
    }
  | DesignSvgClock;

/**
 * THE CLOCK on the artwork's own time layer (templates/behaviours/clock.ts): an INSTANCED part,
 * so it sits beside a score tracker or any other one full recipe. One per graphic. A saved
 * `timer` behaviour is the older countdown and stays exactly that; nothing converts one into this.
 */
export interface DesignSvgClock {
  kind: 'clock';
  /** The operator's word for it - the section its buttons sit under. */
  name: string;
  /** The candidate id of the ticked text row that shows the time. */
  field: string;
  /** How it counts, chosen once by the author: never switched on air. */
  mode: 'count-up' | 'duration' | 'target-time';
  /** A target time's instant with its zone, `2026-11-14T19:00:00+02:00[Europe/Helsinki]`
   *  (control/clockTarget.ts). Absent on the other modes. */
  target?: string;
}

/** One outlined-text group hidden in favour of a placed HTML field. */
export interface DesignSvgOutline {
  /** The group's data-noacg-candidate marker value in the markup. */
  candidateId: string;
}

/** One text layer the author asked to have taken off the artwork. */
export interface DesignSvgHidden {
  /** The layer's data-noacg-candidate marker value in the markup. */
  candidateId: string;
}

/** One SVG picture layer bound as a filelist field. */
export interface DesignSvgImage {
  /** The node's data-noacg-candidate marker value in the markup. */
  candidateId: string;
  /** Operator-facing field label. */
  title: string;
}

/** One SVG text layer bound as an operator field. */
export interface DesignSvgField {
  /** The node's data-noacg-candidate marker value in the markup. */
  candidateId: string;
  /** Operator-facing field label. */
  title: string;
  /** The layer's own text — the sample/default value. */
  sample: string;
  /** True emits ftype "number" (a score, a count) instead of "textfield". */
  numeric: boolean;
  /** True binds the layer as a COUNTDOWN (plan P2 "clock ftype"): the node becomes the
   *  clock display (templates/shared/clock.ts drives it) and the field is the count's
   *  length in minutes, held in a hidden data source. The first such field wins - the
   *  shared runtime drives one clock; any later one binds as plain text. */
  countdown?: boolean;
  /**
   * HOW THE BLOCK SITS IN ITS BOX, where the author SAID so (docs/TEXT_BOX_BINDING.md,
   * "Alignment"). Absent = read off the drawing at play time, which is every import before the
   * control existed and every row nobody touched. The runtime's own vocabulary - `text-anchor`
   * sideways - so the emitted attribute and the declared value are one word.
   */
  align?: DesignSvgAlign;
  /**
   * KEEP THE OFFSET THE FILE RECORDED between where the block was drawn and where its anchor
   * puts it - the "wonky on purpose" case (owner, 2026-09-02: "what if you want to have the text
   * a little bit to the right, and it would fit the design?"). The number itself is measured at
   * play time and never stored; this only says to spend it. Absent = false, the snap he ruled for.
   * `'file'` = the artwork said so (a Photoshop file), with its `align`: a re-import lets the
   * reader's own answer win over it.
   */
  nudge?: boolean | 'file';
  /**
   * KEEP IT ON ONE LINE: a longer value fills the room sideways and then gets smaller, and never
   * wraps (owner, 2026-11-20: every text field chooses what happens when the text gets longer).
   * Asked on the mapping step for a line with no box of its own, where there is no panel to
   * grow. Absent = wraps into whatever room the drawing has, as every import before it did.
   */
  oneLine?: boolean;
  /**
   * THE BOX THE AUTHOR SET for this line (the Fields step's "Set text box"): a shape's or a drawn
   * area's candidate id. The fit measures the line in it before any search, and a growth rule on
   * it counts this line and no other box's. Absent = found by geometry, as every import before.
   */
  box?: string;
  /** THE MOST CHARACTERS this field should hold. A longer value is reported as too long and still
   *  shown whole. Absent = no limit. */
  max?: number;
}

/** A declared block alignment: which edge a longer value fills from, and where a wrapped block
 *  sits in a fixed box. Both axes at once, because the step's nine-dot grid sets both at once. */
export interface DesignSvgAlign {
  h: 'start' | 'middle' | 'end';
  v: 'top' | 'middle' | 'bottom';
}

/** How one referenced font family resolves (plan §4). Exactly one of the two sources is
 *  set when resolved; neither means UNRESOLVED — emitted with a warning, never blocked,
 *  because the designer may know the playout machine has the face installed. */
export interface DesignSvgFont {
  /** The family name exactly as the SVG references it. */
  family: string;
  /** A bundled face whose family name matches — its @font-face ships with the template. */
  fontId?: string;
  /** The weight the artwork's own NAME for the face states ("Archivo-Black" is 900), when it
   *  states one. Illustrator says the weight nowhere else, so a bundled variable file declared
   *  under that name has to be pinned to it (svg.ts `aliasFontFaceCss`). Optional and additive:
   *  a design saved before it existed declares the face as it always did. */
  weight?: number;
  /** A fetched (Google) or uploaded face, embedded as an asset like any custom font.
   *  Its `family` must equal the SVG's family name for the @font-face to apply. */
  customFont?: CustomFont;
}

/** The imported artwork a design is built on, with the natural size measured at import. */
export interface DesignArt {
  /** Relative asset path, e.g. "images/lower-third.png". */
  path: string;
  /** The design-space size everything positions against. For artwork larger than the frame
   *  (a 2× / retina export is the common case) this is the size scaled down to FIT the frame -
   *  the file keeps its full resolution; only the display size shrinks. */
  width: number;
  height: number;
  /** The file's real pixel size, kept when it differs from the fitted width/height above. */
  sourceWidth?: number;
  sourceHeight?: number;
  /** How the artwork meets text longer than it was drawn for. Absent = fixed (the image
   *  renders exactly as drawn — today's behaviour, and the default). */
  stretch?: DesignStretch;
}

/**
 * The imported artwork's scaling mode, per axis so more modes can be added later without
 * migrating anything: absent = fixed; `horizontal` = a 9-slice whose middle band stretches
 * with the widest text field (lower thirds, straps, name tags); `vertical` is reserved for
 * growing panels. All values are DESIGN px from the artwork's top-left.
 */
export interface DesignStretch {
  /** `left` = where the left cap ends, `right` = where the right cap starts. */
  horizontal?: { left: number; right: number };
  /** Reserved — the vertical axis lands here later with no data migration. */
  vertical?: { top: number; bottom: number };
}
