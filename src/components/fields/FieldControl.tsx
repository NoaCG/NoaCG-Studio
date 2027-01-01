// THE editable-field control. Every surface where a human changes a field's value renders
// this one component: the SPX Data panel (sample data, incl. hidden fields), the SPX Control
// panel (the operator view), and the video Content panel (the video Template Definition).
// They differ only in the DESCRIPTORS they pass (model/fieldModel.ts) and where the value
// lives — never in what a number/colour/image control looks like or how it behaves.
//
// The standalone controlpanel.html export renders the same descriptors in dependency-free
// vanilla JS (control/controlPanelHtml.ts) because it ships without React; keep the two in
// step — same kinds, same semantics.

import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { clampToField, type FieldDescriptor, type FieldValue } from '../../model/fieldModel';
import { adjustedValue } from '../../control/adjustedValue';
import { figureWithin } from '../../model/figureWithin';
import { noClockValue } from '../../control/matchClockWire';
import { listColumns, listLabel, listShape } from '../../control/listTable';
import type { OrderRule } from '../../control/listOrder';
import type { SharedOrder } from './handOrder';
import { ListTable } from './ListTable';
import { NameBox } from './NameBox';
import { OVERFLOW_FIELD_HINT, OVERFLOW_FIELD_MARK } from '../../control/controlModel';

/** One pickable image for an `image` field. */
export interface FieldImage {
  /** What the field's value becomes: an asset path (SPX) or an asset's logical name (video). */
  value: string;
  /** Data URL for the thumbnail, when the asset carries one. */
  src?: string;
}

export interface FieldControlProps {
  descriptor: FieldDescriptor;
  value: FieldValue;
  /** Emits the kind's natural type: a number for `number`, a string for every other kind. */
  onChange: (value: FieldValue) => void;
  /** `image` only: the images to pick from. */
  images?: FieldImage[];
  /** `image` only: when given, the control offers an inline upload button. */
  onUpload?: (file: File) => void;
  /** `image` only: shown when there is nothing to pick and no inline upload (the video
   *  project uploads in its Assets tab, so its picker points there). */
  imageHint?: string;
  /** data-testid for the control's primary input. */
  testId?: string;
  /** `number` only: the value is kept as text, so `onChange` gets "12.50" and not 12.5. */
  asText?: boolean;
  /** `number` only: the box was emptied (or holds text that is no number), which `onChange` never
   *  reports. A surface whose value may be absent says so here; others fall back on blur. */
  onEmpty?: () => void;
  /** `text` and `number`: the field sets a clock (control/airState.ts `clockSettingFields`), so an
   *  emptied box takes its old value back and `onEmpty` is never called. */
  setsClock?: boolean;
  /** `lines` only: the rule of a list that ranks itself, and what this device keeps the operator's
   *  choice for it under (./ListTable.tsx), or the cue that holds it for everyone. A box of names is
   *  known by the same key (./NameBox.tsx). */
  order?: OrderRule | null;
  orderKey?: string;
  sharedOrder?: SharedOrder;
  /** `text` and `number`: the box alone, with these on it, for a surface that puts it over the value
   *  itself (home/PictureEditor.tsx). */
  box?: InputHTMLAttributes<HTMLInputElement> & { 'data-on'?: string };
}

/** The old value of a box that sets a clock (#4579). `typed` puts it back while nothing that is a time
 *  or a number stands in the box, and says so. It is the value from before the first letter, not a
 *  half deleted one: 10 emptied with Backspace is 10 again, not 1. An edit ends when the box is left,
 *  on Enter, at a press on another control and when somebody else writes the value. */
