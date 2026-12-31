# Getting NoaCG graphics on air

The setup guide for the playout side: **CasparCG**, **OBS Studio**, **vMix**, and **SPX
Graphics**. It is written for the person configuring the playout machine, not for someone
working on this codebase — the internal contracts live in `docs/CLOUD_PLAYOUT.md` (the browser
output), `docs/CONTROL_LAYER.md` (operator surfaces) and `docs/SPX_TEMPLATE_FORMAT.md` (the SPX
template contract).

Every route below renders the same graphics. Nothing here is a different product tier, and none
of it costs anything.

## 1. Pick a route

There are three ways a NoaCG graphic reaches a video mixer, and the honest way to choose between
them is "what does this venue's network look like?".

| Route | What you point the playout at | Use it when |
|---|---|---|
| **NoaCG Cloud Output** | one persistent URL, `…/output?production=<slug>` | The playout machine has internet. One URL, loaded once, for the whole production. Operators drive it from anywhere, including a phone. |
| **Self-hosted output** | your own copy of the exported package, served by you | You want the cloud operator workflow but the pages on your own hosting. |
| **Portable export** | a downloaded folder or single file, played from disk | Closed networks, archives, or anywhere you need the graphic to work with no network at all. |

The first two are the same production operated over the same command log; only where the page is
hosted differs. The third is a self-contained file — fonts, images, GSAP and all — that plays
from `file://`.

**A production is not the same thing as a graphic.** One graphic is one template; a *production*
is a pool of graphics plus a cue rundown, and it gives you **one output URL for all of them**.
Each graphic in the pool is its own layer, and several can be on air at once — a bug, a lower
third and a ticker together. If you only ever need one graphic on screen, a portable export is
simpler.

## 2. What every browser-based playout needs

These four apply to CasparCG, OBS and vMix alike.

- **Transparency.** Every NoaCG page is transparent by default; you do not need to set a chroma
  key, and you should not. If you see a black or white box behind the graphic, something in the
  host is forcing an opaque background — check its "custom CSS" / background settings first.
- **Match the resolution exactly.** Graphics are designed in real pixels (1920×1080 unless you
  chose otherwise). Set the browser source to the same numbers. The output page letterboxes
  itself into whatever size it is given, so a mismatch does not crop — but it does scale, and
  scaled text is softer than text rendered at its own size.
- **Do not scale the source afterwards.** Resize the *source*, never the resulting layer.
- **Frame rate.** Set the browser source's FPS to the channel's. Motion is authored in seconds,
  so it plays correctly at any rate, but a browser source running at 30 in a 50 Hz channel
  judders in a way that looks like the graphic's fault.

## 2a. Pictures on air

A production often needs a still on screen - a holding slide, a photo of the person being
interviewed, a sponsor card, a scanned rules sheet. You do not need a template for that, and you
do not need to open the editor.

On the production page, **"＋ Add pictures…"** beside the graphics pool takes image files
straight from your machine. Each picture becomes its **own cue** in the rundown, named after the
file, and you air one exactly like any other cue: select it, ⟳ Take, ■ Out. It fades in and out
full-frame over whatever is behind it.

**One picture graphic per production, and that is on purpose.** However many pictures you add,
they all live on a single generated graphic occupying a single playout layer - so taking picture
3 while picture 1 is up **replaces** it. Pictures never stack, never end up hidden behind one
another, and never need a separate layer each. If you want two stills on screen at once, that is
a design with two slots, not two picture cues.

**Twenty pictures per production.** That ceiling is real, not a taste limit: every picture is
embedded into the production's published output, which the renderer and every operator page load
in full. Uploads are downscaled to the frame's own size before being stored, which puts a
production at roughly 15 MB at the limit - heavy but workable. A show that needs more stills than
that wants a media server or a playlist, not more cues here.

Two practical notes:

- **A picture added to a published production reaches the playout on the next publish.** The
  output is pinned when you publish it, so re-publish after adding stills - the upload says so
  on screen too.
- **SPX has no picture player either**, so this is not a NoaCG limitation being worked around.
  The SPX answer to "put a still on air" is the same shape: a template with a file-list field
  pointed at a folder on the SPX machine, and someone copying files into `ASSETS` beforehand.
  Uploading here is that step, without the file copy - and it works identically on the cloud
  output URL, in an exported package, and through the SPX template file of §6a.

