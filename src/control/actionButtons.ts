// ONE ⚡ BUTTON, WORKED OUT ONCE (#1727 item 1): what a graphic's action button or one-press pick
// says in its hover, whether it can be pressed, which pick option reads active, and what each
// option's press sends. The page draws it; this decides it.
//
// Two pages use it: the production page (home/CueActions.tsx `actionButtonFor`) imports it, and
// the exported controller (productionControllerHtml.ts), which ships as one self-contained file,
// carries its source (`ACTION_BUTTONS_PAGE_JS`), as it carries the live-press rule (livePress.ts).
// So `createActionButtons` IS ITS OWN WHOLE SCOPE: it reads nothing outside its body but the two
// naming words it is handed (control/controlWords.ts, themselves self-contained), and its body
// uses no syntax the build lowers into a shared helper (no object spread or rest, no `?.`, no
// `??`), so its `toString()` runs anywhere as it is. scripts/action-buttons.test.mjs runs it on
// the module, on that source, and on the module as the production build emits it.
//
// What a page owes it (`ButtonContext`) is what only the page knows: whether the layer holds the
// cue a press acts on, what the machine accepts there, what is showing, and what air was sent.

import { controlName, labelCarriesDelta } from './controlWords.ts';
import type { ControlButton } from '../blocks/animMachine';
import type { PickGroup } from './liveControls';

/** The words a button is named with (control/controlWords.ts). */
export type ButtonWords = { controlName: typeof controlName; labelCarriesDelta: typeof labelCarriesDelta };

/** The fields a press moves, as `adjustWords` reads them. */
export type MovingButton = Pick<ControlButton, 'adjust' | 'set' | 'add' | 'remove'>;

/** One control as a production presents it (controlModel `ArrangedControl`). */
export type ButtonControl = { button: ControlButton; label: string; named: boolean; options?: PickGroup };

/** What a page knows about one graphic's buttons now. */
export type ButtonContext = {
  /** The layer holds the cue a press acts on. */
  live: boolean;
  /** A press still goes with nothing on the layer (the exported controller's editor: an imported
   *  clock's Reset keeps its drawn time off air, #2117). */
  offAir?: boolean;
  /** The machine accepts the event where it stands. */
  legal: (event: string) => boolean;
  /** The word on the button this one waits for while the machine refuses it (controlModel
   *  `openerOf`). Absent or undefined: the hover names none. */
  first?: (event: string) => string | undefined;
  /** The event's option is on air (controlModel `isShowing`). Absent: nothing is marked. */
  showing?: (event: string) => boolean;
  /** The operator's word for a field. */
  labelOf: (key: string) => string | undefined;
  /** What the layer was last sent, which a pick's active option is read from. */
  aired: Record<string, string> | null;
  /** The cue on air, whose arguments a declared OGraf action's press sends. */
  airLabel?: string;
};

/** One pick option as drawn. */
export type PickOptionModel = { label: string; value: string; title: string; disabled: boolean; active: boolean; button: ControlButton };

/** One ⚡ control as drawn: a button, or (with `options`) a one-press pick's label and options. */
export type ActionButtonModel = {
  event: string;
  label: string;
  title: string;
  disabled: boolean;
  /** Its option is on air: marked, and a press on it sends nothing. */
  showing: boolean;
  destructive: boolean;
  named: boolean;
  options: PickOptionModel[] | null;
};

export type ActionButtons = {
  /** The figures a press moves, in the operator's words ('' when none is worth saying). */
  adjustWords: (button: MovingButton, labelOf: (key: string) => string | undefined, opts?: { delta?: boolean }) => string;
  /** The hover on a marked button. */
  showingTitle: (label: string) => string;
  /** The hover on a button the machine greys out; `first` is the press it waits for. */
  illegalEventTitle: (label: string, first?: string) => string;
  /** A pick option's press: the event with its field set to the option, carrying no payload. */
  pickButton: (button: ControlButton, group: PickGroup, value: string) => ControlButton;
  /** The control as drawn, under the heading `section` (absent when none is drawn over it). */
  buttonFor: (control: ButtonControl, section: string | undefined, ctx: ButtonContext) => ActionButtonModel;
};

