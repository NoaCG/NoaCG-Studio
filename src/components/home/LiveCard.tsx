import { useState, type ReactNode } from 'react';
import { cardFigure, cardNameParts, cardTeamNames, liveCardLayout, type CardNumber, type CardSection } from '../../control/liveCard';
import type { ArrangedControls } from '../../control/controlModel';
import type { FieldDescriptor } from '../../model/fieldModel';
import type { TakeOut } from '../../control/takesOut';
import { said } from '../../control/practiceWords';
import { IconPin } from '../icons';
import ActionArranger from './ActionArranger';
import OgrafSteps from './OgrafSteps';
import { holdPlaceOf } from './strayPress';
import type { LiveBlockView } from './LiveControls';

/** What the card shows beside its controls: the graphic's fields, and what they hold. */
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
  /** Drawn on the phone page or in the Live dock (docs/work-specs/phone-page/spec.md D3): without the tools, and with what is greyed there. */
  compact?: CompactCard;
}

export interface CompactCard {
  /** Nothing can be started now. */
  startOff: boolean;
  outOff: boolean;
  /** The page has heard once what is on air. */
  heard: boolean;
}

/**
 * ONE GRAPHIC'S LIVE CONTROLS ON ONE COMPACT CARD (#4685): the head says what it is and whether it is
 * on air, and each team has a row with its name, its figures and its buttons (control/liveCard.ts).
 * It draws and nothing else: every button is made by home/CueActions.tsx `actionButtonFor` and every
 * press is the page's. While its buttons are being edited in the arranger under it (home/ActionArranger.tsx)
 * they are out of sight and out of reach but keep their room, so the state, Play, Out and the figures, which
 * go on working, stand where they stood.
 */
