// fr17 "Film Strip" - the camera window as one frame of a strip of film: sprocket rails above
// and below it, a frame line at each side, and the neighbouring frames left open so the
// programme behind shows through them. Cinematic family, sibling of lt33.
//
// WINDOW GEOMETRY, in 1920 x 1080 design pixels - put the camera source here:
//   x 240 - y 150 - width 1440 - height 810  (a 16:9 window)
// The interior is transparent, and so are the two neighbouring frames beside it (x 0-216 and
// x 1704-1920 between the rails), which show whatever the programme carries behind the frame.
// The rails bleed off both sides of the picture, the way a strip does; the bottom rail runs
// into the lower margin, which a decorative band may do (DESIGN_LANGUAGE.md, Safe area). The
// name sits inside the window's lower-left corner over its own soft scrim.
//
// The gap it answers: every other frame states its window with brackets, keylines or a matte,
// and every one of them arrives by scaling, fading or rising. None reads as a MEDIUM. A film
// frame does: it says archive, retrospective, behind the scenes, a festival or a premiere
// before anyone reads the name.
//
// Its motion follows the shape. The strip ADVANCES: the whole film travels in from the right by
// exactly one frame pitch and stops on the frame, the frame lines landing on the window's edges
// (a projector pulling down a frame). The exit pulls the next frame through. The travel is in
// xPercent of the strip's own width, so it is one frame pitch at every output resolution. The
// calm `frame-fade` preset is left as it is (no refine). At rest the strip is still and fully
// visible in this CSS, so a preset swapped later leaves a correct still frame.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { delayed, editableSteps, round, type AnimData } from '../lowerThirds/designMotion';
import { defineFrameVariant } from './shared';

/** The strip is 4920 design px wide (1500 px of bleed each side) and one frame pitch, the
 *  window plus one frame line, is 1464 px: the travel as a percentage of the strip. */
const PITCH = round((1464 / 4920) * 100);

/** When the name's lines start: once the strip has stopped on the frame. */
const LEAD = 0.75;

/** The pull-down, added to the preset's Enter and Out. The preset's window and plate tracks are
 *  replaced; its stage's Enter tracks keep their own clock and its line tracks wait for the strip. */
function pullDown(data: AnimData): AnimData {
  const edit = editableSteps(data);
  if (!edit) return data;
  const { steps, enter, out } = edit;
  const stage = enter.layers['.frame-box'];

  enter.layers = delayed(enter, LEAD);
  delete enter.layers['.frame-window'];
  delete enter.layers['.frame-plate'];
  if (stage) enter.layers['.frame-box'] = stage;
  enter.layers['.frame-film'] = {
    xPercent: [{ time: 0, value: PITCH }, { time: 0.8, value: 0, ease: 'power3.out' }],
    opacity: [{ time: 0, value: 0 }, { time: 0.18, value: 1 }],
  };
  enter.layers['.frame-window'] = {
    opacity: [{ time: 0.55, value: 0 }, { time: 0.85, value: 1 }],
  };
  enter.layers['.frame-plate'] = {
    opacity: [{ time: 0.6, value: 0 }, { time: 0.95, value: 1 }],
  };
  enter.duration = round(Math.max(enter.duration + LEAD, 0.95));

  // The preset's stage exit is dropped: a stage that fades by itself would hide the design's
  // own exit, which is the part that says what shape this is.
  out.layers = {};
  out.layers['.frame-plate'] = {
    opacity: [{ time: 0, value: 1 }, { time: 0.14, value: 0 }],
  };
  out.layers['.frame-window'] = {
    opacity: [{ time: 0, value: 1 }, { time: 0.14, value: 0 }],
  };
  out.layers['.frame-film'] = {
    xPercent: [{ time: 0.04, value: 0 }, { time: 0.46, value: -PITCH, ease: 'power2.in' }],
    opacity: [{ time: 0.3, value: 1 }, { time: 0.46, value: 0 }],
  };
  out.duration = round(Math.max(out.duration, 0.46));
  return { ...data, steps };
}

