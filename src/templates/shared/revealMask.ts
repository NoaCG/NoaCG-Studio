// THE REVEAL MASK: the box a text line slides out from behind.
//
// `overflow: hidden` cuts a line at its LINE BOX, and letters do not stop there. At the tight line
// heights display type is set in, most faces draw the ring of Å, the dots of Ö and the tails of g
// and y a little outside it, so a mask that only hides overflow shaves them off for as long as the
// line is on air (#4242).
//
// The mask therefore lets a line paint past its top and bottom, and a clip-path cuts it a little
// further out. Neither takes part in layout: nothing around the mask moves, which padding with an
// equal negative margin cannot promise (the margins of two stacked masks collapse).
//
// THE TWO NUMBERS BELONG TOGETHER. A line parked behind its mask must clear the room as well, its
// ring included, or it shows while it waits - for minutes, on a line that an operator reveals with
// Next. So `MASK_PARK` is one line plus the room plus most of the overhang. The tallest faces at the
// tightest leading (lt61) still leave the tip of a ring in view, as they did before.

/** How far past the line box a mask lets letters paint. Percentages are of the mask's height, so
 *  the room follows the type size; the cap keeps a tall mask (a wrapped block) from opening wide. */
const ROOM_TOP = 18;
const ROOM_BOTTOM = 16;
const ROOM_CAP = 24;

/** How far a hidden line is moved, in percent of its own height. */
export const MASK_PARK = 135;

const room = (percent: number) => `max(-${percent}%, calc(-${ROOM_CAP}px * var(--scale)))`;

/** A plain mask, for a scaffold whose motion somebody else writes: they may park a line at 100, and
 *  its line height already holds the whole letter. */
export const PLAIN_MASK_CSS = '  overflow: hidden;                /* lines animate in from behind this mask */';

/** The declarations of a reveal mask, for the inside of its rule. */
export const REVEAL_MASK_CSS = `  overflow: hidden;                /* an older playout browser keeps this and drops the next line */
  overflow: clip visible;          /* cut sideways here, on whole pixels; the clip-path below cuts top and bottom */
  clip-path: inset(${room(ROOM_TOP)} -1px ${room(ROOM_BOTTOM)});  /* lines animate in from behind this edge: room for the ring of Å and the tail of g. A line waiting out of sight sits at yPercent ${MASK_PARK} */
  min-width: 0;                    /* in a row, shrink before the line pushes its neighbours */
  min-height: 0;`;

/** For a line that trims ITSELF: one line with an ellipsis, or a clamp. It still cuts what is too
 *  long, and leaves its letters the same room, in the line's own type size. */
const selfTrim = (roomEm: number) => `  overflow: hidden;                /* an older playout browser keeps this and drops the next two lines */
  overflow: clip;                  /* what is too long is cut... */
  overflow-clip-margin: ${roomEm}em;     /* ...but not the ring of Å or the tail of g */
  min-width: 0;                    /* in a row or a column, shrink before pushing the neighbours */
  min-height: 0;`;
export const ONE_LINE_TRIM_CSS = selfTrim(0.2);
/** The same for an INLINE-BLOCK line, which is what a reveal mask makes of its span. A hidden box
 *  sits on its line by the bottom edge and a clipped one by its words, which moved ls20 and ls23 by
 *  4px; layout containment keeps the first. Not for a flex item or a clamp: there it moves them. */
export const MASKED_ONE_LINE_TRIM_CSS = `${ONE_LINE_TRIM_CSS}
  contain: layout;                 /* keep standing on the line by the bottom edge */`;
/** A clamp's first hidden row starts right below the last one shown, so below it gets almost none. */
export const CLAMP_TRIM_CSS = `${selfTrim(0.08)}
  clip-path: inset(-0.08em -1px -0.02em);  /* little below: the next row must stay hidden */`;
