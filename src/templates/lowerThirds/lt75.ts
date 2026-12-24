// lt75 "Monogram" - the surname's initial, set huge in a colour tile, beside the name in serif.
//
// The gap it answers (issue #776): nothing in the category used a letter as its picture. The
// initial is DERIVED from the name field, never a field of its own: an operator who types a new
// guest must not be able to put the wrong letter on air by forgetting a second box. It is the
// first letter of the last word, after a trailing title ("Leo Ek, PhD", "Sam Ray Jr.") is left out.
//
// The tile is the accent node, with the letter in the panel's colour wherever that reads, so
// tile and panel are one two-colour print.
//
// Motion: the letter rises inside its tile while the panel opens out from behind it.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { fontById, labelFontFaceCss } from '../../model/fonts';
import { maskLine, maskLines } from '../shared/standard';
import { editableSteps, linesLater, round, type AnimData } from './designMotion';
import { accentInkFor } from './accentInk';
import { growCapCss, growFitJs } from './growFit';
import { defineVariant } from './shared';

function openMotion(data: AnimData): AnimData {
  const edit = editableSteps(data);
  if (!edit) return data;
  const { steps, enter, out } = edit;
  linesLater(enter, 0.2);
  enter.layers['.lower-third-initial'] = {
    yPercent: [{ time: 0.05, value: 100 }, { time: 0.7, value: 0, ease: 'power3.out' }],
  };
  enter.layers['.lower-third-panel'] = {
    clipPath: [{ time: 0.15, value: 'inset(0 100% 0 0)' }, { time: 0.8, value: 'inset(0 0% 0 0)', ease: 'power3.inOut' }],
  };
  enter.duration = round(Math.max(enter.duration, 0.8));
  out.layers['.lower-third-panel'] = {
    clipPath: [{ time: 0, value: 'inset(0 0% 0 0)' }, { time: 0.26, value: 'inset(0 100% 0 0)', ease: 'power2.in' }],
  };
  return { ...data, steps };
}

const initialJs = `// The big letter: the first letter of the last name in f0. A trailing title is left out.
function paintInitial() {
  var name = document.querySelector('.lower-third-name');
  var tile = document.querySelector('.lower-third-initial');
  if (!name || !tile) return;
  var words = (name.textContent || '').split(',')[0].split(/\\s+/).filter(function (w) {
    return w.replace(/[\\s.\\-'"()\\u2018-\\u201f]/g, '') !== '';
  });
  while (words.length > 1 && /^(jr|sr|ii|iii|iv|phd|md|obe|mbe|cbe)$/i.test(words[words.length - 1].replace(/\\./g, ''))) words.pop();
  var word = (words[words.length - 1] || '').replace(/^[.\\-'"()\\u2018-\\u201f]+/, '');
  var pair = /^[\\ud800-\\udbff][\\udc00-\\udfff]/.test(word);  // a letter stored as two units
  var letter = word.slice(0, pair ? 2 : 1).toUpperCase();
  if (tile.textContent !== letter) tile.textContent = letter;
}
`;

export const lt75: TemplateVariant = defineVariant(
  {
    id: 'lt75',
    category: 'lower-third',
    name: 'Monogram',
    styleTag: 'editorial',
    description: 'The surname\'s initial set huge in a colour tile, beside the name in serif and the role.',
    maxLines: 3,
    suggestedLines: [
      { title: 'Name', sample: 'Clara Reyes' },
      { title: 'Role', sample: 'Actor' },
    ],
    // The tile already stands where a mark would.
    logo: 'none',
    // No line reveal: it would squeeze the letter sideways.
    animationPresets: ['fade', 'slide-up', 'blur-in', 'pop-spring'],
    defaultPalette: paletteById('ultramarine'),
    defaultFontId: 'playfair-display',
    defaultZone: 'bottom-left',
  },
  {
    name: 'Monogram',
    description:
      'A two-colour name plate led by the surname\'s initial, set huge in its own tile and always ' +
      'taken from the name itself. Drawn for talk shows, awards and long interviews.',
    uicolor: '2',
  },
  (o) => ({
    html: `    <!-- Monogram: the initial's tile, then the panel with the words. The letter follows the name. -->
    <div class="lower-third-box">
      <div class="lower-third-accent"><div class="lower-third-initial"></div></div>
      <div class="lower-third-panel">
${maskLines([
  maskLine('lower-third', o, 0, 'lower-third-name', '        '),
  maskLine('lower-third', o, 1, 'lower-third-title', '        '),
  maskLine('lower-third', o, 2, 'lower-third-extra', '        '),
])}
      </div>
    </div>`,
    css: `${labelFontFaceCss(fontById('manrope'))}

${growCapCss(o)}

/* Tile and panel in one row. */
.lower-third-box {
  display: flex;
  align-items: stretch;            /* the tile is as tall as the words */
  box-shadow: 0 calc(12px * var(--scale)) calc(30px * var(--scale)) rgba(0, 0, 0, 0.28);
}

/* The tile. */
.lower-third-accent {
  display: flex;                   /* centres the letter */
  align-items: center;
  justify-content: center;
  flex: none;                      /* a long name never narrows it */
  width: calc(188px * var(--scale));
  min-height: calc(176px * var(--scale));  /* a square around a one-line name */
  overflow: hidden;                /* a very wide letter is cropped by its tile */
  background: var(--accent);
}

/* The letter: it fills its tile, so it reads as a picture rather than as text. */
.lower-third-initial {
  font-size: calc(176px * var(--scale));  /* sized to the tile, not to the text setting */
  font-weight: 800;
  line-height: calc(176px * var(--scale));  /* centred by its own line */
  height: calc(194px * var(--scale));  /* sits the capital optically in the middle */
  white-space: nowrap;
  color: var(--accent-ink);        /* the panel's colour, on the accent */
}

/* The panel. */
.lower-third-panel {
  display: flex;                   /* centres the words against the tile */
  flex-direction: column;
  justify-content: center;
  min-width: 0;                    /* a long name wraps inside the panel */
  padding: calc(19px * var(--scale)) calc(58px * var(--scale)) calc(20px * var(--scale)) calc(44px * var(--scale));
  background: var(--panel-bg);
}

.lower-third-name {
  font-size: calc(70px * var(--scale) * var(--type-scale));
  font-weight: 700;
  line-height: 1.34;               /* the whole glyph box inside its mask */
  letter-spacing: -0.01em;
  color: var(--text-color);
}

.lower-third-title,
.lower-third-extra {
  font-family: "Manrope", Arial, sans-serif;  /* a plain partner under the serif */
  font-size: calc(32px * var(--scale) * var(--type-scale));
  font-weight: 600;
  line-height: 1.37;
  color: var(--text-dim);
}
.lower-third-title:empty,
.lower-third-extra:empty {
  display: none;                   /* a cleared line leaves no gap */
}`,
    hasAccent: true,
    tokens: { accentInk: accentInkFor(o.palette, 'panel') },
    runtimeExtraJs: initialJs + '\n' + growFitJs([
      { selector: '.lower-third-name', rows: 2 },
      { selector: '.lower-third-title', rows: 2 },
      { selector: '.lower-third-extra', rows: 2 },
    ].slice(0, Math.max(1, o.lines.length)), { before: 'paintInitial' }),
  }),
  () => openMotion,
);
