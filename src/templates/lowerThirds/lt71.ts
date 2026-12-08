// lt71 "Leader Callout" - a small label with a leader line rising from it to a ring marker, so the
// strap POINTS at the person it names.
//
// The gap it answers (issue #776, "new shapes within a kind"): every other lower third names the
// person who is talking in a one-shot or a two-shot, where nobody needs telling which face the
// name belongs to. A panel, a group, a crowd or a wide shot of a stage does need telling, and the
// catalog had no way to say "this one". A leader is the annotation answer to that, borrowed from
// diagrams and maps rather than from any broadcaster: the ring sits under the face, the line
// drops to the label, and the operator moves the whole thing with the zone and nudge controls.
//
// THREE decisions carry it:
//
//  1. THE HIERARCHY IS WHO, THEN WHAT. The ring is the first thing on screen and the name the
//     second; the role and the organisation follow inside a compact label. The label is small on
//     purpose: in a wide shot the picture is the subject and the label only has to say which one.
//  2. THE LEADER AND THE RING ARE OUTSIDE THE BOX, as their own layers above it in a column. The
//     shared presets clip and move the box, and a clip on the box would cut the leader off the
//     moment the entrance ends. Outside it, the box keeps every preset and the leader keeps its
//     own motion.
//  3. THE MOTION IS DRAWN TOP DOWN, and that is the design's own data, added by the refine below
//     on top of whichever preset is chosen: the ring lands, the leader draws down from it, and
//     only then does the preset open the label. The exit runs it backwards: the label leaves,
//     the leader retracts up into the ring, the ring closes. No other lower third enters as a
//     sequence of separate parts in a vertical order.
//
// Glass, in Green: the frosted label with a mint leader. Its CSS rests every part VISIBLE, so a
// preset swap in the Motion panel (which rewrites the steps without the refine) leaves a correct
// static leader rather than a missing one.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { maskLine, maskLines } from '../shared/standard';
import { delayed, editableSteps, round, type AnimData } from './designMotion';
import { defineVariant } from './shared';

/** How long the ring and the leader take before the preset's label motion starts. */
const LEAD = 0.55;

/** The leader's own choreography, added to the preset's Enter and Out. The accent is the leader
 *  line here; any accent track a preset wrote is replaced, because no preset draws a VERTICAL
 *  line and a sideways scale would read as a flicker. */
function leaderMotion(data: AnimData): AnimData {
  const edit = editableSteps(data);
  if (!edit) return data;
  const { steps, enter, out } = edit;

  enter.layers = delayed(enter, LEAD);
  delete enter.layers['.lower-third-accent'];
  enter.layers['.lower-third-pin'] = {
    scale: [{ time: 0, value: 0 }, { time: 0.32, value: 1, ease: 'back.out(2.6)' }],
    opacity: [{ time: 0, value: 0 }, { time: 0.1, value: 1 }],
  };
  enter.layers['.lower-third-accent'] = {
    scaleY: [{ time: 0.16, value: 0 }, { time: LEAD + 0.05, value: 1, ease: 'power2.inOut' }],
  };
  enter.duration = round(enter.duration + LEAD);

  const d = out.duration;
  delete out.layers['.lower-third-accent'];
  out.layers['.lower-third-accent'] = {
    scaleY: [{ time: d, value: 1 }, { time: round(d + 0.28), value: 0, ease: 'power2.in' }],
  };
  out.layers['.lower-third-pin'] = {
    scale: [{ time: round(d + 0.18), value: 1 }, { time: round(d + 0.4), value: 0, ease: 'back.in(2)' }],
  };
  out.duration = round(d + 0.4);
  return { ...data, steps };
}