## 3. CasparCG

CasparCG plays a web page through its **HTML producer**.

### Which version you have matters

| Server | Bundled browser engine | Consequence |
|---|---|---|
| **2.3.x** (the older LTS / teaching install) | CEF 3.3578 = Chromium 71 (measured 2026-09-10 on the `v2.3.3-lts-stable` download) | **Old, and not what designs are built against.** It rejects JavaScript syntax that every current browser accepts, and drops modern CSS silently. See below. |
| **2.4.x** | CEF 117 | **The oldest version NoaCG supports.** Nothing special to do. |
| **2.5.x** | CEF 142 | Current (measured 2026-08-07). |

**On 2.3.x, a page that is too modern does not degrade — it dies silently.** The layer goes on
air showing nothing, and the reason is a `SyntaxError` in a log you have to go looking for. We
hit exactly this on a real 2.3.2 server: the output page was rejected outright with
`Uncaught SyntaxError: Unexpected token ?`, because optional chaining (`?.`) needs Chromium 80.

NoaCG builds for that engine on purpose — the browser output page and everything it loads are
compiled down, and the page carries shims for the APIs 2.3.x lacks. **You do not have to do
anything about this**; it is recorded here because if you write your own template code, or edit
an exported one, the same bar applies to what you write.

If you can choose, run 2.4 or newer. If you cannot, the live route still works on 2.3.x, and
one CSS feature that engine lacks is handled for you: flexbox `gap` (Chromium 84) is parsed and
then ignored there, so a scorebug would air as `HOME3` instead of `HOME 5`. Every export and the
output page carry a small script that puts those gaps back as margins on that engine and does
nothing on any newer one. What is NOT handled is listed in the next section: a design that uses
`color-mix()`, the `inset` shorthand or `backdrop-filter` still renders differently on 2.3.x,
and the export screen tells you which of those your graphic uses.

### The graphic's own CSS is a separate question, and the studio now answers it

Compiling the JavaScript down does not help a **stylesheet**. A CSS declaration an old engine
does not understand is dropped in silence, and what it was painting simply is not there — a
panel background, the spacing between rows, a chip behind each answer. Nothing errors, so the
graphic looks like a design mistake rather than an engine limit. Two catalogue designs were
found on air that way on 2026-08-06.

So every export screen carries a **Playout compatibility** section: one line per playout system
saying whether the graphic renders as designed there, and a "what exactly does it use?" list of
the declarations involved, with the version each one needs. It is measured from the graphic's
own emitted code, so it is right for a template you edited yourself too. It never blocks an
export — a graphic that needs Chromium 111 is completely correct in SPX, in a current OBS
(measured at Chromium 127) and in CasparCG 2.4+. It is **not** correct on an OBS or vMix that
has not been updated since 2023, both of which embed a Chromium 103 engine. The per-system list
on that screen is what tells you which case you are in.

**Which CEF does my server actually have?** The version string does not settle it: the
official 2.3.3 LTS download answers `VERSION` with `2.3.2`, and a server built by someone else
can carry any CEF. Load the production's output URL with `&debug=1` and read the `engine:` line
on the status readout, which is the browser doing the rendering, reporting itself.

Maintainers: `node scripts/engine-floor.mjs` sweeps the whole catalogue against a chosen engine
(`--engine casparcg-24`, `--chromium 80`) and reports per design and per declaration.

### Playing the cloud output URL

```
CG 1-20 ADD 1 "https://<your-noacg-host>/output?production=<slug>" 1
```

- `1-20` is channel 1, layer 20 — use whatever layer your rundown expects.
- The URL is a **capability**: anyone holding it can render the production, so treat it like a
  password. It does not let the holder operate the show.
- Load it **once**, at the start of the production, and leave it up. Graphics are cued by the
  operator over the command log, not by re-adding the layer.
- Add `&debug=1` while setting up to get a status readout on screen (connected, graphics
  loaded). Take it off before air — it draws over the picture.
- The page recovers by itself. If the machine loses the network, or you restart the layer, it
  rebuilds whatever was on air, without replaying the animations on screen.

### Letting NoaCG load the layer for you: NoaCG Bridge

