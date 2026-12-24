# Companion cues - press a Bitfocus Companion button from the rundown

## Problem and authority

Operators already control mixers, cameras and routers through Bitfocus Companion. From a rundown
they can press one of its buttons only as an HTTP cue with a typed address. That address names a
place, not a button: after a page is moved or inserted in Companion, the cue presses whatever is
there now, and Companion answers `200 ok`.

Authority: owner decision of 2026-12-24. Build this cue as the first step of controlling other
systems through Companion. CasparCG, OBS and vMix stay direct. Issue #4218.

## Owner requirements (2026-12-24)

- Pick a button from a picture and press it from the rundown.
- Refuse to press when the button is missing or renamed.
- Warn when the button is missing or Companion has lost a device.
- Agents can set up such a cue by command too.
- Later steps, each with its own approval: confirming that the device obeyed, a button for Out,
  making buttons in Companion.

## Facts this rests on (measured on Companion 5.1.5 with a simulated ATEM, and read in its source)

- `POST /api/location/<page>/<row>/<column>/press` (port 8000, on by default, no password) answers
  200 when a button exists, whether or not its device is there or obeys, and 204 when none does.
- Companion publishes what is at each place as variables, readable at
  `GET /api/variable/internal/<name>/value` (404 when unset), with no setting to turn on:
  `b_step_<page>_<row>_<column>` exists only where there is a button (Companion 5 counts its page-up,
  page-down and page-number buttons, without text; 4.3 does not), `b_text_...` is its text as drawn, and
  `b_status_...` (5.x) is `error` when a device this button uses is not working.
  `page_number_<n>_name` is the page's name. They follow a change within about 40 ms.
- A button's picture comes only from the Satellite protocol's button subscriptions (TCP 16622, a port
  Companion cannot change; Companion 4.3 and later). They need the setting "Enable Button
  Subscriptions API", off by default. Companion warns there that any Satellite client can then press
  any button without the pincode.

## Derived decisions (this spec's, revertible)

- **D1. A fourth control cue.** `control: { v: 1, kind: 'companion', address, page, row, column,
  name, pageName, anyName? }`. An older build keeps a kind it does not know unchanged, shows it as
  read-only and refuses its Take. The rules of `docs/work-specs/osc-control-cues/spec.md` D3, D7 and
  D9 hold for it: one press sends once under one send id, nothing is resent, no on-air layer, no Out.
  D8 holds except for its "fault known before dispatch": see D6.
- **D2. The address is Companion's, `127.0.0.1:8000` at first**: the computer NoaCG Bridge runs on,
  so each operator's own; the editor says so. The Bridge checks it by its rules for a destination
  (local network only, one name lookup, IPv4). A new cue takes the address of the last Companion cue
  in the production. Changing it in one cue changes every Companion cue of the production with the
  same old address, in one undoable write.
- **D3. The Bridge checks, then presses, all over HTTP.** Under the send id and the shared rate limit
  it reads fresh from Companion whether a button is there, its text and its page's name, compares
  them with the cue's, and only then presses. It presses nothing when one of them differs or when
  they cannot be read. Finding the address and the check together have 0.7 seconds. After the press
  has left, no answer is "uncertain", as for an HTTP cue.
- **D4. `anyName`** leaves the text out of the check, for a button whose text changes (a clock, a
  counter). The button must still exist, on a page of the same name. The editor offers it once a
  button is picked.
