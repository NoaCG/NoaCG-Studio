// HARDWARE PANELS, GRAPHIC ACTIONS (docs/work-specs/playout-companion-actions/spec.md, E6.1;
// docs/work-specs/hardware-panel-control/protocol.md §10): what an answering page advertises a panel
// may press on each pool graphic, and how it judges such a press before the one dispatcher runs it.
// Pure, so the page and a Node test read one answer (scripts/panel-feedback.test.mjs).
//
// A capability is a control the generated panel already draws for that graphic (a ⚡ control, each
// option of a one-press pick, a ± live number), named by a stable id, never by its label or its row.
// Its target is the POOL GRAPHIC: a press resolves to the cue live on that graphic's layer
// (control/liveControls.ts `liveSelection`), never the page's selection, and runs through
// control/graphicVerbs.ts like the block's own button. Argument descriptors are E1's typed nodes
// (model/ografTyped.ts), so a native option and a foreign OGraf action argument are one model. A
// foreign action (E6.2) is the block's typed ⚡ button: it targets the program instance (the cue live
// on the layer, named by the press), its legality is unknown (the Graphic decides, never greyed by a
// machine), and it sends the key's own arguments, or with none the live cue's, as the button does.
//
// Old modules read every feedback payload's `v` and stop at a number they do not know, so the
// `actions` and `settled` events carry `av` (the actions protocol) and no `v`: an old module ignores
// them, and a panel presses a graphic action only after a page advertised it.
//
// Runtime imports carry `.ts` so Node resolves them; everything else is a type.

import type { FieldDescriptor } from '../model/fieldModel';
import type { ArrangeRead, ArrangedControl, ArrangedControls, ControlButton } from './controlModel';
import type { VerbSelection } from './graphicVerbs';
import { arrangeControls, isEventLegal, isShowing, movedKeys } from './controlModel.ts';
import { withLiveLabels } from '../blocks/controlLabels.ts';
import { actionCarriesValues } from './selectionAir.ts';
import { liveNumberFields, offAirNote, pickButton, pickOptions, unheldNote } from './liveControls.ts';
import { VersionRing } from './panelFeedback.ts';
import { describeOgraf, readJson, readOgrafDeclared, typedUnsupportedAt, validateActionArgs, type TypedNode } from '../model/ografTyped.ts';

/** The graphic-actions protocol. The panel protocol stays 1 for every existing message and verb. */
export const ACTIONS_PROTOCOL = 2;

/** The verb a graphic action travels as, through `panel_press` (supabase/migrations/0103). */
export const ACTION_VERB = 'graphic-action';

/** At most this many graphics, and capabilities per graphic, go to a panel (`more` says so). */
export const ACTION_GRAPHICS_MAX = 32;
export const ACTION_CAPS_MAX = 48;
/** And at most this many UTF-8 bytes of graphics in one `actions` event, well inside a Realtime
 *  broadcast's limit whatever the labels' script: the graphics that do not fit are left out and
 *  `more` says so. */
export const ACTION_OFFER_MAX_BYTES = 64 * 1024;

/** The relay's bounds (`panel_action_fault` in 0103): an argument object's JSON text, and how deep
 *  its containers nest (the object itself is level 1). The page measures the compact text and the
 *  relay jsonb's spaced one, so the page is never the stricter of the two: whatever the relay
 *  passes, the page passes. */
export const ACTION_ARGS_MAX_CHARS = 4096;
export const ACTION_ARGS_MAX_DEPTH = 8;

/** A capability id: its kind, then the control's own name (an event, a field, a foreign action). */
export const CAP_ID = /^(event|step|foreign):\P{Cc}{1,96}$/u;
/** A graphic name, a cue id: what `panel_press` admits as `target` and `instance`. */
const TEXT_128 = /^\P{Cc}{0,128}$/u;

export type CapabilityKind = 'event' | 'step' | 'foreign';

