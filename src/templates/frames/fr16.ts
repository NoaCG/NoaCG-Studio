// fr16 "Speech Bubble" - a camera window drawn as a speech bubble, its tail pointing down at
// the speaker's name label. Editorial family, on the Navy on paper palette: the speech bubble of
// a newspaper strip, ink on paper.
//
// WINDOW GEOMETRY, in 1920 x 1080 design pixels - put the camera source here:
//   x 360 - y 96 - width 1200 - height 675  (a 16:9 window inside the safe area)
// The interior is transparent. The bubble's rim, its ink outline and its tail sit OUTSIDE that
// rectangle except a 4px inner ink line that overlaps the picture's edge. The name label sits
// under the bubble at the tail's tip (its bottom edge 80 px up from the frame's foot), and a
// long name wraps upward over the bubble's lower-left corner.
//
// The gap it answers: every other frame is a rectangle with a nameplate, either surrounded by
// brackets and keylines or cut into a matte. None says WHO IS TALKING by its shape. A bubble
// does: it is the comic-strip sign for speech, read in an instant, and it suits the picture
// that most needs it - a remote caller, a chat guest, a creator answering a question.
//
// Its motion follows the shape. The tail is the speaker's mouth, so the bubble comes OUT of
// it: the tail snaps on at the label, the bubble grows from the tail's tip with a short
// overshoot, and the label is stuck on last. The exit runs the other way and the bubble shrinks
// back into the tail. The calm `frame-fade` preset is left as it is (no refine), because its
// promise is a dissolve with nothing moving; `frame-draw` and `frame-slide` get the pop.
//
// The family radius is 0, so the bubble is square cornered, which
// also keeps the switcher's rectangular source exactly behind the rim with nothing peeking out.
// Every part the refine animates rests VISIBLE in this CSS, so a preset swapped later in the
// Motion panel leaves a correct still bubble.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { delayed, editableSteps, round, type AnimData } from '../lowerThirds/designMotion';
import { defineFrameVariant } from './shared';

/** When the label's lines start: after the tail and the bubble have landed. */
const LEAD = 0.5;

/** The label's lean, in degrees: the stylesheet's, and the one the entrance lands on and Out leaves. */
const LEAN = -1.5;

/** The pop, added to the preset's Enter and Out. The preset's window and plate tracks are
 *  replaced (this design moves them itself). The stage's Enter tracks and the line tracks are
 *  kept, the lines delayed until the label has been stuck on. */
function popMotion(data: AnimData): AnimData {
  const edit = editableSteps(data);
  if (!edit) return data;
  const { steps, enter, out } = edit;
  // A slide preset's stage travel stays on its own clock: it carries the whole bubble while it
  // pops, rather than holding it hidden until the lines start.
  const stage = enter.layers['.frame-box'];

  enter.layers = delayed(enter, LEAD);
  delete enter.layers['.frame-window'];
  delete enter.layers['.frame-plate'];
  if (stage) enter.layers['.frame-box'] = stage;
  enter.layers['.frame-tail'] = {
    scale: [{ time: 0, value: 0 }, { time: 0.16, value: 1, ease: 'back.out(2.4)' }],
    opacity: [{ time: 0, value: 0 }, { time: 0.04, value: 1 }],
  };
  enter.layers['.frame-window'] = {
    scale: [{ time: 0.08, value: 0.04 }, { time: 0.42, value: 1, ease: 'back.out(1.5)' }],
    opacity: [{ time: 0.08, value: 0 }, { time: 0.12, value: 1 }],
  };
  enter.layers['.frame-plate'] = {
    rotation: [{ time: 0.3, value: -9 }, { time: 0.5, value: LEAN, ease: 'back.out(2.2)' }],
    scale: [{ time: 0.3, value: 1.18 }, { time: 0.5, value: 1, ease: 'power3.out' }],
    opacity: [{ time: 0.3, value: 0 }, { time: 0.34, value: 1 }],
  };
  enter.duration = round(Math.max(enter.duration + LEAD, 0.5));

  // The preset's stage exit is dropped: a stage that fades by itself would hide the design's
  // own exit, which is the part that says what shape this is.
  out.layers = {};
  out.layers['.frame-plate'] = {
    rotation: [{ time: 0, value: LEAN }, { time: 0.16, value: -6, ease: 'power2.in' }],
    opacity: [{ time: 0, value: 1 }, { time: 0.16, value: 0, ease: 'power1.in' }],
  };
  out.layers['.frame-window'] = {
    scale: [{ time: 0.08, value: 1 }, { time: 0.34, value: 0.04, ease: 'back.in(1.4)' }],
    opacity: [{ time: 0.3, value: 1 }, { time: 0.34, value: 0 }],
  };
  out.layers['.frame-tail'] = {
    scale: [{ time: 0.3, value: 1 }, { time: 0.42, value: 0, ease: 'power2.in' }],
  };
  out.duration = round(Math.max(out.duration, 0.42));
  return { ...data, steps };
}

