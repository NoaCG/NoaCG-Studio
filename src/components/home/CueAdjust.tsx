import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { ZONES, type AdjustPatch, type AdjustRow, type FontRef, type Zone9 } from '../../model/adjust';
import { formatCssColor, parseCssColor, pickerHex } from '../../model/cssVars';
import { isColourVar } from '../../model/paintNames';
import { styleTerm } from '../../model/styleVocabulary';
import { reachesAny, weightsFor, type ImportedFace, type StyleReach } from '../../control/cueStyle';
import { pickableFaces } from '../../control/productionLook';
import { adjustWords, floorEstimate, zoneWords, type AdjustScopes, type GeometryLimit } from '../../control/cueAdjust';
import type { CueAdjustState } from '../../control/adjustGeometry';
import type { StorePart } from '../../control/storePart';
import { useStorePart } from './useStorePart';
import { useDeferredEdits, type DeferredEdits } from './useDeferredEdits';

/**
 * THE ADJUST BLOCK (docs/work-specs/playout-adjustments/spec.md, "What the operator sees", phase 1):
 * the cue's place and size, in the cue-settings strip, closed by default with its state in the
 * summary. Props only: what it edits, what the fold and the measurement say, and the writes. Each
 * of its two parts, place and size and type and colour, edits the graphic's default unless the cue
 * has its own exception there or "Only this cue" is chosen for it, and names which before any
 * change: "Moves" over place and size (issue #3421), "Restyles" over type and colour (issue #3442).
 * Nothing here reaches air: Take or ✎ Update carries it.
 */
