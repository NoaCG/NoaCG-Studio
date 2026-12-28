# Practice runs with pretend equipment

Phase 2 of whole show delivery (docs/work-specs/agent-whole-show/spec.md). A person, or an agent they
allowed, runs a whole show with every cue in it: graphics, clips, lights, sound and mixer buttons. Nothing
reaches any equipment. The page lists what each press would have sent.

The owner agreed to build it on 24 December 2026. Rule numbers with a letter other than Q (L1, R6, D9) are those of
agent-whole-show, agent-operation and osc-control-cues.

## Problem

A production that is not published still sends its device cues and plays its clips on real equipment (D9), so
a show cannot be tried at home or in a studio that is in use. An agent's rehearsal therefore refuses every
clip and device cue (R6), and the most error-prone part of a show is the part nobody can practise.

## Facts this rests on

Read in the code at 1bd9fdb2, and tried there with pretend equipment (24 December 2026, Chromium on Linux):

- Every request to NoaCG Bridge goes through one `fetch`, in `callBridge` (src/control/playoutLink.ts).
  That covers OSC, HTTP, MIDI and Companion cues, CasparCG, vMix, OBS and OGraf servers, settings, lists and
  readings. No other module of the page sends to equipment.
- A graphic is code in a sandboxed frame. It can reach a local address by itself today. A page's own content
  policy covers those frames too: with it, 16 ways to reach a local address all failed in Chromium.
- The tab remembers what a folder owes (`spx-gfx-osc-sent`). After a practice that shared this memory, one
  All out on the ordinary page sent a real message to the desk.
- An unpublished production's live values are in localStorage, shared by every tab of the browser.
- `duplicateShowChecked` makes an unpublished copy of a production with its folders and devices.
- The database does not judge what kind of cue an agent presses. The page does (`runAgentPress`), so agents
  need no migration.

## Rules

### Nothing real moves

- **Q1, a page is born one or the other.** Practice is a page load of its own: `/app?practice#/production/<id>`.
  Whether a page practises is read once, before anything else runs, and never changes while the page lives.
  Starting and ending practice are full page loads. No switch, setting or stored flag turns it on or off, so a
  press on its way cannot cross over, and other tabs and other computers are not affected. A practice page belongs
  to one production. The app's own links keep the address's query today (`src/app/router.ts`), so in a practice
  page every route away from that production is a full load of the ordinary app.
- **Q2, the one door leads to a pretend Bridge.** In a practice page `callBridge` hands each request to a module
  in the page instead of `fetch`. The page's code above the door is the code of a real show. The playout
  settings a practice page reads are the studio's channels with a pretend pairing. It never reads the real
  token and never writes these settings.
- **Q3, the browser holds a second lock.** A content policy, set by an inline script at the top of app.html before
  any module loads, allows the page's own origin and socket, `https:`, `wss:`, `data:`, `blob:` and the configured
  backend, with the inline and eval permissions graphics need. Every kind of request is covered, not only
  `connect-src`, and frames of graphics inherit it. It stops plain http and ws to any other address, which is how
  every device and the Bridge are reached. A device on `https:` rests on Q2 alone, and WebRTC in a graphic is not
  covered. A page fetched from the network carries no such policy, so frames may hold only documents made in the page.
  At start the page, and one sandboxed frame made like a graphic's, each try a closed local port and must
  see this policy refuse it. If either does not, practice does not open and says so.
- **Q4, it cannot reach a published show.** A published production cannot be practised (Q12). A practice page gives
  no slug to any hosted, panel or audience module and joins none of their channels, except the agent's own (Q16).
  As a backstop the shared backend client refuses every function that sends to, stages on or publishes a show
  (`control_*`, `panel_*` outside Q16, `audience_*`, `/api/data/patch`), and the two requests that bypass that
  client today (`control_source_lease`, `panel_release`) ask the same guard. When the record of a teammate's publish
  arrives, the page stops: "This production was published. Practice has ended." Until it arrives nothing can leave.