The command above is the whole live link, so NoaCG can send it instead of you typing it into the
CasparCG Client. A browser cannot open a raw TCP socket and AMCP is one, so a small program on the
machine you operate from holds it: **NoaCG Bridge**. Download NoaCG Bridge (the link is
under Settings -> Playout, and it leads to the newest release on the repository's GitHub Releases
page) and double-click it; there is nothing to install. It opens a page that pairs your browser
with one click and then finds a CasparCG on the same computer: for one on another computer, enter its address once, and the
Bridge remembers it, so the next pairing connects by itself. **Settings -> Playout** then holds one
server for the whole studio, and the production's Playout panel grows a **CasparCG output** row
with **Load** and **Unload**: one press each, nothing to choose. The output plays on channel 1,
layer 20 unless you change it under **Channels and layers** in Playout settings, which stays folded
away until you open it or your studio already uses other values. The row's tooltip names the
channel and layer it sends to. The Bridge listens
on `127.0.0.1` only; CasparCG itself may be any machine on the studio network, exactly as with
the Client, and nothing is exposed to the internet. **Test connection** round-trips a real AMCP
`VERSION` and shows the server's own version string; **Connect** beside it does the same and has
the Bridge remember the server, and in a production's Playout settings **Load** sits beside
them.

With the Bridge paired, the rundown's foot gains **From the playout server…**: the templates and
clips already in the server's own folders, listed as the server lists them, added as cues beside
the production's graphics. A server template is taken with its field values, updated, stepped and
taken off; a clip rolls, pauses, resumes and stops, on layer 10 below every graphic. The file
stays on the server; only its name is stored. The list needs the server's media scanner
(`scanner.exe` beside CasparCG on Windows, a separate process on Linux); without it the picker
says so and still takes a typed name.

Two practical notes:

- On the hosted studio, Chrome asks once whether `noacg.studio` may reach your local network.
  The pairing page says so before you click, and the answer sticks. A self-hosted NoaCG on the
  studio LAN is never asked. Safari goes through a small window
  that pairing opens (`docs/BRIDGE.md` §1e).
- Everything works without any of this. `noacg caspar play --url "<output URL>"` sends the same
  command with no browser involved at all, and loading the URL by hand in the CasparCG Client
  remains exactly as supported as it was.

Full detail, including what was measured and what is deliberately not built: **`docs/BRIDGE.md`**.

### Playing an exported file

Export a graphic with the **CasparCG export** target and you get one self-contained `.html`.
Drop it into the server's `template` folder and load it as a normal HTML template:

```
CG 1-20 ADD 1 "<template-name>" 1 "<templateData>…</templateData>"
CG 1-20 PLAY
CG 1-20 NEXT
CG 1-20 STOP
```

Field data arrives through the usual `templateData` shim, in either JSON or XML form. The file
needs no network at all — fonts and images are inlined.

### Which field is which (FIELDS.md)

A CasparCG client sends values by **id** — `f0`, `f1`, … — and nothing on its screen says what
they mean. So every exported package (all six targets, and both production flavours) ships
**FIELDS.md**: each field's id, its name, its type and its default, plus paste-ready JSON and
`componentData` payloads built from that graphic's own ids. A production package's root
FIELDS.md lists every graphic with the playout layer it was assigned. Keep it open beside the
client; it is the only place the two vocabularies meet.

## 4. OBS Studio

1. **Sources → + → Browser**.
2. For the cloud output: paste the `…/output?production=<slug>` URL.
   For one exported graphic: drag its `.html` into OBS. It fits itself to OBS's canvas, so skip
   step 3. For new words, export again and choose the new file under **Local file**.
   From the overlay's zip: tick **Local file** and pick the `.html`.
3. Set **Width** and **Height** to the graphic's own resolution (1920 × 1080 unless you chose
   otherwise), and **FPS** to your channel's.
4. Leave the background alone — the page is already transparent.

OBS-specific notes (the dock, local-file and refresh behaviour below was measured on OBS 32.2.1,
`docs/OBS_ON_A_REAL_HOST.md`):

- **"Shutdown source when not visible"** will tear the page down every time you hide the scene,
  which throws away a cloud output's connection and forces a full rebuild on the way back. Leave
  it **off** for a production output.