function useTakeBack(on: boolean, value: FieldValue, onChange: FieldControlProps['onChange']) {
  const edit = useRef<{ before: FieldValue; now: string } | null>(null);
  useEffect(() => {
    if (!on) return;
    const pressed = (e: PointerEvent) => {
      const control = e.target instanceof Element && e.target.closest('button, input, select, textarea, [role="button"]');
      if (control && control !== document.activeElement) edit.current = null;
    };
    window.addEventListener('pointerdown', pressed, true);
    return () => window.removeEventListener('pointerdown', pressed, true);
  }, [on]);
  return {
    end: () => {
      edit.current = null;
    },
    typed: (text: string, next: FieldValue): boolean => {
      if (!edit.current || edit.current.now !== String(value)) edit.current = { before: value, now: String(value) };
      const blank = noClockValue(text);
      const written = blank ? edit.current.before : next;
      if (blank && String(written) !== String(value)) onChange(written);
      edit.current.now = String(written);
      return blank;
    },
  };
}

/** A text box that sets a clock: a match clock, a speaker's. */
function ClockText({ descriptor: d, value, onChange, testId, box }: FieldControlProps) {
  const takeBack = useTakeBack(true, value, onChange);
  const [blank, setBlank] = useState<string | null>(null);
  return (
    <input
      type="text"
      aria-label={d.label}
      value={blank ?? String(value)}
      data-testid={testId}
      onChange={(e) => {
        const text = e.target.value;
        const none = takeBack.typed(text, text);
        setBlank(none ? text : null);
        if (!none) onChange(text);
      }}
      onBlur={() => { setBlank(null); takeBack.end(); }}
      onKeyDown={(e) => { if (e.key === 'Enter') takeBack.end(); }}
      {...box}
    />
  );
}

/** Numbers: −/+ steppers around the value, clamped to the descriptor's bounds. The three are ONE
 *  framed box at a text input's height (#3428): on the playout dashboard a stepper drawn as two
 *  square buttons beside its own box stood taller than the text fields around it. */
function NumberControl({ descriptor: d, value, onChange, testId, asText, onEmpty, setsClock, box }: FieldControlProps) {
  const takeBack = useTakeBack(!!setsClock, value, onChange);
  const figure = (text: string, typed?: FieldDescriptor['asTyped']): FieldValue => (asText && !setsClock ? figureWithin(text, d.min, d.max, typed) : clampToField(d, Number(text)));
  // Hold the raw text while typing so the box can be empty or mid-edit ("-", "1."); the value
  // only commits once the text parses as a number.
  const [draft, setDraft] = useState<string | null>(null);
  // A declared step is authoritative (video inputs carry one). A field that declares none —
  // every SPX number field — lets the operator pick the bump size instead.
  const [operatorStep, setOperatorStep] = useState('1');
  const step = d.step ?? (parseFloat(operatorStep) || 1);

  const bump = (dir: number) => {
    onChange(figure(adjustedValue(draft ?? String(value), dir * step, d.pressMin)));
    setDraft(null);
  };

  // Written by somebody else while this box is typed in: a refused figure goes back to it
  // (control/numberComma.ts). An emptied box stands for '' where emptying is a value, and one that
  // sets a clock keeps the value from before, so whatever is committed then is the one to go back to.
  const committed = String(value);
  const elsewhere =
    draft === '' ? (!!onEmpty || !!setsClock) && committed !== '' : draft !== null && (committed === '' || clampToField(d, Number(draft)) !== Number(value));

  const input = (
    <input
      className={box ? undefined : 'ctl-num'}
      type="number"
      aria-label={d.label}
      min={d.min}
      max={d.max}
      step={d.step}
      value={draft ?? String(value)}
      data-value={elsewhere ? committed : undefined}
      data-testid={testId}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (setsClock && takeBack.typed(e.target.value, clampToField(d, n))) return;
        if (e.target.value.trim() !== '' && Number.isFinite(n)) onChange(figure(e.target.value, d.asTyped));
        else if (!setsClock) onEmpty?.();
      }}
      onBlur={() => { setDraft(null); takeBack.end(); }} // an unparsable draft falls back to the committed value
      onKeyDown={(e) => { if (e.key === 'Enter') takeBack.end(); }}
      {...box}
    />
  );
  if (box) return input;
  return (
    <div className="row">
      <div className="ctl-stepper">
        <button className="ctl-step" data-held-runs="" title="Down" onClick={() => bump(-1)}>−</button>
        {input}
        <button className="ctl-step" data-held-runs="" title="Up" onClick={() => bump(1)}>+</button>
      </div>
      {d.step == null && (
        // SAID OUT LOUD, not left to a tooltip. Styled like the value box and sitting right
        // beside it, this read as a second score on a match board - two identical number boxes,
        // one of which changes nothing on air. The caption is what tells them apart at a glance.
        <label className="ctl-stepsize" title="How much + and − change the value">
          <span>step</span>
          <input
            className="ctl-num ctl-num-step"
            type="number"
            value={operatorStep}
            onChange={(e) => setOperatorStep(e.target.value)}
          />
        </label>
      )}
    </div>
  );
}

