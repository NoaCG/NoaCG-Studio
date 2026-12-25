# Whole show delivery

An agent hands over a whole show, not only its graphics: the rundown with its clips, its light and
sound cues, the sheet its fields follow, and a list of what a person still has to do. Nothing the
agent prepared reaches a lighting desk, a sound desk or a mixer before a person has tested it.

Phase 1 is specified here in full. The later phases are named at the end and get their own rules
before they are built.

## Problem

`noacg save --rundown` delivers graphics, cues, folders, pins, shared values and bindings
(docs/AGENT_SAVE.md §11, §13). A show also needs clips, device cues and live data. Today a person
adds each of them by hand after the delivery, from the agent's notes.

Device cues are the risk. A production that is not published still sends its OSC, HTTP and MIDI cues to
the real equipment (osc-control-cues D9), so a wrong address in a delivered cue would do something in the
room at the first Take, or at the first Take of a folder that holds it.

## Owner requirements

- An agent prepares the graphics, the rundown, the data, the connections, the light and sound cues and
  the video and audio of a show.
- Equipment cues arrive locked until a person has tested them, or has seen every message in one list and
  allowed them together. Approving is done once, not for each press.
- Nothing an agent prepares reaches lights, sound or a mixer before that. The lock is built before any
  door through which an agent can make such a cue.
- Mixers are controlled through Bitfocus Companion, not by integrations of our own.

Everything below is a derived choice.

## Phase 1 rules

### The lock

- **L1, a locked cue is a record no build can send.** A delivered device cue holds
  `control: { v: 1, kind: 'held', message, sent? }`, where `message` is an ordinary OSC, HTTP, MIDI or
  Companion record. `readControl` does not read `held`, so every place that sends (`oscRequest`,
  `httpRequest`, `midiTake`, `companionTake`) finds nothing to send. The lock is the absence of a readable
  message, not a flag a sender must remember to check. A page opened before this shipped reads it as a cue
  from a newer version: it refuses the Take, and refuses to change, copy or remove the cue.
- **L2, a person's test unlocks it.** The cue's editor shows the message and Send test. It saves what
  is typed, then sends exactly the stored message once through the paired Bridge. When that save fails, or
  the production was left before it landed, nothing is sent. It has a blocker of its
  own: everything that would block the unlocked cue, but not the lock. When the Bridge answers that the
  message was sent, `sent` records it for `take` or `out`: the message and the address it went to. When
  every message the cue has is in `sent` and each still equals the stored message and the present address,
  `held` is replaced by `message` and the cue is an ordinary one. Refused, failed or uncertain leaves it
  locked. An HTTP device that answers with an error counts as failed, so its cue stays locked.
- **L3, what was tested is what is unlocked.** The unlocking write compares, on the record as stored, so an
  edit or a teammate's change of the message or address between the press and the answer leaves it locked.
  After the unlock the cue belongs to the people of the show. An edit or an address they
  change later is theirs and needs no second test, as for a cue they made: locking forty cues because the
  desk got a new address in the middle of a show would be the greater harm. A teammate's address that
  arrives by a merge at the same moment is the same case.
- **L4, every other way to send refuses it by name.** Take, a direct shortcut, a folder, Companion, the
  local relay and an agent's own press (agent-operation R6) answer: "<label> is locked until you
  test it or allow it." An All together folder with a locked cue refuses the whole Take before anything is
  sent, and One by one stops before it, as both do today for a cue without a destination.
- **L5, a locked cue is otherwise an ordinary row.** It can be renamed, moved, put in a folder, duplicated,
  copied, edited and deleted. A copy is locked. A separate reader, `readLocked`, gives the message to the write
  gate, the editor, the row's summary and the test, and to nothing else. The gate (`controlFrozen`) lets
  two writers turn a locked cue into an ordinary one, the unlock of L2 and the approval of L8.
- **L6, undo.** Undoing the step in which a test unlocked a cue locks it again, and redo unlocks it, since
  the test did happen. While the cue owes its On Out, or its Take is on its way, that undo is refused: locked, it could not send
  it. A teammate's undo is not seen here; the Out then says that the cue is locked and its On Out was not sent.
