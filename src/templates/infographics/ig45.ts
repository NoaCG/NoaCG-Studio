// ig45 "Clean Turnout" - the MINIMAL turnout dial, sibling of lt01 "Hairline" and ig43 "Clean
// Seats". Same figures and the same rebuild as ig36 "Turnout Dial"; a different drawing: a HALF
// dial that opens over the figure like a gauge, with the change against the last election on the
// line below it. The arc carries pathLength 100, so the shared 'ring-fill' motion draws it to the
// turnout exactly as it draws a full ring.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { TURNOUT_WORDS } from './boardWords';
import { turnoutRuntimeJs } from './dataRuntimes';
import { defineInfographicVariant } from './shared';

export const ig45: TemplateVariant = defineInfographicVariant(
  {
    id: 'ig45',
    category: 'infographic',
    name: 'Clean Turnout',
    styleTag: 'minimal',
    description: 'A half dial opening over the turnout, with the change since the last vote.',
    maxLines: 4,
    suggestedLines: [
      { title: 'Turnout', sample: '71.4' },
      { title: 'Heading', sample: 'TURNOUT' },
      { title: 'Previous turnout', sample: '68.3' },
      { title: 'Comparison', sample: 'VS 2022' },
    ],
    logo: 'none',
    animationPresets: ['ring-fill'],
    defaultPalette: paletteById('signal'),
    defaultFontId: 'archivo',
    defaultZone: 'mid-right',
  },
  {
    name: 'Clean Turnout',
    description:
      'The minimal turnout dial, sibling of the Hairline lower third and the Clean Seats board: a ' +
      'half dial that fills to the turnout while the figure counts up inside it, and the change ' +
      'since the last election below. Type the turnout as a plain number (0-100) and the ' +
      'previous turnout beside it. Clear the previous figure and the change disappears.',
    uicolor: '6',
  },
  (o) => {
    const turnoutText = o.lines[0]?.sample || '71.4';
    const headingText = o.lines[1]?.sample || 'TURNOUT';
    const previousText = o.lines[2]?.sample || '68.3';
    const compareText = o.lines[3]?.sample || 'VS 2022';

    return {
      stageWidth: 460,
      html: `    <!-- Clean Turnout: [heading] / [half dial with the figure in it] / [change + comparison]. -->
    <div class="infographic-box">
      <div class="infographic-heading" id="f1">${headingText}</div>
      <div class="infographic-dial">
        <svg class="infographic-dial-svg" viewBox="0 0 200 106" xmlns="http://www.w3.org/2000/svg">
          <!-- The empty dial, and the fill drawn over it. pathLength 100 makes the dash math read
               as percent: dashoffset 100 = empty, 100 - percent = filled to that percent. -->
          <path class="infographic-ring-track" d="M 6 100 A 94 94 0 0 1 194 100" />
          <path class="infographic-ring-fill" d="M 6 100 A 94 94 0 0 1 194 100" pathLength="100"
                stroke-dasharray="100" stroke-dashoffset="100" />
        </svg>
        <div class="infographic-figure">
          <!-- The figure - the ring-fill preset counts this element's text from 0. -->
          <span class="infographic-value" id="f0">${turnoutText}</span>
          <span class="infographic-pct">%</span>
        </div>
      </div>
      <div class="infographic-compare">
        <!-- The change the rebuild derives. -->
        <span class="infographic-swing" id="infographic-swing"></span>
        <span class="infographic-against" id="f3">${compareText}</span>
      </div>
    </div>
    <!-- Hidden previous-turnout source - clear it and the change empties. -->
    <div id="f2" class="noacg-data-source">${previousText}</div>`,

      css: `/* The panel - centred, because the dial is a symmetric composition. */
.infographic-box {
  width: calc(460px * var(--scale));  /* the dial and the longest label share this width */
  box-sizing: border-box;          /* padding stays inside the fixed width */
  padding: calc(26px * var(--scale)) calc(34px * var(--scale)) calc(26px * var(--scale));  /* even inner air */
  background: var(--panel-bg);     /* the near-black panel - retints via the :root contract */
  border-radius: var(--panel-radius);  /* the family's barely-there corner */
  box-shadow: var(--panel-shadow), var(--panel-keyline);  /* the family's lift and hairline edge */
  text-align: center;              /* everything hangs on the dial's axis */
}
.infographic-heading {
  font-family: var(--font-label);  /* the family's label face */
  font-size: calc(22px * var(--scale) * var(--type-scale));  /* broadcast-safe small caps */
  font-weight: 700;                /* crisp at label size over a moving picture */
  line-height: 1.3;                /* tracked caps need air */
  letter-spacing: var(--label-tracking);  /* the family's label tracking */
  text-transform: uppercase;       /* label voice, whatever the operator types */
  color: var(--label-color);       /* the family's quiet label */
  overflow-wrap: break-word;       /* break very long unbroken words */
}

/* The half dial, with the figure standing on its base line. */
.infographic-dial {
  position: relative;              /* the figure is placed against the dial */
  width: calc(360px * var(--scale));  /* the dial's diameter */
  margin: calc(18px * var(--scale)) auto 0;  /* centred under the heading */
}
.infographic-dial-svg {
  display: block;                  /* no baseline gap under the drawing */
  width: 100%;                     /* the block sets the real size */
}
.infographic-ring-track {
  fill: none;                      /* a line, not a wedge */
  stroke: rgba(255, 255, 255, 0.16);  /* the empty part of the dial */
  stroke-width: 6;                 /* viewBox units - a drawn line, not a band */
}
.infographic-ring-fill {
  fill: none;                      /* a line, not a wedge */
  stroke: var(--accent);           /* the drawn part is the accent moment */
  stroke-width: 6;                 /* sits exactly on the track */
  will-change: stroke-dashoffset;  /* the property the entrance animates */
}
.infographic-figure {
  position: absolute;              /* inside the dial */
  left: 0;                         /* across the whole dial... */
  right: 0;                        /* ...so the pair centres on its axis */
  bottom: 0;                       /* standing on the base line */
  display: flex;                   /* figure and sign on one line */
  align-items: baseline;           /* the sign rests on the figure's baseline */
  justify-content: center;         /* centred on the dial's axis */
}
.infographic-value {
  font-size: calc(88px * var(--scale) * var(--type-scale));  /* the panel's one large number */
  font-weight: var(--display-weight);  /* the family's display weight */
  line-height: 1;                  /* no dead leading inside the dial */
  letter-spacing: var(--display-tracking);  /* the family's display tracking */
  font-variant-numeric: tabular-nums;  /* digits keep one width - no jitter while counting */
  font-family: var(--font-numeric);  /* a face whose digits are all one width */
  color: var(--text-color);        /* primary text */
}
.infographic-pct {
  margin-left: calc(6px * var(--scale));  /* beside the number, never inside it */
  font-size: calc(36px * var(--scale) * var(--type-scale));  /* well under the figure */
  font-weight: 600;                /* the figure's voice at its smaller size */
  line-height: 1;                  /* hugs the baseline */
  color: var(--text-dim);          /* subordinate */
}

/* The change and what it is measured against, on one centred line that wraps when it must. */
.infographic-compare {
  display: flex;                   /* change, then comparison */
  flex-wrap: wrap;                 /* a long comparison drops under the change */
  align-items: baseline;           /* one baseline */
  justify-content: center;         /* on the dial's axis */
  gap: calc(4px * var(--scale)) calc(14px * var(--scale));  /* a seam between the two */
  margin-top: calc(18px * var(--scale));  /* air under the dial */
}
.infographic-swing {
  font-size: calc(30px * var(--scale) * var(--type-scale));  /* the second figure on the panel */
  font-weight: 700;                /* a headline number of its own */
  line-height: 1.1;                /* tight */
  white-space: nowrap;             /* never wraps mid-figure */
  font-variant-numeric: tabular-nums;  /* digits keep one width - no jitter while counting */
  font-family: var(--font-numeric);  /* a face whose digits are all one width */
  color: var(--accent);            /* turnout up */
}
.infographic-swing.is-down { color: var(--text-color); }  /* turnout down: stated, not coloured in */
.infographic-swing:empty { display: none; }  /* no previous figure, no change, no gap */
.infographic-against {
  min-width: 0;                    /* a long comparison wraps inside the panel */
  font-family: var(--font-label);  /* the family's label face */
  font-size: calc(20px * var(--scale) * var(--type-scale));  /* broadcast-safe small caps */
  font-weight: 600;                /* crisp at label size over a moving picture */
  line-height: 1.3;                /* tracked caps need air */
  letter-spacing: var(--label-tracking);  /* the family's label tracking */
  text-transform: uppercase;       /* label voice, whatever the operator types */
  color: var(--text-dim);          /* subordinate to the change */
  overflow-wrap: break-word;       /* break very long unbroken words */
}`,

      fields: [
        { field: 'f0', ftype: 'number', title: o.lines[0]?.title || 'Turnout', value: turnoutText },
        { field: 'f1', ftype: 'textfield', title: o.lines[1]?.title || 'Heading', value: headingText },
        { field: 'f2', ftype: 'number', title: o.lines[2]?.title || 'Previous turnout', value: previousText },
        { field: 'f3', ftype: 'textfield', title: o.lines[3]?.title || 'Comparison', value: compareText },
      ],

      numberStyle: true,
      words: TURNOUT_WORDS,
      runtimeExtraJs: turnoutRuntimeJs(),
    };
  },
);
