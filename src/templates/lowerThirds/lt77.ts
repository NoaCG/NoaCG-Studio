// lt77 "Stairs" - each word of the name on its own block, stepping down to the role.
//
// The gap it answers (issue #776): every strap sets a name as a line. This one sets it as a
// staircase: one block per word, each a step further in, with the role on the last step.
//
// The steps are built from the name at run time (splitSteps), because only the name knows how many
// words it has. #f0 stays the one element the value is written into: the runtime wraps its words in
// place and keeps the spaces, so its text still reads as the typed name. At most three steps; a
// longer name joins its shortest neighbours. A long one brings the size down, and breaks
// only when it does not fit at the smallest size either.
//
// Motion: the stairs uncover from the top step down, then the role slides out from the last one.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { maskLine } from '../shared/standard';
import { editableSteps, round, type AnimData } from './designMotion';
import { accentInkFor } from './accentInk';
import { growCap, growCapCss, growFitJs } from './growFit';
import { defineVariant } from './shared';

/** How far each step moves in, at 1080p. */
const STEP = 60;

function stepDownMotion(data: AnimData): AnimData {
  const edit = editableSteps(data);
  if (!edit) return data;
  const { steps, enter, out } = edit;
  enter.layers['.lower-third-stairs'] = {
    clipPath: [{ time: 0, value: 'inset(0 0 100% 0)' }, { time: 0.6, value: 'inset(0 0 0% 0)', ease: 'power2.inOut' }],
  };
  enter.layers['.lower-third-accent'] = {
    clipPath: [{ time: 0.45, value: 'inset(0 100% 0 0)' }, { time: 0.95, value: 'inset(0 0% 0 0)', ease: 'power3.out' }],
  };
  enter.duration = round(Math.max(enter.duration, 0.95));
  out.layers['.lower-third-stairs'] = {
    clipPath: [{ time: 0, value: 'inset(0 0 0% 0)' }, { time: 0.26, value: 'inset(100% 0 0% 0)', ease: 'power2.in' }],
  };
  return { ...data, steps };
}

const stepsJs = `// The stairs: wrap the words of f0 in one block per step, in place. The text stays the typed name.
var MAX_STEPS = 3;
function splitSteps() {
  var name = document.querySelector('.lower-third-name');
  var box = document.querySelector('.lower-third-box');
  if (!name || !box) return;
  var words = (name.textContent || '').split(/\\s+/).filter(Boolean);
  while (words.length > MAX_STEPS) {            // join the shortest pair of neighbours
    var at = 0;
    for (var i = 1; i < words.length - 1; i++) {
      if ((words[i] + words[i + 1]).length < (words[at] + words[at + 1]).length) at = i;
    }
    words.splice(at, 2, words[at] + ' ' + words[at + 1]);
  }
  box.setAttribute('data-steps', words.length);  // the role stands on the next step
  while (name.firstChild) name.removeChild(name.firstChild);
  words.forEach(function (word, i) {
    if (i) name.appendChild(document.createTextNode(' '));
    var step = document.createElement('span');
    step.className = 'lower-third-step';
    step.textContent = word;
    name.appendChild(step);
  });
}
// A step that needs a second row brings the whole name down.
function stepsTooWide(name) {
  var steps = name.querySelectorAll('.lower-third-step');
  for (var i = 0; i < steps.length; i++) {
    var style = window.getComputedStyle(steps[i]);
    var text = steps[i].offsetHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (text > parseFloat(style.lineHeight) * 1.5) return true;
  }
  return false;
}
`;

export const lt77: TemplateVariant = defineVariant(
  {
    id: 'lt77',
    category: 'lower-third',
    name: 'Stairs',
    styleTag: 'sticker',
    description: 'Each word of the name on its own block, stepping down and in to the role.',
    maxLines: 2,
    suggestedLines: [
      { title: 'Name', sample: 'Mia Koski' },
      { title: 'Role', sample: 'DJ' },
    ],
    logo: 'none',
    // Only presets that move the whole staircase: the uncovering is the design's own.
    animationPresets: ['fade', 'slide-up', 'slide-right', 'snap-stinger', 'pop-spring'],
    defaultPalette: paletteById('lagoon'),
    defaultFontId: 'archivo',
    defaultZone: 'bottom-left',
  },
  {
    name: 'Stairs',
    description:
      'The name set as a staircase: one solid block per word, each a step further in, ending on the ' +
      'role. Drawn for music, youth programmes and entertainment.',
    uicolor: '4',
  },
  (o) => ({
    html: `    <!-- Stairs: one block per word of the name (built by splitSteps), then the role's step. -->
    <div class="lower-third-box">
      <div class="lower-third-stairs">
${maskLine('lower-third', o, 0, 'lower-third-name', '        ')}
      </div>
      <div class="lower-third-accent">
${maskLine('lower-third', o, 1, 'lower-third-title', '        ')}
      </div>
    </div>`,
    css: `${growCapCss(o)}

.lower-third-box {
  text-align: left;                /* the stairs run down to the right from any anchor */
}

/* The name holds the steps; each step is a block of its own. */
.lower-third-name {
  display: block;
  font-size: calc(74px * var(--scale) * var(--type-scale));
  font-weight: var(--display-weight);
  line-height: 1.2;
  letter-spacing: -0.03em;         /* heavy type closes up */
  color: var(--text-color);
}
.lower-third-step {
  display: block;
  width: fit-content;              /* the block hugs its word */
  padding: calc(8px * var(--scale)) calc(30px * var(--scale)) calc(10px * var(--scale)) calc(28px * var(--scale));
  box-sizing: border-box;
  max-width: calc(${growCap(o)}px - ${STEP * 2}px * var(--scale));  /* room on the lowest step too; past the smallest size a word wraps */
  overflow-wrap: anywhere;
  background: var(--panel-bg);
}
.lower-third-step:nth-child(2) { margin-left: calc(${STEP}px * var(--scale)); }
.lower-third-step:nth-child(3) { margin-left: calc(${STEP * 2}px * var(--scale)); }

/* The role's step: one further in than the last word. */
.lower-third-accent {
  width: fit-content;
  max-width: calc(${growCap(o)}px - ${STEP * 3}px * var(--scale));  /* stays in the safe area on the lowest step */
  margin-left: calc(${STEP}px * var(--scale));
  background: var(--accent);
}
.lower-third-box[data-steps='2'] .lower-third-accent { margin-left: calc(${STEP * 2}px * var(--scale)); }
.lower-third-box[data-steps='3'] .lower-third-accent { margin-left: calc(${STEP * 3}px * var(--scale)); }

/* The padding is the line's own margin, so a cleared role leaves no block behind. */
.lower-third-title {
  margin: calc(10px * var(--scale)) calc(28px * var(--scale)) calc(12px * var(--scale));
  font-size: calc(32px * var(--scale) * var(--type-scale));
  font-weight: 700;
  line-height: 1.24;
  vertical-align: top;             /* no stray line gap under the block */
  color: var(--accent-ink);        /* ink on the accent */
}
.lower-third-title:empty {
  display: none;
}`,
    hasAccent: true,
    tokens: { accentInk: accentInkFor(o.palette, 'text') },
    runtimeExtraJs: stepsJs + '\n' + growFitJs([
      { selector: '.lower-third-name', rows: 3 },
    ], { before: 'splitSteps', tooBig: 'stepsTooWide' }),
  }),
  () => stepDownMotion,
);
