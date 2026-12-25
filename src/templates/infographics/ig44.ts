// ig44 "Clean Majority" - the MINIMAL majority meter, sibling of lt01 "Hairline" and ig43 "Clean
// Seats". Same three numbers and the same rebuild as ig35 "Majority Meter"; a different
// composition: the coalition's seats stand at one end, the distance to the majority at the other
// in the same size, and the chamber is a slim lane under both with the majority as a tick through
// it. A desk that asks "how many short?" gets that answer as loud as the count.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { MAJORITY_WORDS } from './boardWords';
import { majorityMeterRuntimeJs } from './dataRuntimes';
import { defineInfographicVariant } from './shared';

export const ig44: TemplateVariant = defineInfographicVariant(
  {
    id: 'ig44',
    category: 'infographic',
    name: 'Clean Majority',
    styleTag: 'minimal',
    description: 'A coalition\'s seats and its distance to a majority, over a slim chamber lane.',
    maxLines: 4,
    suggestedLines: [
      { title: 'Coalition seats', sample: '94' },
      { title: 'Majority needed', sample: '101' },
      { title: 'Seats in chamber', sample: '200' },
      { title: 'Coalition', sample: 'GOVERNMENT BLOC' },
    ],
    logo: 'none',
    animationPresets: ['count-up'],
    defaultPalette: paletteById('signal'),
    defaultFontId: 'archivo',
    defaultZone: 'bottom-center',
  },
  {
    name: 'Clean Majority',
    description:
      'The minimal majority meter, sibling of the Hairline lower third and the Clean Seats board: ' +
      'the coalition over its counting seat total, the distance to a majority beside it, and a ' +
      'slim lane for the whole chamber with the majority marked on it. Type three plain numbers ' +
      '- the seats held, the seats a majority needs and the size of the chamber - and the rest ' +
      'is derived.',
    uicolor: '6',
  },
  (o) => {
    const seatsText = o.lines[0]?.sample || '94';
    const majorityText = o.lines[1]?.sample || '101';
    const totalText = o.lines[2]?.sample || '200';
    const coalitionText = o.lines[3]?.sample || 'GOVERNMENT BLOC';

    return {
      stageWidth: 900,
      html: `    <!-- Clean Majority: [accent + coalition] / [seats | margin] / [chamber lane] / [caption]. -->
    <div class="infographic-box">
      <div class="infographic-accent"></div>
      <div class="infographic-coalition" id="f3">${coalitionText}</div>
      <div class="infographic-figures">
        <!-- The seat total - the count-up preset tweens this element's text from 0. -->
        <div class="infographic-seats" id="f0">${seatsText}</div>
        <!-- The distance to the line, written by the rebuild. -->
        <div class="infographic-margin" id="infographic-margin"></div>
      </div>
      <!-- The lane - the WHOLE chamber, with a tick where a majority begins. -->
      <div class="infographic-track">
        <div class="infographic-bar-fill" data-value="0"></div>
        <div class="infographic-majority" id="infographic-majority">
          <span class="infographic-majority-label" id="infographic-majority-label"></span>
        </div>
      </div>
      <!-- The caption, written by the rebuild. -->
      <div class="infographic-seat-line" id="infographic-seat-line"></div>
    </div>
    <!-- Hidden sources - what the drawing is measured against: the majority and the chamber. -->
    <div id="f1" class="noacg-data-source">${majorityText}</div>
    <div id="f2" class="noacg-data-source">${totalText}</div>`,

      css: `/* The panel - a stated width, because the lane IS the chamber: a lane that changed length with
   the text would move the majority without a seat changing hands. */
.infographic-box {
  width: calc(900px * var(--scale));  /* fixed panel width */
  box-sizing: border-box;          /* padding stays inside the fixed width */
  padding: calc(28px * var(--scale)) calc(40px * var(--scale)) calc(26px * var(--scale));  /* even inner air */
  background: var(--panel-bg);     /* the near-black panel - retints via the :root contract */
  border-radius: var(--panel-radius);  /* the family's barely-there corner */
  box-shadow: var(--panel-shadow), var(--panel-keyline);  /* the family's lift and hairline edge */
  text-align: left;                /* the board reads from its left edge in every zone */
}

/* The accent - the family's short bar over the label. */
.infographic-accent {
  width: calc(72px * var(--scale));  /* a mark, not a rule across the panel */
  height: var(--accent-weight);    /* the family's accent weight */
  background: var(--accent);       /* the one accent colour */
}
.infographic-coalition {
  margin-top: calc(14px * var(--scale));  /* air under the accent */
  font-family: var(--font-label);  /* the family's label face */
  font-size: calc(22px * var(--scale) * var(--type-scale));  /* broadcast-safe small caps */
  font-weight: 700;                /* crisp at label size over a moving picture */
  line-height: 1.3;                /* tracked caps need air */
  letter-spacing: var(--label-tracking);  /* the family's label tracking */
  text-transform: uppercase;       /* label voice, whatever the operator types */
  color: var(--label-color);       /* the family's quiet label */
  overflow-wrap: break-word;       /* break very long unbroken words */
}

/* The two figures, on one baseline at the panel's opposite edges. */
.infographic-figures {
  display: flex;                   /* seats left, margin right */
  justify-content: space-between;  /* pushed to the edges */
  align-items: baseline;           /* one baseline, so they read as one sentence */
  gap: calc(32px * var(--scale));  /* the two never touch */
  margin-top: calc(4px * var(--scale));  /* label and figure read as one unit */
}
.infographic-seats {
  font-size: calc(96px * var(--scale) * var(--type-scale));  /* the panel's one large number */
  font-weight: var(--display-weight);  /* the family's display weight */
  line-height: 1;                  /* no dead leading */
  letter-spacing: var(--display-tracking);  /* the family's display tracking */
  font-variant-numeric: tabular-nums;  /* digits keep one width - no jitter while counting */
  font-family: var(--font-numeric);  /* a face whose digits are all one width */
  color: var(--text-color);        /* primary text */
}
/* Dim while the coalition is short, accent once it is over: crossing the line is the story. */
.infographic-margin {
  font-size: calc(46px * var(--scale) * var(--type-scale));  /* the second answer, nearly as loud */
  font-weight: var(--display-weight);  /* the same voice as the total */
  line-height: 1;                  /* shares the total's baseline */
  white-space: nowrap;             /* "+27 OVER" never wraps */
  font-variant-numeric: tabular-nums;  /* digits keep one width - no jitter while counting */
  font-family: var(--font-numeric);  /* a face whose digits are all one width */
  color: var(--text-dim);          /* stated, not celebrated */
}
.infographic-box.is-reached .infographic-margin { color: var(--accent); }  /* over the line */

/* The lane - the whole chamber. Its bottom margin is the majority label's room. */
.infographic-track {
  position: relative;              /* the fill and the tick are measured here */
  height: calc(8px * var(--scale));  /* a slim lane - the minimal bar */
  margin: calc(26px * var(--scale)) 0 calc(48px * var(--scale));  /* room for the label under the tick */
  background: rgba(255, 255, 255, 0.14);  /* the seats nobody in the bloc holds */
}
/* The fill tweens WIDTH: scaling would squash the end that has to meet the tick exactly. */
.infographic-bar-fill {
  width: 0;                        /* fallback - the rebuild renders the width at the value */
  height: 100%;                    /* the whole lane */
  background: var(--accent);       /* the lane's accent */
  will-change: width;              /* the property the entrance animates */
}
.infographic-majority {
  position: absolute;              /* placed by the rebuild at majority / chamber */
  top: calc(-9px * var(--scale));  /* the tick stands proud above the lane... */
  bottom: calc(-9px * var(--scale));  /* ...and below it */
  width: calc(3px * var(--scale)); /* a drawn tick */
  margin-left: calc(-1.5px * var(--scale));  /* centred on its own position */
  background: var(--text-color);   /* the rule of the chamber, not the news */
}
.infographic-majority-label {
  position: absolute;              /* hung off the tick */
  top: 100%;                       /* directly under it */
  left: 50%;                       /* centred on it */
  transform: translate(-50%, calc(7px * var(--scale)));  /* a thin seam under the tick */
  font-size: calc(20px * var(--scale) * var(--type-scale));  /* broadcast-safe small caps */
  font-weight: 700;                /* crisp at label size */
  line-height: 1.2;                /* one compact line */
  letter-spacing: 0.08em;          /* caps with a figure beside them */
  white-space: nowrap;             /* never wraps */
  font-variant-numeric: tabular-nums;  /* digits keep one width - no jitter while counting */
  font-family: var(--font-numeric);  /* a face whose digits are all one width */
  color: var(--text-color);        /* names the rule of the chamber */
}
.infographic-seat-line {
  font-family: var(--font-label);  /* the family's label face */
  font-size: calc(20px * var(--scale) * var(--type-scale));  /* broadcast-safe small caps */
  font-weight: 600;                /* crisp at label size over a moving picture */
  line-height: 1.3;                /* tracked caps need air */
  letter-spacing: var(--label-tracking);  /* the family's label tracking */
  text-transform: uppercase;       /* label voice, whatever the operator types */
  font-variant-numeric: tabular-nums;  /* digits keep one width - no jitter while counting */
  color: var(--text-dim);          /* the quietest line */
}`,

      fields: [
        { field: 'f0', ftype: 'number', title: o.lines[0]?.title || 'Coalition seats', value: seatsText },
        { field: 'f1', ftype: 'number', title: o.lines[1]?.title || 'Majority needed', value: majorityText },
        { field: 'f2', ftype: 'number', title: o.lines[2]?.title || 'Seats in chamber', value: totalText },
        { field: 'f3', ftype: 'textfield', title: o.lines[3]?.title || 'Coalition', value: coalitionText },
      ],

      numberStyle: true,
      words: MAJORITY_WORDS,
      runtimeExtraJs: majorityMeterRuntimeJs(),
    };
  },
);