- **D5. Compared text.** Runs of white space are one space, ends are trimmed. Case counts.
- **D6. Live state is a warning, never a block.** While its page is visible, a paired browser whose
  production has Companion cues asks the Bridge every three seconds about their buttons. A row wears
  NO BUTTON, RENAMED, DEVICE FAULT (this button's own device, from its `b_status`) or NO COMPANION.
  Only a cue that is incomplete, or a browser with no paired Bridge, refuses a Take before the press;
  so in an All together folder the graphic still goes up when Companion does not answer, and the row
  says NOT SENT. These requests spend nothing of the shared rate limit.
- **D7. What "Sent" means:** Companion pressed the button. The tag's title says that the device is
  not confirmed.
- **D8. The picker** shows one page at a time, with its name, previous and next: rows 0 to 7 and
  columns 0 to 15, as far as they are used, at least Companion's standard 4 by 8. It draws Companion's
  own pictures when the setting is on, and the buttons' text when it is off, with one line that names
  the setting and what it allows. Empty places cannot be picked. Typed places are not offered: the
  HTTP cue has them.
- **D9. Set up by command.** `noacg companion` lists the buttons of every page up to 99, or of one page,
  read from Companion directly; `--json` gives each one's cue fields. A prepared rundown (`--rundown`) takes a cue
  `{ "label", "companion": { address?, page, row, column, name, pageName, anyName? } }` beside its
  graphic cues; one with both `graphic` and `companion` is refused. The command never presses.

## Behaviour

### AC-1: The Bridge presses only the button the cue was made for

Same name and page name: one press. Renamed, moved, empty, page renamed, no answer to the
check: no press, and the reason. A press whose answer is lost is uncertain and is not pressed again. A
repeated send id presses nothing. Layer: Bridge
Node tests against a fake Companion, and a recorded run against the real one.

### AC-2: Picking a button from its picture makes a working cue

+ Add, Companion cue, choose a button, Take: exactly one press of that place. Undo, duplicate, copy,
save and reload keep it. Layer: a journey in the existing production-page E2E file with the fake
Bridge; Node tests over `shows.ts` and `controlCue.ts`.

### AC-3: A folder with a graphic

One Take puts the graphic up and presses once. With Companion gone the graphic is up and the row
reads NOT SENT with the reason. Layer: Node tests over the folder code.

### AC-4: The row warns before the show

Each warning of D6 appears and goes away again, and none of them blocks a Take. A page that is
hidden, unpaired or without a Companion cue asks nothing. Layer: Node tests; one E2E assertion.

### AC-5: Older and newer versions

A build without this kind keeps the cue byte for byte and does not send it. A page with an older
Bridge says that the Bridge must be updated. Layer: Node tests.

### AC-6: An agent sets up the same cue by command

The listed button, put in a rundown file, arrives in the production as the cue the picker makes.
Layer: CLI Node tests; the studio's reader and the command's give the same answers.

## Preserved behaviour

- OSC, HTTP and MIDI cues, their folders and the Companion module (which runs a NoaCG show from a
  Stream Deck) behave as before. The module shows a Companion cue as it shows an OSC cue.
- A production without Companion cues causes no request to Companion or to the Bridge.

## Non-goals

Confirming the device's state, Out, holding or turning a button, creating or changing buttons,
Companion over the internet, Companion Cloud, direct mixer control.

## Risks

- A button that itself takes this cue makes a loop, which can use up the rate limit that OSC, HTTP and
  MIDI cues share. The help says not to pick one.
- A new page in Companion is called PAGE until someone names it, so buttons without text on unnamed
  pages can pass the check after such pages are moved.
- An Out pressed during the check does not stop the press, and control cues in a folder go one after
  another, so a Companion that swallows packets holds the next one for up to 0.7 seconds.
- A computer looks up only about two names at once. Two Companions whose names are not found, on a
  network whose name server does not answer, can hold up another cue addressed by name for some
  seconds. Numeric addresses are not affected.
- Not tried on a real mixer or on Windows.

## Phases

1. Model and Bridge (`/companion/press`, `/companion/look`). 2. The rundown: editor, picker, row,
polling. 3. The command, and the prepared rundown. The second needs the studio's and the server's readers of a prepared rundown to take
a cue without a graphic (`src/model/packageShape.ts`, `productionDelivery.ts`,
`productionHandover.ts`, `graphicsPack.ts`), live before the command line release; the database
stores cues as they come, so no migration. Each lands on its own.

## Phase notes

- **2026-12-24, phases 1 and 2 and the command, against real Companion 5.1.5** (built from source, on
  Linux) and a simulated ATEM: from the production page through NoaCG Bridge, one Take and one Send
  test each reached the simulated mixer as one command. After the button was renamed the row said RENAMED,
  the Take pressed nothing and said why. Pressing with its check took 6 to 34 ms on one computer, a page
  with pictures half a second. A renamed page, an empty place, a missing page, a refused port, an
  unreachable and a public address, and another program at the address were each refused with their
  reason.
- The prepared rundown (D9, AC-6) is built separately, for every kind of device cue.
- Not tried: a real mixer, Windows, a Companion older than 5.1.
