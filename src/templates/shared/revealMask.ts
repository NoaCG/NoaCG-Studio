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
// own ring and tails included, or a sliver shows while it waits - for minutes, on a line that an
// operator reveals with Next. So `MASK_PARK` is one line plus the room plus the overhang.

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
  overflow: clip visible;          /* cut sideways here; the clip-path below cuts top and bottom */
  clip-path: inset(${room(ROOM_TOP)} 0 ${room(ROOM_BOTTOM)});  /* lines animate in from behind this edge: room for the ring of Å and the tail of g */
  min-width: 0;                    /* in a row, shrink before the line pushes its neighbours */
  min-height: 0;`;

/** For a line that trims ITSELF: one line with an ellipsis, or a clamp. It still cuts what is too
 *  long, and leaves its letters the same room, in the line's own type size. */
const selfTrim = (roomEm: number) => `  overflow: hidden;                /* an older playout browser keeps this and drops the next two lines */
  overflow: clip;                  /* what is too long is cut... */
  overflow-clip-margin: ${roomEm}em;     /* ...but not the ring of Å or the tail of g */
  min-width: 0;                    /* in a row, shrink before pushing the neighbours */`;
export const ONE_LINE_TRIM_CSS = selfTrim(0.2);
/** Smaller for a clamp: the first hidden row starts right below, and must stay hidden. */
export const CLAMP_TRIM_CSS = selfTrim(0.08);
