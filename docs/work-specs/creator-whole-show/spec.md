# A whole show from one request, in NoaCG Creator

Parents: [NoaCG Creator](../creator/spec.md) (AC-3, AC-6) and [whole show delivery](../agent-whole-show/spec.md),
whose lock (L1 to L8), clips, devices and doors stay as they are. This is the desktop app's part of its phase 1.

Risk class: high. It prepares cues that control equipment and it adds saved work to an account.

## Problem

Somebody asks for "the graphics for our hockey evening". Creator's agent can make several graphics, and "Add to
Studio" can carry a rundown with clips and equipment cues. Between the two, the person is left alone. What the
code does today:

- The agent is never told that the project can hold a running order, so most sets have none.
- Nothing says which graphics are still to come. A set that stopped after four of six looks finished.
- One graphic with a fault, or one row that names a graphic nobody made, refuses the whole set: `noacg save`
  answers "Nothing saved".
- The summary shows the label of an equipment cue and nothing else. The plan of `noacg save` does not hold the message either.
- "Move up" uses the place in the plan on the order in the file. The two differ as soon as a folder gathers its cues.
- A project with wide and upright graphics makes two productions, and both would get every equipment cue.
- When the answer to an adding is lost, "Try again" asks for a new plan. That plan finds the production that landed, and a
  new name would then put everything into Studio twice.
- A message that changes only the running order gets no line in the chat that says so.
- An Excel file with several sheets gives only its first one.

## Owner requirements

- One request gives the graphics, the running order and the values of a show. The person looks through it once and
  adds it to Studio.
- Light, sound and mixer cues arrive locked.
- Nothing goes on air from Creator. Studio owns productions, cues and output.
- Agents get tools and facts, not templates or long instructions.
- Clear labels, little text.
- The test shows are an ice hockey evening, a late-night talk show and an election night with invented parties.

Everything below is a derived choice.

## Rules

### The show is one file

- **S1.** The plan of a show is `rundown.json` in the project, in the format of `noacg save --rundown`. There is no
  second list and no new format. Undo, the agents and "Add to Studio" already use this file.
- **S2.** An agent that is asked for several graphics of one show writes the file first, with every graphic it is going to
  make, and then makes them. The first message of a conversation says so in a few sentences and names
  `noacg docs show`. This is a help and no condition: the rules below work on whatever the file holds.
  With three or more new graphics the agent ends its turn after the file. When two or more new graphics are planned then and
  the message made no graphic, Creator shows the list and asks once whether it is right, in Ask and in Auto. The answer
  is one press or the person's own words, and belongs to the same message and the same step of undo. Nothing is asked for one new
  graphic, for three versions, or when the message has made a graphic already. An agent that goes on without
  ending its turn is not stopped.
- **S3.** A graphic is **planned** when a row names it and no graphic of the project has that name, compared as `noacg`
  compares: the title as the page reads it. An untouched starting template that no agent has looked at counts as
  planned too. That is kept with the project, so it is still so after Stop and after a restart. It ends when an agent
  looks at the graphic or a person changes it. While an agent works its tile is empty, as today; when none works, the tile shows it, can be
  opened, and says "Not finished". This one rule holds without a running order too.
- **S4.** A project without the file looks and works as today. With the file, the order of the show is the order everywhere, also when
  every graphic is made.
- **S5.** A file that cannot be read stops nothing but the show: the graphics show in their folder order, no graphic is
  planned, and "Add to Studio" says what it says today.
- **S6.** Two graphics of the project with one title, whatever their shape, make every row that names them unclear. The strip marks both, and
  "Add to Studio" stops with "Two graphics are called ...". Names of cues and folders are checked on the whole file, before anything
  is left out, so that a name can never come to mean another row. Versions that wait for the person's choice share a title on purpose and
  are one graphic here. Without a file the summary says about equal names what it says today.
- **S7.** One key of the file is Creator's own and never goes to the command: `"stays": { "Score": true, "Backdrop": "behind" }`, by the title
  of a graphic. `true` stays up until it is taken off, `"behind"` stays up under all the others, `false` gives way to the next one. A graphic
  that it does not name gives way. Of a template set the mark in its page says it: graphics with one number take turns, so they give way, and
  one that is alone on its number stays, over them or behind them. That cannot tell every role, such as two scores of which one
  is used, so in a show that has other graphics too the agent names those of the set as well. The first message tells an agent to write it with
  the running order, `{}` when nothing stays. It goes with the title when a graphic gets another name, and Undo, and what the next message
  says of the changes, cover it. A file without it means what it meant before: each graphic has a layer of its own, or that of its set.