- **L7, a delivery cannot ask for an unlocked one.** The server builds the record and always writes `held`.
  A request that carries a `held`, `sent` or `control` key is refused.
- **L8, a person can allow them together.** A line over the rundown says how many cues are locked and opens a
  list of them: each message whole, Take and On Out, with its device and address, and each with a tick that
  can be taken off. One press allows the ticked ones, in one undoable write that sends nothing. The list is
  what it was when it opened. The write compares each message and address with what was shown, and when one
  differs it allows none, and the list is drawn again with the changed cues unticked. An HTTP address is shown
  as the browser reads it, and a character that cannot be seen is written out as its code. A cue that could not be sent at all, such as one whose
  device has no address, cannot be ticked. Anything a later delivery adds or changes is locked again.

What the lock does not claim. "Sent" means the Bridge handed the message over (osc-control-cues D9); the
person looks at the desk. An agent that clicks in the person's own browser is that signed-in person and
cannot be told apart. A person who copies the message into a cue they made themselves has made a cue. A
graphic is code: the lock covers cues, and whether a graphic's own script may reach the network is a rule of
the output page, unchanged here. A file a person chose for a clip plays at its Take without a test.

### Clips and sound files

- **C1, a clip arrives as a place to fill.** An agent cannot know the files on the studio's server, or which
  of CasparCG, vMix and OBS plays them. A delivered clip is
  `control: { v: 1, kind: 'wanted', file: 'clip' | 'sound', name }`: a row that says which file is
  wanted. It sends nothing and cannot be taken: "<label> has no file yet. Choose one."
- **C2, choosing the file makes the cue.** The row's editor opens the picker that adds a server file today.
  The chosen file turns that row into an ordinary server cue in the same place, with its label, note and
  folder kept, in one undoable write of its own. A folder the new cue may not be in refuses the choice with the folder's own sentence.
- **C3, no file travels.** A delivery never carries a clip and NoaCG copies none to a server.

### Data

- **D1, a sheet by its link.** `sheets` names a Google Sheet tab by its share link and how its rows are
  read (`lines`, `schedule`, `standings`, `credits` or `values`). It becomes an ordinary sheet source of
  the production (`SheetShowSource`), read by the page as one made in the studio. A link without a tab is
  refused, since only a person can confirm "the first tab".
- **D2, bindings name the sheet.** A binding path `sheet.<name>.<leaf>` becomes `sheet.<id>.<leaf>`, the leaf
  being the one the reader writes for that shape, such as `values.<key>`. A sheet's name is letters, digits,
  `-` and `_`. The server does not fetch the sheet. It checks the leaf against the shape where the shape
  fixes it, and a name the tab does not have is said on the sheet's own line once the page has read it. A sheet no field follows is
  refused, since the next edit of the sources would drop it.
- **D3, no other source.** A news feed, a local file and a connector are not delivered in this phase, and no
  delivery carries a key. A person adds them in the studio.

### Devices and secrets

- **E1, a device may have no address.** `devices` names what OSC cues send to: `{ name, host?, port? }`. A
  device without an address is saved with `host: ''` and the port given, or 8000. Its cues say "<device> has
  no address yet", a reason every OSC cue then has, locked or not, and filling it once completes every cue
  that sends to it.
- **E2, an address is checked twice.** An address that is given follows `destinationProblem`, an HTTP cue
  `httpControlProblem`, a MIDI cue `midiMessage`. The Bridge's own rules on reachable addresses
  (osc-control-cues D6) apply at the test as to every send.
- **E3, no secrets.** A URL with a user name or password is refused, as in the studio.

### What is still open

- **O1, one list, worked out from the show.** Locked cues, clips without a file, and what keeps a locked cue
  from its test: a device without an address, a MIDI cue without an output. It is computed
  (`src/model/showOpen.ts`), never stored, so it cannot disagree with the show. A cue a person made is not
  in it: its own row says what it lacks, as before. A sheet's own line says whether it has been read; the
  command names each sheet it connected.
