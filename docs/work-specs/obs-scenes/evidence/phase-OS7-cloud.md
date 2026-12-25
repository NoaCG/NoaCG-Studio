# OS7: Real OBS rehearsal, the rows a cloud machine can do

The checklist and its row numbers are in `phase-OS6.md`. Run on 25 December 2026 against a local
stack and dev server of this repository (not the production site), with an invented bracket feed.

- OBS 32.2.2 on Linux, 4 processors, software rendering, browser source hardware acceleration off,
  1080p30. Companion 5.1.5 with the released NoaCG module 0.4.1.
- Pictures were read from OBS itself (its recording or its own screenshots), not from the browser.

| Row | Result | What was measured |
| --- | --- | --- |
| 1 | pass | Every scene cut to; each row reads Program 0.3 to 0.4 s after the cut and is ticked |
| 2 | pass, 0 old frames | 10 direct Cuts, 542 recorded frames, none old or empty. The same test on two separate sources found old frames, so the measurement can see them |
| 5 | pass after a repair | 4 runs of Select, Take and Out by Companion key and 6 dock presses: picture in 0.1 to 0.6 s. In 2 min, In 5 min and Set reach the picture. The current match picked in the dock did not, see below |
| 6 | pass after a repair | Network off: loaded links keep their picture. Refreshed, the source is empty; the fallback group shows in 0.1 to 0.2 s. Its words were wrong, see below |
| 7 | pass | Renderer killed 5 times: graphic back 1.3 to 1.6 s after the refresh. The row says Preparing until about 11 s (#4419, since repaired: Ready with the graphic) |
| 8 | pass | OBS restarted: graphics back in 5.5 s, dock signed in at 5.9 s, every row Ready at 18 s |
| 10 | pass | Feed paused 25 s and failing 40 s while its values changed: the picture did not move. It followed after Resume and when the feed came back |
| 11 | pass | Not yet seen to Seen; Preview and Program follow Studio Mode; a killed source reads Not answering in 0.4 s; a refresh brings Ready |
| 12 | pass after a repair | Group per scene from the Settled package, network off, browser caches deleted, OBS started: placed and settled with fonts and the logo image |
| 13 | pass | Added to a scene off program: on, settled, 11 and 17 s after its publish began. Added to the scene on program it is held and the page says so, as designed. Taken out by hand, it stayed out after the next publish |
| 14 | pass | Quarter-finals, Semi-finals, Final, from a feed that lists the final first |
| 16 | pass | Dock 310 px wide, nothing past its edge. With the pointer over it, 6 cuts moved no control; with the pointer away the program scene's block opens and moves up |
| 17 | pass | The dock took nothing until Use panel here, then answered Companion in 0.2 s; the production page says Live dock answers |

Found and repaired with this note:

- #4417. A match picked in the dock wrote the production's data, but no field is bound to the pick, so the
  page reading the source was never told. The picture kept the old match, for 31 s and until some
  other value moved. The reading page now reads the data beside each read of the feed: 8 to 9 s
  with a 10 s feed.
- #4418. A Settled file loaded with the design's sample words, not the show's. It now carries the cue's
  words and the connected values at export.
- A direct Cut between scenes with their own sources showed 1 to 4 frames without graphics, because
  OBS drops a hidden source's picture when hardware acceleration is off. Through Studio Mode
  preview there were none. The guide says so now. The first cut after a source is refreshed while
  hidden can blink for up to 12 frames; a plain test page does the same, so that is OBS's own.

Not proven here: Windows and macOS, browser source hardware acceleration, 60 fps, encoding load
while streaming, the production site itself, and a real Stream Deck (keys were pressed through
Companion's own address). Rows 3, 4 and 9 need the event's stinger and graphics and a Stream Deck.
