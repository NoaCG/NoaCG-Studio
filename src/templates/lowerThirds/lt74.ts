// lt74 "Sunrise" - a banded half sun standing on the panel's top edge.
//
// The gap it answers (issue #776): the catalog had no lower third with a drawn figure breaking its
// top edge, and none with a warm morning register. The sun is the accent node: three bands mixed
// from the one accent colour, so any palette gives a sun in its own hue.
//
// Motion: the panel arrives, then the sun rises from behind it. The sky it rises in is a clipping
// box that ends exactly at the panel's edge, which is what makes it a horizon.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { maskLine, maskLines } from '../shared/standard';
import { editableSteps, round, type AnimData } from './designMotion';
import { growCapCss, growFitJs } from './growFit';
import { defineVariant } from './shared';

function sunriseMotion(data: AnimData): AnimData {
  const edit = editableSteps(data);
  if (!edit) return data;
  const { steps, enter, out } = edit;
  enter.layers['.lower-third-accent'] = {
    yPercent: [{ time: 0.3, value: 102 }, { time: 1.15, value: 0, ease: 'power3.out' }],
  };
  enter.duration = round(Math.max(enter.duration, 1.15));
  out.layers['.lower-third-accent'] = {
    yPercent: [{ time: 0, value: 0 }, { time: 0.24, value: 102, ease: 'power2.in' }],
  };
  return { ...data, steps };
}

export const lt74: TemplateVariant = defineVariant(
  {
    id: 'lt74',
    category: 'lower-third',
    name: 'Sunrise',
    styleTag: 'minimal',
    description: 'A banded half sun that rises from the top edge of a soft panel with the name and role.',
    maxLines: 3,
    suggestedLines: [
      { title: 'Name', sample: 'Mia Koski' },
      { title: 'Role', sample: 'Baker, Turku' },
    ],
    logo: 'none',
    // No line reveal: it would squeeze the sun sideways.
    animationPresets: ['slide-up', 'fade', 'blur-in', 'slide-right', 'mask-wipe'],
    defaultPalette: paletteById('daybreak'),
    defaultFontId: 'outfit',
    defaultZone: 'bottom-left',
  },
  {
    name: 'Sunrise',
    description:
      'A soft panel with the name and role, and a banded half sun that rises from behind its top ' +
      'edge. Drawn for morning shows, lifestyle and wellness programmes.',
    uicolor: '6',
  },
  (o) => ({
    html: `    <!-- Sunrise: the sun in its sky, standing on the panel with the words. -->
    <div class="lower-third-box">
      <div class="lower-third-sky">
        <div class="lower-third-accent"></div>
      </div>
      <div class="lower-third-panel">
${maskLines([
  maskLine('lower-third', o, 0, 'lower-third-name', '        '),
  maskLine('lower-third', o, 1, 'lower-third-title', '        '),
  maskLine('lower-third', o, 2, 'lower-third-extra', '        '),
])}
      </div>
    </div>`,
    css: `${growCapCss(o)}

/* The sky: clips the sun at the panel's edge, so the sun rises from behind a horizon. */
.lower-third-sky {
  width: calc(232px * var(--scale));   /* the sun's width */
  height: calc(116px * var(--scale));  /* half of it: a half sun */
  margin: 0 calc(40px * var(--scale));  /* in from the panel's corner */
  overflow: hidden;                /* the horizon */
  ${o.zone.endsWith('-right') ? 'margin-left: auto;               /* stands at the anchored side */' : o.zone.endsWith('-center') ? 'margin-left: auto;               /* stands over the middle */\n  margin-right: auto;' : 'margin-right: auto;              /* stands at the anchored side */'}
}

/* The sun: bands mixed from the one accent colour. */
.lower-third-accent {
  height: 100%;
  border-radius: calc(116px * var(--scale)) calc(116px * var(--scale)) 0 0;  /* a half circle */
  background: var(--accent);       /* a plain sun where the browser cannot mix colours */
  background: radial-gradient(circle at 50% 100%,
              color-mix(in srgb, var(--accent) 24%, #fff6dc) 0 34%,
              color-mix(in srgb, var(--accent) 60%, #ffd9a0) 34.6% 58%,
              var(--accent) 58.6% 80%,
              color-mix(in srgb, var(--accent) 72%, var(--panel-bg)) 80.6%);
  will-change: transform;          /* the sunrise */
}

/* The panel: square where the sun stands, rounded at the far end. */
.lower-third-panel {
  padding: calc(24px * var(--scale)) calc(60px * var(--scale)) calc(26px * var(--scale)) calc(44px * var(--scale));
  border-radius: 0 calc(40px * var(--scale)) calc(40px * var(--scale)) 0;
  background: var(--panel-bg);
  box-shadow: 0 calc(12px * var(--scale)) calc(30px * var(--scale)) rgba(0, 0, 0, 0.26);
}

.lower-third-name {
  font-size: calc(68px * var(--scale) * var(--type-scale));
  font-weight: 600;                /* round type stays soft at this weight */
  line-height: 1.24;               /* the whole glyph box inside its mask */
  letter-spacing: -0.01em;
  color: var(--text-color);
}

.lower-third-title,
.lower-third-extra {
  font-size: calc(33px * var(--scale) * var(--type-scale));
  font-weight: 500;
  line-height: 1.3;
  color: var(--text-dim);
}
.lower-third-title:empty,
.lower-third-extra:empty {
  display: none;                   /* a cleared line leaves no gap */
}`,
    hasAccent: true,
    runtimeExtraJs: growFitJs([
      { selector: '.lower-third-name', rows: 2 },
      { selector: '.lower-third-title', rows: 2 },
      { selector: '.lower-third-extra', rows: 2 },
    ].slice(0, Math.max(1, o.lines.length))),
  }),
  () => sunriseMotion,
);