export function createActionButtons(words: ButtonWords): ActionButtons {
  const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
  const entries = <T>(o: Record<string, T> | undefined): [string, T][] => {
    const out: [string, T][] = [];
    if (o) for (const k in o) if (has(o, k)) out.push([k, o[k]]);
    return out;
  };

  /* A FIELD WITH NO OPERATOR WORD IS NOT DESCRIBED, and the empty string is a real answer. A `set`
   * onto a HIDDEN holder is the graphic's own bookkeeping (the reported field a foreign host writes,
   * cli/skill/noacg-graphic/references/contract.md §5c), which the operator neither sees nor types
   * into, so `labelOf` has nothing for it; printing the raw key put `moves f16 to revealed with it`
   * on a Reveal button. Callers treat '' as "nothing worth saying" and fall through to the payload
   * wording. `delta: false` drops the "+1" for a caller whose BUTTON already says how much. */
  const adjustWords = (button: MovingButton, labelOf: (key: string) => string | undefined, opts?: { delta?: boolean }) => {
    const withDelta = !opts || opts.delta === undefined ? true : opts.delta;
    // `add`/`remove` move a line INTO or OUT OF a list, and the list is the half the operator
    // recognises: an unnameable SOURCE becomes "a line"; an unnameable list says nothing.
    const listPhrase = (key: string, source: string, joiner: string): string[] => {
      const list = labelOf(key);
      const from = labelOf(source);
      return list ? [(from === undefined ? 'a line' : from) + ' ' + joiner + ' ' + list] : [];
    };
    const out: string[] = [];
    entries(button.adjust).forEach(([key, delta]) => {
      const label = labelOf(key);
      if (label) out.push(withDelta ? label + ' ' + (delta > 0 ? '+' : '') + delta : label);
    });
    entries(button.set).forEach(([key, value]) => {
      const label = labelOf(key);
      if (label) out.push(label + ' to ' + (value || '(empty)'));
    });
    entries(button.add).forEach(([key, source]) => listPhrase(key, source, 'into').forEach((p) => out.push(p)));
    entries(button.remove).forEach(([key, source]) => listPhrase(key, source, 'out of').forEach((p) => out.push(p)));
    return out.join(', ');
  };
  const showingTitle = (label: string) => label + ' is on air now';
  // It names the BUTTON, never the machine's event id.
  const illegalEventTitle = (label: string, first?: string) => first
    ? 'Press ' + first + ' first. ' + label + ' waits for it.'
    : label + ' does nothing from where the graphic is now, so it is greyed out';

  // Every key but the payload, in its order; the field set to the option.
  const pickButton = (button: ControlButton, group: PickGroup, value: string): ControlButton => {
    const out = {} as Record<string, unknown>;
    for (const k in button) if (has(button, k) && k !== 'payload') out[k] = (button as unknown as Record<string, unknown>)[k];
    const set: Record<string, string> = {};
    set[group.field] = value;
    out.set = set;
    return out as unknown as ControlButton;
  };

  const buttonFor = (control: ButtonControl, section: string | undefined, ctx: ButtonContext): ActionButtonModel => {
    const b = control.button;
    const label = control.label;
    const legal = ctx.legal(b.event);
    const pressable = ctx.live || !!ctx.offAir;
    const name = words.controlName(label, section);
    // A choice's option on air (#2849): marked, still pressable, a press sends nothing. Never off
    // air, where nothing is on air to mark.
    const showing = ctx.live && legal && !!ctx.showing && ctx.showing(b.event);
    // The delta is dropped when the BUTTON already carries it: "+1" reads "moves Points 3 with it".
    const moved = adjustWords(b, ctx.labelOf, { delta: !words.labelCarriesDelta(b, label) });
    const title = showing
      ? showingTitle(name)
      : !pressable
        ? 'The graphic is not on air. Take the cue first.'
        : !legal
          ? illegalEventTitle(label, ctx.first && ctx.first(b.event))
          : moved
            ? // An adjust press moves a figure WITH the event, counted from what air shows; a `set`
              // press puts one back to a declared figure; an `add` press puts a line on a list.
              'Fires ' + name + ' on the live graphic and moves ' + moved + ' with it.'
            : b.typed
              ? // A declared OGraf action: the arguments are the on-air cue's, and whether the
                // Graphic takes it is its own (E2.2, AC-3).
                'Fires ' + name + ' on the live graphic with ' + (ctx.airLabel ? ctx.airLabel + '’s' : 'its cue’s') + ' arguments. The graphic decides whether it takes it.'
              : b.payload && b.payload.length
                ? // The payload in the OPERATOR'S words, not as `f7`.
                  'Fires ' + name + " on the live graphic, carrying this cue's " + b.payload.map((key) => {
                    const word = ctx.labelOf(key);
                    return word === undefined ? key : word;
                  }).join(', ') + '.'
                : 'Fires ' + name + ' on the live graphic.';
    const disabled = !pressable || !legal;
    const group = control.options;
    const active = group && ctx.aired && has(ctx.aired, group.field) ? ctx.aired[group.field] : undefined;
    return {
      event: b.event,
      label,
      title,
      disabled,
      showing,
      destructive: !!b.destructive,
      named: control.named,
      options: group
        ? group.options.map((o) => ({
            label: o.label,
            value: o.value,
            title: disabled ? title : 'Fires ' + name + ' on the live graphic with ' + o.label + '.',
            disabled,
            active: active === o.value,
            button: pickButton(b, group, o.value),
          }))
        : null,
    };
  };

  return { adjustWords, showingTitle, illegalEventTitle, pickButton, buttonFor };
}

/** The production page's copy. */
export const actionButtons = createActionButtons({ controlName, labelCarriesDelta });

/** `createActionButtons` as a page's script declares it, already made: the exported controller's copy. */
export const ACTION_BUTTONS_PAGE_JS = `var actionButtons = (${String(createActionButtons)})({ controlName: (${String(controlName)}), labelCarriesDelta: (${String(labelCarriesDelta)}) });`;