- **In OBS an exported overlay plays its entrance when its source goes on program**, not when
  the page loads, and resets when the source leaves program, so every cut to the scene plays the
  entrance again. OBS loads a browser source when the scene collection opens, which is why a
  load-time entrance would run off air. The overlay follows OBS's `obsSourceActiveChanged`
  (on program) rather than `obsSourceVisibleChanged`, because in studio mode a scene on preview
  is visible but not on air; a page that loads while shown starts at once, and plays again if
  that was only a preview. Once the panel or the relay plays or stops it, cuts no longer move
  it, so a cut never undoes the operator's Take or Stop. Outside OBS it still plays on load.
  **Use a Fade, not a Cut, into a scene with a NoaCG overlay**: on a Cut back, OBS shows the
  graphic's last on-air frame for exactly one frame before the entrance starts (10 of 10), and
  the page cannot clear it; with a 300 ms Fade the old frame never got past 9% opacity, and
  turning off browser hardware acceleration did not remove it (OBS 32.2.1 at 30 fps,
  `docs/OBS_ON_A_REAL_HOST.md` §11). Showing a hidden source in a scene already on program has
  the same frame. Overlays exported before 2026-10-01 play on
  load: for those, tick **"Refresh browser when scene becomes active"**, and OBS reloads the page
  as the scene goes on program. The cloud output and a relay-driven source wait for a command
  instead of playing by themselves.
- The overlay's zip ships a **local relay + launcher**: double-click
  "Start controller.cmd" (Windows) or "start-controller.command" (macOS; Linux
  `./start-controller.sh`). It serves the folder at `http://localhost:<port>/`, opens the
  operator page, and relays every command through an ordered log, which reaches a graphic in
  OBS or vMix whichever page the operator uses. Point the browser source at the graphic ON
  that address (not the file on disk) and operate from the panel. For a production, use the
  addresses the launcher and GETTING-ON-AIR.md list, which end in `?stream=program`: at its plain
  address every graphic goes on air by itself with sample text. Fully offline. Windows needs no
  install (PowerShell is part of it). A Mac refuses the downloaded launcher at the first double-click
  and may have to install python3 with Apple's command line tools, so start it once before the show
  day; GETTING-ON-AIR.md has the steps, and "Move to Trash" is not one of them.
- **Operate from inside OBS with a Custom Browser Dock** (**Docks → Custom Browser Docks**):
  give it the operator page's address on the relay, for example
  `http://localhost:8787/controller.html`. Two graphics were taken, updated and taken out that
  way.
- Without the launcher, `controlpanel.html` still pairs with the graphic over a **same-origin
  browser channel**: both pages from one http(s) address (files opened straight from `file://`
  get private origins and can never pair, and the panel says so when nothing answers). An OBS
  Custom Browser Dock counts as the same browser: OBS 32 gives docks and browser sources one
  shared storage, so a dock showing the panel from the same local address as the browser source
  pairs with it and drives it, no relay needed. A source added with **Local file** does not
  have that address (OBS serves it as `http://absolute/<path>`), so serve the folder and use its
  http address for both. For remote operation, sign in on the other device and open the production page.
- **A browser source paints nothing until OBS first shows it**, on preview or on program. A
  scene not shown since OBS started reads blank in a screenshot or a scene check even when its
  graphics are on air; on the first cut it draws 2 to 3 frames late. To see a scene drawn before
  the show, put it on preview once (OBS 33.0.1, `docs/OBS_ON_A_REAL_HOST.md` §12).
- **OBS 33 renders with Chromium 150**, OBS 31 and 32 with Chromium 127: both above NoaCG's floor.

## 5. vMix

### Load from NoaCG

1. Start vMix and NoaCG Bridge 0.11.0 or newer on the same Windows computer. Pair the browser
   from the page Bridge opens. The page shows the vMix version when it connects.
2. In **Settings > Playout**, choose the **NoaCG output** overlay channel. NoaCG starts with
   the highest channel vMix offers.
3. In the production's Playout panel, switch on **vMix** under NoaCG Bridge. Publish the production if
   it is new, or press **Load** if it is already published. If the overlay holds another input,
   the panel names it and asks before replacing it.
4. Take and update graphics from the rundown. **Unload** takes the production's Browser input
   off the overlay with the channel's transition. Direct the show from vMix as usual.

