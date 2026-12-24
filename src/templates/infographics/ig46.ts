// ig46 "Clean Rail" - the MINIMAL results rail, sibling of lt01 "Hairline" and ig43 "Clean
// Seats". Same data as ig38 "Results Rail" and the same job: a narrow column that stays up at the
// side of the picture while the count moves. Where the house rail washes each row as a block, here
// the row's RULE is the bar: the line under each district fills to its share, so the column is
// nothing but type and hairlines.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { RESULTS_RAIL_WORDS } from './boardWords';
import { seatBarsRuntimeJs } from './dataRuntimes';
import { defineInfographicVariant } from './shared';

// One line per district, in the order the desk wants them read. The runtime keeps that order.
const DISTRICTS = [
  'North District | 52',
  'Central District | 47',
  'Coastal District | 61',
  'Lakes District | 38',
].join('\n');

export const ig46: TemplateVariant = defineInfographicVariant(
  {
    id: 'ig46',
    category: 'infographic',
    name: 'Clean Rail',
    styleTag: 'minimal',
    description: 'A quiet side column: one district per line, its rule filling to its share.',
    maxLines: 5,
    suggestedLines: [
      { title: 'Districts', sample: DISTRICTS },
      { title: 'Kicker', sample: 'ANALYSIS' },
      { title: 'Heading', sample: 'Election Night Dashboard' },
      { title: 'Standfirst', sample: 'Live updates and regional swings' },
      { title: 'Unit', sample: '% OF VOTE COUNTED' },
    ],
    logo: 'none',
    animationPresets: ['rows-cascade'],
    defaultPalette: paletteById('signal'),
    defaultFontId: 'archivo',
    defaultZone: 'mid-right',
  },
  {
    name: 'Clean Rail',
    description:
      'The minimal results rail, sibling of the Hairline lower third and the Clean Seats board: a ' +
      'narrow column for the side of the picture with a heading and one line per district, its ' +
      'share at the edge and the rule under it filled to that share. Type one "District | share" ' +
      'line per row. The leading row takes the accent by itself.',
    uicolor: '6',
  },
  (o) => {
    const districts = o.lines[0]?.sample || DISTRICTS;
    const kicker = o.lines[1]?.sample || 'ANALYSIS';
    const heading = o.lines[2]?.sample || 'Election Night Dashboard';
    const standfirst = o.lines[3]?.sample || 'Live updates and regional swings';
    const unit = o.lines[4]?.sample || '% OF VOTE COUNTED';

    return {
      stageWidth: 500,
      html: `    <!-- Clean Rail: [kicker] / [heading] / [standfirst] / one ruled row per district / [unit]. -->
    <div class="infographic-box">
      <div class="infographic-kicker" id="f1">${kicker}</div>
      <div class="infographic-heading" id="f2">${heading}</div>
      <div class="infographic-standfirst" id="f3">${standfirst}</div>
      <!-- The rows - rendered by rebuildInfographic() from the hidden source below. -->
      <div id="infographic-rows"></div>
      <!-- The unit line - what the figures in the rows are. -->
      <div class="infographic-unit" id="f4">${unit}</div>
    </div>
    <!-- Hidden districts source - SPX writes field f0 here; JS renders it.
         One "District | share" per line. -->
    <div id="f0" class="noacg-data-source">${districts}</div>`,

      css: `/* The column - a stated width, so every figure lands on one right edge. The accent stands down
   its leading side, the family's side line. */
.infographic-box {
  width: calc(500px * var(--scale));  /* the column's stated width */
  box-sizing: border-box;          /* padding stays inside that width */
  padding: calc(28px * var(--scale)) calc(32px * var(--scale)) calc(24px * var(--scale));  /* even inner air */
  background: var(--panel-bg);     /* the near-black panel - retints via the :root contract */
  border-radius: var(--panel-radius);  /* the family's barely-there corner */
  box-shadow: var(--panel-shadow), var(--panel-keyline);  /* the family's lift and hairline edge */
  text-align: left;                /* the board reads from its left edge in every zone */
  border-left: var(--accent-weight) solid var(--accent);  /* the family's accent line, stood on end */
}
.infographic-kicker {
  font-family: var(--font-label);  /* the family's label face */
  font-size: calc(20px * var(--scale) * var(--type-scale));  /* broadcast-safe small caps */
  font-weight: 700;                /* crisp at label size over a moving picture */
  line-height: 1.3;                /* tracked caps need air */
  letter-spacing: var(--label-tracking);  /* the family's label tracking */
  text-transform: uppercase;       /* label voice, whatever the operator types */
  color: var(--accent);            /* the column's one coloured word */
}
.infographic-heading {
  margin-top: calc(8px * var(--scale));  /* kicker and heading read as one unit */
  font-size: calc(42px * var(--scale) * var(--type-scale));  /* the loudest line in the column */
  font-weight: var(--display-weight);  /* the family's display weight */
  line-height: 1.1;                /* tight for a wrapping line */
  letter-spacing: var(--display-tracking);  /* the family's display tracking */
  color: var(--text-color);        /* primary text */
  overflow-wrap: break-word;       /* break very long unbroken words */
  text-wrap: balance;              /* a wrapped heading gets even rows */
}
.infographic-standfirst {
  margin-top: calc(10px * var(--scale));  /* air under the heading */
  font-size: calc(22px * var(--scale) * var(--type-scale));  /* readable, clearly subordinate */
  font-weight: 400;                /* a sentence, not a label */
  line-height: 1.3;                /* running-text leading */
  color: var(--text-dim);          /* stepped back from the heading */
}

/* The rows. */
#infographic-rows {
  display: flex;                   /* a simple vertical stack */
  flex-direction: column;          /* one district under another */
  margin-top: calc(16px * var(--scale));  /* clear air under the standfirst */
}

/* One district row. The rebuild nests the figure inside the bar's fill (dataRuntimes.ts); neither
   the lane nor the fill is a containing block here, so the figure is placed against the ROW and
   stands in the lane the right padding reserves. */
.infographic-row {
  position: relative;              /* the figure is placed against the row */
  padding-top: calc(12px * var(--scale));  /* air above the name; Finland's 13 districts fit the picture */
}
.infographic-party {
  display: block;                  /* a box of its own, so a long name wraps and shrinks inside it */
  padding-right: calc(110px * var(--scale));  /* the figure's lane */
  font-size: calc(26px * var(--scale) * var(--type-scale));  /* the row's reading line */
  font-weight: 600;                /* firm, under the figure beside it */
  line-height: 1.25;               /* a wrapped long name stays compact */
  color: var(--text-color);        /* primary text */
  overflow-wrap: break-word;       /* break very long unbroken names */
}
.infographic-bar-track {
  height: calc(3px * var(--scale));  /* the row's rule, which is also its bar */
  margin-top: calc(10px * var(--scale));  /* air between the name and its rule */
  background: rgba(255, 255, 255, 0.16);  /* the empty rule */
}
.infographic-bar-fill {
  height: 100%;                    /* the whole rule */
  background: rgba(255, 255, 255, 0.7);  /* the trailing districts, one neutral tone */
}
.infographic-bar-cap {
  position: absolute;              /* placed against the row, not the bar */
  right: 0;                        /* every figure on one right edge */
  bottom: calc(14px * var(--scale));  /* standing on the rule */
  white-space: nowrap;             /* a figure never wraps */
}
.infographic-bar-num {
  font-size: calc(40px * var(--scale) * var(--type-scale));  /* the figure leads the row */
  font-weight: var(--display-weight);  /* the family's display weight */
  line-height: 1;                  /* stands on the rule */
  font-variant-numeric: tabular-nums;  /* digits keep one width - no jitter while counting */
  font-family: var(--font-numeric);  /* a face whose digits are all one width */
  color: var(--text-color);        /* primary text - the accent is the leader's alone */
}

/* The leading district - derived by the rebuild, never typed. */
.infographic-row.is-leading .infographic-bar-fill { background: var(--accent); }  /* its rule... */
.infographic-row.is-leading .infographic-bar-num { color: var(--accent); }  /* ...and its figure */

.infographic-unit {
  margin-top: calc(18px * var(--scale));  /* clear air after the last row */
  font-family: var(--font-label);  /* the family's label face */
  font-size: calc(20px * var(--scale) * var(--type-scale));  /* broadcast-safe small caps */
  font-weight: 600;                /* crisp at label size over a moving picture */
  line-height: 1.3;                /* tracked caps need air */
  letter-spacing: var(--label-tracking);  /* the family's label tracking */
  text-transform: uppercase;       /* label voice, whatever the operator types */
  text-align: right;               /* under the figures it names */
  color: var(--text-dim);          /* subordinate to every row above it */
}`,

      fields: [
        { field: 'f0', ftype: 'textarea', title: o.lines[0]?.title || 'Districts', value: districts },
        { field: 'f1', ftype: 'textfield', title: o.lines[1]?.title || 'Kicker', value: kicker },
        { field: 'f2', ftype: 'textfield', title: o.lines[2]?.title || 'Heading', value: heading },
        { field: 'f3', ftype: 'textfield', title: o.lines[3]?.title || 'Standfirst', value: standfirst },
        { field: 'f4', ftype: 'textfield', title: o.lines[4]?.title || 'Unit', value: unit },
      ],

      numberStyle: true,
      words: RESULTS_RAIL_WORDS,
      runtimeExtraJs: seatBarsRuntimeJs(100),
    };
  },
);
