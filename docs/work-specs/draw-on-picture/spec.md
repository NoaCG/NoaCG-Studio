# Draw on a picture

Status: step 1 agreed on 28 December 2026. Later steps each need their own approval.

## Problem

A person who explains a moment of a game, a map or a photo wants to freeze the picture, draw on it and
show it. A production can hold prepared pictures, but nothing can be frozen from a video source and
drawn on during a show.

## Authority

28 December 2026: Mirko approved step 1, a page at an address nothing links to, after a trial page. The
first job is a try of that trial page on a real Windows computer and a Mac: a mixer must receive the
picture window after a Take, also when the window is covered.

## Goal

One person freezes a picture, draws on it with a mouse, finger or pen, and a second browser window
shows the finished picture. The video mixer takes that window as a source, by window capture or from a
second screen, and decides when viewers see it.

## Not in step 1

Saving, a cue in the rundown, NoaCG's own output, sending anything to a server, marks over running or
paused video, a tablet as the pen, reading a mixer directly, recording video, a switch in Setup.

## What stays unchanged

ProductionPage, the output page, the control log, publishing, saved data and every existing route. No
migration. The code is a folder of its own, loaded only by its route.

## Rules

Derived choices, all reversible.

### The picture

- R1. Three ways in, in this order on the page: Camera (any video input the browser lists, with a pick
  when there are several), Share a window, Paste or open a picture. A refused or missing source says why
  in one line and changes nothing else.
- R2. The live picture is only on the drawing page. Freeze (button, or Space when no field or button has
  the focus) copies the current frame at the source's full size, at most 3840 wide.
- R3. "Trim" sets the edges of a shared window once. It is used for every later freeze of the same
  source size, and dropped when that size changes, with one line that says so.
- R4. A source that ends (unplugged, sharing stopped) leaves the frozen picture, the marks and the
  picture window as they are, and the page says that the source ended.

### Drawing

- R5. Tools: Circle (press in the middle, drag out), Arrow (press at the start, drag to the tip), Free
  line, Tidy my drawing (the page guesses circle or arrow and keeps anything else as drawn). A drawn mark
  can be moved, changed and deleted. Undo, Clear, four colors. One pointer draws at a time; a second
  finger or a palm is ignored.
- R6. A new freeze starts with no marks. The marks of the frame before are gone; nothing asks.

### The picture window

- R7. It is a small page of its own, `#/draw/picture`, opened apart from the drawing page (`noopener`),
  so a crash of the drawing page does not take it along. The two talk only inside the browser, over a
  BroadcastChannel. It holds the still, its marks and the time of the Take,
  and draws the marks itself.
- R8. What it shows changes on exactly two presses: Take (this frozen picture with these marks) and
  Marks off (the picture it already holds, without its marks). Freeze, drawing, Undo, Clear, a new or
  ended source, Trim, opening it again, and closing, reloading or crashing the drawing page never change
  it. One exception: a picture window that was itself reloaded asks for what it held, and is given
  exactly that again by the drawing page, with the same time. The window keeps only the number of its
  Take in `sessionStorage`; a window with no such number (new, or opened after one was closed) stays
  black until the next Take. A drawing page that starts first copies the stills, the shown state and the
  number from the window, or it would have nothing to give back. Without a drawing page it stays black.
  Both pages are page loads of their own that never open the library: a sign-in or sign-out in another tab
  reloads every page that has it open. An open studio page whose address becomes `#/draw` loads anew, after any
  question about unsaved work and only when that work is saved.
- R9. Take is shut while an opened or pasted picture loads, so a quick press never sends the one before it.
  The picture or source chosen last wins over one that is still loading or waiting for permission. Space and Enter never press Take or Marks off, also when that button was clicked last.
- R10. The still is made into a file at the freeze, so a Take waits for nothing on the drawing page. A Take is prepared whole and then put up in one drawing step: no half picture, no empty frame. The
  picture window answers with the number of the Take it put up. With no answer in two seconds the page
  says "The picture window did not answer", never that it worked; a late answer corrects the line. The
  answer is sent at once; that the picture is up is said only when a frame of it was painted, which a
  browser does not do in a covered window.
- R11. "Open the picture window" opens one when none answers. When one answers, the page says it is open
  and opens nothing. When several answer, each shows the same Take and the page says how many are open.
  When none answers after opening, the line says to allow pop-ups for this address.
- R12. A new window is black. A double-click in it switches full screen, handled by the window itself. It
  shows no text, controls or pointer, and none of the app's own notices, banners or dialogs: it is drawn
  without the app shell. When the still is not 16:9 the rest is black. Outside full screen
  a mixer may also capture the title and address bar, so the drawing page says while that is so: "Not in
  full screen. Double-click the picture window, or crop it in your mixer."
- R13. Take and Marks off are shut while no picture window answers, and while one that answers says it
  is not painted (`visibilityState`, or no animation frame for 0.7 seconds): "The picture window is covered. Leave a part of it showing." Chrome
  stops painting a window that is completely covered or minimised, so the mixer would keep the old
  picture and get the new one at a later moment that nobody pressed. On a Mac the page was once still
  called visible then, so the frames decide, and a Take counts as up only when a frame of it was painted. A picture that is put up while the
  window is being covered is said to be uncertain, not done.
