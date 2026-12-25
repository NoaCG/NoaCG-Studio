# Data boards move to new values on Update: the rules

Scope: every infographic (src/templates/infographics, runtime in shared.ts, igMotion.ts and
dataRuntimes.ts) and every vote board (src/templates/poll, pollMotion.ts, shared.ts, results.ts).
Scoreboards are not in it. The code is src/templates/shared/valueGlide.ts; the shared
interpreter (animRuntime.ts) is not part of it.

A graphic carries its own code, so only graphics added from the catalog after this ships glide. A
saved graphic, and a show on air when this deploys, keep the code they have.

## What moves
1. A bar goes from the length on screen to its new length. So do a ring, a track line and the
   majority marker.
2. A figure counts from the number on screen to the new one, in the notation the new one has
   (grouping, decimals, sign, what stands around it). It ends on the exact new text. The old number
   is read before anything is written, in the number style the board had then.
3. A figure counts only when the text around the number is unchanged. "7 SHORT" to "+2 OVER" changes
   at once, and so does a figure that was empty or becomes empty. Labels and headings never count,
   nor does a text with two numbers (a time, "2 / 4"), a name with a number in it ("Q1", "COP30"),
   nor a year typed into a key figure. Which elements are figures is a fixed list per family.
4. Rows are matched by their name (a repeated name by its order among the same names). A row whose
   place changed travels from where it is drawn to its new place. A new row fades in where it
   belongs and its bar grows from zero. A removed row is gone at once. A row whose name is new in
   the place of one whose name is gone is that row, renamed. Distances are layout offsets, so a
   scaled output measures the same. A timing tower's rows travel; its positions and gaps change at
   once. A donut and its legend take their colours from the row order, so there a new order or a new
   set of options changes at once.
5. Everything on a board shares one clock: 0.8 s divided by the graphic's speed, 1.1 s at most,
   easing out with no overshoot, so a bar never shows more than either figure.
6. Colour marks that follow the data (the leading row, "majority reached", a winner) change at once.

## When it moves
7. Only on air: the root is visible and no exit is running or finished. Otherwise Update writes the
   new values at once, as today. That covers an Update before the Take and a reload. An Update that
   does not glide first ends a running glide, so an old glide never writes over newer values.
8. The new values are what the document stores (data-target, data-value, the field sources) from the
   moment Update returns. The glide only draws. Nothing reads a figure back from a drawn frame.
9. An Update with new values during a glide starts a new glide from what is on screen. A value a
   reset has cleared counts as unchanged, never as zero.
10. An Update that changes no drawn value during a glide (a feed resending, another field) leaves
    the glide on its clock, even when the rows were built again.
11. An Update during the entrance, or while a vote board's result grows in, whatever it changes: the
    panel goes on arriving, the entrance does not restart, and the measured part (count, growth) is
    replaced by a glide from what is drawn (rows and nodes with their offset and opacity) to the new
    values. It waits out what was left of the measured part's own head start and takes at least the
    time that part had left. Anything else the entrance moves runs to its own end.
12. Out during a glide: the exit runs at once and is not delayed; the glide goes on under it and
    never jumps back.
13. Take, a snap (recovery, the editor's parked view) and anything else that builds the entrance or
    the result step end a glide first, on its final values. An OGraf updateAction with skipAnimation
    lands at once, live and in a rendered file.
14. If something kills the glide, it lands on its final values rather than stopping half way.
15. A vote board glides only when its result step has been reached. While voting is open nothing is
    drawn, so nothing moves.
16. A page the browser reports hidden gets the values at once, so it never shows an old figure when
    it comes back. A glide that was running when the page was hidden goes on when it is shown again.
    The virtual-clock render of an OGraf package is not a hidden page: there the glide follows the
    render clock.
17. The operating system's "reduced motion" setting is not read. No graphic reads it today; the
    picture on air must not depend on a setting of the playout computer.
18. Same emitted code in the preview, /output, CasparCG, SPX and OGraf. The OGraf manifest states
    the glide's length as updateAction's duration for these graphics (0 for every other graphic).
19. A machine state never changes because of a glide, and no timer waits for one.

## How it is built
update() reads what is drawn (`glideRead`), writes the new values and rebuilds as it always did, fits
the text, and then calls `glideTo`: it compares and starts one tween over a plain object that draws
every moving part each frame and ends by writing the exact new values. Each measured builder ends a
running glide and reports itself (`glideOwnsEntrance`), so rule 11 can take over from it. A turnout dial's ring used to keep its old length until the next Take; it now follows. The checks
are `e2e/value-glide.spec.ts` and the updateAction case in `e2e/ograf-lifecycle.spec.ts`.
