// fr18 "Round Cam" - a round camera over the programme: a square plate with a circular
// aperture in it, a ring of lit amber bulbs round the aperture, and a nameplate under it.
// The house (noacg) family, sibling of fr01 "House Cam": the void plate, the amber accent and
// its glow.
//
// WINDOW GEOMETRY, in 1920 x 1080 design pixels - put a SQUARE camera source here:
//   x 1376 - y 440 - width 440 - height 440
// The plate covers that square exactly and is cut through by a circle 387 px across at its
// centre, so the square source shows only through the round aperture; nothing of it shows
// outside the plate. The rest of the frame is transparent: this is a picture-in-picture over a
// full programme, the reaction camera on a game, a commentator over the action, a host over a
// trailer. The nameplate sits under the plate's lower edge, right-aligned to it.
//
// The gap it answers: every other frame's window is a rectangle. A round camera is how a
// stream or a watch-along puts a face over the main picture, and the catalog had no way to
// draw one that a switcher can actually fill: the plate is what lets a plain square source
// read as round.
//
// Its motion follows the shape. The plate is there closed, opaque, whole and in place from the
// first frame to the last (so the square source never shows past it), and its aperture IRISES OPEN from the centre like a lens, the ring of bulbs turns into place round it, and the nameplate draws out
// from under the plate. The exit closes the iris, and the closed plate goes with the graphic. The iris is a clip-path on the plate,
// a polygon with the aperture cut out of it (even-odd), whose radius the motion changes; the
// window's edge is the ring, a separate element, so `.frame-window` itself is never filled.
// Unlike fr16 and fr17 this runs for `frame-fade` too, because a plate that dissolves shows the
// source's square corners on air; under fade the ring and nameplate still fade. At rest every
// part is fully open and visible in this CSS, so a preset swapped later leaves a correct still
// camera, though a swapped preset's own stage fade then moves the plate again.

import { paletteById, type TemplateVariant } from '../../model/wizard';
import { delayed, editableSteps, round, type AnimData } from '../lowerThirds/designMotion';
import { defineFrameVariant } from './shared';

/** The aperture's radius at rest, as a percentage of the plate: 44% of 440 px is 193.6 px,
 *  which leaves the plate's keyline whole at the middle of each edge. */
const OPEN = 44;
/** The aperture's radius while closed: a pinhole, so the iris visibly opens from the centre. */
const SHUT = 2;

/** The plate with a round aperture of radius `r` percent cut out of it. A square traced
 *  clockwise, then the circle; the even-odd rule leaves the circle unpainted. The point count
 *  is fixed, so the motion interpolates one polygon into the other point by point. */
function irisClip(r: number): string {
  const pts: string[] = ['0% 0%', '100% 0%', '100% 100%', '0% 100%', '0% 0%'];
  const n = 48;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = Math.round((50 + r * Math.cos(a)) * 100) / 100;
    const y = Math.round((50 + r * Math.sin(a)) * 100) / 100;
    pts.push(`${x}% ${y}%`);
  }
  return `polygon(evenodd, ${pts.join(', ')})`;
}

/** The nameplate's clip while hidden (cut back to its right edge) and when drawn out. The
 *  drawn-out clip reaches past the nameplate on every side, by more than the family's shadow
 *  (0 16px 50px at 1080p), so the held plate keeps its lift. */
const PLATE_HIDDEN = 'inset(-40% 0% -80% 100%)';
const PLATE_SHOWN = 'inset(-40% -12% -80% -12%)';

/** When the name's lines start: once the iris is open and the nameplate is out. */
const LEAD = 0.8;

/** The iris, added to the preset's Enter and Out. The preset's window and plate tracks are
 *  replaced; its stage's Enter tracks keep their own clock and its line tracks wait for the plate. */