- R14. The drawing page shows a small copy of what the window says it holds, with the time of the Take,
  headed "In the picture window". It never says "On air": the page cannot see the mixer.
- R15. The picture window keeps the screen awake while it is visible, and asks again when it comes back.
- R16. One drawing page of a browser sends. A second one loads shut and says that another page is
  drawing, with "Take over here". The one that lost says the same, with the same way back. Loading a
  page never takes over by itself.
- R17. An automatic reload after a deploy waits (`holdReload`) on the drawing page while a picture is
  frozen, and in the picture window while it holds one.

### Privacy

- R18. Pictures and marks stay in the browser's memory. Nothing is stored, sent or put in analytics or
  error reports. The camera and the shared window stop when the page closes or another source is chosen.

## Failure cases and what airs

| What happens | The picture window | The page says |
|---|---|---|
| The network goes | unchanged | nothing, the page needs none once loaded |
| The drawing page is reloaded, closed or crashes | unchanged | what the window holds, once it is open again |
| The picture window is reloaded | black for a moment, then the same picture | nothing |
| The picture window is reloaded with no drawing page | black | "The picture window is empty" |
| The picture window is closed | the mixer loses its source | the window is closed, Take is shut |
| Escape in full screen | the title bar shows on that screen | the picture window is not in full screen |
| The window is completely covered or minimised | the mixer keeps the old picture (minimised: black) | that it is covered; Take is shut |
| The source is the programme picture | an old drawing can be frozen again | the guide says to use a clean feed |
| Another tab signs in or out | unchanged | nothing |
| A sleeping screen | kept awake while the browser allows it | nothing |

## Acceptance criteria

### AC-1: The picture window changes only on Take and Marks off
A browser test does every other action of the page after a Take and compares the window's pixels.

### AC-2: A Take puts up the frozen picture and the marks together
Same test: size of the still, a pixel inside a mark, a pixel outside, and no empty frame between two Takes. Also: with no answer the page does not claim success (R10).

### AC-3: Opening again, reloading and closing are safe
Same test: R8's exception, R9, R11, R13, R14 and R16, with the drawing page crashed as well as reloaded,
two picture windows, and a fresh browser profile, where the app would show its notices (R12).

### AC-4: The tools draw what the hand meant
A Node test holds the strokes of a real first try and the edge cases: a short press, a stroke out of the
picture, a circle drawn backwards, an arrowhead drawn apart.

### AC-5: A source that is refused, missing or ends never touches the window
Browser test with a simulated camera, and Trim across a size change.

### AC-6: Nothing leaves the browser
Browser test: after loading, no request of a whole round of use carries picture or marks, by its body and address.

### AC-7: Real mixers receive it
Seen on 28 December 2026 with OBS 32.0.4 and Chrome 159 on Windows Server 2025: 8 of 8 Takes arrived within
110 ms with the window in front or in full screen, and 12 of 12 with as little as 10 pixels of it showing
beside another window; 0 of 16 when it was completely covered or minimised, while the window itself
reported "hidden". OBS's older BitBlt method showed black.
The same try with this page itself, window capture on Automatic, on six machines: 420 of 420 Takes arrived
within 116 ms, in front, in full screen and with 60 or 10 pixels showing, also when Take was pressed the
moment it opened after a new picture. Take was shut while the window was completely covered. An earlier
round found a quick Take sending the picture before (R9) and a Take that waited 1 to 7 seconds for the
browser to be idle (R10); both rules come from it.
On Windows and on a Mac, with OBS: Take arrives with the picture window in front, covered, on another
desktop and in full screen on a second display. What does not work is said on the page or in the guide.
On a Mac with OBS 33.0.3 and Chrome 159 the trial page behaved the same: followed in front, 97 % covered and in
full screen (0.2 to 0.3 seconds), not followed when completely covered, minimised or on another desktop.
Full screen gave a white strip of 32 lines at the top. The page itself, tried there the same night: 12 of 12 Takes arrived with a half down to 10
pixels of the window showing, and one in front and one in full screen, each within 0.4 seconds. Completely covered, Take and Marks off shut after 1.1 seconds
with the reason, OBS kept the old picture, and Take opened again within 0.1 seconds of uncovering. A part outside the
screen does not count as showing. Not tried there: a camera, a shared window, a second screen. The page's own help names the Mac's permission,
the order of opening, the strip and the pointer. A second mixer is tried when one is at hand. From the press of Freeze to the picture in the mixer, with
two circles and an arrow, 15 seconds or less in 9 of 10 tries after five minutes of practice.

### AC-8: Existing pages are unchanged
The production page and the output page load no code of this page, shown by the built files. Checked on 28 December 2026: the two pages are files of their own, and neither the output page nor the studio page names them for loading. The routes load with `lazy()`.

## Later steps, not approved

2. Marks only, over a picture that is paused in the mixer, through an output link of their own: they
   end by themselves after a set time, decided by the output; strokes of an older freeze are refused;
   the ordinary output leaves them out; All out clears them. Reuse the scene link's scope where it fits.
3. A tablet as the pen.

Idea, left for now on 28 December 2026: go back a few seconds. The page would keep small copies of the live
picture in memory, about ten a second for ten seconds, and a slider after Freeze would pick one of them.
Nothing would be recorded to disk. It needs a trial of memory use and sharpness first.