/** One thing a panel may press on one graphic. */
export interface PanelCapability {
  id: string;
  kind: CapabilityKind;
  /** The word the operator reads on the page (ARRANGE's name, the field's label). */
  label: string;
  /** Where the page draws it: pinned above the fold, in a section, or behind More. */
  place: 'pinned' | 'section' | 'more';
  /** Its section; for a pinned or More control, the one it belongs to, which a panel's key names when
   *  two controls read the same (an imported score's +1 per row). */
  section?: string;
  /** The argument object's schema (E1's model), or null for a press that takes none. */
  args: TypedNode | null;
  /** A pick's option words, in the page's order, and the option air shows now. */
  options?: { value: string; label: string }[];
  active?: string;
  /** Whether the page would take this press now, and why not. */
  allowed: boolean;
  note?: string;
  /** False for a control a panel cannot press (a foreign action whose arguments this version does
   *  not carry): advertised, visible and disabled, never run. */
  invocable: boolean;
  /** A ± number only: the steps (-1, 1) an event of this graphic already presses, moving this figure
   *  and nothing else, so a panel's ready keys need no second key for them. The step itself stays
   *  on offer, so a saved key keeps working. */
  covered?: number[];
}

/** One pool graphic as a panel sees it. */
export interface PanelGraphic {
  graphic: string;
  /** Pinned on this production's pages: preset material only, never authority. */
  pinned: boolean;
  /** The cue live on its layer (the instance a press names), or null off air. */
  live: string | null;
  cue: string | null;
  caps: PanelCapability[];
}

export interface PanelActions {
  /** `panel_press` relays graphic actions (0103 applied); false on an older database. */
  relay: boolean;
  graphics: PanelGraphic[];
}

export const NO_ACTIONS: PanelActions = { relay: false, graphics: [] };

// ── What a page advertises ──────────────────────────────────────────────────────────────────────

/** The argument object a one-press pick takes: its option, one of the declared values. */
export const optionArgs = (values: readonly string[]): TypedNode => ({
  path: '',
  type: 'object',
  closed: true,
  properties: [{ key: 'option', required: true, node: { path: 'option', type: 'string', enum: [...values] } }],
});

/** The argument object a ± live number takes: one step down or up, as the page's two buttons. */
export const STEP_ARGS: TypedNode = {
  path: '',
  type: 'object',
  closed: true,
  properties: [{ key: 'delta', required: true, node: { path: 'delta', type: 'integer', enum: [-1, 1] } }],
};

export interface GraphicControls {
  graphic: string;
  /** The cue live on the graphic's layer, as `liveSelection` resolves it, and its label. */
  live: string | null;
  cue: string | null;
  /** The panel exactly as the page arranges it (controlModel `arrangeControls`, picks included). */
  arranged: ArrangedControls;
  /** The ± live numbers the page draws (liveControls `liveNumberFields`). */
  numbers: readonly FieldDescriptor[];
  /** The page's own greying: whether a control would fire now (`isEventLegal` and the values
   *  rule), and whether the numbers would step (the live cue is one this page holds). */
  legal: (event: string) => boolean;
  /** Whether a control's option is on air (`isShowing`): a choice's marked button, which a press
   *  leaves alone. False off air and while the page waits for an answer newer than its last send. */
  showing: (event: string) => boolean;
  stepping: boolean;
  /** What air shows, for a pick's active option. */
  aired: Record<string, string> | null;
  /** The live cue is one this page holds, so its typed ⚡ button would send (a foreign action). */
  held: boolean;
  /** The graphic's declared foreign actions (`declaredForeign`), for its typed ⚡ buttons. */
  foreign: ForeignActions;
}

/** What the page reads one pool graphic's controls from (its template's declaration, parsed once). */
export interface ControlsMachine {
  buttons: ControlButton[];
  descriptors: FieldDescriptor[];
  /** The events Continue walks: a payload riding one of these is preparation, never a pick. */
  path: ReadonlySet<string>;
  legality: Record<string, Record<string, string[]>>;
  /** Its declared OGraf actions as a panel may press them (`declaredForeign`), read once. */
  foreign?: ForeignActions;
}