Bridge gives its Browser input a local address that points to the production. If you save it
in a vMix preset, start Bridge on the same port before opening the preset. If Bridge starts late,
reload the Browser input from vMix. If the Playout panel says the Browser uses a different port,
start Bridge on the port it names and pair it again.

**Source unverified** means Bridge sees the Browser on the overlay but cannot read its current
page. You can still **Unload** it. Before using **Load** again, check the Browser in vMix,
unload it if needed, and remove it when safe.

### Clips, stills and audio

With Bridge 0.12.0 or newer, the rundown's media files play in vMix too.

1. In **Settings > Playout**, press **Choose folder…** and pick the media folder on the vMix
   computer. Until you do, Bridge uses your Videos folder. Bridge only lists and plays files
   inside that folder.
2. In the production, **From vMix…** adds a clip, still or audio file from that folder as a cue.
3. The first Take makes a Video List input called **NoaCG Clips** (clips and stills) or
   **NoaCG Audio** (audio). Later Takes reuse it.
4. NoaCG never cuts Program. Put **NoaCG Clips** where you want it in your vMix setup, and cut to
   it yourself, the way you would to any other input.

A vMix cue has Take, Out, Pause and Resume, and Hold, Clear or Loop at the end. With Bridge 0.15.0 or
later a clip also has a start and end point, fades and a level. A fade goes to and from black. These
settings are tested against a simulated vMix, not yet on a real one, so try them before a show. Out stops the player and
empties its list. A new Take on the same player replaces the clip that is playing. The clip clock
follows the player, and a reload finds a clip this running Bridge started. If someone plays other
media in that input from vMix, the cue says **replaced on the server** and its controls no
longer act on that player. After restarting Bridge, check the players in vMix before taking the cue again.

Not on vMix yet: Play next and folders that play through, which wait for a test on a real vMix. There is one
player per kind, so two clips cannot crossfade. vMix Basic HD has no Video List, so it cannot
play clips this way.

### Add a Browser input by hand

1. **Add Input → More → Web Browser**.
2. URL: the production's output URL. For an exported production, each graphic's address from the
   launcher's window, `?stream=program` included. For a single exported graphic, its relay address
   or its full local path (`file:///C:/overlays/lower-third.html`).
3. Set the width and height to the graphic's resolution.
4. Put it on an overlay channel and leave it there for the whole show. Higher-numbered channels
   draw on top of lower ones, so use one above any overlay that should sit under the graphics.
5. Take, update and take out from NoaCG: the production page, signed in on any device, including a phone.
   The graphics animate in and out inside the input, several layers at once.

- **Taking the input off its overlay in vMix removes every graphic at once**, with no exit
  animation: Out runs the channel's transition, Off cuts. Use it as the emergency
  clear, not as the way to end a graphic.
- **vMix 27 to 29 render with Chromium 115**, below NoaCG's floor of 117 but above everything the
  catalogue uses. vMix leaves no mark on the page, so the playout status names it "Chrome 115";
  add `&name=vMix` to the output URL to see it by name. vMix 30's release notes say Chromium 152,
  which is above the floor; it is not measured here.
- **An exported HTML overlay plays its entrance when vMix loads it.** For a live show use the
  output URL, or the export's launcher and relay so its controller can take and out.

Measured on vMix 29.0.0.49, with a three-layer production: `docs/VMIX_ON_A_REAL_HOST.md`.

## 6. SPX Graphics

SPX is the format NoaCG treats as canonical, so this is the most direct route of all. There are two
ways in, and they answer different questions.

### 6a. The whole production, live (the SPX template file)

An SPX rundown lists template **files** from `ASSETS/templates` - there is nowhere in it to paste a
URL. So a production hands you the URL *as a file*:

1. Open the production, **Links → SPX template → ⬇ Download**. You get one `.html`.
2. Drop it into SPX's `ASSETS/templates/` (a folder of your own inside it is fine).
3. Add it to a rundown like any template. **Play** puts the output frame up, **Stop** takes it down.
4. Cue the graphics from the NoaCG production page, signed in on any device, including a phone - that is what
   drives which graphic is on air, on which layer. The SPX item is the frame, not the rundown.

The file wraps the production's output URL, so it stays correct across re-publishes and needs no
re-download when the graphics change. Two things worth knowing:

- **It carries the output link**, which is a capability: anyone holding the file can render the
  production. Keep it as private as the URL.
