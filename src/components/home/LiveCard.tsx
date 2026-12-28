import type { ReactNode } from 'react';
import { cardFigure, cardNameParts, cardTeamNames, liveCardLayout, type CardNumber, type CardSection } from '../../control/liveCard';
import type { FieldDescriptor } from '../../model/fieldModel';
import type { TakeOut } from '../../control/takesOut';
import { said } from '../../control/practiceWords';
import { IconPin } from '../icons';
import CueActions, { type BlockPin } from './CueActions';
import OgrafSteps from './OgrafSteps';
import type { LiveBlockView } from './LiveControls';

/** What the card shows beside today's block: the graphic's fields, and what they hold. */
export interface LiveCardFacts {
  fields: readonly FieldDescriptor[];
  /** Every ± figure the graphic has, one its live candidate supplies too. */
  figures: readonly FieldDescriptor[];
  /** The cue the values are of, where some cue of the graphic has a name of its own: it holds a place
   *  then, empty while no cue is named, so no button beside it moves. Null where no name says more. */
  cue: string | null;
  /** On air what it was last sent (null for typed data, whose fields are its own); off air what a Take of the one meant cue would send; or null. */
  values: Readonly<Record<string, string>> | null;
  /** The page knows what is on air. While it does not, the card never says "Off air". */
  airKnown: boolean;
  /** A Take of the graphic from this page has no answer yet (control/takesOut.ts). */
  taking: TakeOut | undefined;
  /** Unpublished, a graphic is up on this page and on no output, as its rundown row says. */
  published: boolean;
  /** Drawn on the phone page (docs/work-specs/phone-page/spec.md D3): without the tools, and with what is greyed there. */
  phone?: PhoneCard;
}

export interface PhoneCard {
  /** Nothing can be started now. */
  startOff: boolean;
  outOff: boolean;
  /** The page has heard once what is on air. */
  heard: boolean;
}

/**
 * ONE GRAPHIC'S LIVE CONTROLS ON ONE COMPACT CARD (#4685): the head says what it is and whether it is
 * on air, and each team has a row with its name, its figures and its buttons (control/liveCard.ts).
 * It draws and nothing else: every button is the block's own (home/CueActions.tsx `actionButtonFor`)
 * and every press the page's. While its actions are being arranged, today's block is drawn.
 */