const arrangedBy = (m: ControlsMachine, values: Record<string, string> | null, arrange: Record<string, ArrangeRead> | undefined) =>
  arrangeControls(withLiveLabels(m.buttons, values), arrange, (b) => pickOptions(b, m.descriptors, m.path, m.buttons));

/** The controls of a graphic that is off air, in the words that its next Take gives them: a button of a page keeps
 *  its words when the graphic comes on. */
export const controlsOffAir = (g: GraphicControls, m: ControlsMachine, values: Record<string, string> | null, arrange: Record<string, ArrangeRead> | undefined): GraphicControls =>
  g.live || !values ? g : { ...g, arranged: arrangedBy(m, values, arrange) };

/**
 * ONE GRAPHIC'S LIVE CONTROLS, AS A BLOCK DRAWS THEM AND A PANEL IS OFFERED THEM: the arrangement
 * (ARRANGE, the live labels, the picks), the ± numbers and the greying, for the selection a press
 * on that graphic uses. One function, so the screen and a panel cannot disagree about a control.
 */
export function graphicControls(g: {
  graphic: string;
  machine: ControlsMachine;
  sel: VerbSelection;
  /** The cue live on the layer, as the live map names it (the instance), or null off air. */
  live: string | null;
  /** The graphic's machine state as it last answered. */
  state: Parameters<typeof isEventLegal>[2];
  /** What air was last sent on the layer, when it is live. */
  aired: Record<string, string> | null;
  arrange: Record<string, ArrangeRead> | undefined;
  /** The fields the edited cue's live candidate supplies (no stepper for them). */
  candidate: readonly string[];
  /** This page sent the graphic something its last answer does not reflect yet: no option reads
   *  as on air until a newer one arrives, so a stale mark never swallows a press. */
  unanswered?: boolean;
}): GraphicControls {
  const m = g.machine;
  return {
    graphic: g.graphic,
    live: g.live,
    cue: g.sel.airCue?.label ?? null,
    arranged: arrangedBy(m, g.aired, g.arrange),
    numbers: liveNumberFields(m.descriptors, m.buttons, g.candidate),
    // A layer holding a cue this page cannot see has no values to carry: such presses wait.
    // A declared OGraf action is not the machine's: its legality is unknown, never greyed by it (E2.1).
    legal: (event) => !!m.buttons.find((b) => b.event === event)?.typed || (isEventLegal(m.legality, event, g.state) && (!!g.sel.airCue || !actionCarriesValues(m.buttons.find((b) => b.event === event) ?? { payload: [] }))),
    showing: (event) => !!g.live && !g.unanswered && isShowing(g.state, event),
    stepping: g.sel.editingIsLive,
    aired: g.aired,
    held: !!g.sel.airCue,
    foreign: m.foreign ?? NO_FOREIGN,
  };
}

/**
 * A NATIVE GRAPHIC'S CAPABILITIES: every control its live block draws, in the block's order
 * (pinned, the sections, More), then its ± numbers. Labels, options and greying are the page's own,
 * so a panel and the screen cannot disagree about what a press is or whether it would go.
 */