export const fr17: TemplateVariant = defineFrameVariant(
  {
    id: 'fr17',
    category: 'frame',
    name: 'Film Strip',
    styleTag: 'cinematic',
    description: 'The camera window as one frame of film: sprocket rails above and below, frame lines at its sides.',
    maxLines: 2,
    suggestedLines: [
      { title: 'Name', sample: 'Lena Varga' },
      { title: 'Role', sample: 'Director, The Long Shore' },
    ],
    logo: 'none',
    animationPresets: ['frame-draw', 'frame-slide', 'frame-fade'],
    defaultPalette: paletteById('noir'),
    defaultFontId: 'bebas-neue',
    defaultZone: 'mid-center',
  },
  {
    name: 'Film Strip',
    description:
      'A single-camera surround drawn as a strip of film: sprocket rails bleed across the ' +
      'picture above and below a 16:9 window, a frame line closes each side, and the ' +
      'neighbouring frames stay open on the programme. The strip pulls down one frame to ' +
      'arrive. Drawn for archive pieces, retrospectives, premieres and behind-the-scenes ' +
      'interviews. Put the camera source at x 240, y 150, 1440 x 810 in a 1920 x 1080 frame; ' +
      'the window interior is transparent.',
    uicolor: '7',
  },
  (o) => {
    const name = o.lines[0]?.sample || 'Lena Varga';
    const role = o.lines[1]?.sample || 'Director, The Long Shore';
    return {
      html: `    <div class="frame-box">
      <!-- The strip: two sprocket rails and two frame lines, moving as one piece of film. -->
      <div class="frame-film">
        <div class="frame-rail frame-rail-top"></div>
        <div class="frame-rail frame-rail-bottom"></div>
        <div class="frame-line frame-line-left"></div>
        <div class="frame-line frame-line-right"></div>
      </div>
      <!-- The camera window: a hairline on the frame's edge, the interior transparent. -->
      <div class="frame-window"></div>
      <!-- The name, in the frame's lower-left corner. -->
      <div class="frame-plate">
        <!-- Name (f0) - SPX writes this field's value straight into the element. -->
        <div class="frame-mask"><span id="f0" class="frame-name">${name}</span></div>
        <!-- Role (f1) - SPX writes this field's value straight into the element. -->
        <div class="frame-mask"><span id="f1" class="frame-role">${role}</span></div>
      </div>
    </div>`,

      css: `/* The strip: 1500 design px of bleed on each side of the frame, so it can travel one frame
   pitch either way without showing an end. Everything in it is placed in the strip's own
   coordinates (frame x plus 1500). */
.frame-film {
  position: absolute;              /* placed against the stage */
  left: calc(-1500px * var(--scale));  /* the left bleed */
  top: 0;                          /* the full height of the frame */
  width: calc(4920px * var(--scale));  /* 1920 plus both bleeds: the travel is a percentage of this */
  height: 100%;                    /* rail to rail and beyond */
  will-change: transform, opacity; /* the strip pulls down a frame */
}

/* A rail: the film base with its row of sprocket holes, lit from behind. */
.frame-rail {
  position: absolute;              /* placed in the strip */
  left: 0;                         /* the strip's full length */
  width: 100%;                     /* bleeds off both sides of the picture */
  height: calc(76px * var(--scale));  /* the rail's depth */
  background:
    linear-gradient(to right, color-mix(in srgb, var(--text-color) 84%, transparent) 0 calc(30px * var(--scale)), transparent calc(30px * var(--scale)))
      0 50% / calc(61px * var(--scale)) calc(34px * var(--scale)) repeat-x,  /* the sprocket holes, 24 to a frame */
    var(--panel-bg);               /* the film base */
}
.frame-rail-top {
  top: calc(64px * var(--scale));  /* ten px above the window, as a gate leaves it */
  box-shadow: inset 0 calc(-1px * var(--scale)) 0 var(--accent);  /* the hairline on the frame side */
}
.frame-rail-bottom {
  top: calc(970px * var(--scale));  /* ten px below the window */
  box-shadow: inset 0 calc(1px * var(--scale)) 0 var(--accent);  /* the hairline on the frame side */
}

/* A frame line: the dark band between two frames, rail to rail. */
.frame-line {
  position: absolute;              /* placed in the strip */
  top: calc(140px * var(--scale));  /* under the top rail */
  width: calc(24px * var(--scale));  /* the gap between frames */
  height: calc(830px * var(--scale));  /* down to the bottom rail */
  background: var(--panel-bg);     /* the film base */
}
.frame-line-left {
  left: calc(1716px * var(--scale));  /* frame x 216: just left of the window */
}
.frame-line-right {
  left: calc(3180px * var(--scale));  /* frame x 1680: just right of the window */
}

/* The camera window: a hairline in the accent on its edge. */
.frame-window {
  left: calc(240px * var(--scale));    /* window x - see this design's header */
  top: calc(150px * var(--scale));     /* window y */
  width: calc(1440px * var(--scale));  /* window width */
  height: calc(810px * var(--scale));  /* window height */
  box-shadow: 0 0 0 var(--accent-weight) var(--accent);  /* the family's hairline */
}

/* The name block: over a soft scrim of its own, anchored by its bottom so a long name grows
   upward into the picture rather than down over the rail. */
.frame-plate {
  position: absolute;              /* placed against the stage */
  left: calc(240px * var(--scale));  /* the window's left edge */
  bottom: calc(120px * var(--scale));  /* just up from the window's bottom edge */
  max-width: calc(980px * var(--scale));  /* a long name wraps rather than crossing the frame */
  padding: calc(26px * var(--scale)) calc(120px * var(--scale)) calc(26px * var(--scale)) calc(48px * var(--scale));
  background: linear-gradient(to right, color-mix(in srgb, var(--panel-bg) 82%, transparent) 55%, transparent);  /* the scrim fades into the picture */
  text-align: left;                /* set from the leading edge */
  will-change: opacity;            /* the name comes up once the strip stops */
}

/* The name: the family's open-tracked title. */
.frame-name {
  font-size: calc(58px * var(--scale) * var(--type-scale));  /* a title card's name */
  font-weight: var(--display-weight);  /* the family's 400 */
  line-height: 1.2;                /* room for the face's whole glyph box inside the mask */
  letter-spacing: var(--display-tracking);  /* cinema titles open up */
  text-transform: uppercase;       /* a title card is set in caps */
  color: var(--text-color);        /* primary text colour */
}

/* The role: small, widely tracked, dimmed: colour is the footage's job in this family. */
.frame-role {
  margin-top: calc(6px * var(--scale));  /* off the name */
  font-size: calc(22px * var(--scale) * var(--type-scale));  /* label scale */
  font-weight: 400;                /* the family's weight */
  line-height: 1.3;                /* may wrap */
  letter-spacing: var(--label-tracking);  /* the family's wide label tracking */
  text-transform: uppercase;       /* a credit line */
  color: var(--label-color);       /* the family's dimmed label colour */
}

/* With both lines cleared the plate goes too, rather than leaving an empty label behind. */
.frame-plate:not(:has(.frame-mask > span:not(:empty))) {
  display: none;                   /* nothing to name */
}

/* A cleared role leaves no gap. */
.frame-role:empty {
  display: none;                   /* the operator can clear the role */
}`,

      fields: [
        { field: 'f0', ftype: 'textfield', title: o.lines[0]?.title || 'Name', value: name },
        { field: 'f1', ftype: 'textfield', title: o.lines[1]?.title || 'Role', value: role },
      ],
    };
  },
  (o) => (o.animation.presetId === 'frame-fade' ? undefined : pullDown),
);
