# OBS

How to run a NoaCG production in OBS. Most productions want one graphics layer above every scene:
the **overlay**, one link added to every scene. **OBS scenes** mode is the option for graphics that
must follow your cuts by themselves, with one link per OBS scene. The overlay design is in
`docs/work-specs/obs-overlay-default/spec.md`, scenes mode in `docs/work-specs/obs-scenes/spec.md`;
what OBS does with a browser source is measured in `docs/OBS_ON_A_REAL_HOST.md`.

## The overlay (the default)

With **One link per OBS scene** off, the Playout panel's **Browser source** row is the overlay: its link is the
whole production, every graphic in one source, and **Copy** copies it. The link exists from the
first publish. Its steps, under "Steps for OBS" in that row:

1. In OBS, make a scene "NoaCG overlay" and add a **Browser** source with the link:
   - Width and height: the production's resolution (1920 × 1080 for most).
   - FPS: your OBS frame rate (60 for a 60 fps stream).
   - **Shutdown source when not visible**: off.
   - **Refresh browser when scene becomes active**: off.
2. In every other scene, use **Add Existing** and pick that source, or add the "NoaCG overlay"
   scene as a **Scene** source.
3. Keep it at the top of each scene's source list, so the graphics are above everything else.

Because it is one source in every scene, it never goes off air: a cut or a fade between scenes
shows no old frame and reloads nothing, and Take and Out work as usual in every scene at once.

**A scene that must not show the graphics** (optional). Without the source in it, OBS hides the page
while that scene is on. On a direct Cut back, OBS then shows the picture from when you left for up to
three frames, old graphics included. To avoid it, add the same source to that scene too, with **Add
Existing**, or with **Edit**, **Copy** and then **Edit**, **Paste (Reference)** in that scene. Then
place it wholly outside the picture: **Edit**, **Transform**, **Edit Transform**, and set its
horizontal position to more than the canvas width (2000 px on a 1920 wide canvas). The page then stays
shown and the scene looks as before. Measured with direct cuts at 30 fps in OBS 33.0.3 on a Mac: an
old picture at 9 of 9 returns without it, at 0 of 9 with it, and right from the first frame after 10
minutes too. It cost about 3 to 4 % more of one processor core while away, with light graphics;
heavier graphics can cost more, because OBS goes on drawing them.

The row's **Template file** is the same output as an HTML file, for a playout system that loads
files instead of links.

### Take and Out inside OBS

OBS can show NoaCG's buttons in a panel of its own window, which OBS calls a dock. You add it once
and use it for all your productions.

1. Publish the production.
2. In OBS, choose **Docks**, **Custom Browser Docks**. Type a name, such as NoaCG, paste
   `https://noacg.studio/app#/dock` as the URL and click **Apply**, then **Close**. The Playout
   panel's **Live dock** line copies the same address.
3. The dock opens as a small window. Sign in with your NoaCG email and password and pick the
   production.
4. Drag the dock by its title to the left or right edge of the OBS window and let go when OBS marks
   the place. OBS can make it very narrow. Drag its inner edge until each cue is one line, about 300
   pixels.
5. **Take** puts a graphic on air and **Out** takes it off.
6. Close OBS once the normal way before the show, because OBS saves a new dock only then. After that
   the dock comes back in its place, signed in and on the same production, each time OBS starts.

![The Custom Browser Docks window in OBS, with the name NoaCG and the Live dock address](../public/docs/obs-dock-add.png)

![OBS with the Live dock at its right edge: Scoreboard and Host on air, Guest ready to take](../public/docs/obs-dock.png)

