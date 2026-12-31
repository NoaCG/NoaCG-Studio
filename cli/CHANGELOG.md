# Changelog - @noacg/cli

What changed in each published version, written for someone who uses the CLI, the MCP server or
the plugin. This file ships in the package, so a version's section is what the npm page shows,
and the build refuses a version that has no section here (`cli/scripts/release-notes.mjs`).
NoaCG Bridge, the other program built from this package, is a separate product with its own
version number, its own `BRIDGE_CHANGELOG.md` and its own release page on GitHub.

Write a section the way you would tell a colleague what they get by updating: what was wrong or
missing, what it does now, and anything they have to do. No pull request lists, no usernames, no
internal names.

## 0.29.0 - 2026-12-31

- **`noacg bridge` works from Safari.** Safari lets no web page reach a program on your own computer, so Pair now opens a
  small window from the Bridge that does it for the page. Leave the window open; you can minimise it. If you close it,
  the Playout settings and the production page offer it again. Other browsers work as before.

## 0.28.0 - 2026-12-31

- **The `noacg` plugin's README names everything it sends and fetches.** New in it: what an agent reads from your account, the
  short description of your request that a save sends when you have allowed it, sharing to Community packs, fonts from
  Google and GitHub, Google Sheets you link, the preview page and Bitfocus Companion. What the plugin does is the same.
- **The check warns when a button and a box change the same text and do not agree,** such as "+1 min" and the minutes box
  of a countdown. The guide says how to keep both on one value.
- **Writing over an earlier file no longer puts that file at risk.** `pack --out`, `validate --zip` and `screenshot --out`
  write the new file whole beside the earlier one, which then gives way. When the disk is full or another program holds
  the earlier file open, it stays as it was and the command says what went wrong.
- **A browser that hangs while it starts no longer holds a command for three minutes.** It is closed after 30 seconds and
  started once more, with a line that says so. If it stays silent for another minute, the command ends and says what to do.
- **The next competitor also starts at their own time when the last clock ran out by itself.** On a clock with
  `data-new-run`, the next cue showed the last one's 0:00 until Reset was pressed. NoaCG now starts it over, as it did
  for a clock somebody stopped. The guide no longer asks for Reset there. A graphic you already have needs no change;
  reload its open outputs. A downloaded control page does the same once you download it again.

## 0.27.0 - 2026-12-29

- **A button works right after a take in a rehearsal.** `noacg operate action` was refused until the agent had looked
  again, because it did not know the buttons of a graphic it had just taken. It now reads them by itself, and presses
  only if the cue it took is still up. A name that does not fit is answered with the graphic's buttons. On air nothing
  changes: a look comes first.
- **`noacg doctor` no longer passes off another agent's old plugin as yours.** With Claude Code's plugin out of date, an
  agent in Antigravity told its user to update it. That plugin now has a line of its own, `other agent`.
- **The guide for a set says to type a result once** and to look at graphics that can be up at the same time together.
- **More of a Photoshop file is kept:** clipping, masks, drop shadows, strokes, and colour and gradient overlays. The
  report names what is not kept, such as glows and bevels. It works in 0.26.0 too, since the command loads this part
  fresh. The file still stays on your computer.

## 0.26.0 - 2026-12-29

- **Your Photoshop file becomes a graphic with its layers.** `noacg psd design.psd --out design` writes an SVG with the
  same layers, names and groups, ready for `noacg scaffold --svg`. Texts in one style stay text, so they become fields;
  shapes in one colour stay shapes; everything else is a picture. The report says what each layer became, names what is
  not as it was in Photoshop (clipping, drawn masks, shadows and other effects are not kept yet) and compares the
  graphic with the finished picture inside the file. PSD and PSB, up to 200 MB and 300 layers. The file is read on your
  computer and is not sent anywhere. An agent on an MCP server started with `--root` has it as `psd`.
- **`noacg fonts add` brings the slanted faces your artwork uses.** A text in a slanted face got a tilted upright one,
  which is wider.
- **Tightly set lines stay tight.** A title on two lines, set closer than its own size, was pulled apart on air.
- **An OGraf package from NoaCG says when its `graphic.mjs` was changed by hand.** The OGraf export now carries the
  html, css and js files too. If somebody changed `graphic.mjs` itself, `validate` checks that file as it is, does not
  write over it, and says how to go back to working on the html, css and js files.
- **A new stinger replaces an earlier one only when it is whole.** `noacg stinger` deleted the earlier pictures
  before it wrote the new ones, so a full disk or a stop halfway left half a stinger. It now writes the new one beside
  the earlier one, a movie too, and changes them at the end. While a mixer on Windows has the earlier one open, that
  one stays as it is, and the command says which file to close.
- **`noacg stinger` says when nobody has tried its files on that mixer.** That is so for vMix and every ATEM: the
  files and the steps follow the makers' manuals. OBS and CasparCG are tried.
- **A button says what it sent, and when that was empty.** "Reveal" on a winner graphic answered `done` while its name
  field was empty, so the picture showed no name and the agent reported it as working. The answer is now `done. It sent
  f1 Winner (empty).` An agent that tries to give such a button a value is told that such a value is the cue's, and in
  a practice how to change it there.
- **A press that the page did not take in time says that nothing ran,** and to look before pressing again. It was
  refused without a word about what to do next.
- **A browser that a sandbox stops is no longer called missing.** `noacg doctor` told you to install Chrome on a
  computer that has it. It now says that Chrome is installed but could not start, and that the agent has to ask to run
  the command outside its sandbox. The README has the two Codex settings that let it ask, and the guide tells agents to
  say what each command does when they ask you.

## 0.25.0 - 2026-12-28

This version puts large pictures into a graphic, tells your agent about clocks that stop by themselves and buttons
that fail in a live match, puts your own values into a practice, and ends commands that hung. Update, and nothing else
changes by itself. The two notes about clocks say what a graphic you already have needs.

- **Your agent can give a value in a practice.** An agent that rehearsed a show could press the buttons but not type a
  result, so it added buttons to your graphics or saved a second show. Ask it to rehearse, press Setup, Practice on the
  production page, and it now uses `noacg operate update "<cue>" --set f3=38.42` (also with take and retake). The practice
  forgets the value when it ends. Outside a practice, and on air, it is refused.
- **The next competitor no longer starts with the last one's time.** On a run clock with a cue for each competitor, taking
  the next cue showed the time the last run stopped at. The guide now tells agents to write `data-new-run` on such a
  clock: another cue then starts at its own time, and the same cue keeps its result until another is taken. A match
  clock is as before. A graphic you already have needs it added, and its production published again.