export default function LiveCard({ block, card, pin }: { block: LiveBlockView; card: LiveCardFacts; pin: BlockPin }) {
  const { actions: a, graphic, out } = block;
  if (a.arranging) return <CueActions {...a} pin={pin} heading={{ graphic, cue: block.cue, out }} />;
  const layout = liveCardLayout(a.arranged, card.figures, card.fields);
  const live = a.selectedLayerLive;
  const steppable = new Set(a.liveNumberFields.map((d) => d.key));
  const names = cardTeamNames(layout.teams, card.values);
  const parts = cardNameParts(names);
  // A graphic with no buttons has no states worth reading, and today's block draws it no Reset either.
  const operated = a.events.length > 0;
  // With the log out of hearing, what the page has is what it last heard: another operator may have moved it.
  const where = !card.published ? 'Up, not live' : said(card.airKnown ? 'On air' : 'Last heard on air');
  // The main state is often itself called "On air", which the card says already.
  const now = operated ? (a.stateLabel ?? '').replace(/^on air(?: · |$)/i, '') : '';
  const state = live ? where + (now && ` · ${now}`) : card.taking ? (card.taking === 'sending' ? said('Sending') : 'Not answered yet') : card.airKnown ? 'Off air' : card.phone?.heard ? 'Last heard off air' : said('Checking what is on air');

  const figure = ({ field, words }: CardNumber, of?: string): ReactNode => {
    const why = !steppable.has(field.key)
      ? 'This figure comes from its source.'
      : !live
        ? said('The graphic is not on air. Take the cue first.')
        : !a.editingIsLive
          ? said('Another cue is on air. Select the live cue to bump its numbers.')
          : undefined;
    const name = of ? `${of}, ${field.label}` : field.label;
    const value = cardFigure(field.key, card.values);
    const step = (delta: 1 | -1) => (
      <button
        type="button"
        className="pd-card-step"
        disabled={!!why || card.phone?.startOff}
        title={why ?? name}
        aria-label={`${name} ${delta > 0 ? '+1' : '−1'}`}
        onClick={() => void a.bumpLive(field.key, delta)}
        data-testid={`live-number-${field.key}-${delta > 0 ? 'up' : 'down'}`}
        data-sends-first
      >
        {delta > 0 ? '+' : '−'}
      </button>
    );
    // Its place is as wide as the graphic declares, whatever it reads now; a longer figure is drawn smaller.
    return (
      <span key={field.key} className="pd-card-figure" data-testid={`live-number-${field.key}`}>
        {words && <span className="pd-card-caption">{words}</span>}
        {step(-1)}
        <span className={`pd-card-value${String(field.defaultValue).length > 5 ? ' long' : ''}${value.length > 4 ? ' small' : ''}`} title={value} data-testid={`live-value-${field.key}`}>{value}</span>
        {step(1)}
      </span>
    );
  };
  const section = ({ section: name, caption, controls }: CardSection): ReactNode => (
    <span key={name} className="pd-card-section" role="group" aria-label={name}>
      {caption && <span className="pd-card-caption">{caption}</span>}
      {/* The words without the team's name; the whole label is the button's name and its hover's. */}
      {controls.map(({ control, words }) => a.actionButton(control, name === 'Actions' && a.arranged.sections.length === 1 ? undefined : name, words))}
    </span>
  );
  // Only figures: they stand side by side as cells, where rows with buttons need a line each.
  const cells = layout.teams.length > 0 && layout.teams.every((t) => t.sections.length === 0 && t.numbers.length === 1);

  return (
    <section
      className={`pd-card${live ? ' live' : ''}${card.published ? '' : ' local'}${block.selected ? ' selected' : ''}`}
      aria-label={graphic}
      data-testid="live-block"
      data-graphic={graphic}
      data-selected={block.selected || undefined}
    >
      <div className="pd-card-head">
        <span className="pd-pin-dot" aria-hidden="true" />
        <span className="pd-live-name" data-testid="live-block-name">
          {graphic}
        </span>
        {card.cue !== null && <span className="pd-card-cue" title={card.cue}>{card.cue}</span>}
        {block.plays?.list.map((p) => p.elsewhere ? (
          <span key={p.cueId} className="phone-elsewhere">{p.name && `${p.name}: `}{p.elsewhere}</span>
        ) : (
          <button key={p.cueId} type="button" className="pd-card-play" disabled={!!p.refused || card.phone?.startOff} title={p.refused ? said(p.refused) : undefined} onClick={() => block.plays!.press(p.cueId)} data-testid="live-block-play" data-cue={p.cueId} data-sends-first>
            Play{p.name && <span> {p.name}</span>}
          </button>
        ))}
        {out && (
          <button type="button" disabled={!out.live || card.phone?.outOff} title={out.live ? said(`Take ${graphic} off air`, [graphic]) : said(`${graphic} is not on air`, [graphic])} onClick={out.press} data-testid="live-block-out" data-sends-first>
            Out
          </button>
        )}
        <span className="pd-card-state" data-testid="machine-state-chip" title={state}>
          {state}
        </span>
        {layout.lifted.length > 0 && <span className="pd-card-section" data-testid="cue-actions-pinned">{layout.lifted.map((c) => a.actionButton(c, undefined, c.label))}</span>}
        {layout.sections.map(section)}
        {layout.numbers.map((n) => figure(n))}
        {layout.more.length > 0 && (
          <details className="pd-actions-more" data-testid="cue-actions-more">
            <summary>More ({layout.more.length})</summary>
            <div className="pd-card-section">{layout.more.map((c) => a.actionButton(c, undefined, c.label))}</div>
          </details>
        )}
        {!card.phone && <span className="pd-card-tools">
          {operated && a.resetTo && (
            <button type="button" className="quiet" disabled={!live} onClick={() => void a.snap(a.resetTo)} title={said('Back to the first step, still on air')} data-testid="cue-actions-reset">
              ⟲ Reset
            </button>
          )}
          {operated && (
            <button
              type="button"
              className="quiet"
              disabled={a.readOnlyProfile}
              title={a.readOnlyProfile ? 'This production’s control profile was written by a newer build, so it is read-only here.' : 'Rename, hide or move these buttons. Nothing fires while you do.'}
              onClick={() => a.setArrangingFor(a.selectedGraphic)}
              data-testid="cue-actions-arrange"
            >
              Edit buttons
            </button>
          )}
          <button
            type="button"
            className={`pd-pin-toggle${pin.pinned ? ' on' : ''}`}
            aria-pressed={pin.pinned}
            disabled={pin.disabled}
            title={pin.pinned ? 'Unpin' : 'Pin'}
            aria-label={pin.pinned ? 'Unpin' : 'Pin'}
            onClick={pin.toggle}
            data-testid="live-pin"
          >
            <IconPin size={13} />
          </button>
        </span>}
      </div>
      {layout.teams.length > 0 && (
        <div className={`pd-card-teams${cells ? ' cells' : ''}`}>
          {layout.teams.map((t, i) => (
            <div key={t.key} className="pd-card-team" role="group" aria-label={names[i]} data-testid="live-card-team">
              <bdi className="pd-card-team-name" title={names[i]}>
                <span>{parts[i].start}</span>
                {parts[i].end && <span className="end">{parts[i].end}</span>}
              </bdi>
              <div className="pd-card-team-controls">
                {t.numbers.map((n) => figure(n, names[i]))}
                {t.sections.map(section)}
              </div>
            </div>
          ))}
        </div>
      )}
      {a.steps && !card.phone && <OgrafSteps steps={a.steps} />}
    </section>
  );
}
