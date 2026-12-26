# Recipe: stinger

What a transition over a cut has to do, beyond what the brief says. The look stays yours.

## When to use it

A stinger, a wipe, a replay bumper: a full-screen moment of about two seconds that hides the change
from one picture to the next. The switcher plays it, so it leaves NoaCG as a movie
(`noacg stinger`). Not a title card or an opener, which people are meant to read.

Start from `noacg types transition`: its machine clears the graphic by itself. Its designs are a
start for the timing; the look is made for this show.

## What the operator does live

Nothing but the cut. OBS or CasparCG starts the movie, changes the picture behind it on one frame
and carries on. There is no Out, and nobody types into it during the show.

## Fields

- **Label**: one or two words at most ("REPLAY"). Leave it out when the mark is enough.
- **Logo**: the show's or the team's mark. It drives the transition; never on a plate of its own.
- The values are drawn into the movie. For another team or sponsor, write another movie with
  `--data`.

## Buttons

None beyond Take. The graphic must clear itself, or `noacg stinger` refuses it.

## The movie

`noacg stinger ./my-stinger --out ./my-stinger.mov --sound ./whoosh.wav` draws every frame, and
writes nothing unless:

- the first and the last frame are empty, so it grows out of the picture and leaves it;
- the whole picture is hidden for at least five frames in between, corners included. What covers it
  is a solid colour: a panel at 94% lets the cut show through;
- it clears itself. Two seconds is the aim, three the limit.

Keep something moving while the picture is covered: a stop there reads as a fault. Look at the
picture of its moments beside the movie before you hand it in.

`--fps` is the show's frame rate: ask, or take the one the user's program runs at. A stinger needs
its sound. Use the user's own file or one you made, as 16-bit WAV no longer than the movie, and
give `--silent` only when the user wants none.

## Offer unasked

- The setup lines the command prints, copied into the report with the cut frame.
- vMix and ATEM: say that only OBS and CasparCG are tried.

## Check in `noacg inspect` before hand-in

- No buttons beyond Take, Update, Next and Out, and no more than a label and a logo as inputs.
