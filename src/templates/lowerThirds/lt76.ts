// lt76 "Slope" - a full-width band whose top edge climbs from left to right.
//
// The gap it answers (issue #776): lt63 "Print Band" is the category's only full-width band, and it
// is level and quiet. This is the sporting one: the ground itself tilts, and the words tilt with it.
//
// Two departures from the category, both the shape's own (the same argument lt63 makes):
//  1. IT LEAVES THE SAFE AREA SIDEWAYS. The band runs edge to edge; the words keep the safe inset.
//  2. IT HAS NO LEFT, CENTRE OR RIGHT. The zone still sets the height. At the bottom of the frame
//     the band also runs down past the zone's inset to the picture's edge, so it is ground and not
//     a floating strip; the words stay above the inset.
//
// The rise is 70px over 1920, a little over two degrees: enough to read as speed, not so much
// that a long name climbs out of the band.
//
// Motion: the ground comes up from below, the stripe runs along its edge, then the words.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { fontById, labelFontFaceCss } from '../../model/fonts';
import { maskLine, maskLines } from '../shared/standard';
import { editableSteps, linesLater, round, type AnimData } from './designMotion';
import { growCap, growFitJs } from './growFit';
import { defineVariant } from './shared';

/** How far the top edge climbs across the frame, at 1920 wide. */
const RISE = 70;
/** The same climb as an angle, for the words. */
const TILT = -2.09;

function groundMotion(data: AnimData): AnimData {
  const edit = editableSteps(data);
  if (!edit) return data;
  const { steps, enter, out } = edit;
  linesLater(enter, 0.25);
  // The ground is the entrance: the box itself holds still and solid under it.
  delete enter.layers['.lower-third-box'];
  enter.layers['.lower-third-ground'] = {
    yPercent: [{ time: 0, value: 100 }, { time: 0.55, value: 0, ease: 'power3.out' }],
  };
  enter.layers['.lower-third-accent'] = {
    clipPath: [{ time: 0.3, value: 'inset(0 100% 0 0)' }, { time: 0.9, value: 'inset(0 0% 0 0)', ease: 'power2.inOut' }],
  };
  enter.duration = round(Math.max(enter.duration, 0.9));
  out.layers['.lower-third-ground'] = {
    yPercent: [{ time: 0, value: 0 }, { time: 0.26, value: 100, ease: 'power2.in' }],
  };
  // The words go first: they must not hang over the picture once the ground has left them.
  out.layers['.lower-third-words'] = {
    opacity: [{ time: 0, value: 1 }, { time: 0.1, value: 0, ease: 'none' }],
  };
  return { ...data, steps };
}