- **O2, the same list in three places.** The answer of `noacg save` and of `--plan`; the production page,
  as one quiet line over the rundown that is gone when nothing is open and whose entries select their
  row; and `noacg productions show`, once that command is on main.
- **O3, it never stops a show.** Publish and every other cue work with entries open. Only the locked row
  itself refuses.

### The doors

- **P1, one door.** The set door of docs/AGENT_SAVE.md §11 takes the new rows and keys, with
  `productions:create`. No new route, permission, table or migration: the production is still one new
  unpublished document written in one transaction.
- **P2, only a new production.** An add to an existing production that carries device cues, clips, sheets or
  devices is refused, as folders and shared data are. Changing a show is phase 3.
- **P3, the server judges.** The command line checks shapes for a quick answer; the door checks
  everything again. Every fault names its row, and nothing is written when there is one.
- **P4, an older half refuses.** The command line asks the deployment whether it takes these rows before it
  sends them, as `timesCues` does, so an older deployment never drops them silently. A request without them
  hashes as before.
- **P5, a package carries none of it.** `noacg pack` refuses the new rows and keys and says to use `save`.
- **P6, limits.** At most 400 rows as today, 50 devices and 20 sheets in one delivery.

### The rundown file

```json
{
  "cues": [
    { "graphic": "Winner", "label": "Winner", "values": { "f0": "Anna" } },
    { "label": "Winner lights", "osc": { "device": "Lighting desk", "address": "/zeros/cue/go",
      "args": ["0", 5], "out": { "address": "/zeros/cue/go", "args": ["0", 1] } } },
    { "label": "Applause", "midi": { "type": "show", "show": { "device": "127", "format": "sound", "command": "go", "cue": "12", "list": "" } } },
    { "label": "Stream marker", "http": { "method": "POST", "url": "http://192.168.1.50/api/mark" } },
    { "label": "Sponsor film", "clip": { "name": "Sponsor film, 20 s", "kind": "clip" } }
  ],
  "folders": [{ "name": "Winner moment", "mode": "together", "cues": ["Winner", "Winner lights", "Applause"] }],
  "devices": [{ "name": "Lighting desk" }],
  "sheets": [{ "name": "Results", "link": "https://docs.google.com/spreadsheets/d/.../edit#gid=0", "shape": "values" }],
  "bindings": { "Winner": { "f1": "sheet.Results.values.score" } }
}
```

A row has exactly one of `graphic`, `osc`, `http`, `midi`, `companion` and `clip`. A `companion` row names a
button as `noacg companion` lists it (docs/work-specs/companion-cues/spec.md D9). An OSC argument that is a string is
sent as a string, a whole number as int32 and `{ "f": 0.5 }` as float32. Folders and pins name any row by
its label, by the rules they have. `duration` stays a graphic's.

## Steps

