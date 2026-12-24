# OGraf servers: the settings and the cues

Issue: [#790](https://github.com/NoaCG/NoaCG-Studio/issues/790). Serves `docs/GOALS.md` outcomes 5
(one production workflow for every playout environment) and 6 (OGraf and EBU).

## Problem

NoaCG Bridge can list, take, update, step, take off and clear graphics on any server that speaks the
EBU OGraf Server API. It is proven on SuperFly.tv's `ograf-server` (#3969). No page uses it: an
operator cannot name an OGraf server, pick a graphic on it or cue it.

## Owner requirements

- NoaCG is the client of an OGraf server, and the operator works as with CasparCG today (2026-09-24).
- Keep the operator's work simple, with little visible copy (`AGENTS.md`).

Everything below is **derived** from those. The owner approved this plan on 2026-12-23.

## Decisions

- **D1. Beside, not instead.** An OGraf cue plays beside CasparCG, vMix or OBS, as an OBS cue does.
  There is no new switch in the Playout panel and `playoutSystem` does not change. Setting up a
  server turns it on. A production that holds only OGraf cues does not become a CasparCG one.
- **D2. One server per browser.** The address is kept in this browser with the CasparCG address
  (`PlayoutSettings.ograf = { baseUrl, rendererId? }`). It is never stored in the production or
  published.
- **D3. The place belongs to the graphic in the production.** Where it plays (a renderer and one of
  its render targets) is saved on the production's item, as a CasparCG template's channel and layer
  are, so every cue of that graphic shares it.
- **D4. The server's own definition makes the form.** The Bridge hands over the graphic's manifest.
  The page draws it with the form imported OGraf packages already have (`TypedForm`) and sends real
  numbers, switches and lists.
- **D5. ON AIR says only what is known.** The API reports what is loaded, not what shows: a graphic
  taken off can stay loaded. The page joins what the Bridge did with what the server holds, and says
  so when the two are not enough. A stop sent by another controller cannot be seen: the row then
  keeps saying ON AIR until the graphic is replaced or cleared.
- **D6. Only graphics already on the server.** The standard has no upload.

## The settings

**Settings > Playout** gets an **OGraf server** section after OBS. It shows for a paired Bridge that
lists the `ograf-cues` feature, and with an older Bridge only when an address is already saved, with
"Update NoaCG Bridge to use this server."

- **Address** and **Connect**. `192.168.1.20:8080` is read as `http://192.168.1.20:8080`. When there is
  no API at the address, Connect also tries the address with `/api` (SuperFly.tv's server) and saves
  the one that answered. Both are reads. An address that did not answer is not saved over one that did.
- **The connection line**: the server's name and version, and how many graphics it has. Otherwise the
  Bridge's own sentence.
- **Renderer**: the renderers the server lists, for new cues. The only one is chosen by itself. A
  saved one the server no longer lists stays, marked "not connected", with "Open the renderer page
  with the same id, or choose another."
- **Remove** forgets the address. It sends nothing.
- **Not while something is up.** Connect to another address and Remove are refused while an OGraf cue
  is up or not confirmed: "Take Strap off first." The graphic would otherwise stay on a server that
  no press reaches.

The production's Playout settings dialog shows the same section when a server is set up or the
rundown has an OGraf cue, and the Playout panel then offers its **Playout settings…** button.

## Adding a graphic

**+ Add > From OGraf server…** shows once an address is saved. The picker lists the server's graphics
by name, with their id in the tooltip, a search box and a refresh button. **Add** reads the graphic's
manifest, saves the item and puts a cue on it, named after the graphic.

- **Its place** is the settings' renderer and the first of its render targets that no other OGraf item
  of the production uses. When all are used it is the last one. With no renderer chosen, or one that
  lists no targets, the cue is added without a place and Take says "Choose where this plays."
- Adding the same graphic again adds a cue to the item that is there and refreshes its definition.
- Not added, with the reason: a manifest that says `supportsRealTime: false`, one over 64 KB, and one
  that cannot be read.
- An empty server says "No graphics on this server. Add them there, then refresh."

## The cue

The editor is `ServerCueEditor`, as for a CasparCG template, with these differences:

- **Fields** come from the saved manifest, start at its defaults and are saved as typed values
  (`ShowCue.typed`). `setCueTyped` takes its declaration from a pool graphic today; for these cues it
  is given the item's manifest. A value that does not fit is marked where it is, and Take and Update
  say which. The box for typing a field id is not shown. A graphic with no fields shows none.
- **Plays on** replaces Channel and Layer: the renderer, then its render target by the name the
  renderer gives it. When the renderer publishes a schema that is not one list, its few values are a
  form drawn from that schema. Changing it with several cues on the graphic asks first, as a
  CasparCG route change does. It is refused while a cue of the graphic is up or not confirmed.
- **Changed on the server**: when the server's manifest differs from the saved one, the editor offers
  **Update fields**. Values whose field still exists are kept.
- The row and the "plays on" line read `Studio A · Layer 2`, never `renderer-0 layerId=1`.

As with a CasparCG template, PREVIEW and PROGRAM do not draw it and it takes no connected data.

## On air

| Press or event | What is sent | What the row then says |
|---|---|---|
| Take | the Bridge's `take`: look, clear the place, load, play | ON AIR. Another cue on that place leaves it |
| Take refused before the clear | nothing on the server changed | unchanged, with the reason |
| Take failed at the load | the place is empty | both leave ON AIR, with the reason |
| Take failed at the play | the graphic is loaded | "Loaded, may be on air", with the reason. The other cue leaves ON AIR |
| Take with no clear answer | never sent again | this cue and the one it replaces say "Not confirmed" |
| Update | `updateAction` | ON AIR |
| Next | `playAction`, one step | "Step 2 of 5". Past the last step it leaves ON AIR |
| Out | `stopAction` | leaves ON AIR |
| All out | `clear`, for the places below | leaves ON AIR |
| The renderer page is closed or reloaded, or another controller replaces the graphic | nothing | leaves ON AIR at the next reading |
| The page is reloaded | nothing | ON AIR again with its step, from the Bridge's memory |
| The Bridge restarted while a graphic was up | nothing | "Loaded, may be on air" until Take, Out or All out |

Out and All out work from every one of these states.

- **Update and Next go only to the instance this Bridge loaded.** The Bridge keeps the server's
  `graphicInstanceId` from the load. If that instance is gone, both are refused with "This graphic is
  no longer on the server." Out stops only that instance or, after a Bridge restart, one with the
  cue's graphic id.
- **Next is off unless the cue is up**, because Next after Out puts the graphic back on air. It is
  hidden for a graphic with one step. This holds for keys, hardware panels and Companion too.
- **The end of a stepped graphic.** When the server gives no step number, a graphic with a fixed
  `stepCount` has ended only if Next was pressed on its last step. Otherwise the row says "step
  unknown" and stays ON AIR.
- **A graphic with `stepCount: 0`** takes itself off and nothing reports it. Its row says "Taken"
  instead of ON AIR, after a page reload too.
- **All out** clears the places this rundown took, those not confirmed, and those read as holding one
  of its graphics. When no reading was possible it also clears the places its items name. No other
  place is touched, and no clear is sent without a complete `renderTarget`: the standard reads an
  empty filter as everything. The clears go together and beside the other systems' and the NoaCG
  graphics', never ahead of them, because one unanswering renderer can hold a clear for 7 seconds.
- **A reading.** A 404 for a renderer or a place reads as empty, but is no proof that a graphic is off
  air (see the phase notes). A timeout, a server error or no connection is a failed reading and
  changes nothing on screen. Nothing is ever sent because of a reading.
- **Beside the others.** Take, Out and Update of an OGraf cue do not wait for the CasparCG or vMix
  server's status, and with vMix on they bypass the vMix cut, as OBS cues do.
- **An older Bridge** without `ograf-cues`: Take is refused with "Update NoaCG Bridge". Out is sent.

## Bridge changes

All additive, protocol version 2, under one feature word, `ograf-cues`:

- `POST /graphic { target, name }` answers the graphic's manifest (`GET /graphics/{id}`; the standard
  names the property `graphic` and lists `manifest` as required, so either is read).
- `POST /state { target, slots }` answers, per place, the loaded instances and their graphics, with
  this Bridge's `generation`, `instance`, `cueId`, `step`, whether it ended and whether the Bridge
  stopped it. **It also answers every place where this Bridge still holds a take on that server,
  asked for or not**, so a deleted cue and a page reload lose nothing. At most 50 places a request;
  the page sends more in turn, as one reading. It is not logged.
- The Bridge remembers the `graphicInstanceId` it loaded, and `act` for Update, Next and Out uses it as
  written under **On air**.
- `act` replies carry `step` from `playAction`. An error after the clear carries `cleared: true`, and
  `loaded: true` when the graphic was loaded and did not play. On `cleared` the Bridge forgets the
  instance it held there.
- A render target's identity does not depend on the order of its keys (`slotKey` uses
  `JSON.stringify` today), and the page's address of a slot follows the same rule.