/** Images: pick one of the project's assets. Uploading is offered only where it belongs. */
function ImageControl({ descriptor: d, value, onChange, images = [], onUpload, imageHint, testId }: FieldControlProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const current = String(value);
  // A value pointing at a since-removed asset stays selectable (marked), so the control never
  // silently drops the operator's choice.
  const missing = current !== '' && !images.some((i) => i.value === current);
  const thumb = images.find((i) => i.value === current)?.src;

  return (
    // The hint sits UNDER the picker, never beside it: as a flex sibling its two lines of text
    // took the row's whole width and squeezed the select - which has no content of its own to
    // hold it open when the graphic carries no pictures - down to a bare chevron. A crest slot
    // reachable only by aiming at a 20px arrow is the cockpit divergence in a different form.
    <div className="ctl-image">
      <div className="row">
        <select className="grow" aria-label={d.label} value={current} data-testid={testId} onChange={(e) => onChange(e.target.value)}>
          <option value="">None</option>
          {images.map((i) => (
            <option key={i.value} value={i.value}>{i.value}</option>
          ))}
          {missing && <option value={current}>{current} (missing)</option>}
        </select>
        {thumb && <img className="ctl-thumb" src={thumb} alt="" />}
        {onUpload && (
          <>
            <input
              ref={fileInput}
              type="file"
              accept=".png,.jpg,.jpeg,.gif,.webp,.svg"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onUpload(file);
                e.target.value = ''; // let the same file be picked again
              }}
            />
            <button title="Upload an image — bundled into the export under images/" onClick={() => fileInput.current?.click()}>
              ⬆ Upload…
            </button>
          </>
        )}
      </div>
      {!onUpload && images.length === 0 && imageHint && <p className="hint ctl-image-hint">{imageHint}</p>}
    </div>
  );
}

/** Whether a select draws as segmented buttons (a short constrained choice) rather than a
 *  dropdown: the one rule, which the vanilla exports apply too. */
export function isSegmented(options: readonly { label: string }[]): boolean {
  return options.length > 0 && options.length <= 5 && options.every((o) => o.label.length <= 4);
}

/** The control for one field, chosen purely from its kind. No per-template, per-world code.
 *  Each control names itself from its descriptor, because the label a surface draws beside it is
 *  not tied to it: without that, a screen reader announces a box with no name. */