- The rundown item's fields let you point it at **another production** (paste a different output
  URL), turn on the `&debug=1` status overlay while setting up, and keep the frame dark until Play.

The same file works in a CasparCG template folder, or as a local file in an OBS/vMix browser
source, for the same reason - nothing in it is SPX-specific except the definition.

### 6b. One graphic, packaged (the SPX export)

1. Export with the **SPX export** target — you get a starter folder.
2. Extract it into SPX's `ASSETS/templates/` directory.
3. Add the template to a rundown. The operator's fields appear automatically; they come from the
   template's own definition.
4. **Play** airs the graphic, **Continue** walks its steps, **Stop** plays it out.
5. On SPX 1.4, **Update** changes nothing on air (an SPX bug, `docs/SPX_ON_A_REAL_SERVER.md` §2).
   To change a graphic on air, Save, then **Stop**, **Play** and **Continue** back to its step.
   SPX 1.2 updates it in place.

The number of Continue presses is one less than the template's `steps` count — a three-phase
graphic takes two presses before Continue stops doing anything. `docs/SPX_TEMPLATE_FORMAT.md` §2
explains the counting if a rundown disagrees with what you expect.

Fonts travel in the folder, so a machine without the typeface installed still renders correctly.

## 7. When it does not work

| What you see | Usually means | Do this |
|---|---|---|
| Layer is on air, nothing renders, no error anywhere | CasparCG 2.3.x rejected the page's JavaScript | Check the server log for `SyntaxError`. If it is your own template code, remove `?.` and `??`. Upgrading to 2.4+ removes the constraint. |
| Part of the graphic is missing — a panel, a background, the space between rows | The engine dropped a CSS declaration it does not know | Open the graphic's export screen and read **Playout compatibility**; it names the declaration and the version it needs. Upgrading the server, or picking another design, are the two real fixes. |
| Black or white box behind the graphic | The host is forcing an opaque background | Clear any custom CSS setting a background; do not add a chroma key. |
| Graphic looks soft, or is the wrong size | Source dimensions do not match the design | Set the browser source to the graphic's own resolution; resize the source, never the layer. |
| Motion judders | Browser-source FPS does not match the channel | Set the source's FPS to the channel's. |
| Output URL shows nothing at all, and with `&debug=1` added says "not available" | Wrong slug, or the production was unpublished | Re-copy the URL from the production page. Unpublishing kills the URL on purpose. |
| Cloud output goes blank after a network drop | It is rebuilding | Wait — it recovers on its own, without replaying animations on screen. If it does not, reload the layer. |
| Operator takes a cue and nothing airs | The production is not published | Read the playout status in the production header. Grey **Not published** means the verbs drive the page's own monitor (it reads PROGRAM · NOT PUBLISHED) and nothing reaches the wire; publish, then take again. Published, it did go out, so the fault is downstream: press the status, read which check is not green, and check the layer. |
| The channel shows "Failed to verify your browser" and "Vercel Security Checkpoint" instead of the graphic | Put on air worked; the hosting's bot check challenged the program's built-in browser when it fetched the output page, and that browser cannot pass a challenge (seen in a real studio with CasparCG on 2026-09-23, checkpoint code 11) | Load the page again after a few minutes: put it on air again in CasparCG, or refresh the browser source in OBS and vMix. Nothing on that page can do it by itself. The one block that was timed (2026-12-26, a cloud machine, code 21) ended by itself after two to four minutes. The noacg.studio deployment has a published firewall rule, Request Path starts with `/output`, action Bypass, and a self-hosted deployment behind a bot check needs the same, for `/assets/` as well: the page's scripts are served from there, and a refused script leaves the output empty. That rule does not cover the hosting's automatic attack protection, which [Vercel says a Bypass rule does not skip](https://vercel.com/docs/vercel-firewall/vercel-waf/rule-configuration): on 2026-12-26 `/output` was refused although the rule is documented as published. For a venue that is refused again and again, the site's owner can exempt its fixed address from that protection too (System Bypass Rules) |
| The output is empty after it was opened during a network failure or a bot check | One of the page's scripts was refused or lost | Wait: once the page and its scripts answer, it loads itself again, usually within half a minute. Loading it again in the program does the same |
| Settings → Playout says NoaCG Bridge is not running | The Bridge is not up on this machine, or is on another port | Double-click the NoaCG Bridge file you downloaded and press the button on the page it opens. It must run on the machine with the browser, not on the playout box. |
| It says your browser is asking about local network access | Chrome gates a hosted page reaching `127.0.0.1` | Answer the prompt at the top of the window. If it was dismissed, allow "local network access" for the site in the icon left of the address bar. |
| It says CasparCG did not answer | Nothing is listening on that host and AMCP port | `noacg caspar status` makes the same call from the terminal and takes the browser out of the question. |
| The server picker says the media scanner is not running | CasparCG answered, but the scanner beside it is not up, so it cannot list its files | Start `scanner.exe` next to CasparCG (a separate `scanner` process on Linux). You can still type a name meanwhile. |
| Fonts wrong on the playout machine | An export that could not embed its font | Re-export; NoaCG fails the export rather than shipping a missing face, so this should not happen with a current build. |

## 8. What has actually been tested

Stated plainly, because an integration guide that implies more coverage than it has is worse
than one that admits the gaps.

- **Verified on real hardware** (2026-08-03): the cloud output URL playing in **OBS** and in
  **CasparCG 2.3.2**, at 1920×1080, transparent, surviving a refresh and a kill-and-reopen with
  commands issued while the renderer was down; the hosted control page (retired 2026-11) driving it from a phone;
  two operators agreeing on which cue is live.
- **Verified by the test suite, not on hardware**: the exported packages open and play from
  `file://` with no network, fonts and images inlined; the bundled control panel pairs with
  its graphic over one http origin (and honestly reports the no-listener case elsewhere —
  `file://` pages can never pair, see §4).
- **Verified on real servers on this machine** (2026-09-10 and 2026-09-22, CasparCG 2.3.2 and
  2.5.0 with a screen consumer): the output URL loaded and cued through NoaCG Bridge, a quiz
  revealed and a scoreboard scored from the dashboard inside CasparCG's browser, and the server's
  own templates and clips listed, cued, taken, updated and taken off - `docs/BRIDGE.md` §8 has the
  walk and what it does not cover.
- **Verified on OBS 32.2.1 on this machine** (2026-09-30, driven over obs-websocket,
  `docs/OBS_ON_A_REAL_HOST.md`): an exported overlay as a local-file and an http browser source;
  a two-graphic show package through the bundled relay, taken, updated and taken out from its
  controller running in a Custom Browser Dock; the plain `controlpanel.html` in a dock driving a
  same-address browser source with no relay; "Refresh browser when scene becomes active"
  playing the entrance on air; and the engine, Chromium 127.
- **Verified on OBS 32.2.1 on this machine** (2026-10-01, `docs/OBS_ON_A_REAL_HOST.md` §10): an
  exported overlay as a local-file source plays its entrance when its scene goes on program,
  plays it again on the next cut, and waits on preview in studio mode.
- **Verified on a portable OBS 32.2.1 on this machine** (2026-10-02, `docs/OBS_ON_A_REAL_HOST.md`
  §11): the replay after a page loads on a preview, the hand-over to the panel's Stop and Play,
  the one stale frame on a Cut measured from recordings of the program output, and the OBS Bridge
  proof's every verb (`docs/research/obs-bridge-proof/`).
- **Verified on vMix 29.0.0.49 (trial) on this machine** (2026-10-12,
  `docs/VMIX_ON_A_REAL_HOST.md`): the cloud output URL in a Web Browser input on an overlay
  channel, with a lower third, a clock bug and a ticker taken, updated, replaced and taken out
  from the control link (retired 2026-11), each seen in vMix's Program; and the engine, Chromium 115.
- **Used on real live streams, not measured** (December 2026, the owner's report): fill and key from
  CasparCG with DeckLink cards into an ATEM mixer. Key edges and timing were not measured -
  `docs/BRIDGE.md` §8.
- **Not yet verified on hardware**: a LAN hop between the Bridge and CasparCG,
  vMix with an exported file, a Linux CasparCG and whether its media scanner is running, and the hosted studio's
  local-network permission prompt with a person at the keyboard.

The maintainer's own acceptance checklist is `docs/ACCEPTANCE_SPX_CASPARCG.md`, and
`docs/CLOUD_PLAYOUT.md` §8 carries the live-verify steps for the browser output.