- `renderers` in `/list` say whether the renderer answered.

## Records and older pages

- `PlayoutItem.adapter` gains `'ograf'`, with `ograf: { rendererId, renderTarget, rendererName,
  targetName, manifest }`, `kind: 'template'`, `name` the graphic's id and `layer: -1`,
  a layer no CasparCG has: a page from before these cues reads the item as CasparCG's, and on a real
  layer its All out would clear another operator's clip. The names are what the row shows when the
  server is away.
- The cue is saved with `source: 'ograf'`, and `cueKind` reads it as a server cue. **Older pages need
  no waiting time**: since 2026-11-20 every build reads a `source` it does not know as a cue it cannot
  read, never sends it and keeps it unchanged. With `source: 'playout'` such a page would send the
  graphic to CasparCG instead. Once an OGraf cue can be saved, production does not roll back past
  phase 2.
- **Five places take an adapter they do not know for CasparCG**, and each must name OGraf:
  `itemSlot` (`playoutLink.ts`), `serverCueOffRefusal` (`takeBlockers.ts`), `serverFileReferences`
  (`bridgeWatch.ts`), `serverVerb` (`ProductionPage.tsx`) and `productionPlayoutSystem` (`shows.ts`).
  `casparRouted` (`controlCue.ts`) names CasparCG instead of its exceptions.