If you close the dock, its name in OBS's **Docks** menu opens it again. Without OBS scenes it shows
the rundown's graphic cues as one **Overlay** block. What else it does is under
[The Live dock](#the-live-dock).

**For another production**, first put its link in the browser source in place of the old one. Then
press **Switch production** in the dock. The overlay's link never reports where OBS has it, so while
the old one is loaded the dock refuses to switch and says why.

**To change the score inside OBS**, pin the scoreboard's live controls on the production page. Its
buttons then stand in the dock too, above the cues. **To send a changed text**, type it on the
production page, on any computer. While its graphic is on air, **Update** in the dock names the text
and sends it.

**To type inside OBS as well**, add the production page as a second dock. Open the
production in your browser, copy the address from the address bar and add it in the same window under
another name. It uses the same sign-in and has everything the page has, **Update** and a graphic's own
buttons included. From about 1000 pixels wide it looks as it does in your browser, so leave it as a
window of its own, on a second screen for example. In a narrow dock it becomes one column that you
scroll.

### When to choose OBS scenes instead

Choose OBS scenes when a graphic must appear and disappear with the OBS scene it belongs
to, without anyone pressing Take or Out on a cut. The rest of this guide is that mode.

## OBS scenes

### How it works

- Turn on **One link per OBS scene** under Browser source in the production's Playout panel. It needs
  no NoaCG Bridge. Nothing about scenes shows until you do.
- A rundown folder marked **OBS scene** (in the folder's ⋯ menu) is a scene. Its cues are its
  graphics. Each scene has its own output link, which builds that scene's graphics only.
- A scene graphic is drawn settled: it appears at rest, with no entrance, on OBS preview and program
  alike. OBS's own cut, fade or stinger carries it on and off air. A clock or a rotation inside a
  graphic keeps running.
- Take and Out work as usual. All out leaves scene graphics as they are, and
  the button says so when you hover over it.
- Each scene graphic is **base** or **on demand**. A base graphic belongs in the scene's ready look
  (a scorebug, a logo); an on-demand one goes up only when you take it (a lower third, a poll).
  Graphics are base until you tick **On demand in its scene** in the cue's ⋯ menu. Changing it sends
  nothing.
- One cue can be in several scenes. In the cue's ⋯ menu, tick **Also in ▤ <scene>** for each
  further scene. It stays one cue: one Take, one Out and one set of values reach every scene that
  holds it, and no copy is made. The cue keeps its row in the folder it lives in, marked **+▤** with
  the count; the Live dock shows it in each scene's block, marked with where it lives. Untick a
  scene to take it out of that scene only. **Publish changes** puts it on that scene's link.
- A Ready that would change such a cue names the other scenes it shows in, and asks for a confirm
  when any of them is on Program. A graphic joining a further scene is not taken while any of its
  scenes is on Program: Ready there takes it.
- A different cue of the same graphic in a second scene (other values, another look) gets that
  scene's own copy ("Lower third · Desk"), with the same data and its own placement.
- A Take takes off what else is up on its layer. Each scene is its own set of layers, so two NoaCG
  graphics on one number stay up together when they are in different scenes, or when one of them is
  outside every scene. A cue in several scenes is replaced only by a Take that airs in all of them.
- An imported OGraf package holds its layer in the whole production: a Take of a scene graphic that
  would take such a graphic, or take a package, off in another scene, or outside every scene, is
  refused, and the note names that graphic and the layer. The rundown's layer badge warns about such
  a pair before air. Give one of them its own layer. Inside one scene, replacement works as usual.

### Set up the browser sources

1. Publish the production. The links exist from the first publish.
2. Open the Playout panel: each scene row has **Copy link**, the **Live dock** row copies the
   dock's permanent address (the same for every production, below), and the **Multiview** row opens
   the scenes to operate or to watch. **Playout settings** lists every scene with its graphics and its link, **Copy all
   links** copies every link with its scene name, and **Whole production** has the link and the
   template file for every graphic in one source (for another playout system, or a production
   without scenes). Once a scene exists, the panel's Browser source row is not shown; with OBS
   scenes off, or on with no scene, it is.
3. In OBS, in the matching scene, add a **Browser** source with that link:
   - Width and height: the production's resolution (1920 × 1080 for most).
   - FPS: your OBS frame rate (60 for a 60 fps stream).
   - **Shutdown source when not visible**: off.
   - **Refresh browser when scene becomes active**: off.
   - Page permissions: leave the default.
4. Graphics that change while their scene is off air (a countdown, a sponsor loop, live scores) go
   in one scene folder of their own. Add its link to every OBS scene that shows them as the **same**
   source: in each further OBS scene use **Add Existing** and pick the source you made first, rather
   than a new browser source. It then stays loaded while you cut between those scenes. OBS keeps
   the last picture of a source whose scene is off air and shows it for up to three frames when the
   scene comes back, so a graphic that changed off air in a source of its own can flash its old
   value on a direct Cut. With browser source hardware acceleration off (OBS **Settings**,
   **Advanced**) OBS drops that picture instead, so a direct Cut shows the scene without its
   graphics for the first frames. Taking a scene through Studio Mode preview shows neither.
   Mark that folder **Shared collection** (in its ⋯ menu): the dock and the multiview then keep it
   in view whichever OBS scene is on air. Marking or unmarking sends nothing and changes no link.
   For a direct Cut that is right from the first frame, add the source to the OBS scenes that must
   not show it too, wholly outside the picture, as described under
   [A scene that must not show the graphics](#the-overlay-the-default).

A link opened before the production is published stays transparent and checks again by itself, so
you can build the OBS scenes first and publish afterwards.

### The Live dock

The Live dock is the production in a narrow column for OBS: **Docks**, **Custom Browser Docks**,
with the address from the panel's Live dock row. That address ends in `#/dock` and is the same for
every production, so OBS needs one dock, set up once: [the steps, with
pictures](#take-and-out-inside-obs).

- **Which production it controls.** Signed out, the dock asks you to sign in. Signed in, it lists
  the account's published productions, your own and your teams'; pick one. A production that is not
  published is not listed, since the dock controls a production through its published output.
- The pick is kept in OBS's own browser profile, for that account, and is still there after OBS
  restarts. Nothing else changes it: not another page, another account signed in to the same OBS,
  or another computer. Each account on that OBS keeps its own pick.
- If the picked production was deleted, unpublished, or you are no longer in its team, the dock says
  which and shows the list again. Nothing is sent. A production deleted, or a team left, while its
  dock is open does the same as soon as the dock hears of it.
- A production published a moment ago in another browser can be in the list before its rundown has
  reached OBS. The dock says so and keeps it in the list: pick it again in a moment.
- **Switch production** under the header changes it. It is refused, with the reason, while a command
  is still being sent or is not confirmed, while the dock has not read what is on air since it opened
  or reconnected, or while a link of the production reports Program, or reports no OBS position (the
  whole production's link never reports one). A production that is no longer published can always
  be left once nothing is being sent. Otherwise pick the other production, and one question
  names both and how many graphics stay on in the one you leave. Switching sends nothing to either
  production: what is on air stays on air. The dock lets go of the Stream Deck panel of the one you
  leave before it opens the next, and the production page takes the panel back by itself.
- With no link of the production loaded anywhere, the dock says "No links reporting for this
  production" and nothing about what OBS shows.
- An address ending in `#/dock/<production id>` still opens that production's dock, and changes no
  pick.

- The header names the production, whose it is (its team, or Personal) and "Not published" until it
  is. A long name is shortened; point at it, or Tab to it, and the dock shows the whole name under it.
- Every scene is a block. Scenes OBS has on Program come first, marked PROGRAM, then those on
  Preview, marked PREVIEW, then the others, folded: open one by its name. With no report from OBS
  yet, one line says "OBS position unknown" and every scene is folded. While your pointer is over
  the dock, or a control in it has keyboard focus, a cut moves and folds nothing: only the PROGRAM
  and PREVIEW marks change, so the button under your pointer or focus stays the one you meant, and a
  press held through a cut lands on its cue. A scene folded at that moment opens by its name. The
  blocks take OBS's order as soon as the pointer leaves the dock and the focus is out of it.
- OBS's own hotkeys do nothing while a control in the dock has keyboard focus, because the dock's
  browser keeps the key. Click OBS's own window before you cut with a hotkey. A Stream Deck through Companion
  and other remote control of OBS are not affected.
- A cut reaches the marks within a moment, however quickly you cut. If the message about one cut is
  lost, that mark corrects itself within about ten seconds.
- Each cue has **Take** and **Out** in fixed places. A press is that action on that cue, never a
  toggle: a Take of a cue already on air is refused and says so, so two Take presses can never take
  it off.
- A pressed cue shows **Sending**, then its new state. **Refused** comes with the reason in the note
  line. **Not confirmed** means no answer came: the cue offers nothing until the command is heard in
  the log or 30 seconds pass, and then says to check the output before you press again.
- Unpublished, a press completes on this computer at once.
- **Live controls**, above the cues, are the controls pinned on the production page: the score with its
  minus and plus, and the graphic's buttons. They work while the graphic is on air. Click the heading
  to fold them; this dock remembers it. A double click counts
  once. A button marked **Hold** throws something away and needs a hold of one second.
- **Update** sends the text saved on the production page to the cue on air. The line beside it names the
  cue and the text, once nobody has changed it for three seconds. It sends that text and nothing else.
  When only a figure differs, or the graphic has got another place, size or style, it says so: send that
  on the production page.
- With no answer in ten seconds, a live control or Update says **Not confirmed**. Look at the output
  before you press again. The dock does not send it later. With no connection, nothing can be pressed there.
- A scene whose graphics are not in their ready look says **Not ready** and has a **Ready** button
  that says what it will do, for example "Ready: Take 2, Out 1": a Take for each base graphic that
  is off, an Out for each on-demand graphic that is on. A scene already in its ready look says
  Ready, with no button.
- A graphic published into a scene that OBS has on Program is not taken there by itself: the note
  line says so, and that scene's Ready takes it, even when it is already on air elsewhere, until
  anyone takes it or puts it out.
- On a scene OBS has on Program, or whose position is unknown, the first press asks: the button
  reads "Confirm Take 2, Out 1", and a second press sends exactly that. A cut, a Take or Out of one
  of its graphics by anyone, or a change of the list cancels the confirm, and the button shows the
  new list. On a hidden or Preview scene one press sends.
- Each command of a Ready reports on its own. One that fails is named in the note line, and the
  scene stays Not ready with what is left. Nothing is sent again by itself: press Ready again.
- A shared collection is a block of its own, first and always open. It says "Shared collection",
  "Seen on Program in: …" for the OBS scenes its link has been on Program in (history, not where it
  is now), and how many browser sources report when more than one does.

### The multiview

With OBS scenes on and at least one scene, the production page shows the multiview where PROGRAM
was: one card per scene, in rundown order, and a **Program** card for graphics no scene holds (and
server cues and clips). PREVIEW stays as it was. With OBS scenes on and no scene yet, PROGRAM stays
and a line under it says to mark a folder.

- A card draws its scene as the scene's link does: the published scene, settled and silent. A
  graphic you saved into a scene but have not published is not drawn; the card says "N graphics
  waiting for publish". Before the first publish a scene card says "Not published".
- A card's header says where OBS has its link (Program, Preview, Hidden) and has **Copy link** once
  the scene is published. Its foot says how many of its graphics are on, and the link's load state.
- A card says **Not ready** with the list its scene's Ready would send. A shared collection's card
  says Shared and, like its dock block, where its link has been on Program.
- Click a card to select its folder in the rundown. The cards never move when you cut.
- A card scrolled out of view draws nothing, and is rebuilt from what is on air when it comes back.
- The **Multiview** row's **Watch** gives the same pictures in a tab of their own, for a director or
  a second screen. The tab only watches: it follows Takes pressed anywhere, sends nothing, answers no
  playout key and does not count as an output or an operator. It needs a published production and
  an account that can open it.

### Operate

**Operate**, on the multiview's heading or in the panel's **Multiview** row, opens the scenes as a
page to run the show from, alone or beside another operator on the production page.

- The left side is every scene with its picture and its Outs. The right side is PREVIEW and the
  rundown's graphic cues in order, each with **Take** and **Out**. Clicking a scene brings its cues
  into view.
- Under each picture on this page is a row for every graphic the scene has published, with its own **Out**. A row
  is red while its graphic is on air and dim while it is not, and it never moves. One press takes
  that graphic off. A graphic that is in several scenes says **Out in 2**: the press takes it off in
  all of them. If another operator puts a different cue on air as you press, nothing is sent and the
  page says so.
- Click a cue's name to see it on PREVIEW, over what its scene has on. That puts nothing on air.
- Under PREVIEW is that cue's text. Typing changes nothing on air: **Take** airs what you typed. While
  the cue is on air, **Update** sends the correction and **Next** plays its next step. A text that
  comes from live data is changed on the production page.
- Everyone sees the same air. A Take or an Out pressed on either page shows on the other.
- **Ready** and **All out** work as they do on the production page and the Live dock.
- The page never publishes, never cuts OBS, and never answers a Stream Deck or the playout keys.
  Prepare and publish on the production page.

### The walk-through

The Playout panel shows one row per scene under the OBS scenes switch. Once every source is loaded:

1. Cut to each OBS scene in turn, on program.
2. Watch its row: it ticks **Seen in OBS scene "<name>"** the first time the link goes on program
   after OBS switched to that scene. A link added to several OBS scenes lists each one. After a
   stinger or a long fade the tick comes about a second after it ends.
3. A row that still says **Not yet seen** after you cut to its OBS scene is in the wrong OBS scene,
   or not loaded there. "Not yet seen" before the walk-through is not an error.

The ticks last while the production page and the links stay open.

### What a row says, and what to do

| Row | Meaning | What to do |
| --- | --- | --- |
| Ready | Loaded, connected and ready | Nothing |
| Program, Preview, Hidden | Where OBS has the source right now | Nothing |
| OBS: unknown | OBS has sent no event yet (it sends none at load) | Cut to the scene once |
| Not loaded | No browser source has this link open | Add the source, or check its URL |
| Not answering (time) | The source was loaded and went away | Check that OBS is running and the source is still there; refresh the source |
| Loaded twice | Two browser sources load this link | Keep one, and add it to the other OBS scene with Add Existing |
| (state) · N instances reporting | A shared collection loaded by N browser sources. Add Existing gives one per OBS; separate sources stay in step only through what is on air | Nothing, if each is a separate OBS; otherwise keep one and use Add Existing |
| Publish to load | The source loaded before this scene was published | Publish |
| Old scene link | The link of a scene from before **One link per OBS scene** was switched off. It shows nothing | Remove the source in OBS |
| Not ready: (graphic) | A graphic of this scene cannot play | Open the row's tooltip for the reason |
| Commands slow | The source is not on the live channel | Check the playout PC's network, or refresh the source |
| Not known | This page itself is not connected | Check this computer's network |

NoaCG watches up to 16 outputs per production. With more than 16 scene links (or outputs of any
kind) loaded, the panel says so, and one beyond those that stops answering is not reported. Forget
an output you no longer use.

Switching **One link per OBS scene** off while scene links are loaded asks first: at the next publish every
scene link goes empty.

### The fallback, for when the network is gone

Every scene link needs the network to load. For a show that must go on without it, keep an offline
copy of each scene's graphics in OBS, hidden, ready to show.

1. In the production, **Export**, pick **HTML overlay (OBS / vMix)** and keep **Settled** ticked.
   Settled files draw each graphic at rest from load, with no entrance, no automatic Out and no
   reaction to OBS showing or hiding them. Without it a file plays its entrance each time it goes on
   program and may take itself off again. An on-demand graphic's settled file starts off, so the
   fallback does not show every on-demand graphic at once; its control panel's Take brings it on,
   settled. (A package exported before on-demand graphics existed starts every graphic.)
2. Unzip the package on the show PC. The README lists each scene's files.
3. In each OBS scene, add a **Group** named "<scene> fallback", hidden (the eye off). In it, add one
   Browser source per graphic of that scene, with **Local file** ticked and the graphic's .html
   picked, at the production's resolution.
4. Rehearse it once: network off, browser caches emptied, show each fallback group, and check the
   graphics appear placed and settled with their fonts and images.

On the day, if the network goes: show the scene's fallback group, and hide the browser source with
the scene link so the two do not stack when the network comes back. The fallback shows each
graphic's first cue in the scene, with its connected values as they were when you exported, so
export again close to the show; change them with the package's control panel (see its GETTING-ON-AIR.md).

### What each failure needs

| Failure | What happens | Recovery |
| --- | --- | --- |
| The network drops | Loaded links keep what they show; new Takes do not reach them | Show the fallback groups if it lasts |
| A source is refreshed, or OBS starts, with no network | Its link stays empty, also after the network returns | Show the fallback group; refresh the source once the network is back |
| A source is closed or crashes | Its row reads Not answering | Refresh the source in OBS (it is back in seconds) |
| OBS restarts | Every source loads again and recovers what is on air | Wait for the rows to read Ready |
| A link is in the wrong OBS scene | The walk-through never ticks that row, or ticks another name | Move the source |
| The production is unpublished | Every link goes transparent | Publish again |
| OBS scenes switched off | Every scene link goes empty at the next publish | Switch it on and publish |
