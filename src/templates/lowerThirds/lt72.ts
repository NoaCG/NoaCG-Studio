// lt72 "Hanging Badge" - an event name badge hanging from a clip: a coloured header band with the
// event, then the name, role and organisation on the card below, set centred.
//
// The gap it answers (issue #776, "new shapes within a kind"): every lower third in the catalog is
// a strap that reads left to right, name first. Conferences, meetups, trade fairs and festival
// talks have their own convention for naming a person, and everyone in the room is wearing it:
// the badge. Its hierarchy is not the strap's. The EVENT is printed first, in the header, because
// it is what the badge belongs to; the name is the big line in the middle; the role and the
// organisation sit under it. And it is a CARD, centred, with a top and a bottom, not a strap with
// a leading edge.
//
// THREE decisions carry it:
//
//  1. THE HEADER IS THE ACCENT. The band is the design's accent node, filled with the accent and
//     lettered in the family's accent ink, so a palette recolours the band the way any accent chip
//     is recoloured. The card itself is the panel token (paper in the default Paper palette).
//  2. THE CARD HANGS. A clip sits above the card's centre, and the whole badge (clip and card)
//     is one `.lower-third-hang` layer pivoting on that clip. The shared presets still own the
//     card's box and its lines; the hang layer is the design's own.
//  3. THE MOTION IS A SWING. The refine below drops the badge in from above and lets it swing on
//     the clip, a decaying pendulum that settles in about a second and a quarter, and the preset's
//     text motion starts as the swing calms. No other lower third rotates in the picture plane.
//     The exit lifts the badge away with a small tilt. At rest the hang layer is level and fully
//     visible in CSS, so a preset swap that drops the refine leaves a still, correct badge.
//
// Minimal, in Paper, set in Outfit (a bundled face no lower third used as its default).

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { maskLine, maskLines } from '../shared/standard';
import { delayed, editableSteps, round, type AnimData } from './designMotion';
import { defineVariant } from './shared';

/** How far into the swing the preset's motion starts: the card is still moving, but slowly. */
const LEAD = 0.3;

/** The swing, added to the preset's Enter and Out on the badge's hang layer. */
function swingMotion(data: AnimData): AnimData {
  const edit = editableSteps(data);
  if (!edit) return data;
  const { steps, enter, out } = edit;

  enter.layers = delayed(enter, LEAD);
  // The card is solid from the moment it drops: a badge that fades in while it swings reads as a
  // ghost. The hang layer carries the visibility, so the preset's fade of the box is dropped and
  // its other box motion (a blur, a scale) is kept.
  const box = enter.layers['.lower-third-box'];
  if (box?.opacity) {
    const { opacity: _faded, ...rest } = box;
    if (Object.keys(rest).length) enter.layers['.lower-third-box'] = rest;
    else delete enter.layers['.lower-third-box'];
  }
  enter.layers['.lower-third-hang'] = {
    opacity: [{ time: 0, value: 0 }, { time: 0.12, value: 1 }],
    y: [{ time: 0, value: -70 }, { time: 0.36, value: 0, ease: 'power2.out' }],
    // A decaying pendulum: each swing about half the last, eased in and out at every turn.
    rotation: [
      { time: 0, value: -14 },
      { time: 0.42, value: 8, ease: 'sine.inOut' },
      { time: 0.74, value: -4, ease: 'sine.inOut' },
      { time: 1.0, value: 1.8, ease: 'sine.inOut' },
      { time: 1.24, value: 0, ease: 'sine.inOut' },
    ],
  };
  enter.duration = round(Math.max(enter.duration + LEAD, 1.24));

  out.layers['.lower-third-hang'] = {
    y: [{ time: 0, value: 0 }, { time: 0.38, value: -50, ease: 'power2.in' }],
    rotation: [{ time: 0, value: 0 }, { time: 0.38, value: 6, ease: 'power2.in' }],
    opacity: [{ time: 0.14, value: 1 }, { time: 0.38, value: 0, ease: 'power1.in' }],
  };
  out.duration = round(Math.max(out.duration, 0.38));
  return { ...data, steps };
}

