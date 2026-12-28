# Change an existing show by asking

Phase 3 of [the whole show](../agent-whole-show/spec.md). Built on [agent operation](../agent-operation/spec.md) (an agent asks, a person
allows on the page) and on "Cues in a spreadsheet" of [type on graphic](../type-on-graphic/spec.md), whose list, ticks and single write do the
same work for an Excel file.

Risk class: high. It changes saved work, and what is prepared goes on air at a later press.

## Problem

An agent can build a whole show, read it and play it. It cannot change it. "Add two guests and move the break" is done by hand, row by row, or by
delivering a second show. An agent that wrote straight into a production would be worse: it cannot see what is on air in an open page, it would
write over what somebody else changed meanwhile, its changes would be in nobody's Undo, and nobody would have read them.

## What the person does

They say to their agent: "Add two guests, Maria Virta and Jussi Laine, after Anna, and move the break behind them." The agent reads the
show, prepares the changes and answers with what it suggests and a link. On the show's page a line says "Codex suggests 3 changes". "Look" opens the
running order as it would be, with each change marked and ticked. They take away a tick or not, and press "Make 3 changes". Undo takes back all three.

## Decided

Mirko, 28 December 2026: the agent only suggests and the person presses in Studio; messages to devices wait for a second version; changed words and order of a show that Creator added go to Studio as a suggestion.
Not every detail has to be settled now, because the ways agents control things will change. Trials with real agents (AC-8) need a yes of their own.

## Rules

### The agent suggests, the page writes

- **S1.** An agent never writes into an existing show through this. It sends a *suggestion*: the changes, and what it read. Only the press on the
  production page changes the show. No command, key or connector can make that press, and there is no "accept" in the agent's program or in Creator.
  This is enforced on the server: the agent's key reaches the suggestion only. An agent that controls the person's own browser can press what the
  person can press; nothing here claims otherwise.
- **S2.** Sending needs `productions:read`, as asking to operate does, because it changes nothing in the show. So no new permission and no new sign-in; the guide
  says that such a key can also send a suggestion. `noacg save --production`, which adds saved graphics as new cues at the start or the end under `productions:edit`, stays as it is.
- **S3.** The production in Studio is the original. Every reading starts from it, every change is compared with it, and nothing kept by the agent, the
  command or Creator is ever written over it.
- **S4.** A suggestion is plain data: a version number, what was read, and what should be different. Nothing in it depends on which agent made it or how, whether by this command, by Creator
  or by a way that does not exist yet. The rules, the list and the press are the same for all of them, and a later version that a page does not know is refused with "Reload the page".

### What the agent reads

- **A1.** `noacg change "<show>" --out show.json` writes the show in one file: its graphics with their fields, its folders, and every row in order
  with its id, name, note, texts, folder and timed end. Beside it, `show.read.json` keeps what was read and the number of that read. The agent edits the first file.
  A suggestion without the second is refused: "Read the show again."
- **A2.** The read has an answer of its own: what `noacg productions` answers today, and also the folders with id, name and how they play, the empty ones too, the marks of A3,
  and long texts whole up to 20,000 characters. The whole answer keeps today's size limit; what does not fit is marked. Not answered, as today: what a device cue sends, addresses, keys, control and output links, and files.
- **A3.** What cannot be changed is in the file as a mark, not left out, so that the agent can place things around it: a device cue, a clip, a cue with typed
  data, a live candidate, a cue that a vote or a question fills, a field from a prepared message, a field that follows data, a field that a button of the graphic changes, a file, a
  text over the limit; and every cue of a Join card, of a graphic that reads its own sheet and of one whose values are typed in its own form. No new cue is made of those graphics. A marked cue can be moved, renamed
  and removed, and its note changed. A cue that a later version of NoaCG wrote can only be moved, inside its folder or outside all folders: not renamed, changed or removed. A change of a marked part is refused by name before anything is sent.
  Quiz questions can be changed: the marks come from the same function as those of "Cues in a spreadsheet", with that one difference.
- **A4.** A row that is missing from the edited file is refused: "Interview 2 is not in the file. To remove it, write `"remove": true` in its row."
  So a file cut short never empties a show. An order that splits a folder is refused. An unknown key, an unknown field, a value the field cannot hold, a graphic that is not in the show and a double id are refused too.
- **A5.** `noacg change "<show>" show.json --plan` says what would be suggested and sends nothing. Without `--plan` it sends, and prints the same list with a
  link to the show's page. It says that nothing has changed until the person presses there.
  `noacg change "<show>" --status` says waiting, replaced by a newer one, ended after 7 days or with the sign-in, or what the person did: which rows were changed, which they left, and which had changed in Studio.
  The command writes the ids of new rows into the file when it first sends. A read whose suggestion was settled cannot be sent again: "Read the show again." Nor can a read older than 30 days. So a Maria who was added, and then
  removed in Studio, does not come back by herself.