function irisMotion(data: AnimData): AnimData {
  const edit = editableSteps(data);
  if (!edit) return data;
  const { steps, enter, out } = edit;

  enter.layers = delayed(enter, LEAD);
  delete enter.layers['.frame-window'];
  delete enter.layers['.frame-plate'];
  // The plate masks a LIVE square source, so nothing that carries it may fade or move: the
  // preset's stage tracks (a fade, a rise) are dropped, and the plate itself is opaque and in
  // place from its first frame to its last. Only the aperture, the ring and the nameplate move.
  delete enter.layers['.frame-box'];
  enter.layers['.frame-iris'] = {
    clipPath: [{ time: 0, value: irisClip(SHUT) }, { time: 0.5, value: irisClip(OPEN), ease: 'power3.inOut' }],
  };
  enter.layers['.frame-window'] = {
    rotation: [{ time: 0.42, value: -60 }, { time: 0.9, value: 0, ease: 'power2.out' }],
    opacity: [{ time: 0.42, value: 0 }, { time: 0.62, value: 1 }],
  };
  enter.layers['.frame-plate'] = {
    // It ends on a clip wider than the nameplate's shadow, so the held plate keeps its lift.
    clipPath: [
      { time: 0.6, value: PLATE_HIDDEN },
      { time: 0.95, value: PLATE_SHOWN, ease: 'power3.out' },
    ],
  };
  enter.duration = round(Math.max(enter.duration + LEAD, 0.95));

  // The preset's stage exit is dropped: a stage that fades by itself would hide the design's
  // own exit, which is the part that says what shape this is.
  out.layers = {};
  out.layers['.frame-plate'] = {
    opacity: [{ time: 0, value: 1 }, { time: 0.16, value: 0 }],
  };
  out.layers['.frame-window'] = {
    rotation: [{ time: 0, value: 0 }, { time: 0.22, value: 40, ease: 'power2.in' }],
    opacity: [{ time: 0, value: 1 }, { time: 0.22, value: 0 }],
  };
  out.layers['.frame-iris'] = {
    clipPath: [{ time: 0.04, value: irisClip(OPEN) }, { time: 0.34, value: irisClip(SHUT), ease: 'power2.in' }],
  };
  out.duration = round(Math.max(out.duration, 0.36));
  return { ...data, steps };
}