- The published production carries an OGraf cue's name, `adapter` and place label, as it does for
  vMix and OBS (`OutputPlayoutCue.adapter` in `hostedControl.ts` gains the value). The
  server's address and the manifest are not in it.
- An exported show leaves OGraf cues out and says so, as it does for other server cues. The
  SPX export's note says "a clip" today and must say "a graphic on an OGraf server".

## Phases

Each lands on its own, in this order. No phase shows a control that does nothing.

1. **The Bridge half**, and a Bridge release once its checks pass. AC-2.
2. **The rules**, with no visible change: the item, its cue and its place, the verbs, the readings,
   All out, the link to the Bridge, and the five places above. AC-1, AC-3, AC-4.
3. **The screens**: settings, picker, cue editor, rundown row. Once the phase 1 Bridge is published.
   AC-5 to AC-8.
4. **The real round** from the page, the docs and the What's New note. AC-9.

Phases 1 and 2 can run side by side. Phases 1 to 3 touch the playout path and need the independent
review that asks for. A show already on air is unaffected, since no existing cue is OGraf.

## Acceptance

### AC-1: An older page never sends an OGraf cue anywhere

The build that was live before phase 2, given a production with an OGraf cue and item: Take, Out,
Update, a folder's Take, All out, a hotkey and a panel press send nothing for it, and saving the
production keeps cue and item unchanged. A Node test pins the same rule for a `source` this build does
not know. In the new build nothing of an OGraf cue goes to CasparCG through any of the five places,
and an OGraf-only production keeps its playout system.

### AC-2: The Bridge gives what the page needs, and nothing it did before changes

`cli/test/ograf.test.mjs`: the manifest in either property; a place's reading empty, loaded, stopped,
replaced and after a Bridge restart; a take that was not asked for; an instance that is gone refusing
Update and Next; a 404 against a timeout; `step`; `cleared` with and without `loaded`; the same place
with its keys in another order. `scripts/ograf-bridge-check.mjs` reads the same from the real server, a reloaded renderer page
included. The existing CasparCG, vMix and OBS Bridge tests pass unchanged.

### AC-3: The row never claims more than is known

Node test over the Bridge's memory: every row of the table under **On air**, a reading older than the
last press, a failed reading, a missing step number, and a cue taken in another browser.

### AC-4: Out and All out always reach the graphic

