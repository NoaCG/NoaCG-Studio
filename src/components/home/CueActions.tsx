import { useSyncExternalStore, type ComponentProps, type ReactNode } from 'react';
import type { ArrangedControl, ControlButton } from '../../control/controlModel';
import { actionButtons } from '../../control/actionButtons';
import HoldButton from './HoldButton';
import { PRESS_SAYS, markTitle, pressKey, type PressMark } from '../../control/pressFeedback';
import type { StorePart } from '../../control/storePart';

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