- **Q5, practice shares nothing the real page would act on.** This covers storage, locks and channels between tabs:
  what a folder owes, steps, live values, leases and activity; the rehearsal audience (`localAudience.ts`); the
  "loaded here" memory of CasparCG clips; aired candidates (`spx-gfx-selection-air`); the locks for following results
  and reloading clips; the media folder's channel; the Bridge version in the build report. One small module
  (`src/model/practicePage.ts`) keeps a practice page's in memory, so they end with the page, and gives its locks and
  channels names of their own. Live values and the audience's kept messages start as a copy of the show's. A Node test fails when a module of the production page
  uses storage, a lock or a channel directly outside a named list. Leaving or crashing leaves no owed message, no
  SENT mark and no value behind. One exception: an agent's pass that a person stopped is remembered in the
  browser (its id only), so a Stop the server did not hear holds in the next practice too and is told again.
- **Q6, presses do not change the show.** In practice the three writers a press reaches (`writeCue`, `writeLive` and
  `learnt`, which saves clip lengths) go to a layer in memory. A typed draft starts from the stored cue, not from
  that layer, and only the fields the person typed are saved. So finding and fixing things in practice is kept, and
  a practised score or a pretend clip length is not. The page says neither thing in words; End practice needs no
  question.
- **Q7, practice proves nothing to the lock.** A locked cue can be taken in practice and its message is listed, marked
  as locked. It stays locked. Send test, Allow and choosing a server file are not offered in a practice page, since a
  pretend answer must never count as a test (L2). Only the module that opens a locked cue for practice may
  read it, and it asks for the proof object that Q3's check returns. An ordinary page cannot make one.
- **Q8, it does not start in the middle of something.** Practice does not start while the ordinary page has a clip on a
  server, an OBS or OGraf item showing, a counting cue or an owed On Out: "Take these off first", with their names.
  It knows only its own tab.

### What a person sees

- **Q9, where it starts.** "Practice" on the production page of an unpublished production, in Setup. Home and every
  ordinary link open the ordinary page. A reload stays in practice.
- **Q10, nobody can mistake it.** A band across the page says PRACTICE and "Nothing reaches your equipment", with End
  practice. The browser tab's name starts with PRACTICE. Monitors, rows, folder states, notes
  and the list never say on air or sent: the monitor says PRACTICE, rows say PLAYING and TRIED. One test reads those places. Publish, Links, Playout settings and the panel door are not drawn.
- **Q11, the list.** Under the monitors, newest first: time, cue, device and address, the message in the words
  of the locked cues' list (`controlDetails`), and for a clip its file, place and settings. A refused press is in the list with its
  reason. Above it, what is still open (`showOpen`) and which cues nobody has tried yet. The list can be copied.
  It is not saved with the show.
- **Q12, a published show is practised on a copy.** Its page offers "Practise a copy", which makes the unpublished
  copy that exists today, named "... practice", and opens it in practice. Corrections made there are in the copy; the
  page says so once. Opened from Home the copy is an ordinary production and reaches equipment, as today.

### The pretend equipment

- **Q13, it answers like the real Bridge.** Same routes, same refusals, same readings. Where the Bridge's own reader is
  plain code (MIDI, Companion), both use it. One table of requests runs in tests against the pretend Bridge
  and against the real Bridge code with the fakes of cli/test, and the answers must agree.
- **Q14, it has what the show names.** Its files are the clips the show uses, with their saved lengths; a file of
  unknown length plays 10 seconds and the list says that its length is not known. Clips count down, end, loop, fade
  and follow each other on the clock the page draws today. The monitor names the file and shows no picture.
- **Q15, it does not guess.** The list never says that a desk has the cue, that a button is still where it was, or that
  a file exists. A local data file is not read, since that needs the real Bridge: its last values stand and the
  page says so. Sheets and web feeds are read as always.

### Agents

- **Q16, the same Allow, the whole rundown.** A pass is asked for, allowed, stopped and recorded as today
  (agent-operation). Where the page that answers is a practice page, the agent may also take and take off clips, device cues and
  folders, by the page's own ways, because nothing can leave it. Its All out is the page's All out there; on an
  ordinary page it still clears graphics only. The Allow line says so: "It will run every
  cue. Nothing reaches your equipment."