export const lt76: TemplateVariant = defineVariant(
  {
    id: 'lt76',
    category: 'lower-third',
    name: 'Slope',
    styleTag: 'sport',
    description: 'A full-width band with a climbing top edge and a colour stripe; the words climb with it.',
    maxLines: 2,
    suggestedLines: [
      { title: 'Name', sample: 'Leo Ek' },
      { title: 'Detail', sample: 'Leader, stage 4' },
    ],
    logo: 'none',
    animationPresets: ['slide-up', 'slide-right', 'fade'],
    defaultPalette: paletteById('pitlane'),
    defaultFontId: 'anton',
    defaultZone: 'bottom-left',
  },
  {
    name: 'Slope',
    description:
      'A band across the whole picture whose top edge climbs from left to right under a colour ' +
      'stripe, with the name and one detail tilted to match. Drawn for racing, winter sport and ' +
      'competitions.',
    uicolor: '3',
  },
  (o) => {
    const inset = Math.round(o.resolution.width * 0.0625);
    // One pixel past the picture's edge, so no half-covered row shows along it.
    const skirt = o.zone.startsWith('bottom') ? Math.ceil(o.resolution.height * 0.11) + 1 - o.nudge.y : 0;
    const edge = `0 calc(${RISE}px * var(--slope)), 100% 0`;
    const under = 'calc(16px * var(--scale) + 1px)';  // the stripe's thickness, and a hair under the paper
    return {
      html: `    <!-- Slope: the ground with its stripe, and the words climbing with it. -->
    <div class="lower-third-box">
      <div class="lower-third-ground">
        <div class="lower-third-accent"></div>
        <div class="lower-third-paper"></div>
      </div>
      <div class="lower-third-words">
${maskLines([
  maskLine('lower-third', o, 0, 'lower-third-name', '        '),
  maskLine('lower-third', o, 1, 'lower-third-title', '        '),
])}
      </div>
    </div>`,
      css: `${labelFontFaceCss(fontById('archivo'))}

/* Edge to edge: the band is the ground, so it overrides the zone's left and right. */
.lower-third {
  --slope: ${+(o.resolution.width / 1920).toFixed(3)};                    /* the rise follows the frame's width, not the graphic's size */
  left: 0;
  right: 0;
  transform: ${o.zone.startsWith('mid') ? 'translateY(-50%)' : 'none'};      /* a centre zone must not slide a full-width band */
}
.lower-third-box {
  position: relative;              /* the ground fills it */
  box-sizing: border-box;
  width: 100%;
  max-width: none;                 /* the strap cap is about a strap */
  padding: calc(${RISE}px * var(--slope) + 36px * var(--scale)) calc(${inset}px + 2px) calc(${skirt}px + 14px * var(--scale));
  margin-bottom: ${-skirt}px;          /* at the bottom, down to the picture's edge */
  overflow: hidden;                /* the ground comes up from below the band */
  text-align: left;                /* the climb starts at the left */
}

.lower-third-ground,
.lower-third-accent,
.lower-third-paper {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
}
/* The stripe: the same slope in the accent, showing above the paper. It is drawn inside the accent
   so the entrance can wipe the accent without touching the slope's own cut. */
.lower-third-accent::before {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: var(--accent);
  clip-path: polygon(${edge}, 100% ${under}, 0 calc(${RISE}px * var(--slope) + ${under}));  /* only the stripe, so a see-through paper stays the paper's colour */
}
.lower-third-paper {
  top: calc(16px * var(--scale));  /* the stripe's thickness */
  background: var(--panel-bg);
  clip-path: polygon(${edge}, 100% 100%, 0 100%);
}

/* The words, turned to the slope around their own start. */
.lower-third-words {
  position: relative;              /* over the ground */
  width: ${growCap(o) - Math.round(20 * (o.resolution.width / 1920))}px;                 /* the safe width, less what the turn adds */
  transform: rotate(${TILT}deg);
  transform-origin: 0 0;          /* the turn moves the lower rows in, never out of the safe area */
}

.lower-third-words .lower-third-mask {
  width: fit-content;              /* as wide as its words: a turned box takes the room of its whole width */
  max-width: 100%;                 /* a long name still wraps at the safe area */
}
.lower-third-words .lower-third-mask:first-child {
  padding: calc(13px * var(--scale)) 0;  /* the tall face's letters reach past their line; the reveal must not cut them */
  margin: calc(-13px * var(--scale)) 0 calc(-3px * var(--scale));  /* and the band stays as low as the line itself */
}
.lower-third-name {
  font-size: calc(80px * var(--scale) * var(--type-scale));
  font-weight: 400;                /* this typeface has one weight, and it is heavy */
  line-height: 1.2;                /* wrapped rows sit close; the mask holds the rest */
  text-transform: uppercase;
  color: var(--text-color);
}

.lower-third-title {
  font-family: "Archivo", Arial, sans-serif;  /* a plain partner for the detail */
  font-size: calc(33px * var(--scale) * var(--type-scale));
  font-weight: 600;
  line-height: 1.26;
  color: var(--accent);
}
.lower-third-title:empty {
  display: none;                   /* a cleared line leaves no gap */
}`,
      hasAccent: true,
      runtimeExtraJs: growFitJs([
        { selector: '.lower-third-name', rows: 1 },
        { selector: '.lower-third-title', rows: 1 },
      ].slice(0, Math.max(1, o.lines.length))),
    };
  },
  () => groundMotion,
);
