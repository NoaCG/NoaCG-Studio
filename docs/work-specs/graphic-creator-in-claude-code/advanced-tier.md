# An advanced tier for graphics: design note (AC-9)

Written 2026-12-12 after the showcase (`evidence/showcase/findings.md`), then corrected after a
review by a session that had not written it (its findings are at the end). It ends with a
recommendation the owner can accept or reject. Nothing here is built.

Three words used below. **WebGL** is the browser feature that lets a page compute every pixel
on the graphics card. The **bench** is the part of `noacg validate` that plays a graphic in a
hidden browser and checks what it does. A **fallback** is the plainer look a graphic shows when
the graphics card is not available.

## What the showcase showed

Three demanding graphics were made inside today's contract. What they could not do is **shade
per pixel**: soft light at full resolution (the holding slate drew its ribbons at about one
eighteenth of the frame's pixels to hold the frame rate), and light that follows a turning
surface (the match-up card's highlights are keyed by hand). A third wall, blur and fades inside
a 3D scene, is a limit of CSS 3D that a shader does not lift. Depth, continuous motion and a
long operator sequence were all within reach. No graphic wanted a library.

Most of the friction was somewhere else: nothing measures frame rate, and the checks cannot
walk a graphic whose buttons are live only in some states (findings 4, 6 and 7).

## Where things stand today

- **Nothing stops a graphic from using WebGL, and nothing notices when one does.** The
  contract does not mention it (`references/contract.md`; its one "canvas" means the frame).
  The validator has no rule for it. A graphic with a WebGL shader was validated on 0.13.0 with
  0 errors, 0 warnings and "fine" on all eight engines, CasparCG 2.3 (Chromium 71) included
  (`evidence/webgl-validate.md`). This is not a feature that was shipped. It is a gap.
- **Engine verdicts are a text scan.** `src/validation/engineSupport.ts` matches CSS and JS
  syntax against the Chromium version each feature arrived in. It knows nothing about a
  graphics card.
- **Whether a playout engine has a graphics card to give is a setting, and it varies.**
  CasparCG's HTML producer has `enable-gpu` off by default, as read from its source
  (`docs/PLAYOUT_ISOLATION_RESEARCH.md`, `docs/research/editor-webgpu-vgpu-2026-09-19.md`). OBS
  has browser hardware acceleration on by default (`docs/OBS_ON_A_REAL_HOST.md`). vMix is not
  recorded.
- **Nobody has measured what WebGL does on any of them.** In particular it is not known
  whether CasparCG with `enable-gpu` off refuses WebGL or draws it slowly in software. The two
  call for different safety nets, so this is the first thing to find out.
- **Nothing measures frame rate, and nothing looks at what a canvas draws.** The bench speeds
  GSAP up twenty times in a frame placed off screen and checks text and layout. A canvas loop
  runs on the real clock there, unmeasured, and no check reads a canvas's pixels.
- **A 3D library does not fit.** Code is capped at 512 KB (`src/validation/templateBench.ts`)
  and the contract names GSAP as the only library. three.js alone is, as far as is known and
  not measured here, larger than the cap.

## The design, if a tier is wanted

This is a sketch with open holes, named as such. It is not ready to build.

**What it admits.** Hand-written WebGL on canvases inside the graphic, used as shaded
surfaces: a background, a light, a material on a panel. No library, no WebGPU, the same code
cap, the same ban on network and storage. Operator fields stay ordinary text, so field
binding, text fit and the legibility checks keep working. It would lift the first wall and
part of the second (a highlight that follows an angle, not shadows between ordinary page
elements). It does not lift the third.

**How a graphic declares it.** Somewhere the validator and a foreign host can both read.
Two candidates, not chosen: a line in `NOACG_ANIM` (but that block is optional, and `validate`
rewrites the file it lives in), or the definition object. On the way out, the OGraf manifest's
`renderRequirements` (written in `src/export/targets/ograf.ts`, today resolution and frame
rate) is the first place to look for a standard field before inventing one.

**How `validate` detects it.** Not by trusting the declaration, and not perfectly. Two layers:
a text scan for the ways to ask for a graphics-card context, and a wrapper put into the page
before the graphic's own scripts run that records every request. The wrapper has to cover
more than the obvious call: an off-screen canvas, a canvas handed off screen, a frame inside
the graphic, and a request made only in a state the bench never reaches. So this is a screen
that catches honest graphics and careless ones, as the existing safety screen is, not a
proof. Using the graphics card without declaring it is an error; asking for WebGPU is an
error either way.

**The safety net.** Three ways a tier graphic can fail on air, each needing its own check:

1. *The engine refuses WebGL.* The graphic must show its fallback. Checked by running it with
   the request refused.
2. *The engine grants WebGL and draws it in software, slowly.* A fallback never appears, the
   graphic just stutters. Checked by measuring frame time in software rendering, and the
   graphic has to switch itself to its fallback when it sees it is too slow.
3. *The graphics card is taken away mid-show* (a driver reset). Checked by forcing the loss and
   looking at what is left.

And in every case the check has to look at the picture: that the surface drew something, that
the frame is still see-through where it should be, and that the text still reads against what
was drawn. Today's checks cannot do that. Without it, "it never airs blank" cannot be promised.

**How the engines are named.** Each engine in the table gains what was measured about its
graphics card: on by default, off by default (with the setting's name), or not measured. A
tier graphic's verdict then reads, per engine, "draws as designed", "shows its fallback
unless the setting is on", or "not measured". The studio's export panel and the CLI print the
same sentence. Until the engines are measured, the honest line is "not measured".

**Frame-rate checks.** For every graphic, not only this tier. It cannot live inside today's
bench, whose frame is off screen and starved of frames. It is a separate visible page at real
speed, as `evidence/showcase/frame-rate.mjs` is: a few seconds of Take, on air and Out, the
time between frames recorded. To start it only reports. A pass mark, and how much the number
moves between machines, come after there are numbers to look at. Slowing the processor does
not slow software drawing, so the software case needs its own run in a browser started that
way.

**Fencing the default contract.** A default graphic asks for no graphics-card context; the
screen above holds that. Scaffolds never emit one. The skill teaches the tier in a reference
file of its own, read only when the user asks for a look the default cannot give. Home and
packs mark a tier graphic.

## Recommendation

**Do not build the tier now.** Do four smaller things, in this order, each useful without it:

1. **Say the truth about WebGL today.** A graphic that asks for the graphics card gets a
   warning in place of "renders on every supported playout engine": "uses the graphics card;
   not measured on any playout engine". A warning, not an error, so nothing that works today
   is refused.
2. **Measure frame rate for every graphic**, report only. This is the largest finding of the
   showcase: all three graphics had a long frame in a first Take or a Reveal, and `validate`
   saw none of it.
3. **Let the checks walk a graphic with steps and state-bound buttons** (findings 6 and 7).
   Today the states such a graphic is about are the ones not checked.
4. **One measurement on a real CasparCG**, `enable-gpu` off and on: does a WebGL graphic get
   refused, drawn slowly, or drawn well. It decides which safety net a tier would need, and it
   is the same question for anyone who already puts WebGL in a graphic by hand.

The tier would buy soft light and lit surfaces, for graphics that must still carry a plainer
look, on engines where the graphics card is a setting someone has to turn on, behind checks
that do not exist yet. The three showcase graphics do not obviously need it.

**What the owner has to do:** look at the three graphics playing (`noacg preview` on each
package; stills are in `evidence/showcase/`). If they read as premium, the tier stays parked
until a real show asks for a look the default contract cannot give. If they read as flat, say
what is missing: if it is soft light or lit surfaces, the sketch above is where a design would
start, after steps 1 to 4; if it is something else, a tier is not the answer.

No sizes are given for the steps: none was estimated with enough care to print.

## Review

A session that had not written this note checked it against the code. It confirmed the facts
about the validator, the cap, the browser and the cited docs, and found the first version
wrong or thin in these places, all corrected above:

- The safety net assumed an engine without a graphics card refuses WebGL. That is not
  measured, and a slow software context is at least as likely. A refused request alone was the
  wrong test.
- "Never a blank layer" was not supported: no check reads what a canvas draws.
- Wrapping one call misses other ways to reach the graphics card, and requests made in states
  the bench does not reach.
- The frame measurement was placed inside a bench that cannot host it, with no pass mark.
- The tier was said to be "what the showcase missed"; it covers the first wall and part of the
  second.
- "One sixteenth" was one eighteenth. OBS's default was left out. The WebGL validation had no
  receipt. Sizes ("small", "about a week") had no basis.

Its verdict: the recommendation not to build the tier stands; the tier design needed
rethinking before being offered as the design to build. It is now offered as a sketch.