- **Q17, practice does not carry over.** End practice ends the pass. A practice page has its own page id, so an
  ordinary page in the same tab cannot continue the pass. Every press names the page kind it was made for, and an
  ordinary page refuses every press made for practice, not only those on equipment. R6 is unchanged there.
- **Q18, it reads what happened.** The state also holds the newest 50 rows of the list, what is open and which cues are
  untried. For an HTTP cue it holds the method and the host only, since a path, query or body can hold a key. `noacg operate` prints them.
  When a pass ends its state is cleared, as today.
- **Q19, an agent gives a value as a person would type it, for the practice only.** Two agents that rehearsed the same
  show (28 December 2026) could press but not type a result: one added rehearsal buttons to the real graphics, the other
  saved a second production. Now `take`, `retake` and `update` of a graphic cue may carry texts by field id
  (`noacg operate update "<cue>" --set f3=38.42`), and a later button reads them as it reads typed text.
  - Only a practice page takes them, from a press made for a practice. Every other page refuses such a press, and on air it
    is always refused. Any other verb, folder, clip or device cue with values is refused, never run without them. A
    graphic that its folder takes gets its value by `update` afterwards.
  - All is judged before anything is written: the press as without values, then each field. Refused: a field the graphic
    lacks, one that production data, a live candidate or a vote supplies, a picture, typed data, and what the field's
    kind cannot hold.
  - They go to Q6's layer in memory. The page draws the cue with them, then the press is judged once more: a Stop, typing or
    an edit that came meanwhile wins. A press that did not run leaves them in the cue, and the answer says so.
  - A refusal never quotes a value, since the record of presses holds none (agent-operation R13).
  - The state says that the page takes values, and the command sends none to a page that does not say so.
  - As with a practised score today, a person who edits a given text saves that whole field as they leave it, and Undo of
    a Clear all saves what it brings back.

## Steps

Each is a pull request of its own. Until step 3 nothing on the page leads to practice.

1. **The seal.** Q1 to Q5, the start check, the band, the stop screen. The pretend Bridge answers that it has no
   equipment. Playout path: rules first, second opinion, a line on shows on air.
2. **Pretend devices and CasparCG.** Q13 to Q15 for OSC, HTTP, MIDI, Companion and CasparCG, locked cues (Q7) and presses that
   leave the show alone (Q6).
3. **What a person sees.** The door, the list, open and untried cues, the copy for a published show (Q8 to Q12). The
   look at a real server (AC-10) follows here. Until step 4, cues of vMix, OBS and OGraf servers say "not in practice yet".
4. **Pretend vMix, OBS and OGraf server.** The same table for each. The production's own output does not go to vMix or
   OBS in practice, since an unpublished production has none.
5. **Agents.** Q16 to Q18, the command line tool and its guide.
6. **The proof** (AC-8, AC-9).

## Shows on air

- An ordinary page changes in two places on the live path: `callBridge` and the shared backend client each choose their
  way once at page load. For an ordinary page the choice is the `fetch` it had. Q5's module gives an ordinary
  page the keys it has now, letter for letter. `writeCue`, `writeLive` and `learnt` gain one choice of the same kind.
- No migration, no Bridge release, no change to outputs, panels or the exported package.
- A page that is open during the deploy keeps running what it ran.
- The danger that is left is human: somebody operates a practice tab and thinks it is the show. Q9 and Q10 are the
  answer, and practice is never what a normal link opens.

## Non-goals

Playing the real clip in the monitor. Checking that a file, scene or button exists at the studio (phase 4).
Pretending that a device is broken or slow. Practising without a page open. Two people in one practice.
Practice in the exported package. Changing what an unpublished production does on the ordinary page.

## Acceptance

### AC-1: Nothing reaches equipment
With a paired real Bridge and listeners for every kind of equipment running, a practice run of every cue kind,
folder mode, All out, timed cues and an agent's presses gives no request to a local address and no byte at a
listener. Layer: a browser journey in the existing production file with the fake Bridge counting; the bounded proof of step 6.

