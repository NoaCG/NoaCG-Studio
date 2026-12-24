// lt78 "Talk Bubble" - a rounded speech bubble whose tail points up at the person speaking.
//
// The gap it answers (issue #776): podcasts, interviews and chat shows are about who is talking, and
// no lower third said so with its shape. The name is what the bubble holds; the tail does the rest.
//
// THE TAIL POINTS INTO THE PICTURE. A bubble anchored on the left has its tail at its right end,
// leaning right; one anchored on the right is mirrored. So the tail reaches for the speaker from
// either side without a setting for it.
//
// There is no accent part: the bubble is one shape in one colour, so the design declares none.
//
// Motion: the bubble grows out of the tail's tip, the way a comic says a line.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { maskLine, maskLines } from '../shared/standard';
import { editableSteps, linesLater, round, type AnimData } from './designMotion';
import { growCapCss, growFitJs } from './growFit';
import { defineVariant } from './shared';

function speakMotion(data: AnimData): AnimData {
  const edit = editableSteps(data);
  if (!edit) return data;
  const { steps, enter, out } = edit;
  linesLater(enter, 0.12);
  enter.layers['.lower-third-bubble'] = {
    scale: [{ time: 0, value: 0.3 }, { time: 0.55, value: 1, ease: 'back.out(1.5)' }],
  };
  enter.duration = round(Math.max(enter.duration, 0.55));
  out.layers['.lower-third-bubble'] = {
    scale: [{ time: 0, value: 1 }, { time: 0.26, value: 0.6, ease: 'power2.in' }],
  };
  return { ...data, steps };
}

export const lt78: TemplateVariant = defineVariant(
  {
    id: 'lt78',
    category: 'lower-third',
    name: 'Talk Bubble',
    styleTag: 'minimal',
    description: 'A rounded speech bubble with the name and role, its tail pointing up at the speaker.',
    maxLines: 3,
    suggestedLines: [
      { title: 'Name', sample: 'Mia Koski' },
      { title: 'Role', sample: 'Host' },
    ],
    logo: 'none',
    // No wipes: they would cut the tail, which stands outside the box.
    animationPresets: ['fade', 'pop-spring', 'slide-up', 'blur-in'],
    defaultPalette: paletteById('wine-pink'),
    defaultFontId: 'sora',
    defaultZone: 'bottom-left',
  },
  {
    name: 'Talk Bubble',
    description:
      'A speech bubble as a lower third: the name and role in one soft shape, with a tail that ' +
      'points up into the picture at whoever is talking. Drawn for podcasts, interviews and chat shows.',
    uicolor: '5',
  },
  (o) => {
    const mirrored = o.zone.endsWith('-right');
    return {
      html: `    <!-- Talk Bubble: the tail, then the bubble with the words. The tail is drawn in the panel's colour. -->
    <div class="lower-third-box">
      <div class="lower-third-bubble">
        <svg class="lower-third-tail" viewBox="0 0 86 66" aria-hidden="true"><path d="M0 66C28 60 58 36 72 2C78 -4 84 0 84 8C86 30 86 50 82 66Z" /></svg>
${maskLines([
  maskLine('lower-third', o, 0, 'lower-third-name', '        '),
  maskLine('lower-third', o, 1, 'lower-third-title', '        '),
  maskLine('lower-third', o, 2, 'lower-third-extra', '        '),
])}
      </div>
    </div>`,
      css: `${growCapCss(o)}

.lower-third-box {
  padding-top: calc(66px * var(--scale));  /* the tail's height, so the tail is inside the design's own box */
}

/* The bubble. It grows from the tip of its tail. */
.lower-third-bubble {
  position: relative;              /* the tail hangs off it */
  min-width: calc(300px * var(--scale));  /* room for the round ends and the tail around a short name */
  box-sizing: border-box;
  padding: calc(26px * var(--scale)) calc(60px * var(--scale)) calc(30px * var(--scale)) calc(56px * var(--scale));
  border-radius: calc(54px * var(--scale));  /* fully round around one line and a role */
  background: var(--panel-bg);
  filter: drop-shadow(0 calc(8px * var(--scale)) calc(16px * var(--scale)) rgba(0, 0, 0, 0.26));  /* follows the tail too */
  transform-origin: ${mirrored ? 'calc(90px * var(--scale))' : 'calc(100% - 90px * var(--scale))'} calc(-60px * var(--scale));  /* the tail's tip */
}

/* The tail, leaning into the picture. */
.lower-third-tail {
  position: absolute;
  ${mirrored ? 'left' : 'right'}: calc(76px * var(--scale));  /* clear of the round corner */
  bottom: calc(100% - 1px);        /* joined to the bubble without a seam */
  width: calc(86px * var(--scale));
  height: calc(66px * var(--scale));
  fill: var(--panel-bg);           /* one shape with the bubble */${mirrored ? '\n  transform: scaleX(-1);           /* leans left from the right side */' : ''}
}

.lower-third-name {
  font-size: calc(60px * var(--scale) * var(--type-scale));
  font-weight: 700;
  line-height: 1.28;               /* the whole glyph box inside its mask */
  letter-spacing: -0.025em;        /* a wide face closes up at size */
  color: var(--text-color);
}

.lower-third-title,
.lower-third-extra {
  font-size: calc(31px * var(--scale) * var(--type-scale));
  font-weight: 500;
  line-height: 1.34;
  color: var(--text-dim);
}
.lower-third-title:empty,
.lower-third-extra:empty {
  display: none;                   /* a cleared line leaves no gap */
}`,
      hasAccent: false,
      runtimeExtraJs: growFitJs([
        { selector: '.lower-third-name', rows: 2 },
        { selector: '.lower-third-title', rows: 2 },
        { selector: '.lower-third-extra', rows: 2 },
      ].slice(0, Math.max(1, o.lines.length))),
    };
  },
  () => speakMotion,
);
