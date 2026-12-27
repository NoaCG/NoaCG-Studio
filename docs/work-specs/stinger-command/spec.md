# noacg stinger - a transition graphic as the file a mixer plays over a cut

## Problem and authority

A transition graphic plays in a browser. A mixer needs it as a file it can start itself, with the
picture hidden on the exact frame it changes behind it. `noacg stinger` draws the graphic frame by
frame on the user's own computer, refuses one that would show the cut, and says how to set it up.

Authority: owner decisions of 2026-12-26 (OBS and CasparCG first, transparent always, other mixers
through Companion) and 2026-12-27 (stingers are the next part to build). The look of a stinger is
held to `docs/NOACG_VIDEO_PLAN.md` 2.2 to 2.5.

## Frame rates (decided before the file format settles)

23.98, 29.97 and 59.94 are short names. The true rates are 24000/1001, 30000/1001 and 60000/1001.

- **R1. A rate is an exact fraction everywhere it counts**: in the movie's time scale, in the time each
  frame is drawn at, and in the length the sound is compared with. A decimal is only its name.
- **R2. Eight rates**: 23.98, 24, 25, 29.97, 30, 50, 59.94, 60. The three fractional ones may also be
  written 23.976, 24000/1001, 30000/1001 or 60000/1001, because programs differ. Any other rate is
  refused with the list. Nothing is rounded to a neighbour: 30 is never written as 29.97, nor the
  other way round.
- **R3. The cut is a frame of the movie**, and each program is told it the way it counts. The table below
  says how. A setup line is never derived from the frame number anywhere else: `--json` carries the
  finished lines as `setup`.
- **R3b. The cut stands in the middle of the cover**, or a quarter of a second into a long one, so that a
  program that is some frames early or late still cuts under it.
- **R4. Every frame lasts the same.** The movie has one duration for all frames (1001 ticks at 60000 a
  second), so a long file does not drift. Each frame is drawn at its time rounded to a whole
  millisecond, counted from the start, because the page's clock has no finer step: at most half a
  millisecond off, and never adding up.
- **R5. The sound keeps its own samples.** It is not stretched or resampled. One that is longer than
  the stinger is refused.
- **R6. `--json` gives the rate both ways**: `fps` as the name and `rate` as the fraction, "60000/1001".
- **R7. Interlaced** is written as whole frames at half the field rate: 1080i59.94 is 30000/1001.
- **R8. When neither `--video` nor `--fps` is given** the rate is 50, and the command says that it was
  not given.
- **WebM** stores times in whole milliseconds by its own rules. The frames, their number and the rate
  written in it are right. OBS reads WebM too, but the command gives OBS the lossless movie.
- **Unchanged:** `src/model/projectFormat.ts` keeps 25, 30, 50 and 60. A NoaCG graphic moves by time, not
  by frame, so the rate belongs to the show it is drawn for and not to the graphic.

## How each program counts to the cut

Measured by playing a numbered movie with no cover, so that the recording says which frame of it was up
when the picture behind changed (`cli/scripts/stinger-proof/prove.mjs`).

| Program | What was asked | What it did |
| --- | --- | --- |
| OBS 32.2.2, point type "Frame" | frame 60 of 92 at 50 | cut on 65 or 66 |
| OBS 32.2.2, point type "Time" | the time of a frame, at 23.98, 25, 50 and 59.94 | cut three OBS frames before it, every time |
| CasparCG 2.5.1, 1080p | frame 60 at 50, 30 at 25 | exactly that frame |
| CasparCG 2.5.1, 1080i50 | 30 | cut on frame 15: it counts fields |

- OBS takes "Frame" as a share of a length it has made 250 ms longer (`transition-stinger.c`), so the
  error grows through the movie. "Time" divides by the same length, and that cancels. What is left is
  that OBS shows a movie three of its frames after it starts to count. The setup line therefore says
  "Time", and the time of the frame three later.
- For CasparCG on an interlaced channel the number is doubled. `--video` says that it is one.
- An ATEM and a vMix are told the frame as their manuals write it. Nobody has measured one.

With the printed setup, on Windows on 2026-12-27: OBS at the four rates and CasparCG at the four and at
1080i50 changed the picture on exactly the wanted frame, 54 times of 54, and showed every frame.

## What is refused, and nothing written

A first frame that already shows something; a picture never fully covered, down to one pixel inside it;
a cover that is not solid; a cover shorter than five frames; a graphic that does not clear itself; a
value for a field the graphic does not have, or a picture that is not in its package, because the values
are drawn into the file for good; a sound that is longer than the stinger, or has more than 48000 samples a second; no word on sound (`--sound` or `--silent`); a mixer that plays no
stinger; a size or length the mixer does not take. The outermost pixels are not judged, because a
browser draws them soft.

## Acceptance criteria

- **AC-1** At 23.98, 25, 50 and 59.94 the file says its rate as the exact fraction, holds every frame
  drawn, and its sound is as long as the one given, to the sample.
- **AC-2** In real OBS and real CasparCG on Windows, at each of those four rates and in CasparCG also at
  1080i50, a numbered movie with no cover shows the picture change on the wanted frame, or at most two
  beside it, six times of six. The wanted frame is late in the movie, where a growing error shows. The
  program runs at the movie's rate.
- **AC-3** The cut the command picks has at least two covered frames on each side.
- **AC-4** A rate that is not in the list is refused with the list; the other spellings give the same file.
- **AC-5** Outside the graphic the movie is transparent.
- **AC-6** A graphic that shows the cut is refused in plain words, with a picture of its moments, and no
  movie is written.
- **AC-7** The setup lines give the cut as that program counts it, and for CasparCG LOADBG, PLAY and the
  channel's format.

## Out

A button in NoaCG Creator (its own part, after this). Trying it on a real ATEM or vMix. An FFmpeg of our
own: ProRes and WebM need the user's.