export const lt72: TemplateVariant = defineVariant(
  {
    id: 'lt72',
    category: 'lower-third',
    name: 'Hanging Badge',
    styleTag: 'minimal',
    description: 'An event name badge hanging from a clip: the event on a coloured header, the name centred below.',
    maxLines: 4,
    suggestedLines: [
      { title: 'Event', sample: 'CITY MAKERS FORUM' },
      { title: 'Name', sample: 'Hana Okafor' },
      { title: 'Role', sample: 'Keynote Speaker' },
      { title: 'Organisation', sample: 'Open Grid Lab' },
    ],
    // No mark slot. The header band already carries the event's identity in words; a mark beside
    // the name would break the centred card.
    logo: 'none',
    // Line reveal is left out: it animates the accent on X, and the accent here is the header band
    // with the event printed on it.
    animationPresets: ['fade', 'blur-in', 'pop-spring', 'slide-down', 'mask-wipe'],
    defaultPalette: paletteById('porcelain'),
    defaultFontId: 'outfit',
    defaultZone: 'bottom-left',
  },
  {
    name: 'Hanging Badge',
    description:
      'A conference name badge as a lower third: a clip above a card, an accent header band ' +
      'carrying the event name, and the person\'s name set large and centred below it with the ' +
      'role and organisation. It drops in and swings on its clip before settling. Drawn for ' +
      'conferences, meetups, trade fairs and festival talks.',
    uicolor: '2',
  },
  (o) => ({
    html: `    <!-- Hanging Badge: the clip, then the card (event header band, name, role, organisation), swinging as one. -->
    <div class="lower-third-hang">
      <div class="lower-third-clip"></div>
      <div class="lower-third-box">
        <div class="lower-third-accent">
${maskLine('lower-third', o, 0, 'lower-third-event', '          ')}
        </div>
        <div class="lower-third-card">
${maskLines([
  maskLine('lower-third', o, 1, 'lower-third-name', '          '),
  maskLine('lower-third', o, 2, 'lower-third-role', '          '),
  maskLine('lower-third', o, 3, 'lower-third-org', '          '),
])}
        </div>
      </div>
    </div>`,
    css: `/* The badge as a whole: clip and card in one column, pivoting on the clip. It rests level and
   visible; only the entrance and the exit move it. */
.lower-third-hang {
  display: flex;                   /* clip above card */
  flex-direction: column;          /* the badge hangs downward */
  align-items: center;             /* the clip sits over the card's centre */
  transform-origin: 50% 0;         /* the pivot is the top of the clip */
  will-change: transform;          /* hints the exact property the entrance animates */
}

/* The clip: a small rounded tab with a slot in it, a tone between the card's ink and its paper. It overlaps the card's top
   edge a little, the way a real clip grips the card. */
.lower-third-clip {
  position: relative;              /* sits over the card's edge */
  z-index: 1;                      /* in front of the header band it grips */
  width: calc(72px * var(--scale));  /* the clip's width */
  height: calc(26px * var(--scale));  /* the clip's height */
  margin-bottom: calc(-10px * var(--scale));  /* grips the card */
  border-radius: calc(7px * var(--scale));  /* a moulded tab */
  background: color-mix(in srgb, var(--text-color) 50%, var(--panel-bg));  /* halfway between ink and card: reads against the band and the picture */
  box-shadow: 0 calc(2px * var(--scale)) calc(6px * var(--scale)) rgba(0, 0, 0, 0.3);  /* lifts off the card */
}

/* The slot punched through the clip. */
.lower-third-clip::after {
  content: '';                     /* a drawn shape */
  position: absolute;              /* centred in the clip */
  left: 50%;                       /* horizontally centred */
  top: calc(8px * var(--scale));   /* in the clip's upper half */
  width: calc(34px * var(--scale));  /* the slot's length */
  height: calc(5px * var(--scale));  /* the slot's height */
  transform: translateX(-50%);     /* centred on its own width */
  border-radius: calc(3px * var(--scale));  /* rounded ends */
  background: var(--panel-bg);     /* the card's paper, seen through the slot */
}

/* The card: the panel token, with a printed card's rounded corners. It hugs its text like any
   strap (the wrap cap still binds), with a floor that keeps a short name on a badge-shaped card. */
.lower-third-box {
  min-width: calc(360px * var(--scale));  /* a badge, not a chip, even around a short name */
  overflow: hidden;                /* the header band follows the card's corners */
  border-radius: calc(12px * var(--scale));  /* a printed card's corner */
  background: var(--panel-bg);     /* the card - a palette repaints this */
  box-shadow: var(--panel-shadow), var(--panel-keyline);  /* lift, then the edge */
  text-align: center;              /* a badge is set centred */
}

/* The header band: the accent node, filled, with the event lettered in the accent ink. */
.lower-third-accent {
  padding: calc(18px * var(--scale)) calc(26px * var(--scale)) calc(12px * var(--scale));  /* room under the clip */
  background: var(--accent);       /* the accent's one dose, as the band */
}

/* The event: small tracked caps on the band. */
.lower-third-event {
  font-size: calc(20px * var(--scale) * var(--type-scale));  /* the floor size, set in caps */
  font-weight: 600;                /* small caps need weight at broadcast sizes */
  line-height: 1.3;                /* may wrap on a long event name */
  letter-spacing: var(--label-tracking);  /* the family's label tracking */
  text-transform: uppercase;       /* printed in caps whatever the operator types */
  color: var(--accent-ink);        /* the family's ink for words on an accent fill */
}

/* The card's body: the name block, centred. */
.lower-third-card {
  padding: calc(20px * var(--scale)) calc(30px * var(--scale)) calc(24px * var(--scale));  /* the card's margins */
}

/* The name: the badge's big line. */
.lower-third-name {
  font-size: calc(46px * var(--scale) * var(--type-scale));  /* read across a room */
  font-weight: var(--display-weight);  /* the family's heading weight */
  line-height: 1.2;                /* the glyph box the line mask holds */
  letter-spacing: -0.01em;         /* display type closes up a little */
  color: var(--text-color);        /* primary ink on the card */
}

/* The role, one step quieter. */
.lower-third-role {
  margin-top: calc(4px * var(--scale));  /* reads with the name */
  font-size: calc(24px * var(--scale) * var(--type-scale));  /* above the secondary floor */
  font-weight: 500;                /* the reading weight */
  line-height: 1.25;               /* may wrap */
  color: var(--text-dim);          /* secondary ink */
}

/* The organisation, closing the card in the family's label style. */
.lower-third-org {
  margin-top: calc(10px * var(--scale));  /* a different kind of fact */
  font-size: calc(20px * var(--scale) * var(--type-scale));  /* the floor size, set in caps */
  font-weight: 600;                /* small caps need weight at broadcast sizes */
  line-height: 1.3;                /* may wrap */
  letter-spacing: var(--label-tracking);  /* the family's label tracking */
  text-transform: uppercase;       /* a label is set in caps */
  color: var(--label-color);       /* the family's label colour */
}

/* A cleared line leaves no gap. The band stays (the accent node is unconditional) and shrinks to
   a coloured strip under the clip, which is what a blank badge looks like. */
.lower-third-event:empty,
.lower-third-role:empty,
.lower-third-org:empty {
  display: none;                   /* the operator can clear any of these lines */
}`,
    hasAccent: true,
  }),
  () => swingMotion,
);