### AC-2: The door is the only one
A Node test fails when a module outside a named list (pairing, sign-in, chat, realtime, the start check) names a loopback address or
opens a socket, when one other than `callBridge` calls the Bridge, and when a practice page's
transport can be `fetch`. A blank-page browser spec tries every kind of request from the page and from a graphic's frame, in Chromium, Firefox and WebKit.
The repository's browser tests run Chromium only today, so step 1 budgets for the other two for this one spec.

### AC-3: Without the seal there is no practice
When the start check does not see the refusal, in the page or in the frame, no production is drawn and no pretend answer is given. Layer: browser spec.

### AC-4: Nothing is left behind
After a practice with an owed On Out, a step, a moved score and a tested-looking cue, the ordinary page in the
same tab, another tab and a teammate's page show and send exactly what they did before. Moving a score and then typing another field saves only that field; a clip of unknown length
stays unknown; an ordinary tab still gets its locks. Home, opened from practice, is the ordinary Home. Layer: Node tests for the
keys and the held values; one journey that presses All out afterwards and counts none.

### AC-5: The lock holds
A locked cue taken in practice is listed and still `held`, byte for byte. No path in a practice page writes `sent` or an
unlocked record. The test that keeps senders from reading a locked cue names the one new reader. Layer: Node tests.

### AC-6: The list is true
For every message kind the list and the bytes a real Bridge sends for the same press say the same. The pretend and the real Bridge
agree on the table of Q13, refusals and clip timing included. Layer: Node tests in cli/test and scripts/.

### AC-7: A published show is safe
The practice address of a published production draws no show and calls no `control_*` function. When the record of a publish elsewhere arrives
during practice, the page stops. Layer: configured suite.

### AC-8: Whole shows
The match, news and quiz rehearsals and the three shows made by agents on 24 December run from first cue to last
in practice, then the same presses on an ordinary page with pretend equipment on a test machine. The two lists agree. Faults planted in each
(a clip without a file, a locked cue in a together folder, a device without an address) are all named. Reported as it is.

Done on 25 December 2026 on Linux: six shows, 80 presses in each round. In practice nothing was asked of the Bridge and nothing
arrived at a device. The same presses on the ordinary page, with the real NoaCG Bridge and pretend CasparCG, OSC, HTTP,
MIDI and Companion, sent 29 messages, the same ones the practices had listed at the same presses. What was up, the score,
the clock and the quiz's states agreed at every press. The planted faults were named in each show: the
clip without a file and the device without an address were refused with the reason, and the locked cue was tried in its folder and marked as locked.
Limits: the three shows by agents ran with ready-made graphics in place of the drawn ones, the rehearsals as short
versions with one clip and one light cue added, and no vMix, OBS or OGraf server was in this comparison.

### AC-9: An agent practises
From "practise my show and tell me what is not ready", an agent runs the whole show after one Allow and
names the planted faults, in each agent program. A bounded agent round, on the owner's go.

Done with one program on 25 December 2026: two Claude agents, each with one of the shows of AC-8, the `noacg` command and its
guide. Each asked once, ran every cue, and named the clip without a file, the locked cue and the device without an address.
Both also reported sample texts that did not fit the show. One asked for practice answers to be cleared, which are
forgotten anyway: the command and the guide now say so. A locked cue is tried in a practice, and the answer now says that the show itself
refuses that press.

Done with the other two on 26 December 2026 on Windows 10, with `noacg` 0.21.0 and a small show of four cues that held the same three
faults: Codex in its desktop app and on the command line, and Antigravity. Each asked once, ran every cue in order and named all
three. Limit: they did not practise the shows of AC-8.

### AC-10: Against a real server
With CasparCG running: practice moves nothing, then the ordinary page does.

Done on 25 December 2026 on Linux, with CasparCG 2.5.1 and the real NoaCG Bridge, and with OSC, HTTP and Companion
listeners. A practice of every cue made no connection to the Bridge or to a listener, and a clip that was playing on CasparCG
went on. The ordinary page sent as before, both before the practice and after it. The owner's own look on Windows is no condition any more:
the owner asked that checks which do not need their judgement are done without them. Not shown: Windows itself.