export function graphicCapabilities(g: GraphicControls): PanelCapability[] {
  const live = !!g.live;
  const caps: PanelCapability[] = [];
  const covered = new Map<string, number[]>();
  const control = (c: ArrangedControl, place: PanelCapability['place'], section?: string) => {
    if (c.button.typed) return void caps.push(foreignCapability(g, c, place, section));
    const [field, ...others] = movedKeys(c.button);
    const delta = others.length === 0 ? c.button.adjust?.[field] : undefined;
    if ((delta === 1 || delta === -1) && CAP_ID.test(`event:${c.button.event}`)) covered.set(field, [...(covered.get(field) ?? []), delta]);
    const allowed = live && g.legal(c.button.event);
    const note = !live ? offAirNote(g.graphic) : allowed ? undefined : `${c.label} cannot fire in the graphic's state now`;
    const options = c.options?.options;
    caps.push({
      id: `event:${c.button.event}`,
      kind: 'event',
      label: c.label,
      place,
      ...(section ? { section } : {}),
      args: options ? optionArgs(options.map((o) => o.value)) : null,
      ...(options ? { options: options.map((o) => ({ value: o.value, label: o.label })) } : {}),
      ...(options && g.aired?.[c.options!.field] !== undefined ? { active: g.aired[c.options!.field] } : {}),
      allowed,
      ...(note ? { note } : {}),
      invocable: true,
    });
  };
  for (const c of g.arranged.pinned) control(c, 'pinned', c.home);
  for (const [section, controls] of g.arranged.sections) for (const c of controls) control(c, 'section', section);
  for (const c of g.arranged.more) control(c, 'more', c.home);
  for (const d of g.numbers) {
    const allowed = live && g.stepping;
    const note = !live ? offAirNote(g.graphic) : allowed ? undefined : unheldNote(g.graphic);
    const steps = covered.get(d.key);
    caps.push({ id: `step:${d.key}`, kind: 'step', label: d.label, place: 'section', args: STEP_ARGS, allowed, ...(note ? { note } : {}), invocable: true, ...(steps ? { covered: steps } : {}) });
  }
  return caps.filter((c) => CAP_ID.test(c.id)).slice(0, ACTION_CAPS_MAX);
}

/**
 * A TYPED ⚡ BUTTON AS A PANEL CAPABILITY (E6.2): the declared foreign action under the block's own
 * label and place, pressable while its graphic is live with a cue this page holds, as the button
 * is. Never greyed by the machine: its legality is unknown and the Graphic decides. An action whose
 * arguments this version does not carry is offered visible and disabled, with the reason.
 */
function foreignCapability(g: GraphicControls, c: ArrangedControl, place: PanelCapability['place'], section?: string): PanelCapability {
  const id = `foreign:${c.button.event}`;
  const declared = g.foreign.caps.find((f) => f.id === id);
  const at = { label: c.label, place, ...(section ? { section } : {}) };
  if (!declared) {
    const why = g.foreign.refused.find((r) => r.action === c.button.event)?.reason;
    return { id, kind: 'foreign', ...at, args: null, allowed: false, note: `${c.label} cannot be pressed from a panel${why ? `: ${why}` : ''}`, invocable: false };
  }
  const allowed = !!g.live && g.held;
  const note = !g.live ? offAirNote(g.graphic) : allowed ? undefined : unheldNote(g.graphic);
  return { ...declared, ...at, allowed, ...(note ? { note } : {}), invocable: true };
}

/** One pool graphic as a panel sees it, or null when it has nothing to press or a name the relay
 *  cannot carry (a graphic with no live controls draws no block either). */
export function panelGraphic(g: GraphicControls, pinned: boolean): PanelGraphic | null {
  if (!g.graphic || !TEXT_128.test(g.graphic)) return null;
  const caps = graphicCapabilities(g);
  return caps.length > 0 ? { graphic: g.graphic, pinned, live: g.live, cue: g.cue, caps } : null;
}

/** A foreign action a manifest declares that cannot be offered, and why. */
export interface ForeignRefusal {
  action: string;
  reason: string;
}

/** A graphic's declared foreign actions: the pressable ones and the refused ones with why. */
export interface ForeignActions {
  caps: PanelCapability[];
  refused: ForeignRefusal[];
}
const NO_FOREIGN: ForeignActions = { caps: [], refused: [] };

/** The foreign actions a graphic's kept OGraf declaration (`SpxTemplate.ograf`, `{v, manifest}`)
 *  offers a panel: none for one this build cannot read, whose typed buttons the page draws none of. */
export function declaredForeign(ograf: unknown): ForeignActions {
  const read = readOgrafDeclared(ograf);
  return read.status === 'ok' ? foreignCapabilities((ograf as { manifest: unknown }).manifest) : NO_FOREIGN;
}