Node test, alone and in pairs: a live cue removed, a page reload, a Bridge restart, an unconfirmed
Take, and the server's reading failing. All out clears each place once and no other place. With a
renderer that does not answer, the other systems and the NoaCG graphics still go at once. Changing the
place or the server while the cue is up is refused.

### AC-5: An operator sets up a server in one press

Browser journey against the fake server through the real Bridge code, in `e2e/bridge-ograf.spec.ts`:
an address with no scheme and one that needs `/api` connect; one renderer is chosen by itself; a
wrong address says what is wrong and keeps the working one; an older Bridge says to update.

### AC-6: A graphic is picked, filled in and taken

Same file: a graphic with text, a number, a switch and a list is added, edited, taken, updated,
stepped and taken off, and the fake server holds the exact typed values and the chosen place. A
second graphic gets the next free layer. A bad number stops Take and names the field. Next is off
after Out, for the key as well as the button.

### AC-7: It works beside the others

A rundown with a CasparCG cue and an OGraf cue: each goes only to its own server, a stopped CasparCG
does not hold the OGraf cue, an All together folder takes both, and All out takes both off. The same
with vMix on in place of CasparCG.

### AC-8: Nothing private is published

Node test on the published payload: the address and the manifest are absent, the place label present.

### AC-9: A real server, end to end

The page, a published Bridge and a pinned SuperFly.tv `ograf-server`: a NoaCG export with several
steps and a package from another tool, through add, take, update, next, out, All out, a renderer
reload and a Bridge restart, with the picture read after each. Two renderer pages open on the same id
show the same after every press. The same with the renderer page inside
CasparCG's HTML producer, which #790 also asks for; this needs a machine with CasparCG. Until that
last part is done #790 stays open and says so.

## Later, not here

Custom actions; Back and go to a step; thumbnails; the same graphic in two places; connected data;
uploading a package; several servers; another controller driving NoaCG's output through the API.

## Risks

- **Other servers.** Only SuperFly.tv's has been tried. What one leaves out (a place's reading, step
  numbers) must cost only that information, never Take or Out.
- **The renderer's id.** `ograf-server` numbers a renderer page opened without `?id=` again at every
  reload, and saved cues then point nowhere. The settings and the row name it; the guide gives the
  address to open.
- **No sign-in.** The standard has none, so anyone on the network can control the server. NoaCG adds
  no exposure, and the guide says to keep it on the studio network.
- **Read time.** A reading is one request per place. It runs every 2 seconds while an OGraf cue is up,
  every 10 seconds otherwise, and never overlaps itself.

## Phase notes, the page

**Phase 2, the rules.** The code is `src/control/ografCues.ts`, `ografTally.ts` and `ografVerbs.ts`,
and `src/model/ografItem.ts`; `scripts/ograf-cues.test.mjs` runs each rule. Added while building:

- "Not found" to an Out, an Update, a Next or a clear sent nothing, so the row stays as it was and the
  next reading decides.
- The server lists what is loaded, so a graphic taken off stays listed. The page remembers that it took
  it off, by the server's `graphicInstanceId`, and does not call it "Loaded, may be on air" again after
  a Bridge restart. The Bridge's own `instance` is another id and is never compared with it.
- A Take, an Update or a Next that has not left the page yet never goes once All out, or a newer Take or
  Out on its place, was pressed. An Out that knows no
  instance never follows a newer Take; one that names its instance goes, and the Bridge refuses it when
  another take is there.
- With a server set up the page reads every 10 s even with no OGraf cue, because the Bridge then names
  the places where it still holds a take. A graphic whose cue and item were both removed is found so.
- All out is also offered while a place of the rundown could not be read.
- A reading that crosses a press from another browser can say "Loaded, may be on air" for one round.
- For 30 s after a Take or a clear with no clear answer, All out clears that place unless a later reading
  shows another production has taken it since. If that production was already there at the first reading
  after the lost answer, its graphic is cleared too: the page cannot tell which came last.
- Moving a graphic and changing the server wait as long, since the late Take would land on the old place.
- A newer definition gives a cue the defaults of its new fields only. A value the operator left out of a
  field that was already there stays out, unless the newer definition requires it.