export default function LiveCard({ block, card, pin }: { block: LiveBlockView; card: LiveCardFacts; pin: { pinned: boolean; disabled: boolean; toggle: () => void } }) {
  const { actions: a, graphic, out } = block;
  // The arrangement as the editing began: what is renamed or hidden meanwhile moves nothing before Done.
  const [held, setHeld] = useState<ArrangedControls | null>(null);
  if (a.arranging !== (held !== null)) setHeld(a.arranging ? a.arranged : null);
  const arranged = held ?? a.arranged;
  const layout = liveCardLayout(arranged, card.figures, card.fields);
  const live = a.selectedLayerLive;
  const steppable = new Set(a.liveNumberFields.map((d) => d.key));
  const names = cardTeamNames(layout.teams, card.values);
  const parts = cardNameParts(names);
  // A graphic with no buttons has no states worth reading, and nothing to reset.
  const operated = a.events.length > 0;
  // With the log out of hearing, what the page has is what it last heard: another operator may have moved it.
  const where = !card.published ? 'Up, not live' : said(card.airKnown ? 'On air' : 'Last heard on air');
  const state = live ? where : card.taking ? (card.taking === 'sending' ? said('Sending') : 'Not answered yet') : card.airKnown ? 'Off air' : card.compact?.heard ? 'Last heard off air' : said('Checking what is on air');
  // Where its machine stands. The main state is often itself called "On air", which the card says already.
  const step = !live || !operated ? '' : a.stateLabel === null ? 'No state reported yet' : a.stateLabel.replace(/^on air(?: · |$)/i, '');
  const now = operated && <span className="pd-card-now" title={step} data-testid="machine-state-chip">{step}</span>;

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
    const press = (delta: 1 | -1) => (
      <button
        type="button"
        className="pd-card-step"
        disabled={!!why || card.compact?.startOff}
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
        {press(-1)}
        <span className={`pd-card-value${String(field.defaultValue).length > 5 ? ' long' : ''}${value.length > 5 ? ' tiny' : value.length > 3 ? ' small' : ''}`} title={value} data-testid={`live-value-${field.key}`}>{value}</span>
        {press(1)}
      </span>
    );
  };
  const section = ({ section: name, caption, controls }: CardSection): ReactNode => (
    <span key={name} className={`pd-card-section${controls.some((c) => c.control.options) ? ' picks' : ''}`} role="group" aria-label={name}>
      {caption && <span className="pd-card-caption">{caption}</span>}
      {/* The words without the team's name; the whole label is the button's name and its hover's. */}
      <span className="pd-card-buttons">
        {controls.map(({ control, words, raises }) => {
          const button = a.actionButton(control, name === 'Actions' && arranged.sections.length === 1 ? undefined : name, words);
          return raises ? <span key={control.button.event} className="pd-card-raises">{button}</span> : button;
        })}
      </span>
    </span>
  );
  const plays = block.plays?.list ?? [];
  // Only figures: they stand side by side as cells, where rows with buttons need a line each.
  const cells = layout.teams.length > 0 && layout.teams.every((t) => t.sections.length === 0 && t.numbers.length === 1);
  // Teams make a band, the state, Play and Out one block at its left. With cues to tell apart, those need a line of their own.
  const band = layout.teams.length > 0;
  const shape = out && (plays.some((p) => p.name) || (band && card.cue !== null)) ? 'stack' : band ? 'band' : 'line';
  // More buttons than stand beside the state in a laptop's window: there they get the line below it, whole.
  const many = layout.lifted.length + layout.numbers.length * 2 + layout.sections.reduce((n, s) => n + s.controls.reduce((m, c) => m + (c.control.options?.options.length ?? 1), 0), 0) > 6;
  const columns = cells ? null : layout.columns;
  // The state has the heading's place over the names and the figures that need no heading.
  const bare = columns ? [...columns, ''].findIndex((c) => c !== null) : 0;

  const teams = layout.teams.length > 0 && (
    <div className={`pd-card-teams${cells ? ' cells' : columns ? ' columns' : ''}`} style={columns ? { gridTemplateColumns: `var(--name) repeat(${columns.length}, max-content)` } : undefined}>
      {columns && (operated || bare < columns.length) && (
        <div className="pd-card-headings">
          <span style={{ gridColumn: `span ${bare + 1}` }}>{now}</span>
          {columns.slice(bare).map((c, i) => <span key={i} className="pd-card-caption" aria-hidden="true">{c}</span>)}
        </div>
      )}
      {layout.teams.map((t, i) => (
        <div key={t.key} className="pd-card-team" role="group" aria-label={names[i]} data-testid="live-card-team">
          <bdi className="pd-card-team-name" title={names[i]}>
            <span>{parts[i].start}</span>
            {parts[i].end && <span className="end">{parts[i].end}</span>}
          </bdi>
          {t.numbers.map((n) => figure(n, names[i]))}
          {t.sections.map(section)}
        </div>
      ))}
    </div>
  );
  // One short group (a clock) stands beside the teams, two lines high; more than that has the lines below them.
  const [only] = layout.sections;
  const beside = !!columns && layout.sections.length === 1 && only.controls.length <= 4 && !only.controls.some((c) => c.control.options) && layout.lifted.length + layout.numbers.length + layout.more.length === 0;
  const rest = layout.lifted.length + layout.sections.length + layout.numbers.length + layout.more.length > 0 && (
    <div className={`pd-card-rest${beside ? ' beside' : ''}`}>
      {layout.lifted.length > 0 && <span className="pd-card-section" data-testid="cue-actions-pinned"><span className="pd-card-buttons">{layout.lifted.map((c) => a.actionButton(c, undefined, c.label))}</span></span>}
      {layout.sections.map(section)}
      {layout.numbers.map((n) => figure(n))}
      {layout.more.length > 0 && (
        <details className="pd-actions-more" data-testid="cue-actions-more">
          <summary>More ({layout.more.length})</summary>
          <div className="pd-card-section">{layout.more.map((c) => a.actionButton(c, undefined, c.label))}</div>
        </details>
      )}
    </div>
  );

  return (
    <section
      className={`pd-card ${shape}${shape === 'line' && many ? ' many' : ''}${live ? ' live' : ''}${card.published ? '' : ' local'}${card.airKnown ? '' : ' unheard'}${block.selected ? ' selected' : ''}${a.arranging ? ' arranging' : ''}`}
      aria-label={graphic}
      data-testid="live-block"
      data-graphic={graphic}
      data-selected={block.selected || undefined}
    >
      <div className="pd-card-row" data-testid={operated ? 'cue-actions' : undefined}>
        <div className="pd-card-main">
          <span className="pd-live-name" title={graphic} data-testid="live-block-name">
            {graphic}
          </span>
          {card.cue !== null && <span className="pd-card-cue" title={card.cue}>{card.cue}</span>}
          <span className="pd-card-state" data-testid="live-card-state" title={state}>
            {state}
          </span>
          {plays.map((p) => p.elsewhere ? (
            <span key={p.cueId} className="phone-elsewhere">{p.name && `${p.name}: `}{p.elsewhere}</span>
          ) : (
            <button key={p.cueId} type="button" className="pd-card-play" disabled={!!p.refused || card.compact?.startOff} title={p.refused ? said(p.refused) : undefined} onClick={() => block.plays!.press(p.cueId)} data-testid="live-block-play" data-cue={p.cueId} data-sends-first>
              Play{p.name && <span> {p.name}</span>}
            </button>
          ))}
          {out && (
            <button type="button" className="pd-card-out" disabled={!out.live || card.compact?.outOff} title={out.live ? said(`Take ${graphic} off air`, [graphic]) : said(`${graphic} is not on air`, [graphic])} onClick={out.press} data-testid="live-block-out" data-sends-first>
              Out
            </button>
          )}
          {!teams && now}
        </div>
        <div className="pd-card-body">
          {teams && !columns && now}
          {teams}
          {rest}
        </div>
        {!card.compact && <div className="pd-card-tools">
          {operated && a.resetTo && (
            <button type="button" className="quiet pd-card-reset" disabled={!live} onClick={() => void a.snap(a.resetTo)} title={said('Back to the first step, still on air')} data-testid="cue-actions-reset">
              ⟲ Reset
            </button>
          )}
          <button
            type="button"
            className={`pd-pin-toggle${pin.pinned ? ' on' : ''}`}
            aria-pressed={pin.pinned}
            disabled={pin.disabled}
            title={pin.pinned ? 'Unpin' : 'Pin'}
            aria-label={pin.pinned ? 'Unpin' : 'Pin'}
            onClick={(e) => {
              holdPlaceOf(e.currentTarget, e.timeStamp);
              pin.toggle();
            }}
            data-testid="live-pin"
          >
            <IconPin size={13} />
          </button>
          {operated && (
            <button
              type="button"
              className="quiet pd-card-edit"
              data-widest="Edit buttons"
              aria-pressed={a.arranging}
              disabled={a.readOnlyProfile && !a.arranging}
              title={a.arranging ? undefined : a.readOnlyProfile ? 'This production’s control profile was written by a newer build, so it is read-only here.' : 'Rename, hide or move these buttons. They send nothing until you press Done.'}
              onClick={() => a.setArrangingFor(a.arranging ? null : a.selectedGraphic)}
              data-testid="cue-actions-arrange"
            >
              {a.arranging ? 'Done' : 'Edit buttons'}
            </button>
          )}
        </div>}
      </div>
      {a.arranging && (
        // Keyed on the graphic: a half-typed rename must not carry to another graphic's control of the same id.
        <ActionArranger
          key={a.selectedGraphic}
          graphic={a.selectedGraphic}
          buttons={a.events}
          profile={a.renderProfile}
          onArrange={(entries) => a.writeArrange(a.selectedGraphic, entries)}
          onClearAll={a.clearAllArrangements}
        />
      )}
      {a.steps && !card.compact && <OgrafSteps steps={a.steps} />}
    </section>
  );
}