/**
 * A FOREIGN OGraf PACKAGE'S ACTIONS AS DESCRIPTORS (E1's model, `describeOgraf`): each custom
 * action with its typed argument schema. An action whose arguments use
 * something E1 does not carry (a note at or under its schema) is refused with that reason rather
 * than offered with a plausible form, as is one whose id cannot be a capability id.
 */
export function foreignCapabilities(manifest: unknown): { caps: PanelCapability[]; refused: ForeignRefusal[] } {
  const described = describeOgraf(manifest);
  const declared = (manifest as { customActions?: unknown } | null)?.customActions;
  const caps: PanelCapability[] = [];
  const refused: ForeignRefusal[] = [];
  for (const action of described.actions) {
    const id = `foreign:${action.id}`;
    // E1 notes an action by its place in the manifest's list.
    const index = Array.isArray(declared) ? declared.findIndex((raw) => (raw as { id?: unknown } | null)?.id === action.id) : -1;
    const prefix = `customActions[${index}]`;
    const note = described.notes.find((n) => n.at === prefix || n.at.startsWith(`${prefix}.`) || n.at.startsWith(`${prefix}[`));
    const unsupported = action.args && typedUnsupportedAt(action.args) !== null;
    if (!CAP_ID.test(id)) refused.push({ action: action.id, reason: 'its id is not one a panel can name' });
    else if (note || unsupported) refused.push({ action: action.id, reason: note?.reason ?? 'its arguments use a schema feature this version does not carry' });
    else caps.push({ id, kind: 'foreign', label: action.name, place: 'section', args: action.args, allowed: false, invocable: true });
  }
  return { caps, refused };
}

export interface ActionsMeta {
  actionsVer: number;
  page: string;
  claim: number;
}

/** The `actions` feedback event (protocol §10.2): no `v`, so a module that predates it ignores it. */
export function wireActions(a: PanelActions, m: ActionsMeta) {
  const graphics: PanelGraphic[] = [];
  const utf8 = new TextEncoder();
  let bytes = 0;
  for (const g of a.graphics.slice(0, ACTION_GRAPHICS_MAX)) {
    bytes += utf8.encode(JSON.stringify(g)).length + 1;
    if (bytes > ACTION_OFFER_MAX_BYTES) break;
    graphics.push(g);
  }
  return {
    av: ACTIONS_PROTOCOL,
    actionsVer: m.actionsVer,
    page: m.page,
    claim: m.claim,
    relay: a.relay,
    graphics,
    more: graphics.length < a.graphics.length,
  };
}


// ── A relayed graphic action ────────────────────────────────────────────────────────────────────

export interface ActionPress {
  /** The pool graphic. */
  target: string;
  /** The `actionsVer` the key was drawn from. */
  seen: number;
  pressId: string;
  claim: number;
  cap: string;
  /** The cue the key showed live on the graphic ('' off air). */
  instance: string;
  args: Record<string, unknown>;
  panel: { id: string; label: string };
}

/** A press that is a graphic action but out of the relay's bounds: answered `invalid`, never run. */
export interface OutOfBounds {
  invalid: string;
  pressId: string;
  claim: number;
  panel: { id: string; label: string };
}

/** Whether `text` holds more than `max` characters, counted as the relay counts them (code
 *  points), stopping at `max + 1`. */
function longer(text: string, max: number): boolean {
  if (text.length <= max) return false;
  let n = 0;
  for (const _ of text) if (++n > max) return true;
  return false;
}

/**
 * Read a relayed `graphic-action` press: the press, an `OutOfBounds` naming the bound it broke (so
 * the page answers it rather than leaving the panel waiting), or null when it is not a graphic
 * action or carries no press id and claim to answer by. The bounds are the relay's own, checked
 * again here because this page is the second boundary (AC-3). Linear in the payload: the argument
 * object is walked once, iteratively, by E1's `readJson`, before its text is measured.
 */