### While it grows

- **G1.** The strip below the picture shows the show: graphics in the order of their first row, then the ones that no row
  names. A planned graphic stands in its place as an empty tile with its name.
- **G2.** While an agent works, the line above the picture counts: "4 of 6 graphics made".
- **G3.** A new graphic comes to the front, as today, until the person chooses a tile while the agent works. From then on the
  picture stays where they put it until the next message.
- **G4.** Stop, a used-up plan, a lost connection and a closed window keep everything that is there, as today. The plan is in the
  file, so the empty tiles stay after a restart, and another agent can go on from them.
- **G5.** When no agent works, the last answer offers "Make the rest" while a graphic is planned. It sends an ordinary message that names
  them. Creator never sends it by itself: each message uses the person's plan. While a graphic of the project cannot be shown, its
  name is not known and it may be one of these, so "Repair" is offered first and "Make the rest" after it.

### What failed is named, and holds back only itself

- **F1.** A message that added a graphic or changed the running order ends as "Not finished" when a graphic is planned after it, or when it deleted
  the file or left it unreadable. The answer names what is missing. A fault found by the check and a check that could not run stay the
  two states they are today. A later message about something else is judged by its own graphics; the empty tile stays. The
  messages outside the window say the same as the chat.
- **F2.** "Add to Studio" sorts the graphics before it asks for a plan. One is left out when it is planned, cannot be shown, or its check
  found a fault in the files as they are. One that is not checked yet goes along, because the save checks it.
- **F3.** Graphics that are left out are named first in the summary, each with its reason: "Not made yet", "Needs attention". The person
  chooses "Make the rest" or "Repair", or "Add without them". Nothing is added without that choice. The shape of a planned graphic
  is not known, so the summary of each shape names it.
- **F4.** With a graphic go its rows, its bindings, the pins on it, its name in a folder (also when it has no row of its own), a folder that held
  nothing else, and a sheet or device that nothing uses any more. All other rows keep their order. A folder that loses a part is named, because
  what was one moment is not whole.
- **F5.** When the save or its plan refuses graphics by their check, nothing was added. Creator finds which ones from the answer: `failures`
  for several graphics, `validation` with `ok: false` for one. The result is kept as the check of the project's graphic only when its files are still
  the ones that were sent. Then the summary comes again by F3.
- **F6.** A row that is refused for another reason (a wrong address, two kinds in one row) stops the adding. The whole file is checked before anything
  is left out, and the row is named by its label and its place in the project's file. "Ask for the repair" puts that into the
  message. A sentence that counts rows of the shortened copy never reaches an agent. An equipment row is never left out silently.
- **F7.** A graphic that is left out and added later comes to the end of the production's rundown, without its folder, its pins and its shared
  values: a score typed once does not move on it. The summary says so before "Add without them".
- **F8.** Before an adding is sent, Creator writes down with the project, outside undo, what it sends: the copy, the production, the choice to
  update or add again, the time, the version of the command and, as soon as the command names it, the operation. The copy stays until the answer is known, also
  over a restart. When the answer is lost or Creator is closed, the summary opens with "Studio has not confirmed the last adding" and "Check again":
  - For a new production, new graphics and "add again" it first asks Studio for the operation (`noacg status <id>`). Found means done. Not found is only the
    answer `not-found`; without a connection or a sign-in nothing is known, nothing is sent, and "Check again" stays.
  - Not found, a new production or new graphics are sent once more with the same command, only within 24 hours, with the same version and
    sign-in: that long the command knows its operation again. An "add again" is never sent blindly after its operation is unknown.
  - An update is several operations, so none of them says that it is done. It gets a new plan from the kept copy, with every check a first plan has, a published production included. What landed is then "Already there".
  - In every other case the person is sent to the production in Studio and answers "It is there" or "It is not there".

  Until one of these is so, this project adds nothing else.

### Equipment cues and clips

- **E1.** The summary lists every row in the order Studio will have. An equipment row has its label, its note, "Locked until you test it in Studio", and
  what it would send: the device with its address, and the whole message for Take and for Out. A clip has "Choose the file in Studio".