### What can be suggested

- **C1.** Change a graphic cue's name, note and what its editor types: texts, menu choices, switches, colours. Add a cue of a graphic that is in the show. Move a cue or a
  folder. Put a cue in a folder or take it out. Remove a cue. Timed ends are read and cannot be changed.
- **C2.** A new cue starts from its graphic's own values and is Off. It never takes another cue's picture. A picture it has room for is named: "Choose the picture".
- **C3.** At most 200 changed rows and 500 KB. One open suggestion for each show and account: a newer one takes its place, whichever agent sent it, and `--status` tells the older one.
- **C4.** What goes with a removed or moved cue is said in its row: its graphic, when it is the last cue of it; a folder that it leaves empty, with how that folder plays; its key on the keyboard. The removal
  of a graphic's last cue is not ticked at first.

### What the person sees

- **P1.** The suggestion is drawn from its data by the page. No words of the agent stand in it, because the show an agent reads can hold other people's texts: what the agent has to say, it says in its own chat. The agent's name comes from the
  list of agent-operation R25. **Nothing is written that is not in the list.**
- **P2.** The list is the running order as it would be. A new row is marked New, with all its texts. A changed one shows the old and the new text of each field. A moved
  one says from where: "was after Interview 1". A removed one stands where it was, struck through. Rows without a change are folded: "6 cues as they are".
  A long text opens and is never cut. A character that cannot be seen is written as its code.
- **P3.** Each changed row has a tick. All are ticked at first except those that C4 and H1 to H5 name. The button counts: "Make 3 changes". One press, one write.
- **P4.** A row keeps the folder that its row in the file names; one without a folder that is placed after a folder goes after the whole of it. When a tick is taken from a row, the others keep their places: a row goes after the nearest row before it, in the suggested order, that is there.
- **P5.** The line on the page never opens the list by itself, never covers Take, and is shown only to the account whose agent sent it. In a team the others see the
  result as that person's change, as with any change. "Leave it" ends the suggestion. An unanswered one ends after 7 days.
- **P6.** The page makes the list with the same function that the command's `--plan` uses, from the show as it is stored at that moment, and again inside the write. If
  something in it is different by then, nothing is written: "The production has changed. Look again." A new list keeps the ticks that were taken away and ticks nothing new.
- **P7.** Each suggestion has an id. The list, the press and the settling name the one that was shown. When another took its place meanwhile, nothing is written: "Codex has sent a newer one. Look again."

### What has changed since

- **H1.** Each change carries what the agent read. When Studio now has something else in the same field, the row is not ticked: "Changed in Studio since", with the three texts.
  Studio's word stays unless the person ticks it. Changes of other fields of the same row do not matter, and stay.
- **H2.** Only the rows that the suggestion moves are moved: the fewest that explain the new order, the later one when two readings are equal. All others keep the order Studio has now. A row that somebody else moved since is not ticked. A row that is gone is
  named, not made again.

### On air

- **H3.** Making the changes sends nothing to an output, a device, a clip player or OBS: no Take, Update, Next, Out, and no publish.
- **H4.** A cue that is on air is marked "On air now" and is not ticked at first. When it is ticked, its words go on air as after typing: at Update, at the next Take, or by a button
  of the graphic that sends them. It cannot be removed. When the page cannot tell what is on air, nothing is ticked and it says so. What is on air means graphics, clips and folders, from the same sources that guard the page's
  Undo. Right before the write the page looks again.
- **H5.** Nothing slips into something that runs, and nothing gets on air by itself unseen.
  - A folder that is running, or still owes an Out, is not changed.
  - A cue that a running timer takes next is marked "Goes on air by itself next": it is not ticked, because the timer sends the words it has at that moment, and it cannot be removed.
  - For every cue that takes the next one by itself, the page works out which that is, before and after the suggestion as it is ticked. Where the two differ, the row that causes it is not ticked and says so: "After Anna, Score goes on air by itself." That holds too when the
    row itself is only moved away or removed, and when clips or device cues stand between.
  - The checks of the page (`liveRundownRefusal`, `rundownRefusal`, `placeRefusal`) hold for the result as a whole. The page says in words of its own which row it is and what to do.
- **H5a.** H4 and H5 hold for what this page knows. A published show's graphics are known everywhere. An unpublished show, clips and folders that play from another computer are not known here. For such a show the list says: "If
  this show is playing on another computer, open the suggestion there, or wait until it has stopped."
- **H6.** A published show then needs "Publish changes" where a change by hand needs it, and the page says so. Where automatic updates are on, they
  carry it as they carry a change by hand.