export function readActionPress(p: unknown): ActionPress | OutOfBounds | null {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const o = p as Record<string, unknown>;
  if (o.verb !== ACTION_VERB || typeof o.press_id !== 'string' || typeof o.claim !== 'number') return null;
  const raw = (o.panel ?? {}) as Record<string, unknown>;
  const panel = { id: typeof raw.id === 'string' ? raw.id : '', label: typeof raw.label === 'string' ? raw.label : 'A panel' };
  const out = (invalid: string): OutOfBounds => ({ invalid, pressId: o.press_id as string, claim: o.claim as number, panel });
  if (o.v !== ACTIONS_PROTOCOL) return out('a graphic action of another protocol');
  if (typeof o.target !== 'string' || !o.target || !TEXT_128.test(o.target)) return out('target');
  if (typeof o.instance !== 'string' || !TEXT_128.test(o.instance)) return out('instance');
  if (typeof o.cap !== 'string' || !CAP_ID.test(o.cap)) return out('cap');
  if (typeof o.seen !== 'number' || !Number.isInteger(o.seen) || o.seen < 0) return out('seen');
  const args = o.args ?? {};
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return out('args');
  const fault = readJson(args, ACTION_ARGS_MAX_DEPTH);
  if (fault !== null) return out(`args: ${fault}`);
  if (longer(JSON.stringify(args), ACTION_ARGS_MAX_CHARS)) return out('args-size');
  return { target: o.target, seen: o.seen, pressId: o.press_id, claim: o.claim, cap: o.cap, instance: o.instance, args: args as Record<string, unknown>, panel };
}

/** The last published actions, by `actionsVer`, as the panel state's ring is (panelFeedback.ts). */
export class ActionsRing extends VersionRing<PanelActions> {}

export type ActionOutcome = 'stale' | 'not-allowed' | 'not-here' | 'invalid';

/** A press the page may run: the graphic, the capability as advertised now, its arguments. */
export interface ActionRun {
  graphic: string;
  cap: PanelCapability;
  args: Record<string, unknown>;
  /** The cue the key showed live on the graphic, which the dispatcher holds the press to. */
  instance: string;
}

/** What a page offers a panel: its graphic actions now, and how its one dispatcher runs one. */
export interface PanelOffer {
  list: () => Omit<PanelActions, 'relay'>;
  act: (run: ActionRun) => Promise<PressDone>;
}

/** What one graphic action came to once the dispatcher answered (control/graphicVerbs.ts). */
export interface PressDone {
  outcome: 'accepted' | 'refused' | 'failed' | 'unknown';
  note?: string;
  /** Refused as a question: the same press again within `ASK_MS` (./quickPress.ts) does it. */
  asks?: true;
  /** The values an event button carried, by field id, once it was accepted. */
  sent?: Readonly<Record<string, string>>;
}

const sameDeclaration = (a: PanelCapability, b: PanelCapability) => a.kind === b.kind && JSON.stringify(a.args) === JSON.stringify(b.args);

/**
 * JUDGE A GRAPHIC ACTION (protocol §10.4) against what the page advertises now and what the key
 * was drawn from. The claim and the press id are the caller's, as for every press. A capability is
 * found by its id only, so a saved key is never rebound by label or position; one the graphic no
 * longer declares, or declares differently, is stale; the instance the key showed must still be
 * the cue live on the layer; the arguments must validate against the declared schema.
 */