- **E2.** Creator does not read a message out of the file itself. For a new production it takes Studio's own way: the checks that read rows, devices, folders and
  sheets and fill in what is left out (`readShowRow`, `readDevices`, `readHandover`, `readDeliveredSheets`), and then `deliveredProduction`. It shows the
  rows, the order and the messages of that result. What the file leaves out is said in words: "every device", "the desk's next cue", port 8000. The labels, their
  order and what each row needs are compared with the plan of the command; when they differ, nothing can be added. For a production that exists
  the summary shows the cues of the plan as today: no equipment goes there.
  Nothing of the project leaves the computer before the press (#4682). So for a new name the list shows the whole summary from the files on this computer
  first: what is left out, the rows with their messages, folders and sheets. The press asks Studio for its plan. When that says just what the person read
  and nothing else has to be decided, the show is added at once. Else the summary comes again, and only a second press adds.
- **E3.** It is made from the copy that will be added, never from the project as it is now, and shown as text. A character that cannot be seen is
  written as its code. A long message is folded to its first line and opens; it is never cut.
- **E4.** Creator has no way to send, test or allow a cue, and no such button. It says where that is done.
- **E5.** After the adding, "Left to do in Studio" shows what the command's `leftToDo` holds, in words for the person.
- **E6.** A folder that is taken all together and holds a locked cue or a clip without a file takes nothing until that is settled, its graphic
  included. The summary names the graphics that wait for that.
- **E7.** Rows without a graphic, and the devices, go to **one** production of a project. Before the first adding that is the wide one when the
  project has a wide graphic, else the upright one. The production that took them is written down outside undo, and stays the one whatever graphics come or
  go. Every other summary says which production has them, or "Not in Studio yet" while none has. For a new production, such as next week's show, the summary offers
  "Add them here too"; without that press they stay out.
- **E8.** Shared values go to both productions of a project. A sheet goes where one of its bindings goes, because Studio refuses a sheet that nothing follows. One
  that nothing in the whole file follows stays out and is named.
- **E9.** To a production that exists go only graphics and their cues. After an adding Creator keeps what it sent, per production and outside undo. A later
  adding adds to that record and never replaces it, so lights that went with the first one stay in it. The summary so tells four things apart: "Added before" (Creator
  cannot see whether somebody deleted it in Studio), "Changed since, change it in Studio", "Added before, but not in the running order any more", and "New, not added". Only the last offers "Choose a new name to add the whole
  show", says that the earlier cues come along again, and counts as "Add them here too" of E7. When nothing is there to add, the summary says that and has no button.
- **E10.** `stays` decides the layers of a new production, of a package and of an SPX rundown. From the lowest: the ones behind, from 10; the ones
  that give way, all on 20, so that a Take replaces the one before; the ones that stay, each on its own; and transitions, over everything. Two
  graphics that give way and stand in one folder that is taken all together get layers that differ, because Studio takes no two on one layer.
  A set keeps all its own layers while no other graphic gives way with it. Within a group the running order decides, not the order in which the
  graphics are handed over. Above 100 Studio counts by itself. For a new production the summary shows "Stays up until you take it off" with a button for each graphic. A
  press writes `stays`, as one step of undo. What is said to be behind cannot be pressed. A production that is there keeps the layers it has.

### A second request

- **R1.** One message is one step of undo, with everything it changed in the graphics and in the running order. Taking it back brings back both.
- **R2.** Creator compares the file before and after a message and says in its own words what changed: rows added and removed by their
  labels, "Order changed", and each equipment row whose message changed, by itself. The agent's own words are not the source.
- **R3.** An order that the person made by hand is a change of the project like any other: the agent hears of it with the next message, as of
  other files today, and changes it only when asked. A new graphic for the show gets its row there without being asked for. A row is moved by which row it is, never by its place in a shorter or gathered list.
- **R4.** Until a show is added, nothing of it is in Studio, so a change before that needs no question. The summary is made new each time it opens.
- **R5.** Once it is added, Studio is the original. Adding again does what it does today: update the graphics or add them again. Changed cue words,
  order and equipment stay in Creator, and the summary says so (E9), until part E of [change a show](../change-show/spec.md) lands: then changed words and order go to Studio as a suggestion.
- **R6.** Studio knows a graphic by its name. When one that was added has another name since, the summary says "Added before as ..." and that it would
  come as a new one.

### Values

- **V1.** Each visible sheet of an Excel file with rows becomes a table of its own, named after the file and the sheet. A file with one sheet stays as it is, and
  so does a table that was added from the first sheet of a file before this.
- **V2.** Refresh reads all sheets of the file again in one step of undo. As today, a graphic whose values cannot be read keeps all of its
  last ones, and the others follow. What stayed is named, with the sheet that is gone.
- **V3.** One Excel file for the words of all graphics of a project: [its rules](spreadsheet.md). Studio's "Make my sheet" stays the workbook of a
  production.

## Preserved behaviour

- A project with one graphic, or without a running order, gives the same view, the same commands and the same summary.
- The plan is shown first, speaks about a copy, and adds exactly that. A change of the project or the production in between adds nothing and shows a
  new summary. A second press does it once.
- A published production's graphics are not updated from Creator.
- Ask and Auto, what an agent may do, and the two sign-ins. No agent gets the sign-in to Studio.
- `noacg save`, its plan, the server's doors and the pages of Studio. This spec changes none of their code. Nothing is taken on air by an adding. New
  graphics that are added to a published production are ready on its outputs, as with every adding today.

## Failure cases to test

1. The agent stops after the third of six graphics: by Stop, by a used-up plan, by a crash, and by closing Creator. A starting template that
   it had just made is still missing, not made.
2. The running order says "League table" and the graphic calls itself "Table". One empty tile and one graphic at the end; "Not finished";
   renaming the graphic to "League table" settles both. The same after "Table" was added to Studio: R6.
3. Two graphics have one name, both wide, and one wide and one upright. The summary says which, before any command runs.
4. A fault in one graphic, with its goal light in the same folder. The light stays, the folder is named. The same with a graphic that only the folder names.
5. The order is changed in the summary while a graphic is left out and while a folder gathers its cues. The right row moves.
6. Two rows with the same label: a graphic and an equipment cue, named by a folder; and two equipment cues with different messages in a folder that gathers them.
7. A wide and an upright graphic, one equipment cue. One production gets it: wide first, upright first and the wide graphic made later, and the wide graphic
   deleted later.
8. An existing production, by name, with equipment cues in the file: never added, added before, changed since.
9. A save that refuses a graphic which the plan let through, and a plan that refuses it; with one graphic and with several.
10. An agent changes the address of a light between the summary and the press. Nothing is added; the new summary shows the new address.
11. A label, note or message with markup, a line break, a right-to-left mark or 2,000 characters.
12. An agent deletes `rundown.json`, or writes half of it and is stopped, or ends as if all was well.
13. The show is in Studio, a fault is repaired and the last graphic is added. No row and no light comes twice.
14. The answer to an adding is lost after it landed, before it landed, half way through an update, and by closing Creator; for a new production, one that exists, an update
   and "add again"; within a day and after it; with another version of Creator; and with a production that was published in between. Everything is there once, or the person is asked.
15. Every kind of equipment row with everything left out that may be left out.
16. A row with a wrong address, below a graphic that is left out. The repair names the right row.
17. A sheet that only the wide graphics follow, with upright graphics in the project.
18. An Excel file whose second sheet was renamed between two refreshes, one that is open in Excel, one with 30 sheets and one with a hidden sheet.

## Parts

Each part has files of its own. It is built in a branch without a pull request until its tests pass, and then lands by itself. No part leaves a button that
does nothing. "Now" means from the head of #4274, before that is on main. "The first start" is the change that follows it (the page to sign in on).

| Part | What | Files, and nobody else's | Start |
| --- | --- | --- | --- |
| A | What a running order means: S3 to S6, F4, F6, E2, E6 to E9, the words of R2 and R6 | new `creator/src/show.mjs` and `creator/test/show.test.mjs`; `creator/scripts/shared.ts` and what it makes, `creator/src/shared/studio.mjs` | Now |
| B | Excel files with several sheets (V1, V2). Stands on its own: no other part waits for it | `creator/src/tables.mjs`, `own.mjs`, `material.mjs` and their tests | Now |
| C | Three finished shows, and an agent without a model that delivers them well, badly, half and in two steps | new `creator/test/shows/`, new `creator/test/stand-in-show.mjs` | Now |
| S | The seams, with no change that a person sees: the functions about the running order move from `studio.mjs` to `show.mjs` (the old `moved` stays until D uses the new one), the workbench gets a public way to keep a check, the page loads a `show.css` of its own, `@noacg/cli` is the newest release | `creator/src/studio.mjs`, `src/workbench.mjs`, `app/studio.mjs`, `src/show.mjs`, `app/ui/index.html`, new `app/ui/show.css`, `creator/package.json` and its lock, and the imports of `test/studio.test.mjs` and `test/workbench.test.mjs` | After A and the first start. A few hours; alone in these files |
| D | Add to Studio: F2 to F8, E1 to E9, R4 to R6 | `creator/src/studio.mjs`, `app/studio.mjs`, `app/ui/studio.mjs`, `app/ui/show.css`, `test/studio.test.mjs`, `test/studio-actions.test.mjs`, `test/studio-answers.mjs` | After S |
| E | The window and the chat: S2 to S6, G1 to G5, F1, R1 to R3 | `creator/src/workbench.mjs`, `src/conversation.mjs`, `app/notice.mjs`, `app/ui/ui.mjs`, `app/ui/style.css` and their tests | After S, beside D |
| G | The journey of the three shows through the real window | new `creator/test/window-show.mjs`, one line in `.github/workflows/creator.yml` | After C, D and E |

A decides alone what a row means. D and E call it and hold no rule about rows of their own, so the summary, the strip and the chat cannot
disagree. What Creator remembers outside undo (F8, E7, E9 by D; S3 by E) goes through the workbench's `rememberFor`, under names that A sets.

E2 makes Creator depend on Studio's model files `productionDelivery.ts`, `deliveredCues.ts`, `controlCue.ts`, `deliveredData.ts` and `productionHandover.ts`, and on `src/control/deliveredSheets.ts`. The existing
check of the shared build fails when they change and Creator's copy does not. Creator holds the version of its release, and Studio may be newer: that is
why the plan of the command is compared as well.

## Non-goals

A rundown page in Creator, or playing the show there. Several agents at once in one project. Changing a production that is in Studio.
Testing equipment from Creator. Choosing or sending films. Sending "Make the rest" without a press. A quality judgment of the design: that is
the agent's work and a person's eye.

## Acceptance

### AC-1: A growing show can be read at every moment

With the stand-in agent: six named tiles before the first graphic is there, each filled in its place, the count right, the picture not
moved after the person chose. The strip keeps its order when the last one is made. After each stop of failure case 1, and after a restart, what is there and what is missing is right, and
another agent makes the rest. Layer: Node tests for A and the workbench; the journey of part G.

### AC-2: Nothing unfinished says "Done"

Failure cases 1, 2 and 12. Layer: Node tests over the conversation; the journey.

### AC-3: One failure costs one graphic

Failure cases 3, 4, 5, 9 and 16: the others are added in their order, with their values, pins and folders, and nothing is added before the person
chose. Layer: Node tests with the real `noacg` command against the stand-in answers of Studio.

### AC-4: Every equipment cue is seen whole and arrives locked, once

Failure cases 6, 7, 8, 10, 11, 13, 14, 15 and 17. The message in the summary equals the stored message that the server's own reading makes of the same request (`productionRequestShape`, then `deliveredProduction`), field for field, for each kind of
row; the stored cue is `held`. A test fails when a kind of `SHOW_ROW_KINDS` has no words in Creator. Layer: Node tests; the delivery
model's own functions on what Creator sends.

### AC-5: What is left to do is true

The kinds and counts of E5 equal the command's `leftToDo` for the three shows and for one with every kind of row. Layer: Node test.

### AC-6: A second request changes what it names

For each of the three finished shows: its second request, then Undo, then a restart. Creator's lines equal the real difference of the files, and
Undo gives back every file. Layer: Node tests; the journey.

### AC-7: A sheet that changes reaches every graphic that follows it

The two files of the election show: rows that change places keep their own numbers, in one step. Failure case 18. Layer: Node tests.

### AC-8: A single graphic is as it was

The existing tests of Creator pass unchanged but for the ones whose words this spec changes, each named in its pull request.

### AC-9: Real agents, one try each

Each of the three agents makes one of the three shows from its brief, and answers its second request. Reported as it is. Layer: a bounded
round that has been agreed; it proves nothing about a rate.

## Second opinion

One independent reviewer read the first draft against the code of #4274: agreed with corrections. The corrections are in the rules above: one home for equipment
cues (E7), what was sent is kept (E9), a lost answer (F8), messages from Studio's own function (E2), sheets by their bindings (E8), untouched templates (S3), a lost plan is
"Not finished" (F1), equal names (S6), repairs that name the right row (F6), one failed table does not hold the others (V2), and the seams (part S). The same reviewer then read the corrected text: agreed with corrections, on what fills in the defaults (E2), which commands may be repeated (F8), a record that adds
up (E9), versions with one title (S6) and templates that could not be opened (S3). They are in, with "no reason to delay parts A, B and C".