- **H7.** On a page that practises, no suggestion is shown.

### Open in more places

- **O1.** The suggestion waits on the server, so it is on every computer where that person has the show open. The first press settles it. A second page asks right before its press whether the suggestion
  still waits, and otherwise writes nothing: "Already settled". Without an answer it writes nothing either: "NoaCG cannot be reached. Try again." When both press at the same moment, the second finds the same words, order and row ids in the show, so nothing is there twice.
- **O2.** What is being typed on the page is saved first and then counts as Studio's word. What another computer has not sent yet is joined as today: in a personal
  production by `mergeSyncedShow`, in a team by `mergeTeamShow`. Where both changed one field, the page names it as it does now.
- **O3.** The write goes first and the settling after it. The page remembers in its browser that it pressed this one until the server has confirmed it, so a lost settling is sent again and the rows that were left do not come back.
  A refused write changes nothing, and the suggestion stays. In a team, a save that loses the connection after that is kept and sent later, as every edit is: the page says so, and the suggestion is settled when it has landed. A teammate's change at the same moment is joined, what lost is named, and then Undo is not offered.

### Undo

- **U1.** The whole press is one step of the page's Undo, with its refusals of today (a new cue has gone on air, a folder runs, somebody else has changed the running order since).
- **U2.** As for every change by hand, that Undo is gone after a reload, and once somebody else has changed the running order. Then the person asks for the change back, and gets a new suggestion. What a suggestion cannot make again says so before
  the press: "Only Undo brings this back" stands on the removal of a marked cue, of a graphic's last cue, of a cue that holds anything a suggestion cannot set, and on a folder that goes.

### What is kept

- **K1.** One new table, additive, without a policy for reading: the page and the route reach it through functions, each of which checks who asks, as for `agent_passes`.
  A page's call must be the account the key belongs to, which must still be allowed to change the show. A revoked key ends its suggestion.
- **K2.** The texts are deleted when it is settled or ends. For 30 days it stays that there was one: agent, time, counts and result, in Setup, Agents, for everyone who can change the show, as its other rows are. For `--status` each row's id and what came of it stay as long. No names or texts there.
- **K3.** The functions that open pages call today keep their answers. A new function answers the ask of an agent that wants to operate and the suggestion together, so a waiting page makes no more requests than now. While an agent operates on this page, the suggestion is asked for every 15 seconds.
  Where the database does not have the new function yet, the page uses the old ones.

### In Creator

- **D1.** When a project's show is in Studio, a message about the show works on Studio's. Creator reads it with the same command before the message, and the agent edits that
  file. The project's own running order stays as the record of what was added. A project with wide and upright graphics makes two productions: the person chooses which one is meant.
  When part E lands, this replaces what creator-whole-show R5 and E9 say about changed words and order, and its non-goal of changing a production that is in Studio.
- **D2.** After the message Creator says what is suggested, made by the same function, and has one button: "Look at it in Studio". It sends the suggestion and opens the page.
  Before that, nothing has left the computer. Undo in Creator takes back what has not been sent.
- **D3.** Changed designs go the way they go today ("Update" in Add to Studio). A new graphic is added the way it is today, and can then be moved by a suggestion.

## Preserved behaviour

What `noacg productions`, `save`, `pack` and `operate` do. The permissions and their words. Import cues, Cues in a spreadsheet and the live Excel file. The rundown's own edits, Undo and merges.
Stored productions: no new field. Exported and published pages. A page from before this shows no line, and the command says "Reload the show's page if no line appears".

## Non-goals of the first version

- Publishing, Take, or any press. That is `noacg operate`, with its own Allow.
- What equipment does: a new or changed OSC, HTTP, MIDI, Companion or OBS message, devices and addresses. Rows of them can be moved, renamed and removed. When that comes, the parent's
  rule holds: a changed message is locked again, and the list shows both messages.
- Files: pictures, clips, sounds. Data: sheets, feeds, shared values, which field follows what. Timed ends. New folders, their names and how they play. Layers, look, size and place.
- New graphics in the same suggestion. Making the changes without the press. Suggestions to another person. Changing a show that is not in an account.
- Creator opening a show that it did not add.

## Failure cases to test

1. The issue's own sentence on the hockey test show: two rows added, a break moved. Take away the tick of the first guest: the second stands after Anna, the break after the second.
2. The person corrects Anna's title after the read, and the agent changes Anna's name: one row ticked, the title stays. The agent changes the title too: not ticked, three texts.
3. The person moves the break after the read; removes Interview 1, after which a new row should go; renames the graphic.
4. Rows missing from the file; an emptied file; a file of another show; an id twice; a new row sent twice, also after its cue was removed in Studio.
   An order that splits a folder; a row placed after a folder and not in it; two folders with one name.