export default function CueAdjust({
  cueId,
  graphicName,
  cueCount,
  kept,
  keptStyle,
  graphicAdjusted,
  scopes,
  setOnlyThisCue,
  measured,
  stateOf,
  category,
  open,
  setOpen,
  write,
  step,
  reset,
  stop,
  promote,
  style = null,
  measures = true,
}: {
  /** The cue it adjusts. What somebody types or steps for one never reaches the next (#4574). */
  cueId: string;
  graphicName: string;
  /** How many cues the graphic has. */
  cueCount: number;
  /** What its OTHER cues keep of their own place and size, in words ('' for none). */
  kept: string;
  /** The same for type and colour (`keptStyleWords`), named while that part edits the default. */
  keptStyle: string;
  /** The graphic's default holds a record: its reset has something to remove. */
  graphicAdjusted: boolean;
  /** What each part writes: the cue's own record, or the graphic's default (control/cueAdjust.ts). */
  scopes: AdjustScopes;
  setOnlyThisCue: (row: AdjustRow, on: boolean) => void;
  /** The session's measurements: subscribed here, so a measurement redraws this block, not the page. */
  measured: StorePart<unknown>;
  /** The cue's fold, measurement and resolution as they stand (control/adjustGeometry.ts). */
  stateOf: () => CueAdjustState;
  /** The graphic's category, for the readability floor. */
  category: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  write: (patch: AdjustPatch, row: AdjustRow) => void;
  /** Add to x, y or the scale, from the record as it stands when the write runs. */
  step: (by: { x?: number; y?: number; scale?: number }) => void;
  /** Remove the graphic's default. */
  reset: () => void;
  /** Stop one part of the cue's exception, or all of it (null). */
  stop: (row: AdjustRow | null) => void;
  /** Make one part of the cue's exception the graphic's default. */
  promote: (row: AdjustRow) => void;
  /** A measurement can still come (false on the hosted page, which measures nothing: with no
   *  published box the block reads "no measurement", never "measuring"). */
  measures?: boolean;
  /** TYPE AND COLOUR (phase 2): what the design paints with, the faces on offer, the design's own
   *  values, and the writes. "As designed" puts a row back to the design at the scope shown. */
  style?: {
    reach: StyleReach;
    /** An imported design: its type and colour are the artwork's own. */
    artwork: boolean;
    /** An imported OGraf package: its frame takes place and size, and nothing reaches inside it. */
    package?: boolean;
    imported: readonly ImportedFace[];
    bundled: readonly { id: string; family: string }[];
    /** The design's own `--font-heading`, `--font-numeric` (where it draws live numbers) and colour values. */
    design: Record<string, string>;
    asDesigned: (row: 'type' | 'colour') => void;
    /** The typeface alone back to the design's, at the scope shown. */
    designedFace: () => void;
    /** A face chosen, with the weight in effect (`control/cueStyle.ts` `facePickPatch`). */
    pickFace: (next: FontRef, weight: string) => void;
  } | null;
}) {
  useStorePart(measured);
  const state = stateOf();
  const { eff, m, fresh, limit } = state;
  const s = eff.scale ?? 1;
  const x = eff.x ?? 0;
  const y = eff.y ?? 0;
  const ownCue = eff.own.length > 0;
  const words = adjustWords(eff);
  const whereOf = (at: 'cue' | 'graphic') => (at === 'cue' ? 'only this cue' : cueCount > 1 ? `all ${cueCount} ${graphicName} cues` : graphicName);
  const where = whereOf(scopes.place);
  const keptSum = scopes.place === 'graphic' && kept ? ` · ${kept}` : '';
  const styleKeptSum = style && scopes.style === 'graphic' && keptStyle ? ` · ${keptStyle}` : '';
  const floor = floorEstimate(m?.minText, limit === 'spans' ? 1 : s, category);
  const pivot = state.pivot;
  const locked = eff.readOnly;
  const presetsOff = locked || limit !== null;
  const sizeOff = locked || limit === 'spans';
  const nudge = (dx: number, dy: number) => {
    if (locked) return;
    if (limit === 'spans') dx = 0;
    if (dx || dy) step({ ...(dx ? { x: dx } : {}), ...(dy ? { y: dy } : {}) });
  };
  const stepOf = (e: { shiftKey: boolean }) => (e.shiftKey ? 10 : 1);
  const resize = (by: number) => {
    if (!sizeOff) step({ scale: by });
  };
  // A button in focus was pressed for its own cue. When the editor turns to another, the block takes the
  // focus from it: arrows then reach neither that cue nor the rundown, and Space stays the Take key.
  const body = useRef<HTMLDivElement>(null);
  const focused = useRef<EventTarget | null>(null);
  const shownFor = useRef(cueId);
  useLayoutEffect(() => {
    const turned = shownFor.current !== cueId;
    shownFor.current = cueId;
    const button = focused.current;
    if (!body.current || !(button instanceof HTMLButtonElement)) return;
    if (!turned) {
      // Its own press took it away: its person has left the block.
      if (!button.isConnected || button.disabled) focused.current = null;
      return;
    }
    if (document.activeElement !== button && document.activeElement !== document.body) return;
    body.current.tabIndex = -1;
    body.current.focus({ preventScroll: true });
  });
  /** Arrow keys nudge while focus is inside the block, and only there (never in a typed box or
   *  the typeface select, whose arrows choose a face). */
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'SELECT') return;
    const n = stepOf(e);
    const move: Record<string, [number, number]> = { ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] };
    const d = move[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.target !== e.currentTarget) nudge(d[0], d[1]);
  };
  const why = whyWords(limit, m, fresh, measures);
  const canReset = (scopes.place === 'graphic' || scopes.style === 'graphic') && graphicAdjusted && !locked;
  const styleSum = style ? styleWords(eff.vars, eff.font, style.bundled) : '';
  // One part's scope differs from the other's: the summary names each with its own.
  const summary =
    scopes.style === scopes.place || (!styleSum && !scopes.own.style && !styleKeptSum)
      ? `${where} · ${[words, styleSum].filter(Boolean).join(', ') || 'as designed'}${keptSum}${styleKeptSum}`
      : `${where} · ${words || 'as designed'}${keptSum} · ${whereOf(scopes.style)}: ${styleSum || 'as designed'}${styleKeptSum}`;
  const scopeRow = (row: AdjustRow) =>
    cueCount > 1 && <ScopeRow row={row} scopes={scopes} cueCount={cueCount} graphicName={graphicName} locked={locked} setOnlyThisCue={setOnlyThisCue} promote={promote} stop={stop} />;
  // A typed x, y or size is one write when the edit is over (Enter or leaving the box, never a pause or
  // the editor turning to another cue: 8 on the way to 84 would size the graphic), and a second operator's
  // change to the same record never replaces what is being typed (./useDeferredEdits.ts).
  const shown: Record<string, number> = { x, y, size: Math.round(s * 100) };
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true); // before the hook below writes what is left
  }, []);
  const edits = useDeferredEdits(
    (box, text) => {
      const [key, of] = box.split(' ');
      if (gone.current || of !== cueId) return;
      const n = Number(text.replace('−', '-'));
      if (text.trim() === '' || !Number.isFinite(n) || n === shown[key]) return;
      if (key === 'size') {
        if (n > 0) write({ scale: n / 100 }, 'place');
      } else write({ [key]: n }, 'place');
    },
    { settle: false },
  );
  const { flush } = edits;
  useEffect(() => flush(), [cueId, flush]); // drops what was typed for the cue before

  return (
    <div className="pd-adjust" data-testid="cue-adjust">
      <button
        type="button"
        className="pd-advanced-toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        data-testid="cue-adjust-toggle"
      >
        <span className="pd-advanced-caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
        Adjust
        <span className="pd-advanced-sum" data-testid="cue-adjust-summary">
          {summary}
        </span>
      </button>
      {open && (
        <div
          ref={body}
          className="pd-adjust-body"
          onKeyDown={onKey}
          onFocus={(e) => void (focused.current = e.target)}
          onBlur={(e) => {
            if (!document.hasFocus()) return; // another window in front: the focus comes back
            focused.current = null;
            if (e.target === e.currentTarget) e.currentTarget.removeAttribute('tabindex');
          }}
          data-testid="cue-adjust-body"
        >
          {locked && <p className="status-warn">Set by a later version of NoaCG: read-only here.</p>}
          {scopeRow('place')}
          <div className="pd-adjust-row">
            <span className="pd-adjust-label">Place</span>
            <div className="pd-adjust-grid" role="group" aria-label="Place" data-testid="adjust-place">
              {ZONES.map((z) => (
                <button
                  key={z}
                  type="button"
                  className={`pd-adjust-cell${eff.place === z ? ' on' : ''}${pivot === z ? ' pivot' : ''}`}
                  aria-label={zoneWords(z)}
                  aria-pressed={eff.place === z}
                  title={zoneWords(z)}
                  disabled={presetsOff}
                  onClick={() => write({ place: z as Zone9 }, 'place')}
                  data-testid={`adjust-place-${z}`}
                />
              ))}
            </div>
            <span className="pd-adjust-arrows" data-held-runs="">
              {(
                [
                  ['◀', 'Left', -1, 0],
                  ['▶', 'Right', 1, 0],
                  ['▲', 'Up', 0, -1],
                  ['▼', 'Down', 0, 1],
                ] as const
              ).map(([glyph, label, dx, dy]) => (
                <button
                  key={label}
                  type="button"
                  aria-label={`Nudge ${label.toLowerCase()}`}
                  title={`${label} 1 px, Shift 10 px`}
                  disabled={locked || (limit === 'spans' && dx !== 0)}
                  onClick={(e: MouseEvent) => nudge(dx * stepOf(e), dy * stepOf(e))}
                  data-testid={`adjust-nudge-${label.toLowerCase()}`}
                >
                  {glyph}
                </button>
              ))}
            </span>
            <NumberBox label="x" key={`x ${cueId}`} edits={edits} name={`x ${cueId}`} value={x} disabled={locked || limit === 'spans'} testId="adjust-x" />
            <NumberBox label="y" key={`y ${cueId}`} edits={edits} name={`y ${cueId}`} value={y} disabled={locked} testId="adjust-y" />
            <span className="muted">px</span>
            {why && (
              <span className="muted pd-adjust-why" data-testid="adjust-why">
                {why}
              </span>
            )}
          </div>
          <div className="pd-adjust-row">
            <span className="pd-adjust-label">Size</span>
            <button type="button" data-held-runs="" aria-label="Smaller" title="5 %, Shift 1 %" disabled={sizeOff} onClick={(e) => resize(e.shiftKey ? -0.01 : -0.05)} data-testid="adjust-smaller">
              −
            </button>
            <NumberBox label="" key={`size ${cueId}`} edits={edits} name={`size ${cueId}`} value={Math.round(s * 100)} disabled={sizeOff} testId="adjust-size" />
            <span className="muted">%</span>
            <button type="button" data-held-runs="" aria-label="Larger" title="5 %, Shift 1 %" disabled={sizeOff} onClick={(e) => resize(e.shiftKey ? 0.01 : 0.05)} data-testid="adjust-larger">
              +
            </button>
            {floor && (
              <span className={`pd-adjust-floor ${floor.tone === 'red' ? 'status-bad' : floor.tone === 'amber' ? 'status-warn' : 'muted'}`} data-testid="adjust-floor" data-tone={floor.tone}>
                smallest text {floor.px} px{floor.tone === 'red' ? ' · use a lower-third graphic' : ''}
              </span>
            )}
          </div>
          {style && <StyleRows cueId={cueId} style={style} vars={eff.vars ?? {}} font={eff.font} locked={locked} write={(patch) => write(patch, 'style')} scopeRow={scopeRow('style')} />}
          {(canReset || (cueCount === 1 && ownCue)) && (
            <div className="pd-adjust-row">
              {cueCount === 1 && ownCue && (
                <button type="button" disabled={locked} onClick={() => stop(null)} data-testid="adjust-stop-exception">
                  Stop this cue’s exception
                </button>
              )}
              {canReset && (
                <button type="button" onClick={() => reset()} data-testid="adjust-reset">
                  Reset {graphicName} to as designed
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * WHAT A CHANGE REACHES, named before it is made, once per part (issues #3421, #3442): "Moves" over
 * place and size, "Restyles" over type and colour. The graphic's cues with nothing of their own in
 * that part, or this cue alone; a cue that holds the part offers its two ways out, for that part.
 */
function ScopeRow({
  row,
  scopes,
  cueCount,
  graphicName,
  locked,
  setOnlyThisCue,
  promote,
  stop,
}: {
  row: AdjustRow;
  scopes: AdjustScopes;
  cueCount: number;
  graphicName: string;
  locked: boolean;
  setOnlyThisCue: (row: AdjustRow, on: boolean) => void;
  promote: (row: AdjustRow) => void;
  stop: (row: AdjustRow | null) => void;
}) {
  const id = row === 'place' ? '' : '-style';
  const scope = scopes[row];
  return (
    <div className="pd-adjust-row" role="group" aria-labelledby={`adjust-scope-label${id}`} data-testid={`adjust-scope${id}`}>
      <span className="pd-adjust-label" id={`adjust-scope-label${id}`}>
        {row === 'place' ? 'Moves' : 'Restyles'}
      </span>
      {scopes.own[row] ? (
        <>
          <span data-testid={`adjust-only-this-cue${id}`}>Only this cue</span>
          <button type="button" disabled={locked} onClick={() => promote(row)} data-testid={`adjust-promote${id}`}>
            Use for all {cueCount} {graphicName} cues
          </button>
          <button type="button" disabled={locked} onClick={() => stop(row)} data-testid={`adjust-stop-exception${id}`}>
            Stop this cue’s exception
          </button>
        </>
      ) : (
        <span className="pd-adjust-weights">
          <button type="button" className={scope === 'graphic' ? 'on' : ''} aria-pressed={scope === 'graphic'} disabled={locked} onClick={() => setOnlyThisCue(row, false)} data-testid={`adjust-scope-all${id}`}>
            All {cueCount} cues
          </button>
          <button type="button" className={scope === 'cue' ? 'on' : ''} aria-pressed={scope === 'cue'} disabled={locked} onClick={() => setOnlyThisCue(row, true)} data-testid={`adjust-only-this-cue${id}`}>
            Only this cue
          </button>
        </span>
      )}
    </div>
  );
}

/** A face reference as one select value: '' is as designed. */
const faceKey = (f: FontRef | 'designed' | undefined) => (!f || f === 'designed' ? '' : 'fontId' in f ? `b:${f.fontId}` : `i:${f.family}|${f.assetPath}`);

/** The style a fold sets, in a few words for the summary: the face, its weight, the colours. */
function styleWords(
  vars: Record<string, string> | undefined,
  font: FontRef | 'designed' | undefined,
  bundled: readonly { id: string; family: string }[],
): string {
  const parts: string[] = [];
  if (font && font !== 'designed') parts.push('fontId' in font ? (bundled.find((b) => b.id === font.fontId)?.family ?? font.fontId) : font.family);
  const weight = vars?.['display-weight'];
  if (weight) parts.push(WEIGHT_WORD[weight] ?? weight);
  const colours = (['accent', 'text-color', 'text-dim', 'panel-bg'] as const).filter((k) => vars?.[k]);
  if (colours.length) parts.push(colours.map((k) => styleTerm(k).label.toLowerCase()).join(' and '));
  // A color of an imported drawing has no name of its own yet.
  else if (Object.entries(vars ?? {}).some(([k, v]) => v && isColourVar(k))) parts.push('colour');
  return parts.join(' ');
}

const WEIGHT_WORD: Record<string, string> = { '400': 'Regular', '500': 'Medium', '600': 'Semibold', '700': 'Bold', '800': 'Extra bold', '900': 'Black' };

/**
 * The Type and Colour rows: a typeface, its REAL weights (none drawn for a face with one), and a
 * swatch per contract colour the design paints with (`cssPaintsWith`), so no control is dead. A
 * design that paints none says so in one line.
 */
function StyleRows({
  cueId,
  style,
  vars,
  font,
  locked,
  write,
  scopeRow,
}: {
  cueId: string;
  style: NonNullable<Parameters<typeof CueAdjust>[0]['style']>;
  vars: Record<string, string>;
  font: FontRef | 'designed' | undefined;
  locked: boolean;
  write: (patch: AdjustPatch) => void;
  /** What a type or colour change restyles, drawn only where there is a choice to make. */
  scopeRow: ReactNode;
}) {
  const { reach } = style;
  if (!reachesAny(reach)) {
    return (
      <p className="muted pd-adjust-why" data-testid="adjust-style-none">
        Type and colour: {style.package ? 'not available for this package' : `as designed${style.artwork ? ' (imported artwork)' : ''}`}
      </p>
    );
  }
  const chosen = faceKey(font);
  const weights = weightsFor(font, style.design, style.imported);
  const weight = vars['display-weight'] || '';
  const typeSet = chosen !== '' || weight !== '';
  const colourSet = reach.colours.some((k) => vars[k]);
  const pickFace = (key: string) => {
    if (!key) return style.designedFace();
    const [family, assetPath] = key.slice(2).split('|');
    style.pickFace(key.startsWith('b:') ? { fontId: key.slice(2) } : { family, assetPath }, weight);
  };
  return (
    <>
      {scopeRow}
      {(reach.family || reach.weight) && (
        <div className="pd-adjust-row" data-testid="adjust-type">
          <span className="pd-adjust-label">Type</span>
          {reach.family && (
            <select key={cueId} aria-label="Typeface" value={chosen} disabled={locked} onChange={(e) => pickFace(e.target.value)} data-testid="adjust-typeface">
              <option value="">As designed</option>
              {style.bundled.map((b) => (
                <option key={b.id} value={`b:${b.id}`}>
                  {b.family}
                </option>
              ))}
              {pickableFaces(style.imported, chosen).map((f) => (
                <option key={`${f.family}|${f.assetPath}`} value={`i:${f.family}|${f.assetPath}`}>
                  {f.family}
                </option>
              ))}
            </select>
          )}
          {reach.weight && weights.length > 1 && (
            <span className="pd-adjust-weights" role="group" aria-label="Weight" data-testid="adjust-weight">
              {weights.map((w) => (
                <button
                  key={w.value}
                  type="button"
                  className={weight === String(w.value) ? 'on' : ''}
                  aria-pressed={weight === String(w.value)}
                  disabled={locked}
                  onClick={() => write({ vars: { 'display-weight': String(w.value) } })}
                >
                  {w.label}
                </button>
              ))}
            </span>
          )}
          <button type="button" className={typeSet ? '' : 'on'} aria-pressed={!typeSet} disabled={locked} onClick={() => typeSet && style.asDesigned('type')} data-testid="adjust-type-designed">
            As designed
          </button>
        </div>
      )}
      {reach.colours.length > 0 && (
        <div className="pd-adjust-row" data-testid="adjust-colour">
          <span className="pd-adjust-label">Colour</span>
          {reach.colours.map((k) => (
            <Swatch
              key={`${k} ${cueId}`}
              label={styleTerm(k).label}
              value={vars[k] || style.design[k] || '#000000'}
              disabled={locked}
              onPick={(v) => write({ vars: { [k]: v } })}
              testId={`adjust-colour-${k}`}
            />
          ))}
          <button type="button" className={colourSet ? '' : 'on'} aria-pressed={!colourSet} disabled={locked} onClick={() => colourSet && style.asDesigned('colour')} data-testid="adjust-colour-designed">
            As designed
          </button>
        </div>
      )}
    </>
  );
}

/** One colour, picked with the system swatch and written once the pick is made (its `change`, not
 *  every `input` while dragging). The value keeps the alpha it had: a translucent panel stays so. */
export function Swatch({ label, value, disabled, onPick, testId }: { label: string; value: string; disabled: boolean; onPick: (v: string) => void; testId: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onChange = () => {
      const picked = parseCssColor(el.value);
      const was = parseCssColor(valueRef.current);
      if (!picked) return;
      pickRef.current(formatCssColor({ ...picked, a: was?.a ?? 1, form: was?.form ?? picked.form }));
    };
    el.addEventListener('change', onChange);
    return () => el.removeEventListener('change', onChange);
  }, []);
  // One element for the swatch's life (the listener is on it), its colour set from the value.
  useEffect(() => {
    if (ref.current) ref.current.value = pickerHex(value);
  }, [value]);
  return (
    <label className="pd-adjust-swatch">
      <span>{label}</span>
      <input ref={ref} type="color" aria-label={label} defaultValue={pickerHex(value)} disabled={disabled} data-testid={testId} />
    </label>
  );
}

function whyWords(limit: GeometryLimit, m: unknown, fresh: boolean, measures: boolean): string {
  if (limit === 'spans') return 'spans the frame';
  if (limit === 'none') return m || !measures ? 'no measurement' : 'measuring';
  if (limit === 'no-presets') return 'no presets for moving content';
  return fresh ? '' : 'measuring';
}

/** A number typed in, written when the edit is over (Enter or focus leaving); Escape puts the value
 *  back. */
function NumberBox({ label, edits, name, value, disabled, testId }: { label: string; edits: DeferredEdits; name: string; value: number; disabled: boolean; testId: string }) {
  return (
    <label className="pd-adjust-num">
      {label && <span>{label}</span>}
      <input
        inputMode="numeric"
        value={edits.text(name, String(value))}
        disabled={disabled}
        data-dirty={edits.dirty(name) || undefined}
        onChange={(e) => edits.type(name, e.target.value)}
        onBlur={edits.flush}
        onKeyDown={(e) => {
          if (e.key === 'Enter') edits.flush();
          if (e.key === 'Escape') {
            edits.type(name, String(value));
            edits.flush();
          }
        }}
        data-testid={testId}
      />
    </label>
  );
}