## Choices made here

- In the page, not in the Bridge or at the network: no installation, works on a phone or a Mac at home, and the
  request never exists. A pretend server at the network would need the real sender switched to it, which is the mistake to fear.
- A page load, not a switch: a switch can be half way.
- Not "unpublished means practice": people run real shows on CasparCG and vMix without publishing.
- On a copy for published shows: cutting a published page's wire while its outputs follow the same record is far more risk than a copy.

## Phase notes

- 24 December 2026, second opinion by a fresh reader of the code: agree with corrections, all taken in. They changed
  Q1 (leaving the production), Q3 (what the policy does not cover, check in a frame), Q4 (two requests outside the shared
  client), Q5 (locks, channels, audience), Q6 (how presses are kept out of the show), Q8, Q10, Q12, Q17 (a pass ends with
  practice), Q18, AC-2, AC-4 and AC-7, and moved what a person sees before vMix, OBS and OGraf.
- Tried in Chromium on Linux only. Not tried: Firefox, Safari, Windows, vMix, OBS, OGraf servers and agents in practice.
- Step 1, how it was built. What a practice keeps lives in memory rather than under names of its own in the browser:
  nothing is left to clear after a crash. Q3's proof is `scripts/practice-seal-engines.mjs`: 33 ways to send, from the
  page, a graphic's frame and a foreign graphic's document, in Chromium with the browser suite and in Firefox and WebKit in
  `practice-seal.yml`, which runs only when the seal changes. AC-7's page half is a browser spec with the record a
  teammate's publish brings; that nothing is asked of the server is a Node test of the guard.
- Step 2, how it was built. The Bridge's rules were split from its sockets, and the page runs those same files
  (docs/BRIDGE.md, "The files a practice page runs"). The pretend CasparCG answers the server's own text lines, so the
  Bridge's reader reads them. `cli/test/practice.test.mjs` compares it with the real Bridge. What practice cannot know it
  says: a named device counts as found, Companion has the buttons the show names, a file of unknown length
  plays ten seconds, and a fade is not drawn. vMix, OBS and OGraf cues say practice has none yet.
- For step 3: the list says which clip lengths were not known, and that a device's name was not looked up.
- For step 3: the data and audience pages open in a new tab, which would be a second practice with a memory of its own,
  so in practice they open in the same tab. "+ New graphic" leaves practice, as every other page does.
- Step 3, how it was built. Practice is in Setup and saves what was typed before it leaves the page. The list is
  `src/control/practiceList.ts`, kept in memory, newest 500 rows. A CasparCG row is made from the request the pretend
  Bridge took, and a device's row from the cue as it was pressed. Words on the page go through one table,
  `src/control/practiceWords.ts`, rather than a second set of texts. `?practice=copy` only tells the band to say
  that corrections are in the copy. A graphic is not in the list, since it goes to no equipment, and counts as tried once it was up.
  Normalize audio is not offered, since it measures real files.
- Step 3, second opinion by a fresh reader: agree with corrections, all taken in. A start also holds while an On Out is on
  its way, while a file no cue names plays on a slot of this rundown, and until typed text is known to be saved
  (`src/control/practiceStart.ts`). Two presses make one copy. A graphic of a published show does not hold it: its outputs
  carry on without the page, and nobody should take a logo off air to rehearse a copy. A graphic's own refused Take
  is said in the note line only.
- Step 5, how it was built. The page's ways to clips, devices and folders exist only with the start check's proof
  (`src/control/agentPractice.ts`), so an ordinary page has none to hand over. A practice page's id starts with
  "practice", which the database keeps as the page that answers: no other kind of page goes on with the pass, and a
  practice that is gone ends it after 15 minutes. No migration. The agent presses a folder by its own name: `take` starts
  it, `next` is one press on a One-by-one folder. It is told what is not ready by name. A control's change does not stay
  in the show, as for a person (Q6). For the record of presses nothing changed. The whole list is on the page; the agent reads the
  newest 50 rows, and rows go only to a command that asks for them, since an older one would keep them on disk.