- **`validate` says when an entrance looks cheap.** If everything only fades in at the same moment, arrives as one
  block or moves at one even speed, the report has one more line, `Motion:`, with a suggestion (`motionHint` in
  `--json`, and in the MCP server's answer). It is a hint for the agent that makes the graphic: no error, no warning,
  and the exit code stays the same. For a graphic that is meant to be quiet, write "motion: quiet" in a comment of its
  stylesheet and the line does not come back.
- **A clock that counts up can say where it stops.** A period that ends at 20:00 stood still in the picture while the
  controls counted on, and the next press could put 20:14 on air. The guide now tells agents to write
  `data-stop-at="20:00"` on such a clock: the picture and the controls then stop together. A clock without it runs on
  as before, added time included. A graphic you already have needs it added.
- **`noacg preview stop` says "stopped" when the preview has stopped.** On a slow computer it said so a moment
  earlier, and the old preview could still answer once.
- **A command ends when its work is done.** The browser that checks a graphic can start a helper of its own, such as
  an updater, that lives on after it. `validate` then printed its whole report and did not return until that helper
  ended. It now gives the browser five seconds to close and ends.
- **The browser that checks a graphic has the network limits of NoaCG Creator's window.** While `validate`,
  `screenshot`, `inspect` and `stinger` look at a graphic, their browser connects to NoaCG's own page alone. Where
  NoaCG is reached only through a proxy, or does not answer directly within three seconds, the browser keeps the
  connection of the system, and the limits are weaker.
- **A large picture goes into a graphic smaller.** An image model often answers with a PNG of several megabytes, and
  a few of those filled the 9 MB that one graphic may hold. `noacg picture` now writes a PNG or JPEG over 500 kB as
  WebP, usually a tenth of the size, with its transparency, and at most 2160 pixels on its shorter side. A photo that
  was refused as too large now goes in too. A smaller picture, a GIF and a WebP go in as they are.
- **`validate` names two button faults that a live match shows.** A second penalty for the same player did not appear,
  because only typing started it and the same number typed again changes nothing. And one team had three names on the
  buttons, such as "Goal A", "-1 Home" and "Clear KET 1". Both are warnings, and the guide tells your agent what to do.
- **Your agent thinks of a table that orders itself for a small ranking too,** and for our ready standings designs. A
  team that is lit stays lit when the rows move.

## 0.24.0 - 2026-12-27

This version turns a transition graphic into the file a mixer plays, and makes tables that put themselves in order.
Nothing to do besides updating.

- **`noacg stinger` makes a transparent transition a mixer can play over a cut.** `noacg stinger ./my-stinger
  --for obs --video 1080p50 --out my-stinger.mov --sound whoosh.wav` draws a transition graphic frame by frame on
  your computer. Name the mixer and what it runs at, and the kind of file follows: a movie for OBS and CasparCG, PNG
  pictures for vMix, TARGA pictures with a WAV for the ATEMs that have a stinger. `--format` writes ProRes 4444 or
  WebM too, when FFmpeg is on the computer. Rates such as 59.94 and 23.98 are written exactly. It refuses
  one that would show the cut, says what to change, and prints the setup with the moment of the cut as that program
  counts it. The skill has a recipe for it: `noacg docs recipe stinger`.
- **A check no longer passes when the connection breaks off under it.** Fonts and other parts of NoaCG load while
  a graphic is checked. When one was lost on the way, the graphic was judged, or written, without it, and nothing
  said so. Now the command stops with "could not be reached" and writes nothing that was made without it. Run it
  again.
- **A command ends when the site falls silent under it.** On a network that swallows requests, `validate` and
  `scaffold` waited without an end for a font or another part of NoaCG. After 30 seconds without a sign of life
  they now stop with "could not be reached" too.
- **Your agent can make a table that puts itself in order.** The skill now shows how a league table, a leaderboard or
  a race says what decides, such as points, then goal difference. The operator then has "Order by itself" beside the
  table: type a win, and the points follow and the team moves. `noacg validate` warns with `list-order` when that
  rule cannot be read, and says why.
- **A program that keeps a copy of NoaCG's page can have graphics checked while the site cannot be reached.** It is
  off unless `NOACG_KEPT_PAGE` is set, and saving always needs the site.
- **The preview opens on every Windows computer.** Windows can hold the preview's usual port back, for
  Docker for example, and `noacg preview` then stopped with "EACCES". It takes a free port now.

## 0.23.0 - 2026-12-27

This version puts a picture your agent made straight into a graphic, and gives an agent held to one folder more of
what the terminal has. Nothing to do besides updating.

- **A picture goes into a graphic with one command.** `noacg picture <file> <dir>` copies it into the graphic's
  `images/` folder and prints the path to use, so a picture your agent made with its own image tool can be used
  at once. It takes a PNG, JPEG, WebP or GIF, never replaces a file, and says how large pictures may be. The MCP
  tool has it too. A server started with `--root` reads pictures from that folder only, plus any you name with
  `--pictures-from <dir>`.
- **An MCP server started with `--root` can turn an SVG drawing into a graphic.** The drawing must be in that folder.
  `scaffold` takes `svg`, `as` and `fill`, and answers with the same Mapping as `noacg scaffold --svg` in a terminal.
- **It can add fonts too.** `fonts` lists the faces NoaCG ships, and adds a Google Fonts family with its licence to a
  graphic in that folder, as `noacg fonts add` does in a terminal.
- **`noacg bridge` says in plain words when a Bridge is already running.** Before, it printed "listen EADDRINUSE".
- **Your agent does not make up facts.** The skill now says never to invent an episode, topic, date, time or place
  you did not give, and to look at the graphic with a cleared field too.

## 0.22.0 - 2026-12-27

This version says which agent asks to operate a show, keeps the live preview easier to find and read, and lets a show
you hand over keep a scoreboard's buttons on screen. Nothing to do besides updating.

- **Closing the terminal window on macOS or Linux no longer cuts an action short.** `noacg bridge` now stops as it does
  for Ctrl+C, so a Take in progress can finish. Its window there also no longer says that vMix connects by itself: vMix runs only on Windows.
- **A show you hand over can keep a scoreboard's buttons on screen.** `"pins"` in a rundown takes
  `{ "graphic": "Scorebug" }` beside cues and folders: that graphic's live controls stay under the monitors
  whatever the operator selects. It works for `noacg save --production` and `noacg pack`.
- **The production page shows which agent asks to operate it.** Agents on one computer share a sign-in, so Claude, Codex and
  Antigravity all showed the same name. The line now reads, for example, "Codex (signed in as noacg CLI on PC)", in the
  list of presses too. When an agent was started by another one, only the sign-in shows, as before.
- **Your agent says where the preview is when another pane covers it.** In the Claude app the preview can open
  behind another pane. The agent now checks, and tells you the keys that bring it to the front.
- **Tune calls things by plain names.** "Size" instead of "Whole-graphic size multiplier", "Card background" instead
  of `--card-bg`. Point at a name for the full comment, and long names take two lines instead of being cut off.
- **A blocked first check no longer reads as something missing.** When your agent's own sandbox stops
  `noacg doctor`, the skill has it ask for permission and check again before it tells you to install anything.
- **Stop leaves an empty picture in the preview.** The dashed line of the part under the mouse stayed on the picture
  after Stop. Now no line is drawn off air, and the line of what you selected comes back with Play.

## 0.21.0 - 2026-12-26

This version changes a graphic's animation right in the preview, writes a whole show for SPX, and gives Antigravity
the skill with one command. Nothing to do besides updating, except in Antigravity: run that command once.

- **The live preview is easier to find your way in.** Tune has its own Play and Stop, so a changed value is seen in
  motion without switching tabs. Controls and Tune are two large tabs, the four backgrounds have names and sit
  under the graphic, and a line there says that a click on a part picks it for the chat. Update is dimmed while
  Live is on, and Next on a graphic with one step, because they have nothing to do there. Exported control pages
  are unchanged.
- **Pick how the graphic comes in and goes out, in the preview.** Tune has a list for In and one for Out (fade,
  slide, wipe, pop, zoom, blur, and a typewriter for In) with an ease beside each: smooth, slow at the end,
  overshoot, bounce, spring. A pick plays at once. The elements keep their order and end where they did, Undo
  brings the old animation back, and the agent is told what was picked. Anything else is one request in the chat.
- **`noacg sheet --check` and `noacg inspect` take a whole set.** Give them a `.noacgpack.json` and every graphic of
  it is checked against the sheet, or described; `--graphic "<name>"` picks one, and `noacg sheet --out` makes the
  sheet of that one.
- **A workbook with several sheets is read from the right one.** `noacg sheet --check` took the first sheet, often
  the instructions. It now takes the one that gives the graphic the most values and says which, and `--tab <name>`
  reads another. A Google link that names no tab and gives nothing says to open the right tab.
- **`noacg pack` writes a show for SPX.** `noacg pack ./strap ./clock --name "Evening" --rundown cues.json --for spx
  --out evening.zip` makes what the website's SPX export makes: the graphics, and an SPX project with the rundown
  ready to play. The README in it says where its two folders go.
- **Antigravity gets the skill with one command.** `noacg skill install antigravity` puts it where every
  Antigravity chat finds it, so you no longer paste a prompt into each one. Run it again after an update:
  `noacg doctor` says when that copy is older than the tool.
- **The skill knows the ready StarCraft II sets**, Duel Cup and Toon Cup, and where their sheet and instructions are.
- **The guide covers a match clock that ends by itself.** A penalty or a shot clock that stops with the match clock
  now keeps its time when that clock reaches 0:00 and nobody presses Stop, in a published production and on control
  pages exported from now on. The guide tells the agent to hold such a clock in the graphic at that moment too.

## 0.20.0 - 2026-12-26

This version prepares the spreadsheet for a graphic with many values. Nothing to do besides updating.

- **`noacg sheet` makes the spreadsheet a graphic is filled from, and checks it.** `noacg sheet ./bracket --out
  bracket.xlsx` writes the graphic's values as a table with rows and columns, read from the names of its
  fields. `noacg sheet ./bracket --check <file or Google Sheets link>` says what every field takes from the
  filled-in sheet and what does not arrive, and prints the lines that connect it in a new production. The
  skill now prepares this for a bracket, a line-up or another graphic with many values, and tells you where to
  write what.
- **Your agent can start an upright graphic through the MCP tool.** `scaffold` there takes `resolution`, as
  `noacg scaffold --resolution 1080x1920` does in a terminal, and the help and the guide now name it.
- **The MCP tool refuses an argument it does not have**, and names it. Before, it dropped the argument
  without a word, so a graphic meant to be upright came out 1920x1080.

## 0.19.1 - 2026-12-25

This version repairs plugin updates in Codex.

What you may have to do, if you use the `noacg` plugin in Codex: run these three commands once.

```
codex plugin marketplace remove noacg-studio
codex plugin marketplace add NoaCG/NoaCG-Studio --sparse .claude-plugin --sparse cli
codex plugin add noacg@noacg-studio
```

What is fixed:

- **Codex could stay on an old plugin.** Codex downloaded the whole NoaCG repository for every update and
  gave up after 30 seconds, so on a slow connection or disk the old plugin stayed. The install commands now
  download only the two folders the plugin needs, which takes a few seconds.
- **`noacg doctor` prints the repair.** When the plugin in Codex is behind, it shows the three commands above.

## 0.19.0 - 2026-12-25

This version lets your agent operate a show that is on air, once you allow it.

What you may have to do:

- Update the `noacg` plugin too, so your agent reads the guides that match this version.
- Open the published production in NoaCG, ask your agent to operate it on air, read what the page says and
  press Allow on air. Keep that tab open.

What is new:

- **Your agent can operate a published production.** `noacg operate ask "<name>" --on-air` asks for it. After
  you allow it once, the agent takes, changes and removes graphics that viewers see, without asking each time.
  It can make mistakes. Stop agent is always on the page, and Setup, Agents lists every press.
- **It plays graphics only.** Clips, lights and other devices are refused on air, as in a rehearsal.
- **It says when something is wrong.** `noacg operate` tells when the page has lost its connection, when no
  output is open, and when somebody else has changed a graphic since it last looked. A press that did not
  arrive in time is given up, and the answer says so.
- **A rehearsal stays a rehearsal.** Publishing the production ends it, and nothing pressed for a rehearsal ever goes on air.
  An older version of this tool can only rehearse.

## 0.18.2 - 2026-12-25

This version corrects two things an agent could tell you wrongly after a practice.

- **Scores and answers from a practice need no setting back.** They are forgotten when the practice ends, and
  `noacg operate` and the guide now say so. An agent could ask you to clear them.
- **Texts that do not fit are part of the report.** The guide asks your agent to name sample texts and other
  words that do not belong in your show.

Update the `noacg` plugin too, so your agent reads the guide that matches this version.

## 0.18.1 - 2026-12-25

This version is about watching a graphic while your agent makes it: nothing is saved until you
say so.

What you may have to do:

- Update the `noacg` plugin too, so your agent reads the guides that match this version. If yours is
  0.12.4 or older, it has no live preview at all.

What is new:

- **Your agent asks before it saves a graphic you are watching.** You can still move it, recolour it or
  ask for a change first. Before, it saved the graphic to your library as soon as its own checks
  passed. When your request asks for the save, or you did not ask to watch, it still saves at once.
- **Your agent tells you when your NoaCG plugin is old**, and how to update it. A plugin does not
  update itself unless you turn that on, and until now only the agent saw it, in `noacg doctor`.
- `noacg doctor` prints that update as two commands, one per line, because Windows PowerShell refuses
  two joined with `&&`.

## 0.18.0 - 2026-12-25

This version lets your agent try a whole show, with clips, lights and sound, without any of it
reaching your equipment.

What you may have to do:

- Update the `noacg` plugin too, so your agent reads the guides that match this version.
- Open the production in NoaCG and press Practice in its Setup menu, then ask your agent to run the
  show. For a published show, NoaCG offers to practise a copy.

What is new:

- **Your agent can run every cue in a practice.** After you press Allow once, `noacg operate` takes clips,
  device cues and whole folders too. On the ordinary page it still plays graphics only.
- **It can tell you what is not ready.** `noacg operate` lists what each press would have sent and where, what was
  refused and why, which cues are locked or have no file, and which cues nobody has tried. It cannot tell
  whether a device or a file is really there.
- End practice also ends your agent's permission. The ordinary page never goes on with it.

## 0.17.0 - 2026-12-25

This version makes an agent's rehearsal of your show easier to trust: it reads what is on screen
instead of guessing, and tells you what to set back before the show.

What you may have to do:

- Update the `noacg` plugin too, so your agent reads the guides that match this version.

What is new:

- **A graphic can have several clocks that survive a reload.** Before, NoaCG's output kept the start
  time of one clock per graphic. A shot clock or a penalty clock now names the events that start,
  stop and reset it on its element; `noacg docs contract` shows how.
- **Your agent can read the score and the texts in a rehearsal.** `noacg operate` now shows every cue's texts
  and what each graphic that is on is showing. Before, it named the cues only, so the agent could not
  check a score, or see what had changed in a cue it was refused.
- `noacg operate` says that a score or an answer changed in a rehearsal stays in the show, so set it back before
  air. After you press Stop, a press says so, instead of telling the agent how to ask again.
- `noacg operate` right after a press waits until the graphic has acted on it. Before, a clock that had just
  been paused could still be listed as running.

## 0.16.0 - 2026-12-25

This version puts your graphics on air without a NoaCG account, and lets a graphic follow a
spreadsheet.

What you may have to do:

- Update the `noacg` plugin too, so your agent reads the guides that match this version.

What is new:

- Without a NoaCG account your graphics now go on air in OBS or vMix too. `noacg pack ./opener ./strap
  --name "My show" --out ./show` writes the folder the website exports: double-click its launcher, and an
  operator page opens with your rundown. The command prints the exact address and size for each Browser
  source. It needs no internet. One graphic is enough, and a `.noacgpack.json` you made earlier can be
  the input. `--out` with a name ending in `.json` still writes the package file; any other name is now a
  folder. An account is only needed to control the show from another computer, or to keep it in NoaCG.

- A package from `noacg scaffold` takes CasparCG's XML template data, as its FIELDS.md says. Before, the
  server answered OK and the graphic went on air with its sample text. A package you made earlier gets
  this from `noacg validate`.

- A graphic can follow a spreadsheet. Save the sheet as a CSV file beside the graphic, and name it in the
  graphic's `<head>`: `<meta name="noacg-data-file" content="results.csv" data-rows="f3">`. After
  `noacg validate`, the package reads the file at every Play and Update and puts its rows in that field.
  `data-header="f4"` puts the column headings after the first in another.
  A missing or half-saved file leaves the last good rows on. It works in CasparCG, SPX, OBS and vMix.

## 0.15.0 - 2026-12-25

This version is about your agent working with whole shows: it can see your productions, prepare a
running order with more than graphics in it, and play a rehearsal with you.

What you may have to do:

- Run `noacg login` once more and allow reading your productions. An earlier login did not ask for it.
- Update the `noacg` plugin too, so your agent reads the guides that match this version.

What is new:

- `noacg productions` lets your agent see your shows: the list of your productions and your teams',
  and for one of them its graphics, its rundown with every cue's texts, and what is on air. It only
  reads, and cannot play, stop or publish anything. It says which device cues are still locked. A key
  from before this version does not have it: run `noacg login` once more and allow reading your
  productions. What is on air is known for published productions, and not for clips played through
  NoaCG Bridge.

- `noacg operate` lets your agent play a rehearsal of a production you have open and have not
  published. It asks, you press Allow once on the production page, and it can then take, update and
  remove graphics and press their buttons until you press Stop agent. Nothing it does goes on air.
  Every press is listed on the page, under Setup, Agents.

- `noacg save --production` can deliver a whole running order, not only its graphics. A cue in the
  `--rundown` file can be an OSC, HTTP or MIDI message, a Bitfocus Companion button, or a place for
  a clip or sound, and `devices` lists the desks the OSC cues send to. Every message arrives locked:
  nothing reaches a light, a sound desk or a mixer until you test it or allow it in the production.
  For a clip, you choose the file yourself. `sheets` connects a Google Sheet tab, so a field of a
  graphic follows a cell of it. All of these come with a new production. If your NoaCG
  cannot keep them yet, the command says so and saves nothing.

- `noacg companion` lists the buttons of a Bitfocus Companion on your network, with the page, row,
  column and names that a Companion cue needs. An agent can use it to pick the right button when it
  prepares a show. It never presses one.

- `noacg docs show` tells an agent what a whole show can hold beside graphics, and what is left for you
  to do: test or allow the device messages, choose the clips and fill in addresses.

- A `--rundown` file with a key that means nothing, such as a misspelt `folders`, is refused by name.
  Before, it was left out without a word.

- A graphic whose page title holds a character that HTML spells out, such as `&`, gets the right name.
  `noacg validate` made `tea_amp_cake.html` from the title `Tea &amp; cake`, and the control panel and
  the preview showed `&amp;`. Now they say "Tea & cake" and the files are `tea_cake.html` and
  `tea_cake.ograf.json`. The next validate renames a package that has the old names, and its OGraf id
  with them, so point OBS or your renderer at the new file. A name with a dollar amount, such as
  "Win $100", is also written into the title as you typed it.

- `noacg screenshot` says what `validate` warns about a button it presses, such as one that counts a
  text field as a number. Before, only `validate` said it.

- `noacg coverage --data winner=Anna` gives a field a value for the pictures of the buttons, steps
  and Out. A winner left empty in the graphic on purpose is there when Reveal is pressed.

- Long text is tried in more of a list line. `validate` also lengthens the names and titles before the
  last part, and `coverage` those after the first. Times, codes and numbers in front stay as they are.

- `validate` warns when a number breaks onto two lines, such as a score of 188 in a narrow box.

- `validate` no longer says that a long text is cut when the graphic fits it a moment after the
  update. When a text is cut only if it changes on air, and a new Take shows it whole, it says so.

- `noacg save --update`, and the plan for a published production, now say that the new version reaches
  the outputs by itself when automatic updates are on.

- `noacg scaffold` refuses a `--font` or `--palette` that does not exist and lists the real ones. Before, it
  took the first one without a word.

- `noacg validate` warns when a font's `@font-face` rule names a file that is not in the package.

- `noacg screenshot <package> --panel --out panel.png` shows the control panel the operator will
  use, after the Take and any `--event` you give. You see how the buttons are grouped, which ones are
  greyed out at that moment, and the numbers a press moved. `--state off` shows it before the Take.

- `noacg screenshot --state stress --data f0=...` keeps the long test text in the other fields. It
  used to drop all of it and show the short sample.

- A picture field given a path outside the package, such as `file:///home/me/still.jpg`, is now named
  with what to do instead. Before, the frame showed a broken picture and nothing said why.

- `noacg validate` fails when the SPX definition in the HTML cannot be read, for example after a
  missing comma. It used to write an empty field list over it and answer OK. Your file now stays as
  it is.

- The warning about a field that is not drawn no longer says that typing into it changes nothing. A
  field that holds a row number is not drawn and can still change the picture.

- The scoreboard recipe says what a press of -1 at 0 followed by two goals reads: 2 with the lower
  limit, 1 without it.

- When NoaCG turns a request down, such as a neutral start for a type that has none, you get its
  sentence alone. Before, it came with a stack trace from inside the site.

## 0.14.0 - 2026-12-24

This version is about getting graphics into your show with fewer surprises, and about your agent
checking its own work better.

A graphic your agent makes from a short request also looks different now, because it no longer
starts from the same dark box every time. Graphics you already have stay as they are.

What you may have to do:

- Run `noacg login` once more. Adding to a production you already have, saving a new version of a
  graphic and reading your profile each need a permission that an earlier login did not ask for.
- `noacg save --production` with the name of a production you have now adds to it, where it used to
  make a second one. A graphic that is there already is asked about: add `--update` or `--again` to
  a script that saves the same graphic twice.
- Update the `noacg` plugin too, so your agent reads the guides that match this version.

What is new:

- A -1 button can stop at 0. Put `"min": { "f1": 0 }` beside `adjust` in the button's
  `machine.controls` entry, and neither the button nor the - beside the number goes lower.
  `noacg inspect` says so on the button's line. Graphics without `min` work as before.

- A frame of a +1 or -1 button's press counts a half point: 2.5 becomes 3.5, as in NoaCG Studio.
  Before, it showed 3.

- `noacg coverage` is about twice as fast on a graphic with many buttons, with the same pictures and
  findings: a basketball scoreboard with 14 buttons takes 50 seconds instead of 114.

- The graphic contract explains how to build a clock that counts up and keeps counting off air, with
  an example. It also says that a press writes its values into the fields without calling `update()`,
  and what a button's `add` and `remove` do to a list.

- A graphic made from a one-line request no longer comes out as the same dark box with an amber edge.
  The plain scaffold is now a grey wireframe, and the skill has the agent settle which show the
  graphic belongs to and compare three directions before it builds. A brief or a brand you give still
  decides the look.

- The plain scaffold no longer cuts the tails off letters like "g" and "y" in some typefaces.

- `noacg coverage` lists a picture once when several states look exactly the same, and names every
  state it stands for (`standsFor` in `review.json`, `sameAs` in `coverage.json`). A scoreboard with
  many buttons had the same picture to open again and again, and `noacg record --review` asked for a
  verdict on each copy. One verdict now closes them all.

- `noacg coverage` draws the same motion at the same moments on every run. Before, a run could start
  its clock a few milliseconds off, so a graphic you had not changed came back with new pictures of
  its animations, and the verdicts you had given them were lost.

- `noacg coverage` tries a real picture in every image field, once at 16:9 and once tall, after the
  Take, at the last step and after each button. It names a text the picture covers or pushes out of
  the frame. Before, an empty image field passed every check, and the first photo loaded could
  cover a title.

- The stand-in photo `noacg coverage` puts in an empty image field looks like a photograph: a
  landscape, edge to edge. The old one, a dark figure in a light border, looked like a missing image.

- A Bridge started with `noacg bridge` can send MIDI messages for MIDI cues, on Windows, macOS and
  Linux. On macOS and Linux, a message the system refuses can still read as sent. It has not been
  tried with a real MIDI device yet, and sending from Linux is untested. The MIDI driver is an
  optional part of the install: without it everything else works.

- `noacg coverage` ends its long test values on the sample's own last word. Before, a value could stop
  mid-sentence ("Got a question for the"), so a graphic that showed every word looked as if it had cut
  the text.

- A clock's working time field, such as "Ends at (HH:MM)" or a time you type to correct a running
  clock, is no longer reported as reaching no pixels. One that nothing reads still is.

- `noacg coverage` no longer reports a button as dead because it leaves the graphic in the same state,
  such as +1 min on a timer. It looks at the picture instead: a press that changes something passes,
  and one that changes nothing is named. It also finds buttons that need two others first, such as
  Resume after Start and Pause.

- `noacg scaffold --help` lists `--font`, and `noacg coverage --help` says how to give a stand-in
  picture with `--stress`, and that the Take and each button are also shot at 10 seconds.

- `noacg validate` given the folder above a graphic, such as `.` in a folder that holds one, now
  refuses and names the graphic's own folder. Before, it wrote a second copy of the whole graphic
  into the folder it was given.

- `noacg preview` takes several graphics. `noacg preview ./background ./scorebug ./name-strap` shows
  them on one page, side by side or on top of each other in the order you name them, back to front,
  so you see what goes together and what covers what. Each keeps its own controls and sliders, and an
  edit to one reloads only that one. One folder works as before.

- You can see what a save would do before it does it. `noacg save ./strap --production "Evening news"
  --plan` names the production, the layer each graphic gets, where the new cues go and how much of
  your account's storage is used, and saves nothing.

- Saving a graphic into a production that already has it no longer adds a second copy without a
  word. The save stops and asks: `--update` gives the one that is there this version and keeps its
  cues, `--again` adds it as a new graphic. A graphic that someone changed by hand in the studio is
  not replaced, and a new version that reaches your other productions names them. If a script of
  yours relied on saving the same graphic twice, add `--again`.

- A save can carry large pictures and video. What does not fit one delivery goes to your account's
  storage first, in parts, and an upload that was interrupted goes on where it stopped. One graphic
  still holds about 9 MB of pictures and video, and your account's storage limit still counts.

- A rundown file can bring shared data along: values several graphics show, such as a score, and the
  fields that follow them. `noacg docs skill` shows the format. It comes with a new production.

- `noacg validate ./graphic --zip graphic.zip` writes the checked graphic as one file that any OGraf
  renderer and NoaCG Studio both open.

- The skill has two new recipes, in `noacg docs self-check`. One has your agent list what you asked
  for, test each part and repair it in at most two rounds, and say what is still wrong or not
  tested. The other hands the request and the pictures to a fresh reviewer who does not know how
  the graphic was made; it runs only when you ask for an independent check.

- Some agent programs save the pictures of a tool answer as files instead of showing them to the
  model, which could then say a graphic looked fine without having seen it. Every answer with
  pictures now tells the agent to open such files before it judges the graphic.

- You can now press every action of a graphic in one go and see what each one does. `noacg screenshot
  <dir> --event goalA --event final --screenshots <dir>` starts from one Take, takes a picture after
  every press and puts them side by side in `presses.jpg`. The text says what each press changed,
  points out one the graphic refused, and names the actions you did not press. Over MCP it
  is `events` with `screenshots`. `noacg validate --screenshots` now also names the buttons its
  pictures do not show, such as a goal that only adds a point; before, nothing said so.

- `noacg mcp --root <dir>` holds the MCP server to one folder. An MCP server runs outside the
  protection your agent has around its own commands, so until now it could read and write packages
  anywhere your account can. With `--root`, a path that leaves the folder is refused, also through a
  link, and a relative path starts there. `noacg mcp --no-save` starts the server without `save`, and
  `pack` then only writes its file, so nothing reaches your NoaCG until you send it. Without these
  options the server works as before, except that it now refuses a flag it does not know.

- Over MCP, a `scaffold` value that begins with `--` is now used as written. Before, a name such as
  `--Late` was lost, or read as an option of the command.

- `noacg types <id> --sheet designs.jpg` draws every catalog design of a type side by side, on air
  with its sample text and its id under it, close enough to read, so you or your agent can pick a design by its look
  instead of scaffolding them one by one. The MCP tool returns the same picture for `types` with a
  `type` and `screenshots`.

- `noacg scaffold --svg` recognises a scoreboard, a quiz or a live vote from the drawing itself, so
  artwork whose layers have no useful names no longer comes out as plain text. When the drawing
  could be more than one thing, the notes say which, and the new `--as <type>` settles it: `--as
  quiz`, `--as score`, `--as none` for plain artwork.

- `noacg validate` says how much text each line of a graphic takes, and what happens to longer text:
  it gets wider, takes more rows, gets smaller, or is lost. A new warning, `text-room`, names a line
  that loses text, or sets it too small to read, at a length an operator is likely to type. A
  package that passed still passes. A panel of fixed width and one that follows its text are both
  fine, so neither is warned about.

- A graphic whose text names a font that is not in its package is now pointed out. Before, the text
  was drawn in another font on any machine without that font installed, and nothing said so.
  `noacg scaffold --svg` lists each missing font and `noacg validate` warns about it, both with how
  to supply it. It is a warning, so a package that passed still passes. If you see it, add the font
  and validate again, because the text widths change with it.

- In `noacg preview`, a number typed in the Tune panel straight after another change could come out
  wrong: typing 2 over 1 could give 12, because the panel redrew itself as the earlier change was
  saved. What you type now stays as you typed it. Nothing to do.

- The graphic skill is stricter about calling a graphic ready. A graphic is now handed in as not
  ready when a required logo is missing (a made-up stand-in counts as missing), a fixed label
  shows twice, or any state the agent looked at would be wrong on air, even when it validates.
  Fixed wording such as a poll's heading or a table's column headers is set once per show in the
  Data panel instead of being an operator input, and the agent now checks the whole frame at a
  small size: logos recognisable, figures readable, a ticker's longest story on screen long
  enough to read. Nothing to do.

- The graphic skill now asks every graphic to get the basics right before it is handed in. A
  design review of agent-made graphics found them failing on basics rather than taste: graphics
  not handed in, type too small for the screen they air on, long names pushing scores and clocks
  around, placeholder logos, live buttons never pressed, and one small dark box for every kind of
  graphic. The agent now gives what the graphic shows a realistic value, presses each live action
  the brief names and looks at the result, sizes text for how far away it is read, lays out each
  kind of graphic for its job, keeps scores and clocks in fixed slots, tests long and accented
  values, and says a graphic is not ready when something does not work. Nothing to do.

- `noacg profile` prints what your NoaCG account knows about how you work, for your agent to read
  at the start of a session: the agent mode you chose in Settings (just do it, a few questions
  first, or an interview), your brands with the notes you wrote for them, your default brand, and
  the graphics you starred as favourites with their notes. `noacg profile favourite "<name>"`
  copies a favourite into a new folder, so the agent can adapt it and save it as a new graphic;
  the original stays as it is. Until now an agent started from nothing in every session. Reading
  the profile needs its own line at `noacg login`: run `noacg login` again once to allow it.

- The graphic skill now has recipes: short notes on what an operator needs from one kind of
  graphic, read only when the agent makes that kind. The first is the timer. A timer made from a
  short prompt now gets Start, Pause, Resume and Reset buttons and an Ends at field: type 19:30
  and it counts to that time, with no minutes worked out by hand. `noacg docs recipe <id>` prints
  a recipe, and the MCP tool's `docs` gives the same text for the topic `recipe <id>`. Nothing to
  do.
- The graphic skill no longer starts `noacg preview` for everyone. A user who just wants the
  graphic gets it with one line at the end offering the preview; a user who asks to watch ("show
  me as you build"), in the request or later, gets it started as soon as the folder exists, and
  it stays for the rest of the session. The Codex app's in-app browser is now named as a place to
  show it. Nothing to do.
- A NoaCG account now has a setting, "Allow NoaCG to use my data to improve NoaCG" (Settings,
  Privacy, off until you turn it on). `noacg whoami` says whether it is on. When it is, the graphic
  skill sends a short description of what you asked for with `noacg save --brief-file <file>`, and
  NoaCG keeps it with the saved graphics so people at NoaCG can review them and improve the skill.
  When it is off, nothing is sent, and NoaCG drops a description sent anyway. Turning it off
  deletes what was kept. Nothing to do unless you want to turn it on.
- When you type into the preview's panel and ask your agent to keep that text, the graphic skill
  now writes it as each text field's default, so the next validate and the saved graphic show it.
  A number, list, colour or image field is not copied from the screen; the agent asks for its
  value instead. Nothing to do.
- `noacg preview` can now move the graphic. The Tune tab has a position pair (from the left or
  right edge, from the top or bottom edge, or off the centre, as the graphic is anchored) for any
  graphic whose root is placed the way a scaffold places it. The graphic moves while you drag,
  and letting go writes only that number in `css/template.css`, so the studio and every playout
  target put it in the same place. Until now the position could only be changed by asking the
  agent. Nothing to do.
- An agent can now hand over a show's folders and pins with its rundown, so the operator who runs
  it no longer rebuilds them by hand. Write the `--rundown` file (or the MCP `rundown`) as
  `{ "cues": [...], "folders": [{ "name", "cues": [cue labels], "mode": "manual" | "together" }],
  "pins": [{ "cue": label } | { "folder": name }] }` for `noacg save --production` or `noacg pack`.
  A label or folder name that matches no cue, or more than one, is refused before anything is
  sent, naming it and every match. `noacg validate --rundown <file>` checks a rundown on its own,
  and `noacg inspect --rundown <file>` prints its cues, folders and pins. A plain list of cues
  works as before.
- `noacg coverage --json`, and the `coverage.json` it writes, now say where each `--stress` value
  went, under `placement`: the field id and the rule that put it there (`id`, `position` for an
  `f0`, `f1`... key, counting hidden fields; `picture` for a `bright:` or `dark:` picture moved to
  a free picture field; `logo`), or `null` and why (`unmapped`, `no image field`, `not a
  picture`). Until now only the notes named the values that went nowhere, so a tool that wanted
  to know which field showed a value had to work it out again, and could get it wrong for a
  video file field or a hidden field. Nothing to do.

- `noacg coverage` now also shoots an update of each list and number field, not only of the first
  text. A poll's options move their numbers a line (so every bar moves and the lead changes), a
  list with no numbers goes to its long lines, and a number goes up by one, each as its own
  `update-<field>` strip. Until now the one update frame changed the first text field, so the
  values that change on air in a poll, a score or a ticker were never shot changing. Coverage
  shoots at most four updates and says which fields it left out. Nothing to do.

- `noacg types live-poll` now says that each option's number is a vote count shown as its share,
  that bars and figures stay hidden until Show result, and that an option with no count airs as
  0%. `noacg types poll` says that its figure is the bar's percent, shown at once. Nothing to do.

- The stress frame (`noacg screenshot --state stress`) and `bench-stress` now give a number at
  the end of a list line a digit more in its own format ("Popcorn | 42%" becomes "Popcorn |
  188%") instead of "42% 42%", so a list graphic's numbers are stressed too. A line whose last
  cell is empty ("Popcorn |") doubles the cell before it instead of showing "Popcorn | Popcorn |".
  A graphic that held its list numbers only at their sample width can now report a bench-stress
  finding. Nothing to do.

- `noacg screenshot --help` now lists everything `--event` takes: an event's name, `take`,
  `next`, `out`, `field=value` (an update, such as `"f1=Popcorn"`) and `wait:<time>`. It used to
  say only "operator presses", so checking that an update moves the graphic meant guessing.
  `noacg coverage --help` now says what the `--stress` file holds: a JSON object of field id =
  value (plus `logo` and `background`), or a brief holding one as `"stress"`; they set the long values coverage shoots. `noacg scaffold --type live-poll` now says
  `(live-poll)` on its success line instead of the type's category (`(poll)`). The skill says the
  stress frame widens number fields and doubles a list line's last cell, rather than "every
  number". Nothing to do.

- `noacg save ./graphic --production <name or id>` now adds to a team production of a team you
  are in, as it adds to your own: a cue per graphic, Off, last in the rundown (or first with
  `--first`), on a free layer. Until now a team production was refused and you added the graphic
  in the studio. A teammate who saves at the same moment never loses their edit: the add is built
  again over their version. This includes a team production whose designs are kept apart. A team
  production of a team you are not in is refused. Nothing to do.

- `noacg status <production id>` now answers the latest delivery into that production, so a
  graphic you added to it later shows up, marked as added. Until now it answered the delivery that
  first made the production, and an agent checking by the production's id could report its add as
  missing. Its first line now says when the graphics were added to an existing production.
  Reading back by the operation id or the graphic's id is unchanged. Nothing to do.

- `noacg save ./graphic --replace <graphic id>` saves a new version of a graphic already in your
  library instead of a second copy. Until now, fixing a graphic that was in a production meant
  saving a copy, swapping the cue by hand, setting its layer again and deleting the old graphic.
  Now the graphic keeps its id, name and saved entries, and your productions that use it take the
  new version: every cue keeps its values, layer and place. Nothing on air changes: the outputs
  show the new version when you next publish the production (at once when automatic updates are
  on), and a graphic already on air keeps its look until its next Take. A team production that
  uses it offers Update in the studio. A graphic that is not in your library, one from a community
  pack, or a new version of another type is refused and nothing is saved. Running the same command
  again never applies it twice. The MCP tool's `save` takes it too, as `"replace"`.
  What you have to do: run `noacg login` once more and allow "Save new versions of graphics in
  your library". A key from an earlier login is refused for `--replace` and told so.

- `noacg save ./graphic --production "<name or id>"` now adds the graphic to a production you
  already have, as a new cue at the end of its rundown (`--first` puts it at the top). Until now
  it could only make a new production, so a graphic made during a show had to be added by hand.
  The new cue starts Off: the save takes, publishes and airs nothing. A name that matches none of
  your productions still makes a new one. A name several of your productions share, or
  a production whose last cue is timed to take the next one by itself, is refused
  and nothing is saved, with the reason and what to do instead.
  What you have to do: run `noacg login` once more and allow "Add the graphics it saves to your
  productions". A key from an earlier login is refused for an existing production and told so.
  Note that the same `--production "<name>"` that used to make a second production of that name
  now adds to the one you have.

- `noacg preview`: on the Tune tab, a small value (a grain of `0.035`, a letter-spacing of
  `-0.02em`) gets a slider of its own size. It used to get the same slider as a value near 1,
  which passed it in two steps and could not hold its third decimal.

- `noacg save` and `noacg pack` can make a cue per row of a spreadsheet, so a list of guests or quiz
  questions no longer has to be typed or turned into JSON first: `noacg save ./guest --production
  "Friday show" --rundown guests.xlsx`. It takes one graphic and a `.csv`, `.tsv` or `.xlsx` whose
  first row names the graphic's fields; a quiz takes Question, Answer A, Answer B and Correct. A wrong
  row refuses the whole file and says which row. A `Duration` column, in seconds, makes the graphic
  go out by itself when the time is up. In a JSON rundown it is `"duration": 8` on the cue.

- `noacg pack --save` against a NoaCG without accounts, such as one running on your own machine, now
  says plainly that nothing was sent. Before, it said the package may or may not have arrived. Nothing
  to do.

- A spreadsheet given to `--rundown` reads right in more cases. A CSV that Excel saved without
  UTF-8 keeps its accented letters, and a cell holding an Excel error such as `#DIV/0!`, in a workbook
  or a CSV, is left empty and named, where the error used to become the cue's text.

- Four more recipes for the graphic skill: `scoreboard`, `poll`, `winner` and `question-qr`. A
  scoreboard gets a button that takes a point back, and Final and Reopen. A poll can close the vote,
  show the result and call the winner. A winner graphic holds the name back until you press the
  button. A question with a QR code can shrink to a corner and show that questions are closed. Your
  agent reads the one it needs by itself, so there is nothing to do.

- The `noacg coverage` frame with the values taken out names the one text it keeps.

- A CSS fade or slide that a press starts is now shown as it runs. In the frames of `noacg coverage`
  and `noacg screenshot --event` it stood still near its start, also in the frame called settled, so
  a working animation looked broken. Those graphics get new pictures to look at once.

- `noacg validate` judges long text with your own numbers too. Before, a number that chooses what is
  shown, such as the next talk of an agenda, was raised past the end of the list, so "Survives text
  twice as long" could pass on a frame with no rows in it.

- When the checks in `noacg validate` do not finish, it says so and names the number fields it had
  raised, instead of "Target page, context or browser has been closed".

- The `Text:` lines of `noacg validate` say that 120 characters is the longest text measured. They
  used to say "longer text takes more rows", which nothing had tried.

## 0.13.0 - 2026-12-12

`noacg preview <dir>` is new: it shows the graphic playing on a local page while you or your
agent work on it. Until now the only way to see a graphic before saving it was a screenshot.
The page plays the package as it is on disk, with the graphic's own control panel beside it, so
you type field values and press Play, Stop and the graphic's own buttons as an operator would.
Save a file and the page shows the change at once, still on air and with the values you typed.
It needs no account and no network. The command prints the address and returns; add `--open` to
open it in your browser. Stop it with `noacg preview stop <dir>`, or leave it: it stops by
itself after 30 minutes with no page open.

The preview page has a Tune tab for fine adjustment without asking the agent for each nudge.
Every value in the `:root` block of `css/template.css` gets a control: a colour picker that
keeps the colour's transparency, or a slider with a number box for a size, an angle or a time.
Motion speed has one too. The graphic follows the control while you move it, and the file is
written when you let go, so what you see is what is on disk. Undo steps back through your
changes. To get a control for something that has none, ask the agent to make it a variable in
`:root`; it appears without a restart. A value the stylesheet sets in more than one place has no
control, because a slider could not say which of them the graphic ends up using. Run `noacg validate` again before saving a graphic
you tuned: the page shows "Edited since last check" until you do.

You can also point. Click any part of the graphic in the preview and it gets an outline; then
tell your agent "make this bolder" or "move this up". `noacg preview status <dir>` is the
command the agent runs to learn what you mean: the element you selected, the values you changed
on the Tune tab since it last looked, what each field shows and whether the graphic is on air.
The skill now tells the agent to start the preview while it builds, to read that status before
acting on "this", and to give you sliders for the values worth nudging.

`noacg save --production` now ends with the steps to take the production to air: open the link,
press Publish, add the output for your player, press Take on a cue. Name the player with
`--player obs`, `vmix`, `browser` or `casparcg` to get the steps for it; without it, and in the
MCP tool, the steps name every route. `--json` carries them as `nextSteps`. The save still
publishes and airs nothing.

`noacg coverage` now shows a reveal graphic after its reveal. A settled frame used to be taken at
a fixed 1.5 s, so a step that runs longer was shown mid-motion; it now waits until the step's own
timeline has ended, and each Next waits for the step before it. The empty values leave number
fields empty too, the long and the empty values are also shot at the last step, and Out and a new
second Take start from there. The help text no longer says coverage is every frame: it names what
the sheet holds.

`noacg validate` no longer warns that a number field reaches no pixels when the design only paints
plausible values (a score that shows a dash until a judge has scored). A number field the test
value does not reach is now also tried with two small values near its default; a field drawn
nowhere still warns.

`noacg types <id>` prints one type in full: every field with its kind and default, every operator
event, every design, and the scaffold command to start from it. The whole list runs to more than
30 KB, more than an agent reads in one go; over MCP, `types` takes the same `type` argument.

`noacg validate` no longer warns that an animation layer keyed by a descendant or compound selector
(`.goal .word`, `.goal.big`) targets something missing when every class it names is in the markup.
A selector naming a class that is not there still warns.

The engine line `noacg validate` prints now describes the package it writes. Validate rewrites
`inset: 0` into `top`, `right`, `bottom` and `left`, which every engine reads, so a first run no
longer reports a Chromium 87 requirement for a line the same run replaced.

An image field made with `scaffold --fields "Photo:image"`, and a photo field of a type, now lets an
SPX operator pick JPG photos as well as PNG. SPX matches a field's `extension` as part of each file's
extension, so a list such as `"png,jpg"` offers nothing; the field now writes `""`, which offers
every file in its folder, and the OGraf manifest lists png, jpg, jpeg and webp. A logo or crest field stays
PNG. The typeless scaffold's comment and `noacg docs contract` now say that an empty picture is
hidden: a placeholder is yours to draw behind it.

`noacg screenshot --at` and `wait:` now ask for a unit. A bare number used to mean milliseconds,
so `--at 75` shot a frame 75 ms after the press when you meant 75 seconds. Write `75s`, `800ms`,
`2m` or `1:15`; a bare number is refused with the two readings to pick from, and `screenshot
--help` says so. `noacg --help` and `noacg docs` now list every reference the skill points you
to, including `setup`, `critique`, `hand-in` and `share`. Piping a command into something that
stops reading early, such as `noacg validate ./g 2>&1 | head -2`, no longer crashes with a stack trace:
the command finishes its work and the output that had nowhere to go is dropped.

`scaffold --fields` takes a comma inside a value written as `\,` ("Role:text=Economist\,
Northfield University"). Before, the comma silently started a new field named after the rest of
the value; now, when a field with no kind follows one with a value, scaffold says so and shows how
to keep them together. `screenshot --background` takes `light` and `busy`, the grounds `noacg
coverage` names its frames by. The skill now says when the stress frame uses a long real name: only
when the field's own words doubled are still shorter than that name.

`noacg coverage` now shows an empty image field, such as a guest photo, holding a stand-in photo in
its long frames. Before, a field nobody had filled stayed empty in every frame, so the look with a
picture was never on the review sheet unless a stress brief named one.

When validate says a graphic needs a newer browser engine than some playout servers have, it now
names what raised the bar and the line it found, for example `the inset shorthand (Chromium 87) in
the CSS: .x{inset:0}`, so you no longer have to guess which line to change.

`noacg docs` and the MCP docs tool no longer point at files you do not have: where the skill names
one of its references, the printed text names the `noacg docs` topic that prints it, and repository
paths are gone. The contract now explains the text-fit runtime some scaffolds carry (the inline
`font-size` and `height` it writes, and how to work with it rather than against it), says that
`:root` variables of your own are fine, and the validator notes say which text field validate's
stress check gives a long name.

`noacg fonts` lists the typefaces NoaCG ships with every graphic: the id `scaffold --font` takes,
the weights, and whether the digits hold one width for live numbers. `noacg fonts add "<family>"
<dir>` puts a Google font into a graphic: it downloads the files into `fonts/`, writes the font's
licence beside them and into the stylesheet, and adds the `@font-face` rules, so you no longer copy
fonts or their licence by hand. It refuses a family whose open licence it cannot check, and then
writes nothing. Listing the faces needs a NoaCG deployment from this release on; an older one
says it cannot list its fonts yet.

`noacg scaffold --svg <file.svg>` makes a graphic from your own SVG artwork, the way the studio's
import does: the layer names decide the fields and any behaviour. A vote board drawn with
`Question`, `Option 1`, `Bar 1` (at full length) and `Vote count` layers moves its bars to each
option's share, and a layer named `QR` draws the graphic's Join link as a QR code. It prints
the mapping: each part of the behaviour with the layer it uses, or the layer name that would
fill it. `--fill` fills the parts your names left empty, from where each unused layer sits and its
colour, and says why it chose each one. The graphic is named after the file. It needs a NoaCG
deployment that has this change.

A first session is smoother:

- `noacg --help` exits 0, and `noacg <command> --help` prints that command's usage only.
- `noacg inspect` says what each button does in the operator's field names, such as
  `Points 1 to 0, Points 2 to 0`, and starts a button that cannot be undone with `DESTRUCTIVE:`.
  It used to print field ids such as `f15`, or `-` for a reset.
- `scaffold --fields` takes the `hidden` kind (a value the graphic reads but never draws) and a
  select whose first option is empty (`Pick:select=|A|B`). Fields keep the order you declare
  them in. The kind and the order need a NoaCG deployment that has this change.
- A path with a space left unquoted is told to add quotes, where some commands used to say to
  delete the word.
- `noacg types` never prints a line wider than the terminal. A narrow one gets one block per type.
- When `noacg doctor` fails, its last line starts `NOT READY:` and names the fix.
- `noacg doctor` lists each copy of the skill in a skills folder that a session started there
  loads (`.claude/skills`, `.agents/skills`, or your personal one) with its version, and labels
  the installed plugin's row `skill plugin`. An old plugin no longer reads as if the skill you
  are following were out of date.
- After you edit a package's sources, `noacg validate` says the OGraf files now match them. It
  used to call the generated half stale, which read as a fault.
- A name field with a short default (`ALEX`) is stressed with a long real name in the stress
  frame, where doubling it stressed nothing. `scaffold --name` also renames the comments at the
  top of the CSS and JS files. Both need a NoaCG deployment that has this change.

## 0.12.4 - 2026-10-30

The CLI and MCP server now use patched dependencies, including their input validator and HTTP
helpers. Field values and production rundowns keep the same format. The Bridge command also
refuses long malformed local requests without pausing other requests during its access check.

Update a global installation with `npm i -g @noacg/cli`, or update the NoaCG plugin
through your agent application's usual update command. For one-off runs, select version 0.12.4
or later with `npx`.

## 0.12.3 - 2026-10-18

This update replaces vulnerable dependencies used by the CLI and its MCP server with patched
versions. The command names, graphic formats and saved login stay the same.

Update a global installation with `npm i -g @noacg/cli`, or update the NoaCG plugin
through your agent application's usual update command. For one-off runs with `npx`, select
version 0.12.3 or later so it starts a patched version.

## 0.12.2 - 2026-10-16

**A first reply that shows what you can make.** After connecting your account, the agent asked
"what should I make?" and left you to guess what NoaCG can do. It now suggests three example
requests (a set in your brand from your website, a scoreboard with buttons and your logo, a
podcast set as a production) and says you can paste your website, put a logo or pictures in the
folder, or name your colours and fonts. Asking "what can I do with NoaCG?" gets the same start.
If you already said what you want, it gets straight to work.

**Your brand, handled the same way by every agent.** Given a website, a logo or fonts, agents
used to differ: some reported where each colour came from and what they could not use, others
used a club crest without a word. The skill now says where to take your colours, fonts and logo
from, copies the logo into the graphic, bundles a font only when its licence allows it, and ends
with what was used, where it came from and what could not be used. For a logo or crest that is
not your own, it says you need the right to show it on air.

The starter prompt on Downloads uses this version. With the plugin, update it the usual way.

## 0.12.1 - 2026-10-16

**`noacg login` opens the right page on Windows.** On Windows, login opened a page cut off after
its first part, which said the agent request was not valid, and then reported that it could not
open a browser. The link it printed was complete, and pasting it into a browser always worked.
Login now hands the whole link to Windows, so the consent page opens as it does on macOS and
Linux. Login also says that the link works in any browser on this computer that is signed in to
the NoaCG account you want to connect, private windows included, which helps when your default
browser is not the one you use for NoaCG. The page you see after allowing access no longer says
the key can only save graphics: it can also make productions of them if you allowed that, and it
still cannot publish or play anything. You do not need to do anything; a key you already have
keeps working.

## 0.12.0 - 2026-10-16

**A set of graphics arrives in your library in one save.** `noacg save ./a ./b ./c` now validates
every graphic, refuses the whole set if one has an error, and delivers them all in one
operation. If the answer is lost or the command is interrupted, run the same command again: it
resumes the same operation and never saves a second copy. A set you changed since is a new
delivery. A self-hosted deployment needs the current NoaCG for this; noacg.studio has it.

**A production in the same save, when you ask for one.** `noacg save ... --production "Show
name" [--rundown cues.json] [--layer 10]` makes the graphics, the production, its layers and its
running order together, and prints the production's link. There is no Install step and nothing
is published or played. `noacg login` now asks for this as its own line on the consent page;
keys made by an earlier login can only save graphics, and a production save with one is refused
with nothing saved: log in again, or save without `--production`.

**Every save says where it went, and whether that was checked.** `noacg login` and
`noacg whoami` name the account and the deployment, and each save prints them with the links,
an operation id, and whether reading it back from the account confirmed it. `noacg status <id>`
reads back what a save or `pack --save` delivered and whether it is there now, including a
package that was installed or dismissed. "Don't allow" on the consent page now ends
`noacg login` at once instead of waiting out its timeout.

**Fewer copies when you also install a package.** `noacg save` and `noacg pack` stamp each
graphic with the same identity, so installing a package of graphics you already delivered
reuses them, and Home warns before an Install that would make a second production of the same
delivery.

**Smaller things.** `noacg docs skill` prints the whole procedure, so a session that never
installed the plugin follows the same steps. `noacg --help` lists the production flags on
`save`. When a deployment is too old for a production, the message now lists the links of the
graphics that were saved. `noacg coverage` writes every frame worth looking at before handing a
graphic in, and `noacg record` writes the library record a save would send without saving it.

## 0.11.0 - 2026-10-14

**One `/noacg:graphic` entry instead of two.** The `noacg` plugin used to add a skill and a
command that only pointed at it, so every Claude Code session listed both. The skill is now
`/noacg:graphic` itself, with the same `--guidelines` and `--critique <folder>` switches, and its
description is about half as long, so the plugin costs a session less context. Update the plugin
the usual way; `/noacg:graphic` keeps its name, and nothing else changes for you.

**`noacg bridge` reaches vMix.** Besides CasparCG, the Bridge now talks to vMix on the same
computer over vMix's TCP API, so the studio page can put the NoaCG output on a vMix overlay
channel and take it off again. It uses vMix's own port, 8099; if your vMix uses another, start the
Bridge with `--vmix-port <port>`.

**The skill knows the chat connector.** Its setup notes now say what NoaCG's chat connector does
(assembles productions from catalog designs and your own graphics) and what still needs the CLI
(making or changing a graphic). The validator notes also explain the supporting-text size warning
and a field on a match clock.

## 0.10.1 - 2026-10-09

**A refused share no longer leaves a copy on your Home.** `noacg pack … --save --share` now runs
the Community packs checks and sends the share before it puts the package on your Home. When the
share is refused, nothing is sent, so fixing the graphic and running the same command again
leaves one package on Home instead of one per attempt. In the rare case the share goes through
and Home refuses the package, the message says so: pack it again without sharing.

**`noacg doctor` recommends the CLI version your plugin runs.** With the `noacg` or `noacg-mcp`
plugin installed, doctor now says `npm i -g @noacg/cli@<the plugin's version>` instead of
`@latest`. The MCP plugin runs only its own CLI version, so a newer CLI was skipped and every
session started through the slower npx path. When a newer plugin exists, doctor says so on its
own line with the command that updates it.

## 0.10.0 - 2026-10-09

**Share a package to Community packs, when you ask for it.** `noacg pack … --save --share` now
also sends the package for review to NoaCG's Community packs shelf, as the account you logged in
with. Give the licence (`--license cc-by-4.0`), the name it is shown under (`--shown-as`) and a
one-line `--description`; nothing is filled in for you. The studio's own checks run first, and a
graphic that asks for anything outside itself while it plays (an image from a CDN, a fetch, a web
font) is named and the share refused, while the copy on your Home stays. The shared copy carries
no cues. It waits In review under Your packs on the shelf, where you can withdraw it. In the MCP
tool, `pack` takes the same as one `share` argument. Your agent only shares when you ask it to.

## 0.9.0 - 2026-10-06

**Picture cues support Fit and Stretch through the Bridge.** Fit preserves the whole image
with opaque black padding on the same slot. It holds until Out and remains identified as a
still, without a video countdown. A refused preparation keeps the current foreground and
disarms its queued follower. This requires CasparCG 2.5 or later and the updated Bridge;
unsupported combinations report a clear error instead of silently dropping the setting.

**The Bridge recognizes clips with spaces before the extension.** These files could play but
lose their countdown and Out controls. CasparCG's exact filename is now preserved when reading
playback state. There is no need to rename or convert the media.

**Immediate slot clearing reaches CasparCG.** The Bridge now implements the Clear command used
for recovery, removing playing and queued media on that slot while other slots continue.

## 0.8.1 - 2026-10-03

**Short button labels, and labels that name the player.** The skill now tells your agent to keep a
⚡ button's label to a word or two, and `noacg validate` warns on one over 16 characters. A label
can name a field in braces, `"+1 {f0|P1}"`: the operator page shows the name that is on air
("+1 ANNA"), and the fallback after the bar while the field is empty. There is nothing to do; a
graphic made before keeps its labels.

**The Bridge can change how a playing clip ends.** A clip playing on loop through `noacg bridge`
can now be told to stop looping, clear, or play the next clip while it plays. The clip is not
started again: it plays to the end of the round it is in, then does what it was set to. This uses
CasparCG's own `CALL <channel-layer> LOOP 0` and `LOOP 1`, on 2.3 and 2.5 alike. The studio page
starts sending these changes in a later update; until then a change to At the end applies at the
next Take, as before. There is nothing to do.

**The Bridge tells Playout settings which channels the server has.** Until now the studio typed its
CasparCG channels by hand, and a channel the server does not have was a cue that never played. The
Bridge now reads the server's channels with a bare `INFO`, which changes nothing on air. Playout
settings shows each channel's video mode, warns about a channel the server does not have, and
Add channel adds the next channel the server really has. With an older Bridge, or a server that
cannot say, the channel list works as before. There is nothing to do.

## 0.8.0 - 2026-10-02

**`noacg bridge` keeps your studio's setup.** The Bridge you start from the CLI is the same NoaCG
Bridge 0.8.0. Next to the CasparCG servers it remembers, it now keeps each server's channels with
their names, where NoaCG's own output plays and which channel new media starts on, so every browser
paired with it opens with the same setup. Pressing Enter in its window prints a new pairing link for
another browser. The graphics commands are unchanged; there is nothing to do.

## 0.7.2 - 2026-10-02

**Fixed: frames over MCP fit in the answer again.** `validate` with `screenshots: true` and a
`background` sent every frame as a full-size PNG: five frames over the video plate came to 6.1 MB
in 16 s, and a scorebug's nine came to 11 MB in 29 s, more than the MCP SDK's own client accepts
in one message, so the call failed. A frame over an opaque background (the video plate, the checker,
a plain colour or a JPEG) now comes back as JPEG, which it can be because it has no transparency
to keep; any other frame stays PNG. One answer carries at
most six state frames after off, onair and stress and at most 4 MB of images, stops walking
states after 20 s, and names every state it left out so you can shoot it with `screenshot`. The
same two packages now answer in 0.37 MB and 8.7 s, and 0.68 MB and 18 s (warm bridge, one
machine). The off, onair and stress frames are now shot together rather than one after another,
which takes a few seconds off `validate --screenshots` in the terminal too. Terminal frames are
still PNG files.

**Fixed: a failed state walk keeps the validation.** If shooting the frames fails part way, the
report, the frames shot before the failure and the reason all come back, over MCP and in the
terminal (which then exits 2).

**Changed: errors name the argument you used.** Over MCP, a wrong event or background is reported
as `"events" entry "goalA"` or `"background"`, not as the terminal's `--event` and `--background`.

**New: the states the walk did not reach are named.** `validate --screenshots` lists the declared
states it found no frame for (`unshotStates` in `--json`), so a missing frame is never silent.

The skill now names the MCP `events`, `at` and `background` arguments.

## 0.7.1 - 2026-10-02

**New: see every state of a graphic, at any moment, over video.** `noacg screenshot` takes
`--event` (repeatable) to drive the graphic the way an operator does after the Take: its own
buttons, with the payload each press carries, plus `next`, `out`, `field=value` updates and
`wait:4s`. `--at 4s` picks the moment after the last press, on a clock the run controls, so the
frame is the same every time and two minutes later costs seconds. `--background video` paints a
video-like plate behind the graphic; a colour, `checker` or your own image work too.
`validate --screenshots` now also writes one frame per state the graphic's events reach, such as
`pp-b.png` or `timer-running.png`, and prints the presses that reproduce each one. Frames without
these flags are unchanged.

**New: the MCP server sees those states too.** The `noacg` tool's `screenshot` verb takes
`events`, `at` and `background`, the same as `noacg screenshot --event/--at/--background`, and
answers with the frame and the machine state it shows. `validate` with `screenshots: true` returns
one frame per state the events reach, each named with the presses that reproduce it, and takes
`background` as well.

## 0.7.0 - 2026-10-02

**New: `noacg bridge` remembers your CasparCG servers.** The servers NoaCG connects to through the
Bridge are kept in `caspar-servers.json` next to the Bridge's token, so a browser that pairs gets
the last one back and connects to it by itself. Connecting only asks the server for its version.

**New: `noacg pack --save`.** Sends several graphics as one package to your NoaCG Home, with
their layers and an optional `--rundown` of cues. Press Install on Home → Productions and the
production opens, ready to run. It uses your existing `noacg login` key and works from any machine.

**Fixed: `validate` now keeps the step count right for you.** Adding a waypoint to a machine's
default path by hand used to leave the SPX `"steps"` at its old value, so the OGraf `stepCount`
was too low and a playout server offered no Continue for the new step, while validate stayed
green. Validate now derives the number from the default path, writes it into the html, and
prints a `Steps:` line naming the old and new value. Nothing to do: change the path, not the
number.

**Changed: the skill leaves the look to your agent, and teaches the operator's side instead.**
The `noacg-graphic` skill no longer carries any taste rule by default; even the "entrances
0.5-1.4 s" line is gone from the contract, because it cut a slower build a gala title wanted. A
new "Fields and behaviour" section covers what decides whether one person can run the graphic
live: what changes during the show and what is set once, set-once words kept off the operator page
as hidden fields, counters as numbers, and defaults that are a safe sample or empty instead of
"Host Name". The contract reference gains five worked patterns: an optional line that collapses
when empty, a state's word from a hidden field, a timer beside the main lifecycle, a graphic that
ends its own timed state, and a button that works in every state. Step 5 now gives a zip
command for Windows, macOS and Linux.

**New: two opt-in design tools, both off unless you ask.** Ask your agent to "critique and
improve my graphic" (or run `/noacg:graphic --critique ./my-graphic` in Claude Code) and it renders
the graphic, judges it against the brief, makes the changes that matter and shows you before and
after. Ask for NoaCG's design guidelines (or `/noacg:graphic --guidelines`, or put the line
`NoaCG design guidelines: on` in your project's `CLAUDE.md` or `AGENTS.md`) and it follows NoaCG's
own rules for type, colour, placement and motion. Neither costs anything in a session that does
not use it.

**New: `NOACG_CREDENTIALS_DIR`.** Names the folder where `noacg login` keeps its key, for when
one account needs more than one login at a time, for example several project folders whose
agents each log in and out. A `logout` in one folder then leaves the others signed in, and
`noacg doctor` shows the folder in use. Unset, the key stays where it always was, so there is
nothing to do.

**New: `noacg mcp` is in the official MCP Registry**, as `io.github.NoaCG/noacg`, so MCP server
directories that read the registry can list it and keep it at the newest version. Every release
from now on updates it there by itself. The package carries `mcpName` for that; nothing changes in
how you run it.

**The plugin is now called NoaCG Broadcast Graphics and Playout** in plugin lists (NoaCG Graphics
and Playout in Codex, which allows 30 characters), with a description that names lower thirds,
scoreboards, tickers, CasparCG, OBS and vMix, so a search for those words finds it. It installs
under the same name, `noacg`. In a Claude Code session you can now install it in one command,
`/plugin install noacg --marketplace NoaCG/NoaCG-Studio`, and each plugin's README says exactly
what it runs and what it sends.

## 0.4.1 - 2026-09-23

**New: `noacg bridge`.** It runs NoaCG Bridge, the local program that lets the NoaCG page in your
browser drive a CasparCG server on your studio network without the CasparCG Client, and replaces
`noacg caspar agent`, which still runs it under the old name. Operators get the same program as
a download, `NoaCG-Bridge.exe`, from the repository's GitHub Releases page, and need nothing
from this package; the command here is for anyone who already has it installed.

**Pairing is a link, not a token to paste.** The Bridge prints and opens a link; one click on
that page pairs the browser. The code in the link works once, for two minutes, and the token
never travels in a URL. Anyone paired with the old agent stays paired.

**The production page can cue what is already on the server.** "From the playout server…" lists
the CasparCG box's own templates and media (through the server's media scanner) and adds them
to the rundown beside the production's graphics. A server template is taken with its field
values as JSON, updated, stepped and taken off; a clip rolls, pauses, resumes and stops. NoaCG's
own graphics still go on air the one way they always have - the output URL on the channel - so
a quiz reveal or a score change works exactly as before.

**Clip lengths in the server list are right.** CasparCG lists a clip's frame timing as seconds
per frame, and `noacg bridge` read it as frames per second, so a 27-second clip listed at a
thirtieth of a frame a second and looked hours long. It is read the right way round now.

**Fixed: a clip whose name has an ä or an ö.** The AMCP wire was written and read as latin1; it is
UTF-8 now, so `Jääkiekko.mp4` lists and plays under its own name.

**`noacg pack` says when a name was not quoted.** `--name My Pack` without quotes used to call
the pack "My", start the browser, and then fail on a package called "Pack" that does not exist.
Every package path is now checked first, and a missing one is named with the quoting that fixes
it: `--name "My Pack"`.

**What to do.** Nothing, if you use `npx`. If you had `noacg caspar agent` in a startup script,
`noacg bridge` is its new name; both work. The studio needs a Bridge of this version or newer:
an older agent is told apart from a missing one, and Settings -> Playout says "update NoaCG
Bridge".

## 0.3.4 - 2026-09-20

**Fixed: `validate` could show you old screenshots while reporting success.** If the screenshots
folder was inside the graphic's own folder - which is where `noacg validate . --screenshots ./shots`
puts it - the next validate read the previous frames back in as if they were the graphic's images,
then wrote them over the frames it had just taken. You edited the CSS, validated, got `OK`, and
looked at a picture of the version before your edit. `thumbnail.png` was stuck on the first
validate for the same reason, and the generated control page grew from about 40 KB to about 1 MB.

A screenshots folder inside a package is now marked with a small `.noacg-frames` file and is never
packaged, validated or saved. `noacg screenshot --out` marks its folder the same way, and tells
you when you write a frame straight in among the graphic's own files, where it cannot be told
from an image the graphic uses.

**Nothing to change in your graphics.** If a package already has a `shots` folder from an older
version, run `validate --screenshots` on it once and it is marked.

**`doctor` tells you when the installed plugin is older than the CLI.** A Claude Code or Codex
plugin never updates itself, so a session could be reading an old copy of the `noacg-graphic`
skill. `noacg doctor` now names the installed version and prints the two commands that update it.

Also live for every version, because it ships with the NoaCG site and not with this package: the
stress screenshot no longer cuts a long line in the middle of a word, and a dropdown whose options
are all the same length (a quiz board's "Answers shown: 2, 3, 4") is stressed with its last
option, so every answer row is in the picture.

Update: `npm i -g @noacg/cli`, or nothing at all if you run it through `npx -y @noacg/cli`. Plugin:
`claude plugin marketplace update noacg-studio && claude plugin update noacg@noacg-studio`.

## 0.3.3 - 2026-09-16

**Fixed: `noacg login` kept running after it had your key.** It now exits as soon as the browser
hands the key back, so an agent waiting on the command is not left hanging.

**`validate` tries every operator button, not only Take and Out.** The runtime check now presses
each button a graphic's state machine defines and measures the result, so a state only a button
can reach (a scoreboard's Final, a quiz's Reveal) is checked too. Where it cannot reach a state it
says so with a `bench-skipped` note instead of passing silently.

## 0.3.2 - 2026-09-15

**An agent may now write a graphic's state machine itself.** The `noacg-graphic` skill used to say
that operator buttons beyond Take, Update, Next and Out were "a later capability", so a graphic
that needed them either started from an existing type or kept its state in fields somebody has to
type. The skill's contract reference now has the operator-action section: what a graphic with its
own buttons declares, a worked example, and the three checks that stand behind it.

**The skill says what those three checks really do.** `validate` reports a control that names an
event no arrow fires as a WARNING, not an error, and that is the likeliest typo in a hand-written
machine: the button is silently never drawn. The skill now tells the agent to read the machine
findings, to let the runtime check walk the buttons, and to show the person their buttons from
`noacg inspect` before saving.

**`noacg caspar` was run against real CasparCG servers** (2.3.2 and 2.5.0) for the first time, and
the message after taking a production off a channel no longer reads as though it were still on.

## 0.3.1 - 2026-09-10

**Fixed: a name with a space in it was silently cut.** `noacg save ./my-graphic --name Football
scoreboard` saved a graphic called "Football" and said nothing. Every command that takes a package
(`save`, `validate`, `inspect`, `screenshot`, `scaffold`), and `login` and `caspar`, now refuses a
stray word and shows the quoted form.

**`noacg types` fits the terminal it is printed in.** The table was up to 354 characters wide, so
in an ordinary terminal every row wrapped and the columns stopped lining up. It now shortens cells
to the terminal's width. Piped output, which is what a coding agent reads, still carries every
cell in full, and `--json` is unchanged.

## 0.3.0 - 2026-09-05

**The MCP server is one tool, and it is optional.** The seven MCP tools became a single `noacg`
tool that takes the same verbs and flags as the terminal (`{ "command": "validate", "path":
"./my-graphic" }`), so there is one grammar to learn. The server moved out of the `noacg` plugin
into a separate `noacg-mcp` plugin: installing `noacg` alone brings the skill and runs nothing in
the background until a graphic is being made.

**Much lighter to start.** The browser driver and the zip library are loaded the first time a
command needs them, not at startup, and the plugin's MCP server runs as one process instead of
two. An idle server went from about 83 MB to about 37 MB.

**The first version published from GitHub Actions** with npm trusted publishing. 0.2.0 was
published by hand with a token; from here on no publish token exists anywhere, and every version
carries a signed provenance statement linking it to the commit that built it.

## Earlier versions

0.2.0 (2026-08-25) was the first published version: the terminal commands, the MCP server and the
plugin, published by hand.