export const fr16: TemplateVariant = defineFrameVariant(
  {
    id: 'fr16',
    category: 'frame',
    name: 'Speech Bubble',
    styleTag: 'editorial',
    description: 'A camera window drawn as a speech bubble, its tail pointing at the speaker\'s name label.',
    maxLines: 2,
    suggestedLines: [
      { title: 'Name', sample: 'Rosa Mbeki' },
      { title: 'Role', sample: 'Calling in from Durban' },
    ],
    logo: 'none',
    animationPresets: ['frame-draw', 'frame-slide', 'frame-fade'],
    defaultPalette: paletteById('broadsheet'),
    defaultFontId: 'archivo',
    defaultZone: 'mid-center',
  },
  {
    name: 'Speech Bubble',
    description:
      'A single-camera surround drawn as a comic speech bubble: a square-cut paper rim with a ' +
      'thick ink outline and a hard offset shadow, and a tail that points down at a paper ' +
      'name label. It pops out of its tail. Drawn for remote callers, chat guests and creator ' +
      'streams. Put the camera source at x 360, y 96, 1200 x 675 in a 1920 x 1080 frame; the ' +
      'window interior is transparent.',
    uicolor: '3',
  },
  (o) => {
    const name = o.lines[0]?.sample || 'Rosa Mbeki';
    const role = o.lines[1]?.sample || 'Calling in from Durban';
    return {
      html: `    <div class="frame-box">
      <!-- The bubble: a paper rim with an ink outline around the transparent camera window. -->
      <div class="frame-window"><span class="frame-tab"></span></div>
      <!-- The tail, drawn over the rim so the outline opens where it joins the bubble. -->
      <svg class="frame-tail" viewBox="0 0 160 112" aria-hidden="true">
        <path class="frame-tail-fill" d="M62 0 H150 L10 106 Z"></path>
        <path class="frame-tail-line" d="M47.3 30 L10 106 L110.4 30"></path>
      </svg>
      <!-- The name label the tail points at. -->
      <div class="frame-plate">
        <!-- Name (f0) - SPX writes this field's value straight into the element. -->
        <div class="frame-mask"><span id="f0" class="frame-name">${name}</span></div>
        <!-- Role (f1) - SPX writes this field's value straight into the element. -->
        <div class="frame-mask"><span id="f1" class="frame-role">${role}</span></div>
      </div>
    </div>`,

      css: `/* The bubble. Its box is the window rectangle grown by the rim, so the padding box (the
   transparent hole) is exactly x 360, y 96, 1200 x 675. Square cut: the family radius is 0. The ink
   outline and its hard offset shadow are drawn in the text colour, the way a printed strip inks them. */
.frame-window {
  left: calc(338px * var(--scale));    /* window x minus the rim */
  top: calc(74px * var(--scale));      /* window y minus the rim */
  width: calc(1244px * var(--scale));  /* window width plus both rims */
  height: calc(719px * var(--scale));  /* window height plus both rims */
  box-sizing: border-box;          /* the rim is inside these numbers */
  border: calc(22px * var(--scale)) solid var(--panel-bg);  /* the paper rim */
  border-radius: var(--panel-radius);  /* 0 - cut square */
  box-shadow: 0 0 0 calc(6px * var(--scale)) var(--text-color),  /* the ink outline */
    inset 0 0 0 calc(4px * var(--scale)) var(--text-color),        /* the inner ink line on the picture's edge */
    calc(16px * var(--scale)) calc(16px * var(--scale)) 0 calc(6px * var(--scale)) var(--text-color);  /* the hard offset shadow */
  transform-origin: calc(92px * var(--scale)) calc(803px * var(--scale));  /* the tail's tip: the bubble grows out of it */
}

/* The accent: a square tab stuck over the bubble's top-right corner at its own angle, the
   family's one dose of colour. It rides inside the bubble, so it pops with it. */
.frame-tab {
  position: absolute;              /* pinned to the bubble's corner */
  right: calc(-48px * var(--scale));  /* overhangs the corner outward */
  top: calc(-46px * var(--scale));    /* and upward */
  width: calc(52px * var(--scale));   /* a square tab */
  height: calc(52px * var(--scale));
  background: var(--accent);       /* the accent */
  box-shadow: inset 0 0 0 calc(5px * var(--scale)) var(--text-color),
    calc(6px * var(--scale)) calc(6px * var(--scale)) 0 var(--text-color);  /* outline and hard shadow, as on the rim */
  transform: rotate(12deg);        /* stuck on by hand */
}

/* The tail: paper with ink on its two slanted edges, its top lying over the bottom rim so the
   outline opens where speech leaves the bubble. */
.frame-tail {
  position: absolute;              /* placed against the stage */
  left: calc(420px * var(--scale));  /* the root sits under the bubble's left quarter */
  top: calc(771px * var(--scale));   /* the window's bottom edge */
  width: calc(160px * var(--scale));  /* the drawing's own width */
  height: calc(112px * var(--scale));  /* down to the label */
  overflow: visible;               /* the ink stroke may cross the drawing's edge */
  transform-origin: calc(10px * var(--scale)) calc(106px * var(--scale));  /* the tip */
  will-change: transform, opacity; /* the tail snaps on first */
}
.frame-tail-fill {
  fill: var(--panel-bg);           /* the same paper as the rim */
}
.frame-tail-line {
  fill: none;                      /* a line, not a shape */
  stroke: var(--text-color);       /* the same ink as the outline */
  stroke-width: 6;                 /* the outline's weight, in the drawing's units */
  stroke-linejoin: miter;          /* a sharp tip */
}

/* The name label: a paper caption box inked like the bubble, leaning a little, its bottom anchored so a long
   name wraps upward over the window's corner instead of off the frame. */
.frame-plate {
  position: absolute;              /* placed against the stage */
  left: calc(330px * var(--scale));  /* under the tail's tip */
  bottom: calc(80px * var(--scale));  /* inside the safe area */
  max-width: calc(820px * var(--scale));  /* a long name wraps rather than crossing the frame */
  padding: calc(16px * var(--scale)) calc(28px * var(--scale)) calc(18px * var(--scale));
  background: var(--panel-bg);     /* the paper */
  border-radius: var(--panel-radius);  /* cut square */
  box-shadow: 0 0 0 calc(4px * var(--scale)) var(--text-color),  /* the ink outline */
    calc(10px * var(--scale)) calc(10px * var(--scale)) 0 var(--text-color);  /* the hard offset shadow, as on the bubble */
  transform: rotate(${LEAN}deg);      /* stuck on by hand */
  transform-origin: 20% 100%;      /* it slaps down from its leading corner */
  text-align: left;                /* set from the leading edge */
  will-change: transform, opacity; /* the label is stuck on last */
}

/* The name: heavy and tight, printed on the paper. */
.frame-name {
  font-size: calc(46px * var(--scale) * var(--type-scale));  /* nameplate size (1080p reference) */
  font-weight: var(--display-weight);  /* the family's 600 */
  line-height: 1.1;                /* headline leading */
  letter-spacing: var(--display-tracking);  /* the family's display tracking */
  color: var(--text-color);        /* ink */
}

/* The role: on its own ink strip, like the price line on a shelf label. */
.frame-role {
  margin-top: calc(8px * var(--scale));  /* off the name */
  padding: calc(4px * var(--scale)) calc(12px * var(--scale));  /* the strip around the words */
  background: var(--text-color);   /* ink */
  color: var(--panel-bg);          /* paper-coloured words on it */
  font-size: calc(24px * var(--scale) * var(--type-scale));  /* above the secondary floor */
  font-weight: 700;                /* holds up on the strip */
  line-height: 1.25;               /* may wrap */
  letter-spacing: var(--label-tracking);  /* the family's label tracking */
}

/* With both lines cleared the plate goes too, rather than leaving an empty label behind. */
.frame-plate:not(:has(.frame-mask > span:not(:empty))) {
  display: none;                   /* nothing to name */
}

/* A cleared role takes its ink strip with it. */
.frame-role:empty {
  display: none;                   /* the operator can clear the role */
}`,

      fields: [
        { field: 'f0', ftype: 'textfield', title: o.lines[0]?.title || 'Name', value: name },
        { field: 'f1', ftype: 'textfield', title: o.lines[1]?.title || 'Role', value: role },
      ],
    };
  },
  (o) => (o.animation.presetId === 'frame-fade' ? undefined : popMotion),
);
