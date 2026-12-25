// lt73 "Ticket" - an admission ticket: the name printed on the body, the role on a tear-off stub.
//
// The gap it answers (issue #776): a lower third for a show people hold a ticket to. The shape is
// the idea - two notched ends and a perforation - and it is also the hierarchy: the body is the
// name, the stub is the role, side by side rather than stacked.
//
// The stub is the design's ACCENT node, filled with the accent and printed in the panel's colour
// wherever that reads, so the ticket is one two-colour print. The body and the stub are cut
// with a mask rather than drawn, so the picture shows through the notches.
//
// Motion: the ticket slides in whole and the stub settles against it a moment later; on the way out
// the stub tears off first.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { maskLine } from '../shared/standard';
import { maskImageCss } from '../shared/base';
import { editableSteps, linesLater, round, type AnimData } from './designMotion';
import { accentInkFor } from './accentInk';
import { growCapCss, growFitJs } from './growFit';
import { defineVariant } from './shared';

function tearMotion(data: AnimData): AnimData {
  const edit = editableSteps(data);
  if (!edit) return data;
  const { steps, enter, out } = edit;
  linesLater(enter, 0.1);
  enter.layers['.lower-third-accent'] = {
    x: [{ time: 0.12, value: -46 }, { time: 0.62, value: 0, ease: 'power3.out' }],
    rotation: [{ time: 0.12, value: -5 }, { time: 0.7, value: 0, ease: 'back.out(2)' }],
    opacity: [{ time: 0.12, value: 0 }, { time: 0.24, value: 1, ease: 'none' }],
  };
  enter.duration = round(Math.max(enter.duration, 0.7));
  out.layers['.lower-third-accent'] = {
    x: [{ time: 0, value: 0 }, { time: 0.26, value: 34, ease: 'power2.in' }],
    rotation: [{ time: 0, value: 0 }, { time: 0.26, value: 7, ease: 'power2.in' }],
  };
  return { ...data, steps };
}

export const lt73: TemplateVariant = defineVariant(
  {
    id: 'lt73',
    category: 'lower-third',
    name: 'Ticket',
    styleTag: 'minimal',
    description: 'An admission ticket with notched ends: the name on the body, the role on the tear-off stub.',
    maxLines: 2,
    suggestedLines: [
      { title: 'Name', sample: 'Leo Ek' },
      { title: 'Role', sample: 'Singer' },
    ],
    logo: 'none',
    // No line reveal: it squeezes the accent sideways, and here the accent carries the role.
    animationPresets: ['slide-right', 'slide-up', 'pop-spring', 'snap-stinger', 'mask-wipe', 'fade'],
    defaultPalette: paletteById('tomato'),
    defaultFontId: 'big-shoulders',
    defaultZone: 'bottom-left',
  },
  {
    name: 'Ticket',
    description:
      'A lower third cut like an admission ticket: the name in heavy condensed capitals on the body, ' +
      'and the role on a stub behind a perforation. The stub tears off on the way out. Drawn for ' +
      'concerts, live events and ticketed streams.',
    uicolor: '6',
  },
  (o) => ({
    html: `    <!-- Ticket: the body with the name, then the stub with the role, cut as one ticket. -->
    <div class="lower-third-box">
      <div class="lower-third-ticket">
        <div class="lower-third-body">
${maskLine('lower-third', o, 0, 'lower-third-name', '          ')}
        </div>
        <div class="lower-third-accent">
${maskLine('lower-third', o, 1, 'lower-third-title', '          ')}
        </div>
      </div>
    </div>`,
    css: `${growCapCss(o)}

/* The ticket: body and stub in one row, always the same height. */
.lower-third-ticket {
  display: flex;                   /* body, then stub */
  align-items: stretch;            /* the stub is as tall as the body */
  filter: drop-shadow(0 calc(8px * var(--scale)) calc(14px * var(--scale)) rgba(0, 0, 0, 0.35));  /* follows the notches, which a box-shadow would not */
}

/* The body, with a half-round notch cut from its outer end. */
.lower-third-body {
  display: flex;                   /* centres the name in a tall ticket */
  align-items: center;
  min-width: 0;                    /* a long name wraps inside the body */
  padding: calc(16px * var(--scale)) calc(50px * var(--scale)) calc(16px * var(--scale)) calc(56px * var(--scale));
  border-radius: calc(14px * var(--scale)) 0 0 calc(14px * var(--scale));  /* outer corners only */
  background: var(--panel-bg);     /* the ticket's colour */
  ${maskImageCss('radial-gradient(circle calc(20px * var(--scale)) at 0 50%, transparent 97%, #000)', 'the notch')}
}

/* The stub: the accent, torn off along a dotted perforation. */
.lower-third-accent {
  display: flex;                   /* centres the role */
  align-items: center;
  flex: none;                      /* the body gives way to a long name, not the stub */
  border-left: calc(6px * var(--scale)) dotted var(--panel-bg);  /* the perforation */
  border-radius: 0 calc(14px * var(--scale)) calc(14px * var(--scale)) 0;  /* outer corners only */
  background: var(--accent);       /* the second print colour */
  transform-origin: 0 100%;        /* it tears from the bottom of the perforation */
  ${maskImageCss('radial-gradient(circle calc(20px * var(--scale)) at 100% 50%, transparent 97%, #000)', 'the matching notch')}
}

/* The name: heavy condensed capitals, like a printed bill. */
.lower-third-name {
  font-size: calc(88px * var(--scale) * var(--type-scale));  /* condensed type carries the size */
  font-weight: 800;                /* print weight */
  line-height: 1.21;               /* room for accents on capitals */
  text-transform: uppercase;       /* printed in capitals whatever is typed */
  color: var(--text-color);
}

/* The role, small on the stub, wrapping in a narrow column. The padding is the line's own, so a
   cleared role leaves a thin blank stub. */
.lower-third-title {
  max-width: calc(380px * var(--scale));  /* the stub's column */
  margin: calc(16px * var(--scale)) calc(44px * var(--scale)) calc(16px * var(--scale)) calc(34px * var(--scale));  /* clear of the perforation and the notch */
  font-size: calc(32px * var(--scale) * var(--type-scale));
  font-weight: 700;                /* small type on a colour needs weight */
  line-height: 1.21;
  text-align: left;                /* reads like print from any anchor */
  color: var(--accent-ink);        /* the ticket's own colour, printed on the stub */
}
.lower-third-title:empty {
  display: none;
}`,
    hasAccent: true,
    tokens: { accentInk: accentInkFor(o.palette, 'panel') },
    runtimeExtraJs: growFitJs([
      { selector: '.lower-third-title', rows: 3 },
      { selector: '.lower-third-name', rows: 2 },
    ]),
  }),
  () => tearMotion,
);