export const fr18: TemplateVariant = defineFrameVariant(
  {
    id: 'fr18',
    category: 'frame',
    name: 'Round Cam',
    styleTag: 'noacg',
    description: 'A round camera over the programme: a plate with a circular aperture, a ring of bulbs, a nameplate.',
    maxLines: 2,
    suggestedLines: [
      { title: 'Name', sample: 'Theo Marchetti' },
      { title: 'Role', sample: 'Watching Live' },
    ],
    logo: 'none',
    animationPresets: ['frame-draw', 'frame-slide', 'frame-fade'],
    defaultPalette: paletteById('noacg'),
    defaultFontId: 'space-grotesk',
    defaultZone: 'mid-center',
  },
  {
    name: 'Round Cam',
    description:
      'A picture-in-picture round camera for a full programme: a square plate whose circular ' +
      'aperture shows a square camera source as a circle, a ring of lit amber bulbs round the ' +
      'aperture, and a nameplate under it. The aperture irises open from the centre. ' +
      'Drawn for reaction cameras, watch-alongs and commentary over the action. Put a square ' +
      'camera source at x 1376, y 440, 440 x 440 in a 1920 x 1080 frame; the rest of the frame ' +
      'is transparent.',
    uicolor: '6',
  },
  (o) => {
    const name = o.lines[0]?.sample || 'Theo Marchetti';
    const role = o.lines[1]?.sample || 'Watching Live';
    return {
      html: `    <div class="frame-box">
      <!-- The plate over the square source, with the round aperture cut through it. -->
      <div class="frame-iris"></div>
      <!-- The camera window's edge: a ring of bulbs round the aperture, the interior transparent. -->
      <div class="frame-window"></div>
      <!-- The nameplate under the plate. -->
      <div class="frame-plate">
        <!-- Name (f0) - SPX writes this field's value straight into the element. -->
        <div class="frame-mask"><span id="f0" class="frame-name">${name}</span></div>
        <!-- Role (f1) - SPX writes this field's value straight into the element. -->
        <div class="frame-mask"><span id="f1" class="frame-role">${role}</span></div>
      </div>
    </div>`,

      css: `/* The plate: the house void, darker into the lens, covering the square source exactly, with
   the aperture cut out of it. Square cut so no corner of the source shows past it, and laid on
   an opaque base so a see-through panel colour cannot show the source through it either. */
.frame-iris {
  position: absolute;              /* placed against the stage */
  left: calc(1376px * var(--scale));  /* source x - see this design's header */
  top: calc(440px * var(--scale));    /* source y */
  width: calc(440px * var(--scale));  /* source width */
  height: calc(440px * var(--scale));  /* source height: a square */
  background: radial-gradient(circle at 50% 50%,
              color-mix(in srgb, var(--panel-bg) 70%, #000000) 0 46%,
              var(--panel-bg) 62%,
              color-mix(in srgb, var(--panel-bg) 86%, #ffffff) 100%),  /* darker into the lens, lit at the corners */
    #0a0c10;                       /* the opaque base: the plate masks a live source */
  box-shadow: inset 0 0 0 calc(3px * var(--scale)) var(--accent);  /* an amber keyline inside the edge */
  clip-path: ${irisClip(OPEN)};  /* the aperture, open */
  will-change: transform, opacity, clip-path;  /* the iris opens and closes */
}

/* The ring: a circle of bulbs just outside the aperture's edge. The interior is the hole. */
.frame-window {
  left: calc(1395.4px * var(--scale));  /* the aperture's left edge minus the bulbs */
  top: calc(459.4px * var(--scale));    /* the aperture's top edge minus the bulbs */
  width: calc(401.2px * var(--scale));  /* the aperture's diameter plus both bulb rows */
  height: calc(401.2px * var(--scale));  /* a circle */
  box-sizing: border-box;          /* the bulbs are inside these numbers */
  border: calc(7px * var(--scale)) dotted var(--accent);  /* the bulbs */
  border-radius: 50%;              /* round */
  filter: drop-shadow(0 0 calc(6px * var(--scale)) var(--accent));  /* lit */
  transform-origin: 50% 50%;       /* the ring turns on the aperture's centre */
}

/* The nameplate: the house panel with the amber bar on its outer edge, right-aligned under the plate and anchored by its bottom,
   so a long name grows to the left and wraps upward rather than running off the frame. */
.frame-plate {
  position: absolute;              /* placed against the stage */
  right: calc(104px * var(--scale));  /* the plate's right edge */
  bottom: calc(96px * var(--scale));  /* inside the safe area */
  max-width: calc(1000px * var(--scale));  /* a very long name wraps */
  padding: calc(14px * var(--scale)) calc(48px * var(--scale)) calc(16px * var(--scale));
  border-right: var(--accent-weight) solid var(--accent);  /* the house bar, on the side it hangs from */
  text-align: right;               /* set against the plate it hangs from */
  background: var(--panel-bg);     /* the house void - a palette repaints this */
  backdrop-filter: var(--panel-blur);  /* the family's backdrop treatment */
  -webkit-backdrop-filter: var(--panel-blur);  /* Safari spelling of the same effect */
  box-shadow: var(--panel-shadow);  /* the house lift */
  will-change: clip-path;          /* the nameplate draws out from under the plate */
}

/* The name: the house display line. */
.frame-name {
  font-size: calc(40px * var(--scale) * var(--type-scale));  /* nameplate size (1080p reference) */
  font-weight: var(--display-weight);  /* the family's 700 */
  line-height: 1.2;                /* the glyph box the line mask holds */
  letter-spacing: var(--display-tracking);  /* the family's tracking */
  color: var(--text-color);        /* primary text colour */
}

/* The role: the house mono label in amber. */
.frame-role {
  margin-top: calc(2px * var(--scale));  /* off the name */
  font-family: var(--font-label);  /* the house label face */
  font-size: calc(22px * var(--scale) * var(--type-scale));  /* label scale */
  font-weight: 700;                /* bold keeps small caps legible over video */
  line-height: 1.3;                /* compact label leading */
  letter-spacing: var(--label-tracking);  /* the family's label tracking */
  text-transform: uppercase;       /* reads as a role */
  color: var(--label-color);       /* the family's amber label */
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
  // Unlike its siblings, it runs for frame-fade too: a fading plate would show the source's corners.
  () => irisMotion,
);