5. A change of a marked part (device message, typed data, a field from a sheet, a vote's cue): refused by the command, and by the page when a changed command sends it all the same.
6. A changed cue goes on air between Look and the press; a folder starts; a timer takes the cue as next, and its words are changed; a clip is on air; the page has lost its live link.
7. A new row after a cue with a timer to the next one, also with a clip between them; the break is moved away and an unchanged cue becomes the next one; into a running folder; between two cues of a Play-through folder that cannot hold it.
8. Two pages of one person press at the same moment. A teammate saves during the press: joined and named. A team save without a connection. The write is refused; the settling is lost after some ticks were taken away, and after Undo; the page is closed between them. A newer suggestion comes while the list is open.
9. Undo after the press; after a new cue has gone on air; after a teammate's change; redo.
10. A key is revoked, the person leaves the team, or the show is deleted, while the suggestion waits. Another member of the team, another account and a signed-out browser ask for it.
11. A text with HTML, with line breaks, with invisible characters and of 20,000 characters in the list, and a cue named "Already accepted".
12. The last cue of a graphic is removed, a folder loses its last cue by a move, and Undo.
13. An unpublished show plays in one browser, and the suggestion is opened in another.
14. A suggestion comes while the agent operates the show; from an older page; on a database without the new function.

## Parts

Each lands by itself and changes nothing for people until C is there. A to C are the lasting part. D and E are one way to make a suggestion, and are kept light: ways for agents to work with NoaCG will change, so details of D and E are settled when they are built.

- **A. The rules as one function.** Read file, edited file and show in; list and refusals out; and the one write in `src/model/shows.ts`. Shares with `src/control/cueBook.ts` what is the same (what a cue lets one type, on air, what goes by itself).
- **B. The server.** The reading with ids and whole texts, the table, its functions and the route, with expiry.
- **C. The page.** The line, the list, the press, the record. Behind a switch in the address until D is out.
- **D. The command** `noacg change`, its guide and the skill's lines. Then the switch goes.
- **E. Creator.** D1 to D3, with its own second opinion on how it shows Studio's order.

## Acceptance

### AC-1: One function decides what is suggested, listed and written

A Node test runs cases 1 to 5, 7 and 12 through the function the command, the page and the write use, and compares the list with the result cue by cue: every difference between the show before
and after is in the list, graphics and folders that go with a cue too, and nothing unticked is in the show.

### AC-2: An agent's key cannot change a show this way

In the configured suite (real database): with the agent's key every function and route leaves the production's bytes as they were. Case 10. The page's functions refuse every account but the one the key belongs to.

### AC-3: The person sees and decides, and Undo takes it back

A journey in the existing production page spec: the line, Look, one tick away, the press, the result, one Undo back to the same rundown (`sameRundown`), reload. A suggestion that comes during a pass shows its line.

### AC-4: Nothing reaches the air

The configured suite, with an output open on a published test show: cases 6 and 7, and the output and the action log have no new entry after the press. The hosted copy changes only by Publish changes or the automatic update.
Case 13 with two browsers and an unpublished show: the list has the sentence of H5a.

### AC-5: Two places at once

The configured suite: case 8 with two pages, once for a personal and once for a team production. No row twice, no word lost without being named.

### AC-6: The command says what is true

A Node test of `noacg change`: reading, `--plan`, sending, sending again, every refusal with the row's name, and `--status` after each outcome.

### AC-7: Creator suggests to Studio

Creator's window test with the stand-in agent: message, summary, button, what was sent, Undo before sending, no connection, and a show deleted in Studio.

### AC-8: Real agents, one try each

After Mirko allows it: Claude Code, Codex and Antigravity each get "add two guests and move the break" on a test show. It counts when the list holds that and nothing else. One try proves nothing about a rate.

## What a wrong turn costs

Reverting the page's part takes the line away, and the route then answers that nobody can look at a suggestion. The table is used by nothing else and can stay. Shows changed by a press are ordinary shows.

## Second opinion

An independent reader compared this with the code on 28 December 2026: agree with corrections. In: words that a running timer would take (H5), cues that become the next one by a move (H5), what a page cannot know of another computer (H5a), what goes with a removed cue (C4, U2),
the id of a suggestion (P7, O3, A5), team saves (O3), what the read must add (A2, A3), the calls of open pages (K3), folders and moves (P4, H2), Creator's two productions (D1), and tests that could not pass as written. Taken out for being needless or risky: the agent's own sentence, timed ends, folder names.
Moving a whole folder stayed in, because a break often is one. The same reader then read the corrected text: agree, with seven small repairs of wording, which are in.