export function judgeAction(press: ActionPress, now: PanelActions, then: PanelActions | undefined): { refused: ActionOutcome; note: string } | { run: ActionRun } {
  if (!then) return { refused: 'stale', note: 'the key was drawn too long ago' };
  const graphic = now.graphics.find((g) => g.graphic === press.target);
  if (!graphic) return { refused: 'stale', note: `${press.target} is no longer in the production` };
  const cap = graphic.caps.find((c) => c.id === press.cap);
  const drawn = then.graphics.find((g) => g.graphic === press.target)?.caps.find((c) => c.id === press.cap);
  if (!cap) return { refused: 'stale', note: `that action is no longer on ${press.target}` };
  if (!drawn || !sameDeclaration(cap, drawn)) return { refused: 'stale', note: `${cap.label} changed on ${press.target} since the key was drawn` };
  if (!cap.invocable) return { refused: 'not-here', note: `${cap.label} cannot be pressed from a panel` };
  if ((graphic.live ?? '') !== press.instance) {
    return graphic.live ? { refused: 'stale', note: `the cue on ${press.target} changed` } : { refused: 'not-allowed', note: offAirNote(press.target) };
  }
  const args = Object.keys(press.args).length === 0 && !cap.args ? undefined : press.args;
  // A foreign key with no arguments sends the live cue's, as the block's button does; those are
  // validated whole when the press is sent (model/ografTyped.ts `typedActionFor`).
  const errors = usesCueArgs(cap, press.args) ? [] : validateActionArgs({ id: cap.id, name: cap.label, args: cap.args }, args);
  if (errors.length > 0) return { refused: 'invalid', note: `${cap.label}: ${errors[0].at ? `${errors[0].at} ` : ''}${errors[0].reason}` };
  if (!cap.allowed) return { refused: 'not-allowed', note: cap.note ?? `${cap.label} is not allowed right now` };
  return { run: { graphic: press.target, cap, args: press.args, instance: press.instance } };
}

/** A foreign press with no arguments of its own sends the live cue's kept ones (E2.1's button). */
export const usesCueArgs = (cap: Pick<PanelCapability, 'kind'>, args: Record<string, unknown>) => cap.kind === 'foreign' && Object.keys(args).length === 0;

/** RUN A JUDGED CAPABILITY through the page's one dispatcher, with the selection a press on that
 *  graphic uses (`liveSelection`): the block's own verb, the block's own button. */
export function runCapability(
  run: ActionRun,
  machine: ControlsMachine | undefined,
  sel: VerbSelection,
  verbs: {
    event: (sel: VerbSelection, button: ControlButton, named?: string, args?: Record<string, unknown>) => Promise<PressDone>;
    bump: (sel: VerbSelection, field: string, delta: number, named?: string) => Promise<PressDone>;
  },
): Promise<PressDone> {
  const press = machine && capabilityPress(run, machine.buttons, (b) => pickOptions(b, machine.descriptors, machine.path, machine.buttons));
  if (!press) return Promise.resolve({ outcome: 'refused', note: `that action is no longer on ${run.graphic}` });
  // The cue the key was drawn for, held to after every wait: the judge compared it with the offer,
  // which can be a render old, and the selection draws no cue for a layer this page cannot see.
  if ('foreign' in press) return verbs.event(sel, press.foreign, run.instance, usesCueArgs(run.cap, run.args) ? undefined : run.args);
  return 'event' in press ? verbs.event(sel, press.event, run.instance) : verbs.bump(sel, press.step, press.delta, run.instance);
}

/** What a capability presses, from the graphic's declared controls: the event button (a pick's
 *  option set, as the page's own option button), the typed ⚡ button of a foreign action, or the
 *  field and step of a ± number. */
export function capabilityPress(
  run: ActionRun,
  buttons: readonly ControlButton[],
  pickOf: (button: ControlButton) => { field: string; options: { label: string; value: string }[] } | null,
): { event: ControlButton } | { foreign: ControlButton } | { step: string; delta: number } | null {
  const [kind, name] = [run.cap.kind, run.cap.id.slice(run.cap.id.indexOf(':') + 1)];
  if (kind === 'step') return { step: name, delta: run.args.delta as number };
  // Each kind presses only its own buttons: a native id never reaches a typed button, nor back.
  const button = buttons.find((b) => b.event === name && !!b.typed === (kind === 'foreign'));
  if (!button) return null;
  if (kind === 'foreign') return { foreign: button };
  const group = pickOf(button);
  return { event: group ? pickButton(button, group, String(run.args.option)) : button };
}
