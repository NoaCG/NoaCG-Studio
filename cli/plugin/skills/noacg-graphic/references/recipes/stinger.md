# Recipe: stinger

What a transition over a cut has to do, beyond what the brief says. The look stays yours.

## When to use it

A stinger, a wipe, a replay bumper: a full-screen moment of about two seconds that hides the change
from one picture to the next. The switcher plays it, so it leaves NoaCG as a movie
or a row of pictures (`noacg stinger`). Not a title card or an opener, which people are meant to read.

Start from `noacg types transition`: its machine clears the graphic by itself. Its designs are a
start for the timing; the look is made for this show.

## What the operator does live

Nothing but the cut. The mixer starts the stinger, changes the picture behind it on one frame
and carries on. There is no Out, and nobody types into it during the show.

## Fields

- **Label**: one or two words at most ("REPLAY"). Leave it out when the mark is enough.
- **Logo**: the show's or the team's mark. It drives the transition; never on a plate of its own.
- The values are drawn into the movie. For another team or sponsor, write another movie with
  `--data`.

## Buttons

None beyond Take. The graphic must clear itself, or `noacg stinger` refuses it.

## The movie

Ask which mixer it is for and what that runs at (`1080p50`, `1080i50`): the kind of file, the size
and the rate follow. A show at 29.97 or 59.94 is never written as 30 or 60. For an ATEM ask the exact model, since some take no stinger.

`noacg stinger ./my-stinger --for obs --video 1080p50 --out ./my-stinger.mov --sound ./whoosh.wav`
draws every frame, and writes nothing unless:

- the first and the last frame are empty, so it grows out of the picture and leaves it;
- the whole picture is hidden for at least five frames in between, corners included, by a solid
  colour: a panel at 94% lets the cut show through;
- it clears itself. Two seconds is the aim, three the limit.

For an ATEM or vMix `--out` is a folder of pictures. An unknown name lists the mixers; for one not
there give `--format`, whichever its manual names. Never an MP4: it has no transparency.

Keep something moving while the picture is covered: a stop there reads as a fault. Look at the
picture of its moments beside the movie before you hand it in. A stinger needs its sound: the
user's own or one you made, a 16-bit WAV no longer than the stinger. `--silent` only on request.

## Offer unasked

- The setup lines the command prints, copied word for word: each program counts to the cut in its own
  way, so never work the number out from the cut frame.
- For any mixer but OBS and CasparCG: say that the files follow the maker's manual and that nobody
  has tried them on the mixer itself, so load them before the day of the show.

## Check in `noacg inspect` before hand-in

- No buttons beyond Take, Update, Next and Out, and no more than a label and a logo as inputs.