**Phase 3, the screens.** `src/components/OgrafSettings.tsx`, `home/OgrafCueEditor.tsx` and `OgrafPicker` in
`home/PlayoutItemPicker.tsx`, over `src/control/ografSetup.ts` and `connectOgraf` in `playoutLink.ts`.
`e2e/bridge-ograf.spec.ts` presses them against the real Bridge, and `scripts/ograf-cues.test.mjs` runs the
page's rules over it. Added while building:

- **Settings ask the Bridge too before the server changes.** The production page knows its own cues. Settings
  opened anywhere else have none to ask, so they ask the Bridge what it still holds there, and Connect to
  another server and Remove are refused while it holds a graphic, also in a place it could not read
  just now. A server that does not answer at all holds nothing back, or a broken one could never be replaced.
- A renderer whose places take more than one value, or a value that is not a list, gives a new cue no
  place: it reports only the places in use. The operator fills it in
  and presses Play here, so a half-typed channel is never used, and every value
  is asked for, whatever the schema requires. Until then Take says so.
- "Loaded, may be on air" and "Not confirmed" are amber, never the red of ON AIR, on the row, the folder
  ("May be on air") and PROGRAM.
- A graphic with no step to go to has no Next. Its room stays, so Out does not move.
- Data that does not fit names the field by its title, as the form does.

## Phase notes, the real round

**Phase 4, 2026-12-24.** The page, the released NoaCG Bridge 0.17.0 program, and SuperFly.tv's
`ograf-server` at the matrix's commit with its renderer page in Chromium: Connect, add, Take, Update, Next,
Out, All out, keys, a folder, Update fields, two renderer pages on one id, a reload of each page, a Bridge
restart, the server stopped and started, three operators (two on one Bridge), and graphics put there
by another controller. Places typed in were tried on the same server with its renderer page changed to ask for
a channel and a layer. It was not run inside CasparCG. What it changed:

- **A Take that fails at the clear is not "Not confirmed".** The Bridge stops at the first failure and says
  `cleared` of every later one, so its graphic was never sent. Only what was on the place is in doubt,
  a graphic that may just have come back with its renderer included. A
  place typed in wrong answered 500 each time, and the cue then stayed "Not confirmed" with its place
  locked until the page was reloaded. For the same reason a place that can never be read stops counting an
  unanswered press after its 30 s.
- **A graphic that left ON AIR with no press is looked for every 2 s for two minutes**, as while it was up. A
  renderer that lost its connection still shows its graphic, and its row came back up to 10 s after the
  renderer did, with All out off meanwhile.
- PROGRAM names what is up on a server instead of "Nothing on air".
- A long place name leaves the cue's name its room in the row.
- A Take to a renderer that is not connected says so in words, from NoaCG Bridge 0.17.1.
- **A cue may move while its lost graphic can still come back** (#4108): its old place is read for the same
  two minutes, and the graphic found there lights All out. The move is not refused, because an operator
  whose renderer died needs a working one.

What two Bridges cannot know: an Out from the other one is not seen (D5), so the row there keeps ON AIR; and
a graphic taken off stays loaded on the server, so the other says "Loaded, may be on air" until its own Out
or All out.

## Phase notes

**Phase 1, NoaCG Bridge 0.16.0.** The shapes are in `cli/src/playout/protocol.ts`, the behaviour in
`docs/BRIDGE.md` §3a. What the page must allow for:

- A place that could not be read is `read: false` beside the others, never a failed reply.
- `unconfirmed` covers a play that failed and a play, Next or Out with no clear answer. An accepted
  Take, Next or Out ends it.
- Send `item` with Next and Out. After a Bridge restart Out has only the graphic's id to go by.
- `expectedInstance` on Update, Next and Out keeps a press off a graphic another browser took a moment
  before.
- A 404 is not proof that a graphic is off air. `ograf-server` answers it as soon as a renderer page
  loses its connection, while the page still shows the graphic and soon returns with the same instance.
  The place then reads empty, so the row leaves ON AIR, and goes back when a reading carries the
  instance again. Out, Update and Next to it answer `not-found` and send nothing: show the message and
  let the next reading decide.
- `ograf-server` numbers its instances from 0 again when the renderer page reloads. An instance id alone
  never says a graphic is the same one.
- `ograf-server` answers step 1 for a graphic whose `playAction` returned nothing. The steps of a graphic
  that does not name 0 for its first therefore count as not given.
