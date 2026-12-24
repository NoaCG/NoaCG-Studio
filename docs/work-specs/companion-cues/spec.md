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
- It is acceptable that the user turns on one Companion setting that is off by default.
- Agents can set up such a cue by command too.
- Later steps, each with its own approval: confirming that the device obeyed, a button for Out,
  making buttons in Companion.

## Facts this rests on (measured on Companion 5.1.5 with a simulated ATEM, and read in its source)

- `POST /api/location/<page>/<row>/<column>/press` (port 8000, on by default, no password) answers
  200 when a button exists, whether or not its device is there or obeys, and 204 when none does.
- A button's text, colours and picture come from the Satellite protocol's button subscriptions
  (TCP 16622, a port Companion cannot change; Companion 4.3 and later). They need the setting
  "Enable Button Subscriptions API". Companion warns there that any Satellite client can then press
  any button without the pincode. The text is the text as drawn.
- An empty place reads as a button with no text, so it cannot be told from a button that has only a
  picture, until the press answers 204.
- `GET /api/variable/internal/page_number_<n>_name/value` gives a page's name;
  `GET /api/connections` gives every device connection and its status.

## Derived decisions (this spec's, revertible)

- **D1. A fourth control cue.** `control: { v: 1, kind: 'companion', address, page, row, column,
  name, pageName, anyName? }`. An older build keeps a kind it does not know unchanged, shows it as
  read-only and refuses its Take. Everything in
  `docs/work-specs/osc-control-cues/spec.md` D3 and D7 to D9 holds for it: one press sends once
  under one send id, nothing is resent, no on-air layer, no Out.
- **D2. The address is Companion's, `127.0.0.1:8000` at first**, checked by the Bridge's rules for a
  destination (local network only, one name lookup, IPv4). A new cue takes the address of the last
  Companion cue in the production. Changing it in one cue changes every cue of the production that
  has the same old address, in one undoable write.
- **D3. The Bridge checks, then presses.** Under the send id and the shared rate limit it reads the
  button's text and the page's name fresh from Companion, compares them with the cue's, and only
  then sends the HTTP press. It refuses, and presses nothing, when either differs, when they cannot
  be read within one second, or when the subscriptions setting is off. The press never goes over
  Satellite, whose press answers OK for an empty place too. A 204 is "no button there".
- **D4. `anyName`** turns the name check off for one cue, for a button whose text changes (a clock,
  a counter). Then nothing is read first and the setting is not needed; an empty place is still
  told by the 204. A button without text is checked by its page's name only, and the editor says so.
- **D5. Compared text.** Runs of white space are one space, ends are trimmed. Case counts.
- **D6. Live state is a warning, never a block.** While a paired page is visible and its production
  has Companion cues, it asks the Bridge every two seconds what those buttons look like. A row
  shows the button's colour and text, and a warning tag: NOT FOUND or RENAMED for its button,
  DEVICE LOST when Companion reports a connection in error (Companion does not say which button
  needs which device, so every Companion row wears it and its title names the devices), NO COMPANION
  when it does not answer. Only a cue that is incomplete, or a browser with no paired Bridge,
  refuses a Take before the press; so in an All together folder the graphic still goes up when
  Companion does not answer, and the row says NOT SENT.
- **D7. The Bridge's link.** One Satellite connection per Companion, opened by the first read and
  closed after 30 seconds without one. Every read subscribes afresh and unsubscribes, so nothing is
  answered from memory. A read on a link that turns out dead is tried once more on a new one; a
  press never is. The Bridge registers no surface in Companion.
- **D8. What "Sent" means:** Companion pressed the button. The tag's title says that the device is
  not confirmed, and names any lost device.
- **D9. The picker** shows one Companion page at a time as Companion draws it, with the page's name,
  previous and next. Rows 0 to 7 and columns 0 to 15 are read and empty outer rows and columns past
  Companion's standard 4 by 8 are left out. When the setting is off it names the setting and where
  it is, and Companion's own warning about it. Typed places are not offered: the HTTP cue has them.
- **D10. Set up by command.** `noacg companion buttons` lists the buttons of a page as JSON, read
  from Companion directly. A prepared rundown (`--rundown`) takes a cue
  `{ "companion": { address?, page, row, column, name, pageName?, anyName? }, "label" }` beside its
  graphic cues. The command never presses a button.

## Behaviour

### AC-1: The Bridge presses only the button the cue was made for

Same name and page name: one press. Renamed, moved, empty, page renamed, subscriptions off, too old
a Companion, no answer: no press, and the reason. A repeated send id presses nothing. Layer: Bridge
Node tests against a fake Companion speaking both protocols, and a recorded run against the real one.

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

- A button that itself takes this cue makes a loop. The help says not to pick one; the shared rate
  limit bounds it.
- Two buttons with one name on pages with one name cannot be told apart if their places are swapped.
- Not tried on a real mixer, on Windows or on Companion 4.3 until noted below.

## Phases

1. Model and Bridge (`/companion/press`, `/companion/page`, `/companion/state`). 2. The rundown:
editor, picker, row, polling. 3. The command. Each lands on its own; the page part needs a released
Bridge to be of use, and says so on an older one.

## Phase notes
