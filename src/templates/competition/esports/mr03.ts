// mr03 "Round Strip" — the glass map / round indicator, drawn as a horizontal strip instead
// of a ladder: the same rows, laid side by side as game chips, so it can live along the top of
// the frame during play. Same DOM and the same runtime as mr01/mr02 — only the CSS turns the
// column into a row, which is what makes the type's one rebuild serve every shape of it.

import { paletteById, type TemplateVariant } from '../../../model/wizard';
import { maxTextWidthCss } from '../../shared/base';
import { compFieldsFor } from '../shared';
import {
  MAP_FIELDS,
  MAP_RUNTIME_JS,
  P,
  defineEsportsVariant,
  mapMarkup,
  mapStructureCss,
} from './shared';

export const mr03: TemplateVariant = defineEsportsVariant(
  {
    id: 'mr03',
    category: 'esports-score',
    name: 'Round Strip',
    styleTag: 'glass',
    description: 'The series as a row of game chips — for the top of the frame during play.',
    maxLines: 1,
    suggestedLines: [{ title: 'Series title', sample: 'BEST OF 5 · GRAND FINAL' }],
    logo: 'none',
    animationPresets: ['comp-cascade', 'comp-rise', 'comp-bloom'],
    defaultPalette: paletteById('frost'),
    defaultFontId: 'manrope',
    defaultZone: 'top-center',
  },
  {
    name: 'Round Strip',
    description:
      'The glass round indicator: a frosted strip of game chips, one per map or round, the ' +
      'played ones marked with the side that took them and the live one carrying the accent ' +
      'cursor.',
    uicolor: '2',
  },
  (o) => ({
    html: mapMarkup(o),
    fields: compFieldsFor(MAP_FIELDS, o),
    hasAccent: true,
    // The stage: wide enough for the title and five chips side by side. At 980 the strip's own
    // sample ran out of the glass on both sides.
    stageWidth: 1180,
    runtimeExtraJs: MAP_RUNTIME_JS,
    css: `${mapStructureCss()}

/* The strip — frosted glass, softly rounded, laid across the frame. */
.${P}-box {
  max-width: ${maxTextWidthCss(o.resolution, Math.round((o.resolution.width * 1180) / 1920))};  /* the strip's own cap: the shared one is narrower than five chips */
  display: flex;                   /* the title and the chips share one row */
  align-items: center;             /* on the strip's center line */
  gap: calc(25px * var(--scale));  /* air between the title and the chips */
  padding: calc(15px * var(--scale)) calc(28px * var(--scale));
  background: var(--panel-bg);
  backdrop-filter: var(--panel-blur);
  -webkit-backdrop-filter: var(--panel-blur);
  border-radius: var(--panel-radius);
  box-shadow: var(--panel-shadow), var(--panel-keyline);
}

/* The accent — a soft vertical seam between the title and the chips. It sits in the FLOW
   (the strip is a row), so it lands between them whatever the title's length. */
.${P}-accent {
  width: calc(3px * var(--scale));
  align-self: stretch;             /* full height of the strip's content */
  margin: calc(5px * var(--scale)) 0;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 60%, transparent);
  transform-origin: center;
  flex-shrink: 0;
}

/* The head gives way before the chips do: a long title wraps, and never runs out of the glass. */
.${P}-head {
  flex: 0 1 auto;
  min-width: calc(180px * var(--scale));  /* a title keeps room for a word */
}

/* The title — the glass label voice. */
.${P}-title {
  font-family: var(--font-label);
  font-size: calc(20px * var(--scale) * var(--type-scale));
  font-weight: 700;
  letter-spacing: var(--label-tracking);
  text-transform: uppercase;
  color: var(--label-color);
}

/* THE SHAPE CHANGE: the same rows, laid side by side as chips. */
.${P}-body {
  flex-direction: row;             /* a row of games, not a ladder */
  flex: 0 1 auto;                  /* the chips share what the title leaves, down to their words */
  gap: calc(10px * var(--scale));
}

/* One game chip: number over map name, with the winner mark beneath. */
.${P}-row {
  position: relative;
  flex-direction: column;          /* the chip stacks its three parts */
  align-items: center;             /* centered in the chip */
  gap: calc(3px * var(--scale));
  flex: 0 1 auto;                  /* a chip as wide as its map, until five long ones must share */
  min-width: min-content;          /* a chip never gets narrower than its longest word */
  padding: calc(9px * var(--scale)) calc(15px * var(--scale));
  border-radius: calc(13px * var(--scale));
  background: rgba(255, 255, 255, 0.1);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
}

/* The game number — the chip's kicker. */
.${P}-row-index {
  font-size: calc(20px * var(--scale) * var(--type-scale));
  font-weight: 700;
  letter-spacing: 0.18em;
  color: var(--text-dim);
  font-variant-numeric: tabular-nums;
  font-family: var(--font-numeric);  /* a face whose digits are all one width */
}

/* The map name. */
.${P}-row-map {
  flex: 0 0 auto;                  /* inside a chip the name no longer takes the slack */
  min-width: calc(90px * var(--scale));  /* a short name still fills a chip of 120 */
  text-align: center;              /* a name on two rows stays centered in its chip */
  font-size: calc(20px * var(--scale) * var(--type-scale));
  font-weight: 700;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--text-color);
  white-space: normal;             /* one row while the strip has the room, two when it has not */
}

/* The winner mark. */
.${P}-row-mark {
  min-width: 0;                    /* the chip centres it rather than right-aligning */
  text-align: center;
  font-size: calc(20px * var(--scale) * var(--type-scale));
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--accent);
}

/* A game still to play. */
.${P}-open {
  opacity: 0.5;
}
.${P}-open .${P}-row-mark {
  color: var(--text-dim);
}

/* Played games take a solid glass surface; side B's mark stays white. */
.${P}-won-a,
.${P}-won-b {
  background: rgba(255, 255, 255, 0.16);
}
.${P}-won-b .${P}-row-mark {
  color: var(--text-color);
}

/* The cursor — the live game's chip is ringed in the accent. */
.${P}-current {
  opacity: 1;
  box-shadow: inset 0 0 0 calc(3px * var(--scale)) var(--accent);
}

/* Decided — unplayed games fall back and the live ring goes neutral. */
.${P}-decided .${P}-open {
  opacity: 0.22;
}
.${P}-decided .${P}-current {
  box-shadow: inset 0 0 0 calc(3px * var(--scale)) var(--text-color);
}`,
  }),
);
