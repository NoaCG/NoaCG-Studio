import type { ProjectBrand } from '../../model/brand';
import { styleTerm } from '../../model/styleVocabulary';
import { logoFileOf, type LookException, type LookReach } from '../../control/productionLook';
import { Swatch } from './CueAdjust';

/**
 * SETUP › LOOK (docs/work-specs/playout-adjustments/spec.md phase 3, "Production look"): one
 * typeface, heading weight and the contract colours for every graphic of the production, as the
 * widest scope under each graphic's and cue's own. A panel in the control area, never a modal, so
 * the monitors stay on screen. Props only: what the look is, what it reaches, and the writes.
 * Nothing here reaches air by itself: the next Take or Update of each graphic, or "Send to on-air
 * graphics", carries it.
 */
/** The colour roles the panel offers, and the palette member each one is. */
const PALETTE_KEY = { accent: 'accent', 'text-color': 'text', 'panel-bg': 'panel' } as const;

export default function ProductionLook({
  look,
  canActivate,
  on,
  setOn,
  brands,
  brandId,
  pickBrand,
  newerBrand,
  logoOn,
  setLogoOn,
  edit,
  bundled,
  weights,
  reach,
  exceptions,
  clearExceptions,
  onAir,
  replacedOnAir = [],
  replacedLogo = false,
  send,
  sending,
  sent,
  joinBundledOnly,
  lightPanel,
  readOnly,
  onClose,
}: {
  look: ProjectBrand | null;
  /** There is a look to turn on: the captured one, or the saved brand the production names. */
  canActivate: boolean;
  on: boolean;
  setOn: (on: boolean) => void;
  brands: readonly { id: string; name: string }[];
  brandId: string | null;
  pickBrand: (id: string) => void;
  /** The saved brand has been changed since this production took it. */
  newerBrand: boolean;
  logoOn: boolean;
  setLogoOn: (on: boolean) => void;
  /** A hand edit of the look (it is then no longer the saved brand). */
  edit: (next: ProjectBrand) => void;
  bundled: readonly { id: string; family: string }[];
  /** The heading weights the look's face draws. */
  weights: readonly { value: number; label: string }[];
  reach: LookReach | null;
  exceptions: readonly LookException[];
  clearExceptions: () => void;
  /** Graphics on air now. */
  onAir: number;
  /** Imported faces on air that the next Publish would not carry (#1777). */
  replacedOnAir?: readonly string[];
  /** A logo on air that the next Publish would not carry. */
  replacedLogo?: boolean;
  send: () => void;
  sending: boolean;
  /** What the last send came to, in one line. */
  sent: string | null;
  /** The look's face is imported: the join page gets its name only. */
  joinBundledOnly: boolean;
  lightPanel: boolean;
  /** Authoring is paused: the panel reads, it does not write. */
  readOnly: boolean;
  onClose: () => void;
}) {
  const faceKey = !look ? '' : look.customFont ? `i:${look.customFont.family}` : look.fontId ? `b:${look.fontId}` : '';
  const pickFace = (key: string) => {
    if (!look || !key) return;
    // The look's own imported face stays its only imported choice: its bytes travel with it.
    if (key.startsWith('b:')) edit({ ...look, fontId: key.slice(2), customFont: null });
  };
  const weight = look?.tokens?.['display-weight'] ?? '';
  const colour = (k: keyof typeof PALETTE_KEY, v: string) => look && edit({ ...look, palette: { ...look.palette, id: 'custom', [PALETTE_KEY[k]]: v } });
  const paletteOf = (k: keyof typeof PALETTE_KEY) => look?.palette[PALETTE_KEY[k]] ?? '#000000';
  const lock = readOnly || !look;
  const logo = logoFileOf(look);
  return (
    <section className="pd-look" aria-label="Look" data-testid="production-look">
      <div className="pd-look-head">
        <strong>Look</strong>
        <span className="muted">this production</span>
        <span className="pd-look-onoff" role="group" aria-label="Look on or off">
          <button type="button" className={on ? 'on' : ''} aria-pressed={on} disabled={readOnly || !canActivate} onClick={() => !on && setOn(true)} data-testid="look-on">
            On
          </button>
          <button type="button" className={on ? '' : 'on'} aria-pressed={!on} disabled={readOnly} onClick={() => on && setOn(false)} data-testid="look-off">
            Off
          </button>
        </span>
        <button type="button" className="pd-look-close" aria-label="Close" onClick={onClose} data-testid="look-close">
          ✕
        </button>
      </div>
      <div className="pd-adjust-row">
        <span className="pd-adjust-label">Brand</span>
        <select aria-label="Brand" value={brandId ?? ''} disabled={readOnly || brands.length === 0} onChange={(e) => e.target.value && pickBrand(e.target.value)} data-testid="look-brand">
          <option value="">{look ? 'This production’s look' : 'Choose a brand'}</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        {newerBrand && brandId && (
          <button type="button" disabled={readOnly} onClick={() => pickBrand(brandId)} data-testid="look-newest-brand">
            Use newest version
          </button>
        )}
      </div>
      {look && (
        <>
          <div className="pd-adjust-row">
            <span className="pd-adjust-label">Type</span>
            <select aria-label="Typeface" value={faceKey} disabled={lock} onChange={(e) => pickFace(e.target.value)} data-testid="look-typeface">
              {faceKey === '' && <option value="">As designed</option>}
              {bundled.map((b) => (
                <option key={b.id} value={`b:${b.id}`}>
                  {b.family}
                </option>
              ))}
              {look.customFont && <option value={`i:${look.customFont.family}`}>{look.customFont.family}</option>}
            </select>
            {weights.length > 1 && (
              <select
                aria-label="Weight"
                value={weight}
                disabled={lock}
                onChange={(e) => {
                  const tokens = { ...(look.tokens ?? {}) };
                  if (e.target.value) tokens['display-weight'] = e.target.value;
                  else delete tokens['display-weight'];
                  edit({ ...look, tokens });
                }}
                data-testid="look-weight"
              >
                <option value="">As designed</option>
                {weights.map((w) => (
                  <option key={w.value} value={String(w.value)}>
                    {w.label}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="pd-adjust-row">
            <span className="pd-adjust-label">Colour</span>
            {(['accent', 'text-color', 'panel-bg'] as const).map((k) => (
              <Swatch key={k} label={styleTerm(k).label} value={paletteOf(k)} disabled={lock} onPick={(v) => colour(k, v)} testId={`look-colour-${k}`} />
            ))}
          </div>
          {logo && (
            <div className="pd-adjust-row">
              <span className="pd-adjust-label">Logo</span>
              <label className="pd-look-logo">
                <input type="checkbox" checked={logoOn} disabled={lock} onChange={(e) => setLogoOn(e.target.checked)} data-testid="look-logo" />
                <img src={logo.data as string} alt="Logo" />
              </label>
            </div>
          )}
          {lightPanel && <p className="status-warn pd-look-line" data-testid="look-tone">Light panels: most designs are drawn for dark ones.</p>}
        </>
      )}
      {reach && (
        <p className="muted pd-look-line" data-testid="look-reach">
          Type reaches {reach.type} of {reach.pool} · Accent reaches {reach.accent} of {reach.pool}
          {reach.logo !== null && logoOn && ` · Logo reaches ${reach.logo} of ${reach.pool}`}
          {reach.untouched.length > 0 && <span data-testid="look-untouched"> · {reach.untouched.join(', ')}: as designed</span>}
        </p>
      )}
      {exceptions.length > 0 && (
        <div className="pd-adjust-row" data-testid="look-exceptions">
          <span className="muted">
            Exceptions ({exceptions.length}): {exceptions.map((e) => (e.cue ? `${e.graphic} · ${e.cue}` : e.graphic)).join(', ')}
          </span>
          <button type="button" disabled={readOnly} onClick={clearExceptions} data-testid="look-clear-exceptions">
            Clear exceptions
          </button>
        </div>
      )}
      <div className="pd-adjust-row">
        <button type="button" disabled={readOnly || sending || onAir === 0} onClick={send} data-testid="look-send">
          Send to on-air graphics
        </button>
        <span className="muted" data-testid="look-on-air">
          ({onAir} on air)
        </span>
        {sent && (
          <span className="muted" data-testid="look-sent">
            {sent}
          </span>
        )}
      </div>
      {replacedOnAir.length > 0 && (
        <p className="status-warn pd-look-line" data-testid="look-replaced-on-air">
          {replacedOnAir.join(', ')} {replacedOnAir.length > 1 ? 'are' : 'is'} still on air. Send to on-air graphics before you Publish, or a reloaded output shows a fallback font.
        </p>
      )}
      {replacedLogo && (
        <p className="status-warn pd-look-line" data-testid="look-replaced-logo">
          The previous logo is still on air. Send to on-air graphics before you Publish, or a reloaded output shows the design’s own.
        </p>
      )}
      {joinBundledOnly && <p className="muted pd-look-line" data-testid="look-join-note">Join page: bundled typefaces only.</p>}
    </section>
  );
}

