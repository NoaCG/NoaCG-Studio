import { useSyncExternalStore, type ComponentProps, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import type { ArrangedControl, ArrangedControls, ControlButton } from '../../control/controlModel';
import { actionButtons } from '../../control/actionButtons';
import type { FieldDescriptor } from '../../model/fieldModel';
import type { ArrangeEntry, ShowProfile } from '../../model/profile';
import ActionArranger from './ActionArranger';
import OgrafSteps, { type OgrafStepsView } from './OgrafSteps';
import { IconPin } from '../icons';
import HoldButton from './HoldButton';
import { PRESS_SAYS, markTitle, pressKey, type PressMark } from '../../control/pressFeedback';
import type { StorePart } from '../../control/storePart';
import { said } from '../../control/practiceWords';

/** What one graphic's ⚡ buttons are judged and pressed against: whether the layer is up, whether
 *  the machine accepts an event where it stands, the operator's word for a field, what the layer
 *  was last sent, and the press. */
export interface ActionContext {
  live: boolean;
  legal: (event: string) => boolean;
  /** Whether a button's option is on air (controlModel `isShowing`): a choice's, read off its
   *  field. Marked, and a press on it does nothing. Absent: nothing is marked. */
  showing?: (event: string) => boolean;
  labelOf: (key: string) => string | undefined;
  aired: Record<string, string> | null;
  fire: (button: ControlButton) => void;
  /** The press marks (control/pressFeedback.ts), which keep only the instance on air's, and the
   *  graphic: each button subscribes to its own, so a press redraws that button and not the page. */
  marks?: { part: StorePart<Readonly<Record<string, PressMark>>>; graphic: string };
  /** The cue on air, whose kept arguments a declared OGraf action's press sends. */
  airLabel?: string;
  /** On the phone page (docs/work-specs/phone-page/spec.md): `off` greys every button, and one the
   *  graphic declares destructive takes a hold, and so does Reset clock. */
  phone?: { off: boolean };
}

/** The built-in match clock's reset. Its button is not declared destructive, so it looks like any other
 *  on the computer, and shows saved long ago carry it that way: the phone holds it by its event. */
const CLOCK_RESET = 'clockReset';

const noSubscribe = () => () => {};
const noMark = () => null;

/** What a button's last press came to on the instance on air now, subscribed by that button alone. */
function useMark(marks: ActionContext['marks'], event: string): PressMark | null {
  const read = marks ? () => marks.part.get()[pressKey(marks.graphic, event)] ?? null : noMark;
  return useSyncExternalStore(marks ? marks.part.subscribe : noSubscribe, read);
}

/** The mark's attributes: its state for styling and tests, its icon drawn by CSS beside the label. */
const markAttrs = (mark: PressMark | null) => (mark ? { 'data-press': mark.state, 'data-press-icon': PRESS_SAYS[mark.state].icon } : {});

/** A ⚡ button wearing its last press's mark. */
function MarkedButton({ marks, event, title, ...rest }: ComponentProps<'button'> & { marks: ActionContext['marks']; event: string; title: string }) {
  const mark = useMark(marks, event);
  return <button {...rest} title={markTitle(title, mark)} {...markAttrs(mark)} />;
}

/** The same on the phone page, for a button that takes a hold. */
function MarkedHold({ marks, event, title, ...rest }: ComponentProps<typeof HoldButton> & { marks: ActionContext['marks']; event: string; title: string }) {
  const mark = useMark(marks, event);
  return <HoldButton {...rest} title={markTitle(title, mark)} mark={markAttrs(mark)} />;
}

/** A one-press pick's label wearing its last press's mark. */
function MarkedLabel({ marks, event, label }: { marks: ActionContext['marks']; event: string; label: string }) {
  const mark = useMark(marks, event);
  return (
    <span className="pd-pick-label" title={mark ? markTitle(label, mark) : undefined} {...markAttrs(mark)}>
      {label}
    </span>
  );
}

// A run of "+2 {team|A}" adjustments can share one readable team name. Group by
// the declared field, never by the live text. Keep mixed or reordered rows intact.
function scoreRows(controls: ArrangedControl[]) {
  const rows: { field: string; name: string; actions: { control: ArrangedControl; delta: string }[] }[] = [];
  for (const control of controls) {
    const { button, named, label } = control;
    const match = named && button.labelTemplate?.match(/^([+−-]\d{1,2})\s+(\{[^{}]+\})$/);
    if (!match || control.options || !button.adjust || !label.startsWith(match[1] + ' ')) return null;
    const [, delta, field] = match;
    const name = label.slice(delta.length + 1);
    const last = rows[rows.length - 1];
    if (last?.field === field) last.actions.push({ control, delta });
    else rows.push({ field, name, actions: [{ control, delta }] });
  }
  return rows.length >= 2 && rows.every(row => row.actions.length >= 2) ? rows : null;
}

/** One graphic's ⚡ button, drawn the same in its three places (pinned above the fold, inside its
 *  section, under "More"). The DECLARATION decides everything the press does; the arrangement
 *  decides only the word and where it sits. `section` is the heading drawn over the button, which
 *  names it in the hover (`controlName`), so five presses all labelled "+1" are told apart.
 *
 *  A ONE-PRESS PICK (`control.options`, control/liveControls.ts) is the same control drawn as its
 *  label and one button per option: a press sets the field to that option and fires the event in
 *  one send, and the option the layer was last sent reads active. */
export function actionButtonFor(ctx: ActionContext) {
  return (control: ArrangedControl, section?: string, delta?: string): ReactNode => {
    // Title, greying, the mark and each pick option are worked out once, for this page and the
    // exported controller alike (control/actionButtons.ts).
    const m = actionButtons.buttonFor(control, section, ctx);
    const holds = m.destructive || m.event === CLOCK_RESET;
    if (m.options) {
      return (
        <span key={m.event} className="pd-pick" role="group" aria-label={m.label} data-testid={`cue-action-${m.event}`}>
          <MarkedLabel marks={ctx.marks} event={m.event} label={m.label} />
          {m.options.map((o) => ctx.phone && holds ? (
            <HoldButton key={o.value} className={`pd-action destructive${o.active ? ' active' : ''}`} disabled={o.disabled || ctx.phone.off} onHold={() => ctx.fire(o.button)} testId={`cue-pick-${m.event}-${o.value}`} label={o.label} />
          ) : (
            <button
              key={o.value}
              className={`pd-action pd-pick-option${o.active ? ' active' : ''}`}
              aria-pressed={o.active}
              disabled={o.disabled || ctx.phone?.off}
              title={o.title}
              onClick={() => ctx.fire(o.button)}
              data-testid={`cue-pick-${m.event}-${o.value}`}
              data-sends-first
            >
              {o.label}
            </button>
          ))}
        </span>
      );
    }
    if (ctx.phone && holds) {
      return <MarkedHold key={m.event} marks={ctx.marks} event={m.event} title={m.title} className="pd-action destructive" disabled={m.disabled || ctx.phone.off} onHold={() => { if (!m.showing) ctx.fire(control.button); }} testId={`cue-action-${m.event}`} label={delta ?? m.label} />;
    }
    return (
      <MarkedButton
        key={m.event}
        marks={ctx.marks}
        event={m.event}
        aria-label={delta ? m.label : undefined}
        className={`pd-action${m.destructive ? ' destructive' : ''}${m.named ? ' named' : ''}${m.showing ? ' active' : ''}`}
        aria-pressed={m.showing || undefined}
        disabled={m.disabled || ctx.phone?.off}
        title={m.title}
        onClick={() => {
          if (!m.showing) ctx.fire(control.button);
        }}
        data-testid={`cue-action-${m.event}`}
        data-sends-first
      >
        {delta ?? `⚡ ${m.label}`}
      </MarkedButton>
    );
  };
}

/** The pin on a block's head (pinned live controls): keeps this graphic's live controls on screen
 *  whatever cue is selected. */
export interface BlockPin {
  pinned: boolean;
  disabled: boolean;
  toggle: () => void;
}

/** One graphic's ⚡ GRAPHIC ACTIONS and ± LIVE NUMBERS, as the production page draws them. Props
 *  only: every value is the page's, worked out there, and every press runs the page's verb (phase
 *  3 of docs/work-specs/production-page-refactor). With `heading` it is one block of the LIVE
 *  stack (home/LiveControls.tsx) and names its graphic and the cue on its layer. */
export default function CueActions({
  events,
  arranging,
  stateLabel,
  selectedLayerLive,
  resetTo,
  snap,
  readOnlyProfile,
  setArrangingFor,
  selectedGraphic,
  renderProfile,
  writeArrange,
  clearAllArrangements,
  arranged,
  actionButton,
  liveNumberFields,
  editingIsLive,
  bumpLive,
  steps,
  pin,
  heading,
}: {
  events: ControlButton[];
  arranging: boolean;
  stateLabel: string | null;
  selectedLayerLive: boolean;
  /** Where ⟲ Reset snaps the live graphic (controlModel `resetTarget`): its first step, on air. */
  resetTo: Record<string, string> | null;
  snap: (assignments: Record<string, string> | null) => Promise<void>;
  readOnlyProfile: boolean;
  setArrangingFor: Dispatch<SetStateAction<string | null>>;
  selectedGraphic: string;
  renderProfile: ShowProfile | null;
  writeArrange: (graphic: string, entries: Record<string, ArrangeEntry>) => void;
  clearAllArrangements: () => void;
  arranged: ArrangedControls;
  actionButton: ReturnType<typeof actionButtonFor>;
  liveNumberFields: FieldDescriptor[];
  editingIsLive: boolean;
  bumpLive: (fieldKey: string, delta: number) => Promise<unknown>;
  /** An imported OGraf package's steps, when it has any to go to. */
  steps?: OgrafStepsView | null;
  pin?: BlockPin;
  /** In the LIVE stack: the graphic's name and the cue live on its layer, and for a pinned block its
   *  own Out (show-control-surfaces AC-3): enabled while the graphic is live, taking that graphic off. */
  heading?: { graphic: string; cue: string | null; out?: { live: boolean; press: () => void } };
}) {
  const pinToggle = pin && (
    <button
      type="button"
      className={`pd-pin-toggle${pin.pinned ? ' on' : ''}`}
      aria-pressed={pin.pinned}
      disabled={pin.disabled}
      title={pin.pinned ? 'Unpin live controls' : 'Pin live controls'}
      aria-label={pin.pinned ? 'Unpin live controls' : 'Pin live controls'}
      onClick={pin.toggle}
      data-testid="live-pin"
    >
      <IconPin size={14} />
    </button>
  );
  const blockOut = heading?.out && (
    <button
      type="button"
      className="pd-live-out"
      disabled={!heading.out.live}
      title={heading.out.live ? `Take ${heading.graphic} off air` : said(`${heading.graphic} is not on air`)}
      onClick={heading.out.press}
      data-testid="live-block-out"
      data-sends-first
    >
      Out
    </button>
  );
  const named = heading && (
    <>
      <span className="pd-live-name" data-testid="live-block-name">
        {heading.graphic}
        {heading.cue && heading.cue !== heading.graphic && <span className="pd-live-cue"> · {heading.cue}</span>}
      </span>
      {blockOut}
    </>
  );
  /** The steps are the block's only row, so they carry its name and pin. */
  const stepsLead = events.length === 0 && liveNumberFields.length === 0;
  return (
    <>
      {/* GRAPHIC ACTIONS - the machine's own verbs, rendered from the metadata that travels
          inside the template (docs/CONTROL_LAYER.md; docs/PLAYOUT_DASHBOARD.md §8). Its own
          frame, never the editor's: the fields edit a CUE and air on ⟳ Take / ✎ Update, while
          these act on the LIVE graphic the moment they are pressed, so they follow Update's
          legality and say so in their own header. */}
      {events.length > 0 && (
        <div className={`pd-actions${arranging ? ' arranging' : ''}`} data-testid="cue-actions">
          {/* COMPACT (owner, 2026-10-03: "use the space efficiently ... no explanations"). One
              line of head, the sections side by side under it; what the block is for lives in
              the kicker's hover, and the one on-air status is the state chip. */}
          <div className="pd-actions-head">
            <span
              className="pd-actions-kicker"
              title={said('These fire the graphic’s own beats on the layer that is on air, immediately, with the on-air cue’s values.')}
            >
              {heading ? '⚡' : '⚡ GRAPHIC ACTIONS'}
            </span>
            {named}
            <span
              className="pd-state-chip"
              data-testid="machine-state-chip"
              // The tooltip says what the chip is FOR; the full state is in it because a
              // multi-group graphic's label is longer than the chip, which truncates.
              title={
                selectedLayerLive && stateLabel
                  ? `Where the live graphic is now: ${stateLabel}. Greyed actions are judged against this.`
                  : 'Where the live graphic is now. Greyed actions are judged against this.'
              }
            >
              {!selectedLayerLive ? said('not on air') : stateLabel ?? 'no state reported yet'}
            </span>
            <span className="pd-actions-tools">
              {/* RESET, where the recovery list was (#2181): one press back to the first step, still
                  on air, re-sending the on-air cue's values. « Back and » Next are on the verb bar. */}
              {resetTo && !arranging && (
                <button
                  type="button"
                  className="pd-actions-reset"
                  disabled={!selectedLayerLive}
                  onClick={() => void snap(resetTo)}
                  title={said('Back to the first step, still on air')}
                  data-testid="cue-actions-reset"
                >
                  ⟲ Reset
                </button>
              )}
              {/* ARRANGE, on the buttons themselves (home/ActionArranger). The separate Controls
                  panel it replaced was a second block about this one, under it. */}
              {pinToggle}
              <button
                type="button"
                className={`pd-arrange-toggle${arranging ? ' on' : ''}`}
                aria-pressed={arranging}
                disabled={readOnlyProfile && !arranging}
                title={
                  readOnlyProfile
                    ? 'This production’s control profile was written by a newer build, so it is read-only here.'
                    : arranging
                      ? undefined
                      : 'Pin, hide or rename these actions. Nothing fires while arranging.'
                }
                onClick={() => setArrangingFor(arranging ? null : selectedGraphic)}
                data-testid="cue-actions-arrange"
              >
                {arranging ? 'Done' : 'Arrange'}
              </button>
            </span>
          </div>
          {arranging ? (
            <ActionArranger
              // Keyed on the graphic: a half-typed rename must not carry to another graphic's
              // control of the same id.
              key={selectedGraphic}
              graphic={selectedGraphic}
              buttons={events}
              profile={renderProfile}
              onArrange={(entries) => writeArrange(selectedGraphic, entries)}
              onClearAll={clearAllArrangements}
            />
          ) : (
            <>
              {/* PINNED, at the top and above the sections: the handful this show actually
                  presses. Unsectioned on purpose. */}
              {arranged.pinned.length > 0 && (
                <div className="pd-actions-row pd-actions-pinned" data-testid="cue-actions-pinned">
                  {arranged.pinned.map((c) => actionButton(c))}
                </div>
              )}
              {/* The SECTIONS sit side by side and wrap, each a caption and its buttons, so a
                  scorebug's four groups take two rows at 1600 wide rather than eight. */}
              <div className="pd-actions-groups">
                {arranged.sections.map(([section, controls]) => {
                  // ONE expression decides both whether the heading is drawn and whether the hover
                  // borrows it, so a hover can never name a word that is not on screen.
                  const heading = arranged.sections.length > 1 || section !== 'Actions' ? section : undefined;
                  const rows = scoreRows(controls);
                  return (
                    <div key={section} className={rows ? 'pd-actions-section pd-score-section' : 'pd-actions-section'}>
                      {heading && <h4>{heading}</h4>}
                      {rows ? (
                        <div className="pd-score-rows">
                          {rows.map(({ name, actions }) => (
                            <div key={actions[0].control.button.event} className="pd-score-row" role="group" aria-label={name}>
                              <span title={name}><bdi>{name}</bdi></span>
                              <div>{actions.map(({ control, delta }) => actionButton(control, heading, delta))}</div>
                            </div>
                          ))}
                        </div>
                      ) : <div className="pd-actions-row">{controls.map((c) => actionButton(c, heading))}</div>}
                    </div>
                  );
                })}
                {/* HIDDEN, behind one disclosure. A production hiding a control is saying "not in
                    my way", which is not "gone": the machine still accepts it, and an operator who
                    needs it mid-show reaches it here. */}
                {arranged.more.length > 0 && (
                  <details className="pd-actions-more" data-testid="cue-actions-more">
                    <summary>More ({arranged.more.length})</summary>
                    <div className="pd-actions-row">{arranged.more.map((c) => actionButton(c))}</div>
                  </details>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* LIVE NUMBERS - one press changes a figure on the live graphic (a score, a goal total,
          a stock count): a partial update carrying just the bumped field, mirrored into the cue
          so the two never drift. Derived from the template's own `number` fields. One row: the
          caption, then the steppers; what a press does is in the caption's hover. */}
      {liveNumberFields.length > 0 && (
        <div className="pd-actions pd-live-numbers" data-testid="live-numbers">
          <span
            className="pd-actions-kicker"
            title="One press changes the figure on the live graphic and keeps this cue in step, with no ✎ Update needed. Typing a value in the cue’s fields still stages it for ✎ Update instead."
          >
            {heading && events.length > 0 ? '±' : '± LIVE NUMBERS'}
          </span>
          {events.length === 0 && named}
          <div className="pd-actions-row">
            {liveNumberFields.map((d) => {
              const disabled = !selectedLayerLive || !editingIsLive;
              const title = !selectedLayerLive
                ? said('The graphic is not on air. Take the cue first.')
                : !editingIsLive
                  ? said('Another cue is on air. Select the live cue to bump its numbers.')
                  : undefined;
              return (
                <span key={d.key} className="pd-live-number" data-testid={`live-number-${d.key}`}>
                  <span className="pd-live-number-label">{d.label}</span>
                  <button disabled={disabled} title={title} onClick={() => void bumpLive(d.key, -1)} data-testid={`live-number-${d.key}-down`} data-sends-first>
                    −
                  </button>
                  <button disabled={disabled} title={title} onClick={() => void bumpLive(d.key, 1)} data-testid={`live-number-${d.key}-up`} data-sends-first>
                    +
                  </button>
                </span>
              );
            })}
          </div>
          {events.length === 0 && pinToggle}
        </div>
      )}

      {steps && <OgrafSteps steps={steps} head={stepsLead && named} tail={stepsLead && pinToggle} />}
    </>
  );
}