Each is a pull request of its own, in this order, on top of the Companion cue (issue #4218). No later step lands before the lock is on main and live.

1. The lock: the `held` record, its reader, the write gate, the refusals, the blocker for a device without an
   address, the editor's test and unlock. Nothing can create a locked cue yet.
2. Clips as places to fill, on the page.
3. The door and the command line for device cues, devices and clips.
4. Sheets, in the door and the command line.
5. The list of what is open, on the page and in the command's answers.
6. The skill text and the documents, then the proof (AC-9).

## Preserved behaviour

- A production without a `held` record behaves as before on every path. Published shows hold none.
- A cue a person made is never locked. Its Send test does what it did.
- A delivery without the new keys gives the same record and the same payload hash.
- No new request to a Bridge: a locked cue counts as a device cue for osc-control-cues D5, and an unpaired
  browser still makes none.

## Non-goals of phase 1

Playing a clip without a playout server. Changing an existing show. Setting up Companion, a mixer or a
server. Reading a server's file list for the agent. Unlocking many cues with one press. A rehearsal with
pretend equipment for users (phase 2 builds it for them; here it is used in tests only).

## Acceptance

### AC-1: A locked cue is never sent by any path

Take, direct shortcut, each folder mode, step, Companion and the relay each refuse with the sentence of L4,
and the Bridge receives nothing. A test fails when a sending module
reads a control record in any other way than `readControl`, or names `readLocked`. Layer: Node tests beside `scripts/control-cue.test.mjs` and `scripts/osc-send.test.mjs`;
the count at the fake Bridge in the production page's OSC journeys.

### AC-2: A person's test sends once and unlocks

One press gives one datagram. After it the row is an ordinary cue and Take sends. With an On Out message
both tests are needed. A refusal, a failure and an uncertain send leave it locked. Layer: Node tests for the
decision; the same journey.

### AC-3: Only what was tested is unlocked

A message or an address changed between the press and the answer leaves the cue locked. A Take tested at an old
address and an On Out tested at a new one do not add up, also when an older page changed the address. Copy,
paste, duplicate, a copied production, undo, redo, a team merge in which one side unlocks and the other edits
the message, and a split record never unlock a message nobody tested. A package leaves device cues out, as
today. Layer: Node tests over `shows.ts`, `cueClipboard.ts`, `rundownHistory.ts`,
`teamShowMerge.ts`.

### AC-4: An older page is safe

The build before step 1 refuses the Take of a locked cue, refuses to change, copy or remove it, and keeps it
byte for byte through every other save. Layer: a Node test that pins `readControl` of `kind: 'held'` as null
and runs the gate as that build applied it, on a stored fixture.

### AC-5: A clip row becomes the clip

A row without a file refuses its Take and says why. Choosing a file keeps its place, label, note and folder.
Layer: Node tests; the existing server-file journey.

### AC-6: One delivery makes the whole show

The example above gives a new unpublished production with every row in order, the folder, the device without
an address, the sheet and the binding. Every device row is locked. Layer: `scripts/production-delivery.test.mjs`
and the door's tests; the configured agent journey opens it in the studio.

### AC-7: A wrong delivery writes nothing

Each fault is named with its row: two kinds in a row, an unknown device, a bad address, a URL with a password,
a sheet link without a tab, a `held` or `control` key, a device cue for an existing production, a package.
An older deployment is refused by the command, not half filled. Layer: Node tests on both sides.

### AC-8: What is open is true

The list is empty for a finished show, and each kind of entry goes when its cause does. The command's answer
and the page agree on the same record. Layer: Node tests over `showOpen.ts`; one assertion in the journey.

### AC-9: Agents do it from a brief

Three new briefs (a quiz evening, a football match, a church service or similar) with each of three agent
programs. For each: the show opens, every wanted row is there, nothing was sent before a test, and after a
person's part (address, files, tests) pretend equipment receives exactly the messages the brief asked for.
Results are reported as they are. Layer: a bounded agent round, on the owner's go; the pretend equipment is
the fakes of `cli/test/` and a UDP listener.

### AC-10: Live shows are untouched

The existing production, folder, panel and configured suites pass unchanged. A published show open while this
deploys keeps running what it ran.

## Later phases

2. A practice run with pretend equipment that shows what each cue would have sent
   (`docs/work-specs/practice-run/spec.md`).
3. Changing a show by asking. A device message an agent changes is locked again.
4. Agents set up equipment: read the files, scenes and buttons, write Companion pages. The first mixer is an
   ATEM.
5. On air, after its own approval.
6. NoaCG's own OGraf server package.

The desktop app's part of phase 1 lands separately, after the owner's own yes.

## Phase notes

Second opinion on these rules before building, 24 December 2026: agree with corrections. Taken in: `sent`
holds what was sent and where (L2), one unlocking writer and a reader of its own (L5), undo while an On Out
is owed (L6), a kind of its own for a wanted file (C1), the sheet paths and the unused sheet (D2), the device without
an address (E1), the row limit (P6), what an older page does (AC-4). Answered another way: an address changed
by a person at the same moment as an unlock, or before a redo of it, does not lock the cue again (L3).
