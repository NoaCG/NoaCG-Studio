// ig43 "Clean Seats" - the MINIMAL seat board, sibling of lt01 "Hairline" and ig07 "Election
// Bars", and the Election kit's own version of what ig34 "Seat Board" shows in the editorial
// family. Same data and the same rebuild; a different composition: the seat figure LEADS each row
// in a column of its own, and the bar is a slim lane under the party's name. The figures share one
// right edge, so the board reads as a count first and as a chart second.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { SEAT_BOARD_WORDS } from './boardWords';
import { seatBarsRuntimeJs } from './dataRuntimes';
import { defineInfographicVariant } from './shared';

// One line per party, in the order the desk wants them read. The runtime keeps that order.
const PARTIES_SAMPLE = [
  'Social Democrats | 46',
  'National Coalition | 41',
  'Centre | 28',
  'Greens | 19',
  'Left Alliance | 16',
].join('\n');

export const ig43: TemplateVariant = defineInfographicVariant(
  {
    id: 'ig43',
    category: 'infographic',
    name: 'Clean Seats',
    styleTag: 'minimal',
    description: 'A quiet seat board: the count leads each row, over a slim bar per party.',
    maxLines: 3,
    suggestedLines: [
      { title: 'Parties', sample: PARTIES_SAMPLE },
      { title: 'Chamber', sample: 'PARLIAMENT' },
      { title: 'Status', sample: '94% COUNTED' },
    ],
    logo: 'none',
    animationPresets: ['bars-grow'],
    defaultPalette: paletteById('signal'),
    defaultFontId: 'archivo',
    defaultZone: 'bottom-left',
  },
  {
    name: 'Clean Seats',
    description:
      'The minimal seat board, sibling of the Hairline lower third and the Election Bars board: ' +
      'the chamber and the count status over an accent rule, then one row per party with its ' +
      'seat figure leading and a slim bar under its name. Type one "Party | seats" line per ' +
      'party. The bars are drawn against the biggest party and the leading row takes the accent ' +
      'by itself.',
    uicolor: '6',
  },
  (o) => {
    const partiesText = o.lines[0]?.sample || PARTIES_SAMPLE;
    const chamberText = o.lines[1]?.sample || 'PARLIAMENT';
    const statusText = o.lines[2]?.sample || '94% COUNTED';

    return {
      stageWidth: 760,
      html: `    <!-- Clean Seats: [chamber + status over the accent rule] / one row per party / [unit]. -->
    <div class="infographic-box">
      <div class="infographic-head">
        <div class="infographic-chamber" id="f1">${chamberText}</div>
        <div class="infographic-status" id="f2">${statusText}</div>
      </div>
      <!-- The rows - rendered by rebuildInfographic() from the hidden source below. -->
      <div id="infographic-rows"></div>
      <!-- The unit line - what the leading figures are. -->
      <div class="infographic-unit" id="f3">SEATS</div>
    </div>
    <!-- Hidden parties source - SPX writes field f0 here; JS renders it.
         One "Party | seats" per line. -->
    <div id="f0" class="noacg-data-source">${partiesText}</div>`,

      css: `/* The board - a stated width, so every lane is one length and the bars compare. */
.infographic-box {
  width: calc(760px * var(--scale));  /* fixed board width */
  box-sizing: border-box;          /* padding stays inside the fixed width */
  padding: calc(28px * var(--scale)) calc(36px * var(--scale)) calc(24px * var(--scale));  /* even inner air */
  background: var(--panel-bg);     /* the near-black panel - retints via the :root contract */
  border-radius: var(--panel-radius);  /* the family's barely-there corner */
  box-shadow: var(--panel-shadow), var(--panel-keyline);  /* the family's lift and hairline edge */
  text-align: left;                /* the board reads from its left edge in every zone */
}

/* The head - chamber and status on one baseline, closed by the accent rule. */
.infographic-head {
  display: flex;                   /* chamber hugs left, status hugs right */
  justify-content: space-between;  /* pushed to the board's opposite edges */
  align-items: baseline;           /* both lines sit on one baseline */
  gap: calc(28px * var(--scale));  /* the two never touch */
  padding-bottom: calc(14px * var(--scale));  /* air between the caps and the rule */
  border-bottom: var(--accent-weight) solid var(--accent);  /* the family's accent line */
}
.infographic-chamber {
  min-width: 0;                    /* a long name shrinks and wraps inside the row */
  font-size: calc(32px * var(--scale) * var(--type-scale));  /* the masthead - the figures still lead */
  font-weight: var(--display-weight);  /* the family's display weight */
  line-height: 1.15;               /* tight caps */
  letter-spacing: 0.04em;          /* a touch of air between the caps */
  text-transform: uppercase;       /* masthead voice */
  color: var(--text-color);        /* primary text */
  overflow-wrap: break-word;       /* break very long unbroken words */
}
.infographic-status {
  flex-shrink: 0;                  /* a long chamber name never squeezes it */
  font-family: var(--font-label);  /* the family's label face */
  font-size: calc(20px * var(--scale) * var(--type-scale));  /* broadcast-safe small caps */
  font-weight: 700;                /* crisp at label size over a moving picture */
  line-height: 1.3;                /* tracked caps need air */
  letter-spacing: var(--label-tracking);  /* the family's label tracking */
  text-transform: uppercase;       /* label voice, whatever the operator types */
  white-space: nowrap;             /* a short status never wraps */
  font-variant-numeric: tabular-nums;  /* it climbs all night - no jitter */
  color: var(--label-color);       /* the family's quiet label */
}

/* The rows. */
#infographic-rows {
  display: flex;                   /* a simple vertical stack */
  flex-direction: column;          /* one party under another */
  gap: calc(16px * var(--scale));  /* even rhythm - no rules between rows */
  margin-top: calc(22px * var(--scale));  /* air under the accent rule */
}

/* One party row. The rebuild nests the figure inside the bar's fill (dataRuntimes.ts), so the
   figure is lifted out against the ROW and stands in the lane the left padding reserves. */
.infographic-row {
  position: relative;              /* the figure is placed against the row */
  padding-left: calc(112px * var(--scale));  /* the figure's lane */
}
.infographic-party {
  display: block;                  /* a box of its own, so a long name wraps and shrinks inside it */
  font-size: calc(26px * var(--scale) * var(--type-scale));  /* the row's reading line */
  font-weight: 600;                /* firm, under the figure beside it */
  line-height: 1.2;                /* a wrapped long name stays compact */
  color: var(--text-color);        /* primary text */
  overflow-wrap: break-word;       /* break very long unbroken names */
}
.infographic-bar-track {
  height: calc(6px * var(--scale));  /* a slim lane - the minimal bar */
  margin-top: calc(8px * var(--scale));  /* name and bar read as one unit */
  background: rgba(255, 255, 255, 0.12);  /* the empty lane */
}
/* The fill tweens WIDTH, like every bar in the category: a scaled bar would drag its figure. */
.infographic-bar-fill {
  width: 0;                        /* fallback - the rebuild renders the width at the value */
  height: 100%;                    /* the whole lane */
  background: rgba(255, 255, 255, 0.55);  /* the trailing parties, one neutral tone */
  will-change: width;              /* the property the entrance animates */
}
.infographic-bar-cap {
  position: absolute;              /* placed against the row, not the bar */
  left: 0;                         /* the figure's own column... */
  top: 50%;                        /* ...on the row's centre line */
  width: calc(88px * var(--scale));  /* three digits, with a seam before the name */
  transform: translateY(-50%);     /* centred whatever its height */
  text-align: right;               /* the figures share one right edge */
  white-space: nowrap;             /* a seat figure never wraps */
}
.infographic-bar-num {
  font-size: calc(46px * var(--scale) * var(--type-scale));  /* the loudest thing in the row */
  font-weight: var(--display-weight);  /* the family's display weight */
  line-height: 1;                  /* hugs the centre line */
  font-variant-numeric: tabular-nums;  /* digits keep one width - no jitter while counting */
  font-family: var(--font-numeric);  /* a face whose digits are all one width */
  color: var(--text-color);        /* primary text */
}

/* The leading party - derived by the rebuild, so the accent follows the count. */
.infographic-row.is-leading .infographic-bar-fill { background: var(--accent); }  /* its bar... */
.infographic-row.is-leading .infographic-bar-num { color: var(--accent); }  /* ...and its figure */

/* The unit line, under the figures it names. */
.infographic-unit {
  margin-top: calc(18px * var(--scale));  /* clear air after the last row */
  font-family: var(--font-label);  /* the family's label face */
  font-size: calc(20px * var(--scale) * var(--type-scale));  /* broadcast-safe small caps */
  font-weight: 600;                /* crisp at label size over a moving picture */
  line-height: 1.3;                /* tracked caps need air */
  letter-spacing: var(--label-tracking);  /* the family's label tracking */
  text-transform: uppercase;       /* label voice, whatever the operator types */
  color: var(--text-dim);          /* subordinate to every row above it */
}`,

      fields: [
        { field: 'f0', ftype: 'textarea', title: o.lines[0]?.title || 'Parties', value: partiesText },
        { field: 'f1', ftype: 'textfield', title: o.lines[1]?.title || 'Chamber', value: chamberText },
        { field: 'f2', ftype: 'textfield', title: o.lines[2]?.title || 'Status', value: statusText },
        { field: 'f3', ftype: 'textfield', title: 'Figures label', value: 'SEATS' },
      ],

      numberStyle: true,
      words: SEAT_BOARD_WORDS,
      runtimeExtraJs: seatBarsRuntimeJs(),
    };
  },
);