export function FieldControl(props: FieldControlProps) {
  const { descriptor: d, value, onChange, testId } = props;

  switch (d.kind) {
    case 'number':
      return <NumberControl {...props} />;

    case 'image':
      return <ImageControl {...props} />;

    // A line list (ticker items, credits, a schedule): one entry per line, so a whole list can
    // be pasted in at once.
    case 'lines': {
      const columns = listColumns(d);
      // Other columns are another table: nothing half typed in the old one goes on in it.
      if (columns) return <ListTable key={columns.length} label={d.label} columns={columns} shape={listShape(d)} value={String(value)} onChange={onChange} testId={testId} order={props.order} orderKey={props.orderKey} shared={props.sharedOrder} />;
      return (
        <textarea
          rows={3}
          aria-label={d.label}
          placeholder="one entry per line"
          value={String(value)}
          data-testid={testId}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    }

    case 'select': {
      const options = d.options ?? [];
      // A SHORT constrained choice (a quiz's A/B/C/D, a two-way switch) renders as segmented
      // buttons — every option visible, one press to pick, which is what an operator under
      // pressure needs. Longer lists keep the dropdown. Same kind, same semantics, purely
      // presentation; the vanilla exports (controlPanelHtml.ts, productionControllerHtml.ts)
      // apply the identical rule.
      if (isSegmented(options)) {
        return (
          <div className="ctl-segmented" role="radiogroup" aria-label={d.label} data-testid={testId}>
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                className={String(value) === o.value ? 'on' : undefined}
                aria-pressed={String(value) === o.value}
                data-testid={testId ? `${testId}-opt-${o.value || 'none'}` : undefined}
                onClick={() => onChange(o.value)}
              >
                {o.label}
              </button>
            ))}
          </div>
        );
      }
      return (
        <select aria-label={d.label} value={String(value)} data-testid={testId} onChange={(e) => onChange(e.target.value)}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      );
    }

    case 'toggle':
      return (
        <label className="row" style={{ marginTop: 4 }}>
          <input
            type="checkbox"
            aria-label={d.label}
            style={{ width: 'auto' }}
            checked={value === '1' || value === 'true' || value === 1}
            data-testid={testId}
            onChange={(e) => onChange(e.target.checked ? '1' : '0')}
          />
          <span className="muted">enabled</span>
        </label>
      );

    case 'color': {
      const hex = String(value);
      return (
        <div className="row">
          <input
            type="color"
            aria-label={d.label}
            style={{ width: 44, padding: 2, flex: '0 0 auto' }}
            value={/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#000000'}
            data-testid={testId}
            onChange={(e) => onChange(e.target.value)}
          />
          <input className="grow" aria-label={`${d.label} hex code`} value={hex} onChange={(e) => onChange(e.target.value)} />
        </div>
      );
    }

    default:
      if (props.setsClock) return <ClockText {...props} />;
      if (d.names) return <NameBox label={d.label} names={d.names} value={String(value)} onChange={onChange} testId={testId} boxKey={props.orderKey} />;
      return <input type="text" aria-label={d.label} value={String(value)} data-testid={testId} onChange={(e) => onChange(e.target.value)} {...props.box} />;
  }
}

export interface FieldRowProps extends FieldControlProps {
  /** A small badge after the label — the SPX field id ('f0'). */
  badge?: string;
  /** Names the row's test ids: `<prefix>-<key>` on the control, `<prefix>-reset-<key>` on Reset. */
  testIdPrefix?: string;
  /** THIS VALUE DOES NOT FIT — the graphic reported it through `noacgTextOverflow()` after its
   *  fit ladder ran out of room (controlModel.ts's overflow vocabulary). Marked on the row that
   *  holds it, because a summary alone does not say WHICH box to shorten. */
  overflow?: boolean;
}

/**
 * A labelled field: the control plus its identity and a per-field Reset back to the authored
 * default (shown only once the value actually differs from it).
 */
export function FieldRow({ badge, testIdPrefix, overflow, ...props }: FieldRowProps) {
  const { descriptor: d, value, onChange } = props;
  const changed = String(value) !== String(d.defaultValue);
  const label = listColumns(d) ? listLabel(d) : d.label;

  return (
    <div className={`field-row${overflow ? ' field-row-over' : ''}`}>
      <div className="field-meta">
        <label style={{ margin: 0 }}>{label}</label>
        <span className="row" style={{ gap: 6 }}>
          {overflow && (
            <span
              className="field-over"
              title={OVERFLOW_FIELD_HINT}
              data-testid={testIdPrefix ? `${testIdPrefix}-over-${d.key}` : undefined}
            >
              ⚠ {OVERFLOW_FIELD_MARK}
            </span>
          )}
          {changed && (
            <button
              className="field-reset"
              title={`Reset to "${d.defaultValue}"`}
              data-testid={testIdPrefix ? `${testIdPrefix}-reset-${d.key}` : undefined}
              onClick={() => onChange(d.defaultValue)}
            >
              ↺ Reset
            </button>
          )}
          {badge && <span className="field-id">{badge}</span>}
        </span>
      </div>
      <FieldControl {...props} testId={props.testId ?? (testIdPrefix ? `${testIdPrefix}-${d.key}` : undefined)} />
    </div>
  );
}