export const lt71: TemplateVariant = defineVariant(
  {
    id: 'lt71',
    category: 'lower-third',
    name: 'Leader Callout',
    styleTag: 'glass',
    description: 'A small frosted label with a leader line rising to a ring, to point out one person in a group.',
    maxLines: 3,
    suggestedLines: [
      { title: 'Name', sample: 'Ines Carvalho' },
      { title: 'Role', sample: 'Team Captain' },
      { title: 'Organisation', sample: 'Porto Rowing Club' },
    ],
    // No mark slot. The label is drawn as small as a name allows; a mark beside it would make it
    // a strap again and take the eye off the ring.
    logo: 'none',
    // Line reveal is left out: it is the one preset that animates the accent, and it would draw
    // the leader sideways. Every preset here moves the label only, and the refine draws the rest.
    animationPresets: ['mask-wipe', 'fade', 'slide-up', 'blur-in', 'pop-spring', 'slide-right'],
    defaultPalette: paletteById('mint'),
    defaultFontId: 'dm-sans',
    defaultZone: 'bottom-left',
  },
  {
    name: 'Leader Callout',
    description:
      'An annotation lower third: a ring marker sits over the person, a thin leader line drops ' +
      'from it, and a compact frosted label at its foot carries the name, the role and the ' +
      'organisation. Drawn for panels, group shots and wide shots, where the picture shows ' +
      'several people and the graphic has to say which one is speaking.',
    uicolor: '5',
  },
  (o) => ({
    html: `    <!-- Leader Callout: the ring over the person, the leader dropping from it, then the label it points from. -->
    <div class="lower-third-pin"></div>
    <div class="lower-third-accent"></div>
    <div class="lower-third-box">
${maskLines([
  maskLine('lower-third', o, 0, 'lower-third-name', '      '),
  maskLine('lower-third', o, 1, 'lower-third-role', '      '),
  maskLine('lower-third', o, 2, 'lower-third-org', '      '),
])}
    </div>`,
    css: `/* The graphic is a COLUMN: ring, leader, label, top to bottom, all hung from one vertical
   line that sits a fixed distance in from the label's leading edge. */
.lower-third {
  --leader-x: calc(34px * var(--scale));  /* where the leader meets the label, from its left edge */
  display: flex;                   /* stack the three parts */
  flex-direction: column;          /* ring above leader above label */
  align-items: flex-start;         /* every part hangs from the leading edge */
}

/* The ring marker: an open circle in the accent with a solid centre, the point the label refers
   to. Its CSS pose is the at-rest pose, so a preset swap that drops the refine still shows it. */
.lower-third-pin {
  width: calc(26px * var(--scale));  /* the ring's diameter */
  height: calc(26px * var(--scale));  /* a circle */
  margin-left: calc(var(--leader-x) - 13px * var(--scale));  /* centred on the leader */
  box-sizing: border-box;          /* the border is inside the 26px */
  border: calc(3px * var(--scale)) solid var(--accent);  /* the ring */
  border-radius: 50%;              /* round */
  background: radial-gradient(circle, var(--accent) 0 28%, transparent 32%);  /* the centre dot */
  filter: drop-shadow(0 0 calc(6px * var(--scale)) rgba(0, 0, 0, 0.55));  /* holds on a bright picture */
  transform-origin: center;        /* the entrance pops it from its own centre */
  will-change: transform;          /* hints the exact property the entrance animates */
}

/* The leader: a thin accent line from the ring down to the label. It is the design's accent node,
   so the house rule holds (an accent is emitted unconditionally); its entrance scales it on Y from
   the top, which is why the origin is the ring end. */
.lower-third-accent {
  width: calc(3px * var(--scale));  /* a drawn line, not a bar */
  height: calc(132px * var(--scale));  /* how far above the label the ring stands */
  margin-left: calc(var(--leader-x) - 1.5px * var(--scale));  /* centred under the ring */
  background: var(--accent);       /* the accent's main dose */
  box-shadow: 0 0 calc(6px * var(--scale)) rgba(0, 0, 0, 0.45);  /* holds on a bright picture */
  transform-origin: center top;    /* drawn down from the ring, retracted back up into it */
  will-change: transform;          /* hints the exact property the entrance animates */
}

/* The label: the family's frosted panel, kept compact. The leader lands on its top edge, so the
   top-left corner stays square where the line meets it and the other three keep the glass round. */
.lower-third-box {
  padding: calc(18px * var(--scale)) calc(28px * var(--scale)) calc(20px * var(--scale)) calc(26px * var(--scale));
  background: var(--panel-bg);     /* the glass tint - a palette repaints this */
  backdrop-filter: var(--panel-blur);  /* the family's backdrop treatment */
  -webkit-backdrop-filter: var(--panel-blur);  /* Safari spelling of the same effect */
  border-radius: 0 var(--panel-radius) var(--panel-radius) var(--panel-radius);  /* square where the leader lands */
  border-top: calc(3px * var(--scale)) solid var(--accent);  /* the leader turns along the label's top */
  box-shadow: var(--panel-shadow), var(--panel-keyline);  /* lift, then the glass edge */
}

/* The name: the second thing read, after the ring. */
.lower-third-name {
  font-size: calc(40px * var(--scale) * var(--type-scale));  /* a label, not a headline */
  font-weight: var(--display-weight);  /* the family's heading weight */
  line-height: 1.2;                /* the glyph box the line mask holds */
  letter-spacing: -0.01em;         /* display type closes up a little */
  color: var(--text-color);        /* primary text colour */
}

/* The role, one step quieter. */
.lower-third-role {
  margin-top: calc(2px * var(--scale));  /* reads as part of the name block */
  font-size: calc(24px * var(--scale) * var(--type-scale));  /* above the secondary floor */
  font-weight: 500;                /* the reading weight */
  line-height: 1.25;               /* may wrap on a long role */
  color: var(--text-dim);          /* secondary text colour */
}

/* The organisation: small tracked caps in the family's label colour, closing the label. */
.lower-third-org {
  margin-top: calc(8px * var(--scale));  /* a little air: this is a different kind of fact */
  font-size: calc(20px * var(--scale) * var(--type-scale));  /* the floor size, set in caps */
  font-weight: 600;                /* small caps need weight at broadcast sizes */
  line-height: 1.3;                /* may wrap */
  letter-spacing: var(--label-tracking);  /* the family's label tracking */
  text-transform: uppercase;       /* a label is set in caps whatever the operator types */
  color: var(--label-color);       /* the family's label colour */
}

/* A cleared line leaves no gap. */
.lower-third-role:empty,
.lower-third-org:empty {
  display: none;                   /* the operator can clear either line */
}`,
    hasAccent: true,
  }),
  () => leaderMotion,
);
