# Change values on the picture of the graphic

Approved by the owner on 2026-12-26, all steps. Limits: the owner tries typing on the picture on a
test production before anyone else sees it; a simple graphic such as a lower third may keep its
boxes; the quick buttons stay; one workbook for a production, a tab for each graphic. Tried in
a page outside the product, on the drafts of an ice hockey set.

## Problem

A person with no playout experience should change scores, rankings, tickers and names during a show
without knowing where separators and line breaks go. Today a list is a table of boxes in the cue
editor: columns past about 720 px are cut off, rows cannot be moved or sorted, points are typed by
hand, and an emptied number box takes its old number back.

## Proposed behaviour

1. Today's table gets sorting and counting by declared league rules, moving rows, empty numbers and
   labels without separators.
2. The cue editor shows the graphic large, with one place to type over each value. It uses the same
   draft, Update and protection of another page's corrections as today's boxes.
3. A kit carries a workbook that looks like its graphics, saved by "Make my sheet" with the file
   handle kept, so it is connected from the start.
4. The same workbook made as a Google Sheet, with the per-file `drive.file` permission only.

Rules: typing waits for Update; declared buttons act at once; sending each finished value is a
choice, and then an unfinished row or a non-number is held back. A connected graphic is run from its
sheet, whose changes go on air without Update; the person chooses the sheet or the picture for each
graphic. With an ordered list, a row is sent when it is left. Undo takes back typed values only, never a goal or a clock press.

## A ranking that orders itself

The graphic says which value decides, on the element of its list field, and whoever makes the
graphic writes it. The product never guesses it from a column's name. `src/control/listOrder.ts`
reads it:

```html
<div id="f2" data-order='{"by":[{"column":"Points","top":"high"},{"sum":{"Goals for":1,"Goals against":-1},"top":"high"}],"count":{"Points":{"Won":3,"Drawn":1}}}'></div>
```

- `by`: the keys in turn, a column or a weighted sum, high or low best. `gaps` reads "+0.4" as behind
  the best time; `words` gives a word a value (`{"E":0}` in golf). `count`: columns that follow others.
  `place`: the column the places are written in. A rule that names an unknown column is no rule.
- A checkbox "Order by itself" is shown only where there is a rule. While a row is filled in it stays
  where it is, and a line says where it will go. It moves when the operator leaves the row, and Update
  sends the ordered list. Moving a row by hand switches the checkbox off and says so.
- Counted columns move by what changed: a win adds three points to what stands there, so points taken
  from a team stay taken and points typed by hand stay typed. Emptied wins take their points along;
  wins filled in beside points that were given without them count nothing. The text of a row cannot
  tell a bonus point from points given alone, so wins emptied and typed again on a later visit leave a
  row with a bonus point to the operator, and so does a second column filled in beside given points.
- Rows equal in every key keep the order they stand in. An empty value or a word such as DNF goes last.
  Headings ("# Group A") part the list, and each part has its own order.
- A list that arrives in another order (a fill, a sample, another device) is taken as set by hand: the
  checkbox stands empty and one press orders it.
- The choice is kept with the cue (`ShowCue.handOrdered`, the ids of its lists ordered by hand; #4568), so
  everyone on the production has the same. It is a cue setting: it merges apart from the text, a copy and
  a production file keep it, Undo takes it back in a step of its own, and it is no unpublished change. It
  sends and orders nothing by itself. Moving a row or sorting saves the choice before the list, ticking
  the box saves the list before the choice.
- A press is also kept in the browser until the cue holds it (`components/fields/handOrder.ts`), with what
  the cue said at that moment. A reload or a failed save so loses nothing: it goes to the cue when the cue
  is opened again. Once the cue says anything else, the cue is right. The mark of the version before,
  which knew the browser alone, goes to the cue the same way, once. Where a production was copied, it
  goes to the copy opened first.
- Another tab of the browser follows a press at once, and keeps to it until its own copy of the cue says so,
  for 20 seconds at most: a team's cue is read every 15. In that time a choice somebody took back at once can
  still show there.
- A device hears of the choice with the other changes of a cue, so an edit made in the seconds before can
  still order the list. Two people who change it for two lists of one cue at once
  get the first one's; the other is told, and that browser saves its own again when the cue is next opened.
- The control page of one graphic has entries and no cues, and keeps the choice in the browser.
- A list filled from a sheet or another system comes in the order the source gives; the checkbox is not
  shown there. A row past what the graphic draws leaves the picture and stays in the boxes below it.
- The list is one value, so of two people changing one table the last Update stands, as today.
- On air the new order replaces the old at once. Rows that glide to their places are the graphic's own.

## A ranking on the two exported pages

The exported control panel (`src/control/controlPanelHtml.ts`) and the exported production controller
(`src/control/productionControllerHtml.ts`) draw a list as the cue editor does, by the same rules (#4524).
High risk: what the table hands on is what Update, Take or the panel's Live puts on air.

1. **One rule, one code.** Both pages carry the source of `src/control/listOrder.ts`; the graphic's rule is read once,
   when the page is written. Everything under "A ranking that orders itself" holds here.
2. **Every list table** can move a row and sort by a pressed heading, with or without a rule. Only a list with a
   rule shows "Order by itself", and only there does anything order or count.
3. **What is handed on is in order at every letter**, counted columns included, so any press that sends the list sends
   what will stand there. The drawn rows stand still until the row is left.
4. **With Live on, a row of a ranking goes out when it is left**, typed or pasted, not letter by letter: a 12 typed as
   1 and 2 would throw a team to the bottom and back on air. Until then the card says "staged", and the panel's own log
   holds the list as unsent, apart from the values it replays to a restarted graphic. A reload brings it back staged,
   and like after Clear all nothing goes out as it is typed before Update or Play; a button of the graphic that adds a
   line to the list sends the row with it, as it always sent what was staged. Any send, and loading an entry, drops that copy. A window or tab that comes in
   front sends it too, and the rows stand still. Leaving a row sends what the panel holds at that moment, once, and only
   where Live would send a letter; the table never writes a list of its own back. Update, Play and the graphic's
   buttons do not wait: a press on one leaves the row first, so the same list can go out twice, which changes nothing.
   A list without a rule, or one that is ordered by hand, goes out at each letter as before.
5. **With Live on, a move, a sort, a removed row and the checkbox go out at once**, as a removed row does today: one
   Update for each press, with a row that was being filled in inside it. They too send only where Live would send a
   letter, so nothing after Clear all. Unticking changes no list, so it only
   sends such a row.
6. **A press, a key or a letter belongs to the row it was meant for**, also when another page, a button of the graphic or
   the relay changes the list meanwhile: the focus goes with its row, or the box keeps the focus and takes no letters.
   On the controller letters without a box in focus are verbs.
7. **Clear all itself sends nothing.** A row left by the press on it goes out first, as its letters did before. Nothing
   typed after Clear all goes out before Update or Play, leaving a row included. Undo brings back what it did
   before. A button of the graphic that adds a line still tells what was typed since from what air has, also where the
   rule has written new places in the rows: no row is added twice.
8. **The choice to order by hand** is kept in the browser and followed by its other tabs: on the controller by cue and
   field, starting from the cue's own choice in the export until somebody makes one there, which a newer export at
   the same address does not overrule (a page exported before #4568 reads a tick kept there as by hand, until it is
   ticked there), on the panel by its channel and field, whichever entry is loaded. Two packages with a graphic of one name
   share it at one address, as they share the panel's log. Where the browser stores nothing it lasts as long as the
   page. A list edited while it stands in another order does not begin to order itself when a value brings it in
   line, nor when Clear all or Undo of another table draws it anew.

Unchanged: the text of a list and every message's form; a list nobody edits; lists without a rule, but for the new
buttons; outputs and the graphics' code. A package exported before keeps its pages until it is exported again, and a
show on air changes nothing.

Failure cases, tested in `e2e/field-table.spec.ts`, or in `scripts/list-order.test.mjs` for the ones on text alone:

- Live on: a win typed in two digits sends one Update, in order and counted, when the row is left. Update pressed with
  the box still in focus sends no other list. Typing after Clear all and leaving the row sends nothing.
- Live on: the panel is reloaded in the middle of a row: the row is back, staged, and nothing goes out, also when
  another field is typed in, until Update.
- Live on: Clear all, a row typed and then moved: nothing goes out.
- Live on: a row half filled in and then a move, a heading or Remove: one Update with both.
- Clear all, a row typed, a button that adds a line, the checkbox, the button again, with a column of places.
- A list edited out of order, then Clear all of another table: an edit still orders nothing.
- The next box pressed is another team's: once the rows have moved, the focus is still on that team, also when
  another tab has just switched the ordering off.
- A row between others is emptied and Update pressed: the button does not move away under the press.
- Another window comes in front in the middle of a row: the list goes out, and the rows stand still.
- A row moved by hand, or a heading pressed, empties the checkbox, and an edit then orders nothing, after a reload too.
- A list that arrives in another order is not ordered by an edit until the checkbox is pressed.
- The list changes from outside while a box is typed in: the letters stay with the team, or stop.
- A name with a space at its end, points typed by hand, wins emptied and typed again, wins pasted down a column.
- A ± press after a letter, before the row was left.
- The rule's code as the production build emits it gives the same answers as the module.

## How a value finds its place

Every value gets a unique word, the graphic draws them, the page notes where each word stands, and
the real values return before the next paint. No marks in the graphic are needed. In the catalogue
552 of 557 designs with text or numbers had every value found (two runs with
different words). It measures finding a value after Take, not typing in it. Not measured: later
steps, designs users bring, and a catalogue ticker standing still (the trial's ticker is its own).

The page (`src/components/home/PictureEditor.tsx`) asks a copy of the graphic made for editing
(`src/preview/valuePlaces.ts`), first with every value as a word, then field by field for those it
missed. A value it does not find is changed in the boxes below the picture, which stay. A clock's
value, a connected field and a design from elsewhere are not typed on the picture yet.

The picture is no wider than a monitor above it and at most 720 px. Where the window leaves the monitors
under 480 px it is 480 px wide, as smaller rows are hard to press, but never wider than the page's own column.

It was on trial behind `/app?picture` until 2026-12-30, when the owner tried it and gave it to everybody. The
address does nothing special any more.

## When the picture shows

Decided by the owner on 2026-12-30: nobody gets the picture without asking for it, and NoaCG does not guess
which graphic needs it. This replaces the setting Auto, On, Off of 27 December.

Every graphic starts with its boxes. The button **Edit on the graphic** stands in the head above them, and is
offered while the cue has a field that can be typed on the picture and its fields are not folded. One press
opens the picture above the boxes, the next closes it.

1. **The choice is the person's, for each graphic.** A graphic opened once opens so the next time, with
   every cue of it, also after a reload or on another day, until it is closed. No draft, saved show, sent
   value, output or export knows it.
   - A graphic is the one in the library, in every production that has it, also when a newer version of it
     replaces the old; one that is in no library is the production's own.
   - This browser keeps it, in a record of its own with a version: the 500 graphics opened last by a press.
     Another computer has its own, and people who share a browser share it. A practice run uses the same.
   - A press reads the record again and changes its own graphic alone, so two tabs never undo each other's.
     The page in the other tab does not move; it learns it when it is loaded again. A record of a newer
     version is left as it is, one that cannot be read is empty, and where the browser stores nothing the
     page keeps the choice until it is closed.

   **View settings…** has the switch "Edit on the graphic", on from the start. Off, there is no button and no
   picture, and the choices are kept meanwhile. Another tab learns it when it is loaded again. Any other
   stored value, Auto of the trial included, reads as on.
2. **Closed costs nothing.** Closed or switched off, no copy of the graphic is loaded or run, and the
   picture's code is not fetched.
3. **It is settled when a cue is opened, and then only a press opens or closes it.** A field that gets or
   loses its source meanwhile neither takes the picture away nor brings it. When the last field gets one, the
   place and the button stay, and the line of rule 5 stands there. A cue opened with no field to type on has
   no picture until it is opened again or the button is pressed.
4. **The copy is loaded half a second after the cue was opened or the button pressed.** Rows chosen quickly
   load nothing. The press moves the focus to no text box, so letters are the operator's keys until a box is
   pressed, as after every button of the page.
5. **The picture's place keeps its height.** It is there from the start. The first time a graphic is
   opened in a page its height is not known, so it changes once, just before the picture appears, and not at
   all if a box below has the focus then. After that a graphic opens at the height it had. Where a picture
   finds nothing to type on, or keeps a search word, its place says "Nothing on the graphic to type on here.
   Use the boxes below." and keeps its height; when that cue is opened again with the same values,
   the place is one line high from the start and stays so until the next opening. One that stops or cannot
   be loaded keeps its place and says so there, so nothing moves under a press.
   The place is as large as the graphic with a small margin: at most 0.6 of its size on a screen of 1080
   lines, no wider than a monitor and no higher than the whole canvas would be. When a text grows past it,
   the graphic is drawn smaller in the same place, once no box on the picture has the focus.
6. **A picture that does not answer is taken away.** When the copy leaves a question without an answer
   for 5 seconds, or for 15 before its document's first answer, loading included, it is taken out of the
   page and asked nothing more. Any answer of that document counts, also to an older question. Only seconds in which the page
   itself runs and is seen count, one by one, so a sleep or a hidden tab adds none and starts it anew.
   In its place stands "The picture is not answering. Change the values below." The button is
   then no longer pressed in, and pressing it tries again; a changed design, or fields that go and come
   back, do not. This tab opens the graphic without a picture until
   then, also over a reload; switching it off and on in View settings does not count as trying. The
   person's choice stays as it was: a fault never changes it. To close such a picture for good, press the
   button twice. After a failure to load the picture's
   own code only a reload does.
   A box on the picture that has the focus at that moment stays until it is left, on a ground of its own;
   what is typed is in the draft as always.
   All graphics of a page share one process. A graphic that blocks it on PREVIEW or PROGRAM can so take
   away a healthy picture, which is accepted, and taking a picture away does not free PREVIEW or PROGRAM:
   they wait until the graphic's own code ends. It only keeps the picture from asking for more.
7. **Its videos and sounds are paused**, also those that start later, by the picture's own script. The
   graphic's animations stood still already. PREVIEW, PROGRAM and the outputs play them as before. A
   graphic that draws by its own timer goes on, as before.
8. **View settings is a modal dialog**: while it is open no key is a verb, Space on a choice included.

Failure cases, each with a browser test in `e2e/type-on-picture.spec.ts` unless another proof is named:

- A graphic with a table and one with a single field, opened for the first time: boxes and the button, no copy.
- Opened, reload, a new tab, another cue of it: open. Another graphic: closed. Closed again: stays
  closed. The same library graphic in another production (`scripts/picture-choice.test.mjs`).
- Off: no copy, no button, also for a graphic that was open; on again: open as before. Stored "auto": on.
- One tab closes a graphic, a tab loaded earlier opens another: the first stays closed. A record of a newer
  version is not written over, a broken one is empty (`scripts/picture-choice.test.mjs`).
- The button pressed, then Space with a cue on PREVIEW: Take, and the picture stays as it was.
- Rows chosen quickly: no copy is made. No box is there before the place has its height.
- A value that is itself a number looked for, as 11, has its box.
- A field is connected while the picture is open: it stays. All its fields are: the place keeps its height, and
  a press on a box below reaches it.
- The copy stops answering while a box on it has the focus: the letters typed are in the draft, Space
  types a space, and a press on a box below reaches it. The cue opened again has no picture, the
  button brings it back, and a new tab opens it as chosen.
- Steady typing with answers slower than the letters: the picture stays.
- Space on a choice in View settings while a cue is on air: it stays on air.
- A graphic that draws none of its values: the line, and nothing below it moves. One line when opened again.
- A graphic with a video: it stands still on the picture and runs on PROGRAM.
- A tab hidden for minutes, and a slow processor with a long rundown: measured by hand.

## Typing on the picture: the rules

High risk: what is typed is what the operator's Update puts on air.

1. **Typing itself sends nothing.** The draft is saved and aired exactly as from the boxes below. The
   picture is a copy of its own, never an output or a monitor; its answers are places, not values.
2. **The words used to find places stay in the copy.** NoaCG never puts them in the draft, in saved data
   or in any message but the one to the copy. The copy is not shown while a word stands in it. A
   graphic that draws its values a while after they arrive can show one for a moment, in the editor only.
3. **A box is over its own value, or it is not there.** It is shown only at a place measured for the
   present draft, where the text holds the value; places are measured again while the picture is shown,
   as a graphic may page or order itself. An emptied value keeps the place it had. Rows that cannot be
   told apart, and empty ones, get no box. The box in focus is the exception: rule 4 wins, and it shows its own value on a
   ground of its own.
4. **The box being typed in keeps the focus until its operator leaves it.** Without a box in focus letters
   are the operator's keys, and Space takes a graphic on or off air. A box whose row can no longer be
   told takes no more letters, says so by its look, and keeps the focus. If the cue, the field or the
   picture goes away, the focus moves to a place that takes no letters and fires no verb, until the
   operator presses elsewhere. Enter goes to the next row or nowhere; Escape leaves.
   The same holds for every box of the production page that closes to edits or goes away while it is typed
   in, as when the account's session runs out or another page connects its field
   (`src/components/playoutKeys.ts`). A box of the cue editor belongs to one cue: when the editor turns to
   another, it goes away, and what is typed next reaches neither cue (#4574).
5. **One draft, one set of rules.** A field passes the same handler as its box: limits of a number, Undo
   after Clear all, counting, ordering, the order fixed by hand. A number without a digit is sent as
   empty, otherwise as the number typed so far.
6. **What sets a clock, comes from a source or belongs to a design from elsewhere is not on the picture.**
7. **A fault costs only the picture.** A graphic that fails or answers late, or picture code that does not
   load or draw, leaves the boxes below as they are. A graphic that blocks the browser is no worse than
   on the preview monitor. A long list is drawn again when its typist pauses.
8. **Ctrl+Enter in a picture box is the Update press**, with the same refusals and corrections kept. It does
   nothing while the cue is not on air.

**Unchanged while no picture is open**: the button in the head and **View settings…** in the Setup menu are all
that is new; beside the button the box with the cue's name narrows first on a crowded line, down to 200 px.
Every other pixel, key and sent value of the cue editor and its tables is as it was, except
that a table box whose row can no longer be told keeps the focus and takes no letters, where it was left
before. The graphic's own code, outputs, exports, hosted pages and stored data are unchanged, with a picture open
too (but for the choices this browser keeps),
and so are the verbs and their keys, the quick buttons and the protection of another page's corrections.

**A show on air when it deploys**: nothing on air changes. An open page keeps its version until it reloads;
it may reload itself after a deploy once nothing is on air. Outputs do not load the picture code. After
the reload the button is there and every graphic is in its boxes, but for those opened during the trial.

Failure cases, each with a browser test in `e2e/type-on-picture.spec.ts` unless another proof is named:

- A value is emptied and the graphic hides it or drops its row; a number counts up: the box keeps the focus
  and takes the next letter, and a space typed there is a space.
- Two equal values in one element ("2 - 2"): each box changes its own.
- The graphic orders its rows itself: no box over another row's value.
- Rows are reordered, or changed by another page, while a row is typed; a box stopped by that takes no
  letters and no pasted block, whatever changes next, until it is pressed.
- Another window or tab comes in front of a stopped box, or of the place that holds a gone one.
- A row of the list is empty: no box over the row drawn in its place.
- "-" and Ctrl+Enter: an empty value, never the sign alone.
- Clear all, a letter on the picture, Undo: the cleared rows come back.
- The cue leaves the air, or the editor turns to another cue, while a box is typed in.
- `update()` throws; the picture's file is gone after a deploy: the boxes below work.
- The graphic keeps a search word: it is never shown.
- Lists of hundreds of rows: measured by hand.

## The workbook that looks like its graphics

Step 3, Home Ice first. The kit's workbook of today asks for the facts of a game in plain lists. The new one
has a tab for each graphic, drawn like it, and the facts are typed there. It comes in two parts: the workbook
alone, connected with "Connect data…" and "Fill more graphics…" as today, then "Make my sheet".

### Part 1: the workbook

High risk: what its NoaCG tab says goes on air without Update.

1. **The NoaCG tab keeps its name and its rows' names**, and gets no row for the score, period, clock or running
   penalties, which are buttons. A production on today's workbook can move: a Google Sheet with "Another
   sheet…", an Excel file by saving the new workbook under the old one's name and place.
2. **The same complete facts give the same values** as today's workbook, row for row. Only rule 5 differs.
3. **A fact is typed in one place**, and other tabs show it by formula. Where a graphic orders, picks or shortens
   a list, its rows are typed in a fixed list on one tab and the picture shows the result. The league has an
   optional column that fixes a team's place by hand; empty follows the points.
4. **What can be typed in is told by its look**: a dashed edge, on every tab the same. In Excel all other cells
   are locked, without a password. Google Sheets drops the locks, so nothing may depend on them.
5. **An unfinished or wrong entry does not reach the graphics.** A goal or penalty counts once its period, time,
   team and player are there and the player is found (a penalty on the bench needs no player, a shoot-out goal
   only its team); until then what would use it holds. A chosen goal that is not there shows the newest. A list or player with a wrong entry gives an error, not an empty text, so NoaCG keeps what it had.
   Only "nothing typed yet" gives an empty text.
6. **Renaming a team changes its name and nothing else**: rows hold team 1 or 2.
7. **A wrong entry is said beside it, in words**, never by colour alone.
8. **It opens anywhere**: no macros, pictures, links to other files or functions that Excel, Google Sheets and
   LibreOffice do not share; no formula over 8,192 characters; under 1 MB; fonts that come with Excel.
9. **The filled example shows what the kit's own sample shows**, cell by cell. The sample texts of the line-ups and
   the stars are changed to it.
10. **The next game is cleared in a few steps**, with ranges that hold no locked cell.

Unchanged: the graphics' code and fields, the buttons, and workbooks and productions people already have.

**A show on air when it deploys**: nothing changes; a connected file is the operator's own copy.

Failure cases, proved by `packs/home-ice/parts/sheet.py` as it builds:

- A goal row with only its team, or with a number ("?" too, an assist too) that is not in Players: score, periods and Goal are held.
- Team 1 is renamed: only its name changes. The newest row is emptied: the one before it shows.
- "Goal to show" is 9 of 5. A formula is broken: its fields hold an error, never an empty text.
- A name with `|`, `*`, `?`, `<` or a comma; a team named with a number; a time taken for a time of day.
- The next game after the clearing: nothing of the last one comes back with the first new number.
- Two teams of one name or colour; a shirt number twice; ties in the league; one place given to two teams.

### The other kits

The ten rules hold for every kit's workbook, with the NoaCG tab's rows of that kit. Each kit adds its own
exceptions and failure cases below, reviewed before it is built. What the kits share (the drawn tab, names compared
as text, the trial of failure cases) is one file, `packs/workbook.py`, and moving Home Ice onto it changes no cell, apart from the rule on started rows below.

**Home Ground (soccer).** High risk, for the same reason.

- **The line-up is typed on the pitch**: a goalkeeper and up to five lines of five places. A shirt number stands
  where its player stands; lines and places left empty are left out. The formation is counted from the pitch, so
  it cannot disagree with the eleven. Each line is listed from the team's right to its left, as today. Everybody
  else in Players is a substitute, in that order. An empty pitch sends an empty text in all three.
- **A team's formation, eleven and substitutes hold together.** An unknown number, one number twice, no
  goalkeeper, or a line of Players with its name or number missing or a number twice puts an error in all three. So
  does any count from one but eleven, unless the team's "Fewer than eleven" says yes, which is emptied with the pitch
  for the next match; more than eleven is always an error.
- **A row that is started and not right holds what would use it** (Home Ice too, instead of showing the row before):
  the same for a new row, and a correction in the newest row no longer puts the one before it on air. A goal holds the
  score and the scorers from its row on; a card or a substitution only itself. An emptied row is no row. A finished one
  chosen by hand still shows.
- A goal needs its minute, team and scorer. Penalty or Own goal stands before the scorer, and no other word is taken.
  For an own goal the team is the one that gets the goal, and the scorer is looked for in the other team. A scorer nobody
  knows yet is the word Unknown: the goal counts without a name, and two of them are never one player's.
- A card needs its minute, team, card and player. A coach's card has the word Coach for a number, which the
  graphic does not get: today an empty number means the coach, and a row on its way to a player's number would show the wrong person.
  Without the coach's name it is held.
- A substitution needs its minute, team and two different players.
- A number that stands twice in Players is found by nobody, on every tab.
- A minute is digits, or 45+2. A minute mark after it is dropped, since the graphics write their own.
- The player to show has a cell for each team, and exactly one is filled, so a change of team never passes through
  somebody else. While both are filled the heading and the numbers beside the player hold too, so all change together.
- Also held: a colour or kit that is not in the list; added minutes that are not a whole number; a kick that is neither
  goal nor miss or comes after an empty one; a match number with one side or without a name.
- A second plain yellow for one player is asked about in words, and goes out as typed.

Its values differ from today's workbook only where these rules say so.

Failure cases, besides Home Ice's that apply here: a goal with only its minute and team, and with a scorer of "?";
"Own goal" picked late; two unknown scorers; two goals of one scorer around somebody else's; the newest goal, card and
substitution corrected to a wrong number and then emptied; a card without a number, and the coach's with no coach
named; a line-up with twelve, ten, no goalkeeper, one number twice, an unknown number; a player moved from the bench;
an empty pitch with Players filled; the player to show changed to the other team;
a gap in the kicks; two teams of one colour, and of white; minutes 45+2, 67' and x; a broken formula in each list;
the next game after the clearing.

**Squad Cup (Counter-Strike) and Duel Cup with Toon Cup (StarCraft II).** High risk, for the same reason. Both are a
knockout of two to eight, fed by the maps played, so they share these rules.

- **A match has its own rows in Match, its maps side by side**, up to nine, each filled from the top down. No entry
  names its match, so a map can't land in another one. Match on now is chosen above them, and lights its rows. The rows
  of all matches stand straight under each other with only cells to type in between them: the match, its sides, the
  score, Finished and the red words are in the margin. So all maps are emptied as one range, and
  all Finished cells as another.
- **Whose map, ban or pick it was is 1 or 2**, the sides of that match, and the menu offers only those.
- **The first round is typed in one place**, in Schedule for Squad Cup and in Bracket for Duel Cup, from a menu of the
  names. Anybody without an opponent in a round, and with four or two everybody, is typed in the next round, where a
  typed name goes before the winner that would come there. So a loser can also stand in for a winner who left. An empty
  place is right.
- A typed name that is not in Teams or Players, that stands twice there, or that has two places in one round, typed or arrived
  as a winner, holds its match, and with it the lists that show it. So a team that is renamed after it was chosen is held until it is chosen
  again, in the first round and as the team of a player: rule 6 cannot hold there.
- **All that follows Match on now holds together**: round, time, both sides with colours, races, teams and players, and
  the maps. The graphic counts the score from the maps, so one match's sides must never stand over another's maps. The
  champion's fields hold together too, and so do the player of the match, the team, the colour and the numbers.
- **A map that is started and not right holds what its match feeds**: the maps, the score, the schedule, the bracket, the
  group tables and whoever moves on. An empty column is skipped, and the maps after it count. One whose map is not known yet is named Map 4 or
  Game 4 by hand; in Squad Cup it can also say only pick or decider.
  - Squad Cup: a ban with rounds or a winner; one side's rounds without the other's; rounds that are not whole numbers;
    a score no map can have, until its winner is chosen; anything beside a map without a name, unless it says pick or
    decider; an unknown word for pick, ban or decider; a chooser or a winner
    that is not 1 or 2. A score that is still running is right, and has no winner. A chosen winner goes before the
    rounds, since a team can give up.
  - Duel Cup: a winner that is not 1 or 2. A winner without a map name is right.
- **A winner or rounds in a knockout match with a side missing hold that match and what it feeds.** Map names alone are
  right, so maps can be listed before the sides are known. When an earlier winner is corrected, the results stay with
  place 1 or 2.
- **Finished takes yes and no other word.** It is right when one side has won more maps and every map with rounds has a
  winner; maps that were listed and not played do not matter. Otherwise it holds the winner's place and the lists.
- Match on now that is not one of the matches holds what follows it. Empty, it sends empty texts.
- A colour or a race that is not in the list holds every field that shows it. Empty is right, as today.
- What to correct is said in the margin beside the match. A match that only waits for an earlier one says so, not that
  something is missing: a name typed there would stay when that match is corrected. The top of every tab whose graphic
  waits names what feeds that graphic and is not right.
- Round names stay cells to type in, filled in from the start.
- **Squad Cup.** Teams are eight cards like Line-ups: a name, a colour, five players. Line-ups itself shows the match
  on now and takes nothing. The player of the match is found in Teams. With a team chosen beside the name, that team
  goes out: for a name that two teams have, and for a stand-in who is in none. A name that is in Teams but not in the
  chosen one is held, so that the last player's team is not left there, and so is an unknown name without a team. A stand-in
  is said beside the cell.
  Kills, deaths and damage are numbers or empty.
- **Duel Cup.** Players sit in four groups of four seats, and the seat makes the pairs, so somebody who leaves moves
  nobody else's results. An emptied seat takes its three matches out of the table; the guide says to empty them before
  somebody new sits there. Without groups the seats are only a list, and Groups is not taken. A name that has two seats
  holds the tables and its matches. A tie order or a number of places that is not a whole number holds the tables;
  empty is right. One workbook serves both looks, drawn as Duel Cup.

Their values differ from today's workbooks only where these rules say so.

Failure cases, besides those of the other kits that apply: a team renamed after the first round was typed, typed twice
in a round, named with a number; eight, six, four and two to start; a loser who stands in for a winner; Match on now
changed to a match that is held, emptied and mistyped; a map changed from a ban to a pick; rounds 13 and nothing, 14-3,
12-12, 16-14, 13-12, "?"; a winner by hand against the rounds; a winner of "x"; an empty column between two maps; a loser typed where the winner arrives too; Finished with no map, level, with a map
listed and not played, with a map still running, and "no"; a quarter-final's yes emptied while the semi-final has
maps; its winner corrected; maps listed before the sides are known; a player's name in two teams, a stand-in, a team left from
the last player; a group of three; an emptied seat with results; a tie split by hand; a broken formula in each list; the
next event after the clearing.

### Part 2: "Make my sheet"

High risk: it connects graphics, and what a connected file says goes on air without Update. First for a production
made from a kit that has a workbook; part 3 makes one for any other production.

On the Data tab a card says "Make my sheet: one Excel file that looks like your graphics". Its press downloads the
workbook and shows what would be connected and what would change; "Save the file…" opens the browser's save window; then
the file is connected.

1. **The workbook** is the kit's filled example, the one whose rows would connect the most fields by rule 2, in two graphics
   or more and four different rows or more ("Name" and "Title" alone are in every other production too). A tie between two workbooks, or none, is no card, and so is a production in which a graphic follows a sheet or a
   file already: Fill more is for that. A new production goes on showing what it shows, but for what the example itself has otherwise: the
   cups' example is in the middle of the event, so its match on now is another, its groups are three instead of two and its champion is empty.
2. **Whole graphics are connected, by Fill more's rule for what it ticks**: the graphic follows nothing yet, two or more
   of its fields and over half of them have a row of their own with their title and a value they can hold, and its cues agree in every
   one of these. Any other graphic is left alone, and named with the reason. The refusals of today stay: pictures, prepared messages,
   recipes, a graphic that reads a sheet itself. A field that a button of the graphic changes is never connected, and is not
   counted: the score, the clock and the penalties are half of a scoreboard.
3. **The page says first**: which graphics it fills; how many values would change and how many would become empty, in
   which cues, counted in every cue of every graphic it connects; which graphics it leaves alone and why. Spaces beside
   a "|" and empty lines at the end of a list are no change. When something changes, the button says so: "Save the file and
   change 14 values". What was typed in those cues is then no longer shown.
4. **Nothing goes on air by this press.** While a graphic it would fill is on air, or it is not known what is, the page names it
   and connects nothing. The operator takes it out first.
5. **The workbook is downloaded and read before the save window can open**, so a download that fails costs no file.
6. **Nothing is connected before the file is there and right**: written, closed, read back by the reader that will go on
   reading it, and equal, cell by cell, to what was downloaded.
7. **One write connects every listed graphic or none.** Inside it the list is made again from the production as it is
   stored then, and another list or another change refuses it. "Connected" is said once the write is
   kept. In a team's production the check is made on this page's copy, as for every other change there. After a refusal
   the page keeps the saved file: "Connect the file you saved" reads it again and makes the list from what it holds
   now. After a reload that file is connected with Connect data, as today.
8. **A file that feeds something is never written over.** The browser empties a file that is picked again before
   the page can stop it. So the suggested name is one that no file source of any production here has, nor any file this browser has linked, and the page says beside the button that picking an old file
   replaces it. A picked file that this browser has linked is refused, and so is one that does not end in .xlsx.
   A picked file with the name of one that such a source reads, or of a production's remembered cues file, is refused too, unless this browser itself reads that file and finds it elsewhere, still with something in it: two files in two folders may
   have one name. One that NoaCG Bridge reads, that was moved, or that may not be read now is not told apart, so it is refused. After a refusal nothing is
   written, but the linked files that could be read just before the window opened are kept in memory, and a picked one of
   them gets its content back. Otherwise the page says that the file may now be empty. A file that only another computer
   has linked cannot be recognised; the line beside the button is all that covers it.
9. **Only where it can be kept**: Chrome and Edge on a computer. Elsewhere the card offers the download, to connect as
   today. When the browser refuses to remember the file, the page says that it must be chosen again after a reload.
10. A cancelled save window, a refused write or a full disk connects nothing, and says so, a write that failed with the warning that
   a picked old file may now be empty. "Connect the file you saved" is offered after a refusal by the production only, never when rule 6 failed.

Not here: a lost file is chosen again with "Choose the file…", or its graphics are disconnected first, which keeps their values.

Unchanged: Connect data, Fill more and Choose the file; sources and productions that exist; the workbooks' NoaCG tab. The
guide on their first tab gets one line for a file made this way.

**A show on air when it deploys**: nothing changes. The card appears, only a press connects, and not while a graphic it
fills is on air.

Failure cases, in `scripts/make-sheet.test.mjs` for the list and the write, and in `e2e/make-sheet.spec.ts` for the page:

- Each kit's own pack finds its own workbook, also with half its graphics, and Home Ground with only the graphics whose
  names Home Ice has too. Every graphic of each pack is connected. The changes are exactly the example's known ones. No button's
  field has a row.
- Two kits' graphics in one production; a renamed graphic; a graphic of the user's own with one title that has a row.
- A cue typed over; two cues of one graphic with different values; one field connected to another source; a row
  the field cannot hold.
- The download fails; the save window is cancelled; the file comes back cut short, empty or changed; the write fails.
- Between the list and the write, in another tab: a value typed, a field connected, a graphic removed, a cue added. A
  graphic taken on air. Nothing is connected, the new list shows, and the saved file can then be connected.
- The saved file is typed in before "Connect the file you saved": its values are counted, not the example's.
- The picked file already fills this production or another one, through the browser or the Bridge; it is named .csv.
- The browser's store refuses the production, or the file's handle.
- A reload after connecting asks for permission once, and all graphics follow again.

### Part 3: a live file for any production

Issue #4636. High risk, for part 2's reason: what a connected file says goes on air without Update. The page, the save, the
reading back and the one write are part 2's, with its rules 1 to 10 except where a rule below says otherwise. Only two things are new: the workbook is made here, from
the production itself, and the person chooses which graphics go into it. The workbook is `src/control/liveBook.ts`, written by `src/control/bookFile.ts`.

**Two kinds of file, never mistaken for each other.** Part 4's file holds the words of every cue and is read at a press. This one holds what a graphic shows whichever cue is taken, and
what is saved in it goes on air by itself. So each says on its first tab which it is and where the other one is, and the name offered for this one is the production's with "live" after it. "Cues in a spreadsheet", given this file
or a kit's, says that it feeds the graphics by itself. Part 4 has no column for a field that follows this file, and leaves out a graphic with nothing else.

**When.** The card of part 2 also appears when no kit's workbook fits (none names two of the graphics in four rows, or two name as much) and two
or more graphics can go into a file. A production with a kit's workbook keeps that one. Where a file or a sheet feeds something already there is no card, as today.

1. **Connecting changes nothing.** The workbook holds the values that the cues show now (a graphic without a cue: its own values), so the list of
   changes is empty. It is made from the production and read by the reader that goes on reading it, before the save window can open. Until it is saved it is
   made again whenever the production or a tick changes; after that the ticks are fixed, and what changed since is part 2's rule: the page says "changes 1 value".
   A graphic of which one value does not come back exactly (part 2's rule on spaces and empty lines applies) is left out and named. So of each graphic
   everything that rule 2 leaves is in the file, or nothing is.
2. **Which graphics can go in.** Part 2's refusals hold: a field that a button of the graphic changes, a picture, a prepared message, a
   recipe, a graphic that follows something or reads a sheet itself. So do part 4's: a package with typed values, a quiz board, a Join card, and a graphic of which a vote or a question fills a cue. What is left of a graphic goes in, also when it is one field: here no name has
   to be guessed, because each row is made for its field.
3. **A graphic whose cues hold different values** in a field that would go in **stays out**, as in part 2, because connected they would all show the same. The page
   says so, and where to go: "Cues in a spreadsheet" (part 4), or a graphic with its own name for each.
4. **The person chooses.** Each graphic that can go in has a tick, all are ticked at first, and the page says what a tick means: these are then
   typed in the file and no longer here. Somebody who types the scorer on the page during the game takes Goal out. A graphic without a tick gets no tab. Without
   any tick nothing can be saved. The choice is part of the list that the one write checks again.
5. **The rows are known, not matched.** Each field follows the row that was made for it. A row is called by its graphic and the field's title. Where two names are the same
   to the reader (it takes a dot for a space and several spaces for one), a number is added first. Two graphics with the same titles, such as a home and an away line-up,
   never share a row. Every row's name must then come back from the reader once and as its own; if not, rule 1 leaves its graphic out.
6. **A tab for each graphic**, by its name: a table where the titles make one (`fieldTable`), else title and value.
   A list is a grid: a row for each line, a column for each part between "|", as many as the longest line has now, with empty rows to add to. An empty list takes the columns of the graphic's own default; if that is empty too, its graphic is left out. The NoaCG tab
   has the same form as a kit's and reads the tabs by formula. Nothing is drawn like the graphic; that needs a person's hand.
   - Rows after the last filled one are no lines; an empty row between two filled ones is an empty line.
   - Where every line has as many "|" when the file is made, each row gets them all, also after its last filled part. In any other list empty parts at the end of a line are
     dropped with their "|"; one with a line that really ends in "|" does not come back, so rule 1 leaves its graphic out.
   - A row that lacks a part it needs is not finished: the list gives an error, so the graphic keeps what it had, corrections in other rows too. The row says beside it which part is missing first.
     - All parts, where no line had an empty one when the file was made and none of the design's own has.
     - Else only its first part, as some may stay empty: an assist, a player who is not known yet. So a team's name that was cut and pasted elsewhere does not leave its numbers on air without it.
     - None, where some line starts empty or is a single part ("# Crew"), as in credits. A part that is to stay open gets a "-", which the graphic shows as it is.
   - A list is joined on its own tab by a locked helper cell for each row. One formula for a whole list is too long for Excel (8,192 characters). No TEXTJOIN: older Excel does not have it.
7. **What a formula gives is what NoaCG wrote.** The file is read before any spreadsheet program has opened it, so NoaCG writes each formula's result itself.
   When Excel, Google Sheets or LibreOffice calculates it, the result must be the same text. A difference would go on air at the first save, with nothing typed.
8. **Text stays text.** Every cell to type in is formatted as Text, number fields too, whatever `numberCells` says. A number cell takes "10.5" or "5/1" for a date, and
   a formula that reads it loses the format, so a date's serial number (46143) would pass as a number on air. The price is Excel's green corner. "2-1", "007" and "2.1" stay as typed.
   A value never becomes a formula, whatever it starts with. "|" typed in a grid becomes "/", and a line break in it a space. A switch shows yes and no and its formula gives 1 and 0;
   a menu shows a choice's label (its value, where two labels are alike) and its formula gives the value. Anything else in either is an error. A menu reads its choices from cells.
9. **Outside a list an emptied cell empties its field; a broken one keeps it.** An emptied menu or switch is a broken one, as in part 4, unless it was empty when the file was made. An error, a tab that was deleted or a value that the field cannot hold leaves what it had, and is named, as today.
   What belongs together outside a list only a kit can know: here it goes out as it stands when the file is saved, and the first tab says so.
10. **A cell that is cut and pasted, and rows that are sorted, stay readable.** Formulas read by place in a range, never one cell by its address. A range starts at the locked heading and ends at the locked
    end line, so no cell that can be moved is its edge. All cells but those to type in are locked, without a password; the protection allows sorting and column widths, and what must not move
    stands outside the sorted columns. A cut cell leaves the workbook's Normal style behind, so that style is Text and not locked. The end line of a list says that nothing under it is read.
11. **It opens anywhere, and it is small enough to go out**: part 1's rule 8 on programs. Tab names have at most 31 characters, none of `[ ] : * ? / \`, no apostrophe at an end, are unique whatever their
    capitals, and none is NoaCG, History, Choices or the first tab's. A list over 200 rows or a text over 32,767 characters leaves its graphic out, named. In a published production one write with its state may have
    262,144 bytes (which hold the values and their rows' names three times) and 50 graphics in five seconds; a file over that would say connected and never reach the output. So the first write is measured before the save, with room to
    type: 150,000 bytes as they are sent and 40 graphics. Above it the page asks to take a tick away. A saved file that somebody typed in before it is connected is measured again, against 240,000 bytes.

12. **Another file saved over it is one line, and nothing on air moves (#4829).** The cues file (part 4) also has a hidden tab called NoaCG, so it is read, and what it lacks keeps its value. The page then says only
    which file it is and to save the live file there again. A linked file that lacks more than half of the values followed, three at least, gets one line for them, with how many, one by name,
    and both causes: another file, or names that were changed. Only the words change: such a read writes what it did before. For every source the page shows at most four things that a read could not use, and counts the rest.

**When the page cannot connect it.** Which row belongs to which field is known only to the open page. "Connect the file you saved" works until it is closed. After that it is connected with Connect data
from the NoaCG tab, each field picked by hand, because the rows carry the graphic's name. So Firefox and Safari get no download here; they say "in Chrome or Edge".

**Unchanged**: the four kits' workbooks, their card and what they fill; Connect data, Fill more, Choose the file and `noacg sheet` with their sheets; sources, bindings and
stored productions; the readers. No new kind of source and no new field in a production: an older page reads such a file like a kit's.

**A show on air when it deploys**: nothing changes. The card can appear; only a press connects, and not while a graphic it fills is on air.

**Afterwards.** The file does not follow the production. A graphic or a field that is added later is not in it; it is typed in its cue, or connected with Connect data. A graphic that is replaced by another of its name keeps its connections by field, as today. A renamed graphic goes on
following its rows, and the tab keeps the old name. A graphic that gets a second cue shows the file's values there too, as every connected graphic does.

**Not in this version.** A value for each cue cannot be live, because a graphic's field follows one value for all its cues: that is part 4's file. Also:
- A fact is typed once for each graphic that shows it (part 1's rule 3 does not hold): a team's name in four graphics is typed four times and can disagree.
- Fill more may offer a graphic rows of this file that belong to another one with alike names ("Home: Team" for "Home team"), because it goes by names and the file carries no mark.
- A date pasted from another program brings its own format, so a text field would show its serial number.

Failure cases, in `scripts/live-file.test.mjs` for the workbook and the list (its formulas are worked out by `scripts/lib/sheetProgram.mjs`), and in `e2e/make-sheet.spec.ts` for the page:

- Every template of the catalogue, alone and twice in one production, makes a workbook that gives back its values. This needs a browser, like `live-controls-catalog.test.mjs`.
- Once before landing, by hand and named in the pull request: the same workbooks after LibreOffice has calculated them anew and saved them, as they are and with something typed.
- Values: empty, one space, spaces at the ends, `=1+1`, `+358`, `@x`, "2-1", "007", "TRUE", "1e5", `_x0041_`, an emoji, "ß" and "ı", 32,768 characters, a control character.
- "10.5", "5/1" and "3-2" typed in a number field, in Excel in Finnish and in English: the text as typed or a refusal, never a serial number.
- "yes", "no" and "maybe" in a switch; a menu whose labels are not its values.
- A production at the limit of rule 11 and one above it, published, with the first write and one more after typing.
- Lists: none, with and without a default; an unfinished row where all had every part; 200 and 201 lines, an empty line in the middle, lines with different numbers of parts, lines that end or start with "|".
- A live file and a kit's workbook chosen in "Cues in a spreadsheet"; a cues file chosen after "Save the file".
- Graphics named "NoaCG", "Goal" and "GOAL", "A/B", "'x'", 40 characters, only digits, only an emoji; "A.B" beside "A B"; a double quote in a name; two fields of one title in a graphic; a title of digits only.
- Home and away line-up as two graphics with the same titles: each keeps its own, and typing in one changes one.
- Two cues that agree, one of them only by its default; a second cue that differs is added between the list and the write: nothing is connected.
- A tick is taken away; all are; a graphic is renamed, added or removed, or goes on air, between the list and the write.
- After connecting: a tab renamed, deleted; a row typed under a list's end; letters in a number. In Excel on Windows: a cell cut and pasted elsewhere in the grid, the first and the last row too; a grid sorted.
- A cue is edited while the card is open, before the save and after it.
- A set of kit graphics beside others: the kit's workbook, as today. One graphic only, a graphic without a cue, or a graphic that follows a feed: no card, or that one left out.
- By an agent on a Windows computer, once: desktop Excel in Finnish and in English opens it without a repair question, and saving without typing changes no value.

### Part 4: Cues in a spreadsheet, one row for each cue, read at a press

Issue #4636, built before part 3 (the live file). High risk: it changes prepared cues, which are saved work, and what is
prepared goes on air at a later press. The file, the list and the write are `src/control/cueBook.ts`, the window `src/components/home/CueBookDialog.tsx`.

**Problem.** Before a show somebody types names, topics and line-ups, often a colleague who is not in NoaCG. A connected file cannot carry them, because it gives a graphic's
field one value for all its cues. "Import cues" makes new cues from a file of one graphic and never changes one that is there, so a corrected title is typed by hand or imported twice.

**What the person does.** In the rundown's + Add menu: "Cues in a spreadsheet". It saves one Excel file with the words of every cue. They, or a colleague, type in it and save it. "Read again" reads the remembered file and
"Choose a file" one that came back by mail. NoaCG lists what would change, they change a tick where they want to, and press "Change 5 cues".

#### The rules

1. **Only a press reads the file, and only a second press changes cues.** Nothing follows the file. It is no source and makes no connection.
2. **The write sends nothing to the output.** But a prepared cue is used by more than Take: a graphic's button sends fields of the stored cue ("Reveal"), and Back and Reset send all of it. So a cue that is on air is marked "On air now" and never ticked at
   first; when the page cannot tell what is on air, no cue is, and it says why. The words of a cue that is on air change at Update, at the next Take, or by such a button, as after typing. A published production's hosted page takes from its published copy: where
   Publish changes is due after the write, the page says so.
3. **Each cue is known by a number, never by its name or place.** A narrow grey column "NoaCG number" holds the cue's id. It stands beside the words inside one Excel table, so sorting the table moves both, and a cue can be renamed and moved in NoaCG.
   Left out and named by tab and row: a row without a number, a number on two rows, another graphic's number, and one that is neither a cue's nor one of the file's empty rows.
   **Words that moved without their numbers** are looked for column by column, the empty rows too: when a row now has a text that another number had there at the last read, and that number now has nothing there or a third one's text, both rows are not ticked. (A title that is handed over, with a new one in its place, is no move.) When two or more rows have such a text, every number whose text left it for one of them is not ticked either, whatever stands there now: a guest typed at the top, over the others moved down, would otherwise replace the first one. The same for one row, when two or more of its texts went to the same other number. For a menu, a switch and a number, and for the words from when the file was made, it takes two such rows. Then no such row is ticked, and the list
   says "Words have moved between cues. Were the rows sorted without their numbers?"
4. **New cues.** Under the cues, inside the same table, stand 20 empty rows, each with a number of its own, made with the file. A filled one is offered as a new cue, ticked, and gets that number as its id, so reading again finds it and never makes a second one.
   - It copies the graphic's last cue in the rundown as "Import cues" does, its picture too, which the list says ("Takes the picture of Anna"), and stands after it, or after its All together folder. It takes no timed end and no message receipt.
     If the cue before it takes the next cue by itself, the new one is not ticked: "Goes on air by itself after Anna". If its folder is running, likewise: "Its folder is running".
   - An empty text is empty; an empty choice, colour or switch keeps the copied one. A cell that cannot be read is empty too, never the copied cue's words. An empty cue name becomes the first filled text. A name with a line break becomes one line.
   - Two people can fill the same empty row in two copies of the file. In a chosen file (rule 6), a row whose number already has a cue with other words is not ticked: "NoaCG has Anna for this row. If this is somebody else, use another empty row."
   - A cue made from the file and removed since is listed without a tick.
5. **Nothing is removed or moved.** A row that is deleted, or in which every cell but the number is empty, changes nothing: "2 cues are not in the file". The order of rows does not matter. A cue that was in the file when it was made and is gone from the rundown is named, not made again.
6. **A tick means that only the file has changed.** For the file that it remembers, this browser keeps each cue's words, as they were in the file and in NoaCG (IndexedDB, beside the file's handle, under the production and the file's own id; never in the production). Making the
   file writes them. After that they move for a cue only when its change was applied, when the person took its tick away and pressed Change, or when both sides have the same words. When every tick is taken away the button says "Leave 2 cues as they are": it writes no cue and keeps that. Closing the list, a write that failed and a cue that NoaCG left unticked move nothing. Since then:
   - the file's words changed and NoaCG's did not: ticked;
   - both changed: not ticked, "Changed in both", with the two texts;
   - only NoaCG's changed, or the person took this tick away before: not listed, but a line says "3 cues differ from the file" and opens them, without ticks.
   **"Choose a file"** may bring another copy, whose old words are no change. There a cue is ticked only when its words differ from the hidden tab's (the words when the file was made), NoaCG still has those, and no change of this cue was read before. Words as the hidden tab has them are no change.
   A chosen file does not move the words kept for the remembered one. For it the browser keeps only which cues had a change applied, or their tick taken away and Change pressed; that is what "read before" means, and closing the list does not count. Firefox and Safari keep this too, from when they made the file.
   A chosen file is not remembered in place of the other; it is remembered only in a browser that has none for this production.
   In a chosen file, a cue of which a change was read before, by either way, is listed without a tick: "A change of this cue was read before." A word that a chosen file brought is no change when the remembered file has it later, until "Read again" has changed that cue.
   **In a browser that did not make the file and has not read it, nothing is ticked**, and the list says "First time here. Look at each change." with "Tick all", which leaves out cues on air, words that moved, "Changed in both" and every cue listed with a reason. After "Read again" there, the browser knows the cues with the same words on both sides and the rows that were empty; a file chosen beside the remembered one is never ticked there. So no tick that nobody made takes back a correction or an Undo of what this browser read. Another browser does not know what this one read: there the change is ticked if that browser made the file, and the list shows it.
   A list that is made again after "Look again" ticks nothing that the first list had not ticked. It keeps a person's tick on a cue in doubt only while everything about its line is the same.
   One tick is for one cue, with its fields shown; if one is in doubt, the cue is not ticked. **A ticked cue takes only the fields that the file changed**; one that only NoaCG changed keeps its words and is shown so. In a cue marked "Changed in both", or opened from "cues differ", the tick takes the file's words
   for each field shown as changing. An emptied cell shows as "(empty)". An emptied cue name keeps the name.
7. **One write.** What is being typed in the cue editor is saved first. The write makes the list again from the production as it is stored then, checks every cue before it changes the first, and if it is another list, or a new cue would copy another cue or go elsewhere, writes nothing: "The production has changed. Look again."
   Right before it, the page looks again at what is on air and which folder runs. If a ticked cue has gone on air, or a new cue's folder has started, since the list was made, nothing is written either and the new list shows.
   - In the open page Undo takes back all of it as one step, with today's refusals (a folder whose cues it changes is running, a new cue is on air).
   - In a team, a change that arrives during the save is merged as today: the teammate's stands for that cue, the page names it, and Undo is no longer offered. The same holds for one person on two devices.
8. **What is in the file.** One tab for each graphic with a cue: a column for each field that the cue editor types. Left out for the whole graphic: a field that a button of the graphic changes, one that follows data, a picture, a package with typed values.
   Left out for one cue, with a grey cell that is not read: a field from a prepared message or a live candidate. Left out whole: quiz boards ("Import questions" stays their way), graphics that read a sheet of their own, Join cards, and cues that a vote, a word cloud, an answer wall writes.
   A graphic with nothing left has no tab, and the page names it. The cue's own name is the first column. A changed name shows at once on Companion's keys, as today; it does not follow the guest's name, nor the other way round.
9. **The form of a tab.** A row for each cue in the rundown's order. Two fields of one title get a number ("Name 1", "Name 2"). A text of several lines and a list are one cell with a line break for each row, as the box in the cue editor shows them ("7 | Virtanen"). A long heading is wrapped and its row made high enough to show it whole. A list as its own grid is a second step. Tab names keep rule 11 of the live file.
10. **What a column belongs to is written, not guessed.** The hidden tab says which graphic and field each heading stands for, by id, so renamed titles and graphics go on working. It lists the numbers too: a tab is known by most of its numbers, so it may be renamed; a copied tab is named once: "This tab is there twice. Delete the copy." Neither of the two is read. A column is found by its heading, so it may be moved.
    A heading that was changed or is there twice, a missing column, and a field or graphic that is gone are left out and named, and the rest is read. Without the hidden tab the file is not read: "Make a new file, and copy the words into it."
11. **Text stays text.** Every cell is formatted as Text, number fields too. NoaCG writes no formula, but the person may. An error, a formula without a saved result, and a value the field cannot hold keep what the cue had, and are named
    by cell. They are never read as empty (`readSheetFile` reads them so: use its `noValue`). A menu takes its label or its value, a switch yes and no; an empty one leaves what the cue had.
    NoaCG's words are compared as they would come back from a cell (one space becomes empty, a control character goes), so a file with nothing typed lists nothing.
12. **The file is this production's.** The hidden tab holds the production's id. For another production's file, a copy of this one included, nothing is listed: "This file was made for Friday talk show. Make one for this production." A production that is brought into an
    account gets a new id and keeps its cues, so if the file's production is not in this library and at least one of its cue numbers is in this one, the page offers "Read it anyway", without ticks at first. A file that NoaCG did not make is told about "Import cues".
13. **Where the file is.** Chrome and Edge remember it in this browser, as a linked file is remembered; "Read again" needs one press and at times Allow, and the file may be open in Excel. In Firefox and Safari the file is an ordinary download, and is chosen each time,
    so a cue that was read once is not ticked there the next time.
    Where a file is chosen on Windows the page says "Close it in Excel first", because the file window refuses an open one. The list says the file's name and when it was saved, because what is typed in Excel and not saved is not in it.
14. **A new file never takes the place of one that holds work.** In Chrome and Edge saving goes through `saveNewWorkbook`. "Make a new file" is needed when graphics or cues were added in NoaCG and should be typed in Excel too; it holds the words NoaCG has now, and if the remembered file
    has changes that were not read, the page says so first, also when it could not look. It never offers the name of a file that it made for this production before. The name it offers ends in "cues", so that
    the file is not taken for the live one, which is named after the production, or that and "live".

**Unchanged**: "Import cues", "Import questions", "Make my sheet", every connected file, sheet and feed; stored productions (no new field); the cue editor; what Take, Update, Next, Clear, Back and Reset do; the exported and hosted pages.

**A show on air when it deploys**: nothing changes. There is one more line in a menu.

**Limits.** 1 MB, 200 cues for a graphic when the file is made, 32,767 characters in a cell. More than that: the graphic has no tab and is named.

**Second step, with rules of its own**: a list as a grid on its own tab, and quiz boards. **Not planned**: equipment cues, clips and pictures; the order of the rundown; new graphics; durations; a Google Sheet read at its address (download it as Excel and choose it); NoaCG writing into a file that exists.
The live file comes after this one, and only for what must change on air without a press.

#### Failure cases

In `scripts/cues-in-a-spreadsheet.test.mjs` for the file, the list and the write:

- Made and read with nothing typed: an empty list, for every template of the catalogue (in a browser) and the kits; with one space, `\r\n` and a control character among the words; the same after LibreOffice has saved it.
- Rounds: B read, corrected back to A in NoaCG, read again: not ticked. B read and undone, read again: not ticked. A tick taken away, read again: not ticked. B read, then C typed in the file: ticked. B read, then A typed in the file: ticked. A new row read, then corrected in the file: ticked. These with "Read again".
- The list closed, or the write failed, and read again: the same ticks as before. A cue on air left unticked, then off air, read again: ticked. NoaCG corrects a word, the list is closed, the old word is changed in the file: "Changed in both".
- A mailed copy applied, then "Read again" on the old file: nothing ticked. A chosen file's list closed and the file chosen again: the same ticks.
- Copy 1 applied, then copy 2 chosen, whose author never touched that cue: no change. Without the memory: nothing ticked. The file changes a title, NoaCG the name, the cue is ticked by hand: the name stays.
- The words of three rows rotated without their numbers, and only one column of them, also into an empty row: none ticked, with the question of rule 3. Whole rows sorted: an empty list.
- Columns moved; a row deleted, emptied, copied to the end; a number deleted, typed over, unknown, swapped between two rows; a heading changed, twice; a tab renamed, deleted, copied; the hidden tab deleted.
- An empty row filled and read twice: one cue. Two copies that use the same empty row for Anna and for Ben: Anna stays Anna, Ben is named. The new cue removed in NoaCG: listed without a tick.
- The last cue has "Out and next cue", the cue before the new one "Next cue", a message receipt, an All together folder, a folder that is running: rule 4 for each.
- A cue renamed, moved to a folder, removed; its graphic renamed, replaced by one of the same name with other fields, removed; a field connected to data between the file and the read.
- `#REF!`, a formula without its result, a date in a number field, "maybe" in a switch, an unknown choice, a line break in a one-line field.
- Another page changes a listed cue, takes one away or takes one on air between the list and the write: nothing is written and the list is new. A teammate's save crosses ours: theirs stands and is named. A write that does not reach storage: no cue has changed and the page says so.
- Another production's file; a copy of the production; one brought into an account; a kit's workbook; a guest list of the person's own; a damaged file; one over a limit.

In `e2e/`: the presses on the talk show; a cue on air is not ticked, and when the person ticks it the output keeps its words until Update; Undo takes all of it back; the editor has unsaved typing when "Read again" is pressed; a published production says "Publish changes"; Firefox downloads and chooses the file.

Still to be tried in desktop Excel on Windows, once: the file opens in Excel in Finnish without a repair question, stays open while it is read, sorting the table keeps each number with its row, and sorting one column asks or keeps them together.

### Part 5: the same workbook as a Google Sheet

One press makes the workbook of part 2 or 3 in the person's own Google Drive and connects it. High risk: it asks Google for a permission, makes something of the person's readable by its link, and what
is typed there goes on air without Update. The workbook, the list with its ticks, the refusals and the one write are those of parts 2 and 3, and their rules hold unless one below says otherwise.
The reader is today's reader of a shared Sheet, unchanged. New are only the permission, the few requests to Google, the button, and a Sheet as a source in `MakeSheet` and `connectNewSheet`, which know files only.

**Today** a person uploads the workbook to Google Drive, opens it as a Sheet, shares it, copies the address of one tab and connects each graphic by hand.

#### Rules

*The permission*

1. **As little as possible.** Only `https://www.googleapis.com/auth/drive.file`: files that NoaCG makes itself, no other file. No name, no address, no profile, and `include_granted_scopes` is false.
   It is not the sign-in to NoaCG: no account is needed, and the Google account may be another one.
2. **Only at a press, for that press.** Nothing of Google is loaded before the person opens "Make my Google Sheet…". The key that Google gives lives in the memory of the open card, is sent to
   Google's own two addresses only (`www.googleapis.com`, `sheets.googleapis.com`), and is forgotten when the card closes. It is never stored, logged, put in an address or an error, or sent to NoaCG.
   No key that renews itself is asked for, and there is no client secret. Google is asked directly in the press, before anything is waited for, also at "Try again", or browsers block its window; so the button waits
   for Google's script. The script comes only from `https://accounts.google.com/gsi/client`. It stays in the page until a reload and could read what the page can, as any script could; Google does not support a copy of our own.
3. **NoaCG uses it for these four things**: make the file, read its tab numbers, put a warning on typing in the cells that are not for typing, and let anyone with the link view it. The first tab's words are in the workbook before it goes up.
   It lists nothing, opens no other file, deletes nothing and changes nothing afterwards. Later reading goes by the link, without a permission.
4. **Without our Google client the button is not there.** Its id is public and works from `https://noacg.studio` only, so the button shows only where the page's own address is that one.

*What the person is told before the press*

5. The list says, before Google is asked: "Anyone who has its link can read all of it, hidden tabs and names not shown yet too. Leave out names that must stay private." and "What is typed in it goes on air at once, cell by cell". A Sheet has no Ctrl+S: a value goes out
   when its cell is left. What belongs together outside a list goes out as it stands; an unfinished row of a list holds that list, as in part 3.
6. The first tab of the Sheet has words for Google Sheets: nothing about Ctrl+S, AutoSave or Enable Editing. They say to empty a row, never to delete or insert one, and what rule 15 says. A kit's first tab without words on files gets them under its own.

*Making it*

7. **What is on air now blocks it**, as in part 2, looked at again right before the write.
8. **One file for one press.** Once Google has made the file, a later failure keeps it: the card names it with its link and "Try again" goes on with the same file. If the answer to the making itself is lost, the page says that a file may be in the
   person's Drive, and makes no second one by itself.
9. **Google's own result decides.** After the sharing the page reads the NoaCG tab with today's reader, by the link and without the key, as every later read does. It connects only if every value that would be connected is the
   one on the list. Google calculates the formulas itself, so a difference would go on air with nothing typed. It reads again until the cells equal the list, for 30 seconds at most; only then does a difference make a new list, which needs a press of its own.
   The workbook goes up with its saved results. Google shows none of them: tried by hand on 28 December 2026 with a wrong result put in on purpose, which Google replaced by its own.
10. **The link names the tab by its number**, taken from Google's answer, never the first tab and never guessed.
11. **Nothing is connected half.** A refused permission, a closed window, a refused sharing, a read that does not come within 30 seconds or a production that changed leaves the production as it was, and the page says what is left in the person's Drive, whether anyone with the link can read it or that this is not known, and how to stop that in Google. The words stay on the Data tab when the card is closed. Those about a file that Google has named stand there after the tab was left too, and beside whatever is opened or said next, until that Sheet is connected or the page is loaded again.
12. **A workplace can forbid links that anyone can open.** Then the Sheet cannot feed graphics. The page says so and names the Excel file as the other way. NoaCG never shares it more widely than "anyone with the link can view", which search does not find.
13. **Locks are only a help.** Google drops the workbook's locks. The NoaCG tab and the worked cells of every tab get a warning, not a lock; if that request fails, the Sheet is connected all the same.
    A row that is deleted or a tab that is renamed or deleted may break formulas for good: then the graphic keeps what it had, and a new Sheet is made. It never gives another graphic's value.

*Afterwards*

14. It is a shared Sheet like any other: Pause, Disconnect, "Another sheet…" and the warnings are today's. The person ends NoaCG's permission in their Google account, which ends every permission given to the same Google project, a later sign-in with Google too; the Sheet goes on feeding, because reading needs only the link.
    To stop reading, they disconnect it or take the link away. A connected graphic keeps its last value then, as today.
15. **An emptied value can wait for an error above it.** The link gives cells as plain text, which cannot tell a value emptied on purpose from a cell that a broken formula left empty. So the reader holds empty values under an error, to the next filled one
    or, for `#REF!`, to the end of the tab. In an Excel file it can tell. To keep this small, the NoaCG tab of the file made from a production has the lists' rows last; a kit's keeps its order. The first tab says it.

It works in every browser, so Firefox and Safari have a way too. The Excel button stays, and a production has one of the two, as part 3's offer needs a production without a sheet or a file.

**Unchanged**: the workbooks, the Excel button, part 4's file, Connect data and its links, the readers and their timing, stored productions, sign-in to NoaCG, the database and the server. No migration.

**A show on air when it deploys**: nothing changes. The button appears once the client id is in.

#### Privacy and Google's check

- Google asks every app that uses its users' data to say in its privacy policy what it reads, uses, stores and shares. `privacy.html` gets a section for this, in the same landing as the button and never after it. It also says that the production keeps the Sheet's number, that teammates of the production get it, and that for a published production NoaCG's server may read the Sheet while no page is open.
- `drive.file` is one of Google's non-sensitive permissions, so no full check is needed. To show our name and logo in Google's window, Google checks the brand: the home page, its privacy link and that we own the domain. It is usually done in minutes, else in 2 to 3 working days.
- The Google project must be "In production". In "Testing" only listed people can use it, and their permission ends after a week.

#### Not in this version

Private Sheets; making it again in the same file; writing to it later; Microsoft's Excel on the web; part 4's cues as a Sheet; a Sheet for a production that is connected already.

#### Failure cases

With Google's answers played by the test (`e2e/google-sheet.spec.ts`), and no request to Google itself:

- Nothing is loaded from Google before the card is opened. The key is in no storage, no address, no message to NoaCG's own server and no error text, also when a request fails.
- The window is blocked, closed, refused, or the box for the permission is left empty: nothing made, nothing connected.
- Making fails with 401, 403, 429, 500 or no answer. After the making: tab numbers, sharing and the warning fail, each alone; "Try again" makes no second file. The key has run out at "Try again": Google is asked again.
- A workplace refuses the sharing. The read answers with a sign-in page, with an error, with nothing for 30 seconds, and with old cells first.
- Google's result differs in one value: a new list, nothing connected until the second press. A formula gives an error: its graphic is left out, named.
- The production changes, a graphic goes on air, or the card is closed while each request is under way: nothing connected.
- Two presses, and a second page that connects another file meanwhile: one source at most.
- An error of each kind (`#N/A`, `#REF!`, `Loading...`) with an emptied value under it: rule 15. The card is closed after the sharing and before the read: the words of rule 11 stand on the tab.
- No header of ours stops Google's window (`Cross-Origin-Opener-Policy`). The button is not there on another address.
- An address with another id than Google's answer, or an answer without a NoaCG tab: refused.

By hand, once, with a real Google account before anyone gets the button: a kit's workbook and a live file with odd values, in an account set to Finnish, one set to English and one set to German (an unfinished row must hold its graphic: the reader knows Google's error words in English and Finnish only); every value unchanged; "10.5" and "5/1" typed; a row sorted, a cell cut and pasted; a list's row deleted and one inserted; a whole tab sorted; a tab renamed; a second person typing through a link that lets them edit.

### Part 6: A graphic keeps its old values whole when a cell is broken

Issue #4898. The owner said yes on 29 December 2026 to: when the name changes and one of its cells is broken, the whole graphic keeps its old content until the cell is fixed. High risk: it decides what is on air.

#### The rules

1. **What is protected.** A connected Google Sheet, Excel file or text file read as named values (`shape: 'values'`). One read never puts a new name above the old name's figures, or another person's words, list or picture under an old name. The one exception is rule 4's: numbers alone go on under a name that cannot be read.
2. **A lost value** is a followed value that this read does not give and whose field would go on showing an earlier, non-empty value: a cell with an error, a name that stands twice, a row that is gone, or a value the field cannot hold. A value that was never read, or whose last value was empty, is not lost. So a cell broken from the first read never keeps a graphic empty; its field then shows what the cue holds, as today.
3. **The names of a graphic** are its first words: its followed text fields, in the graphic's own order, from the first one on, up to the first number or list after it; and each later text that stands directly before a number, a list or a text without a letter ("Team B" before "Score B"). Every field of the graphic counts for the order, followed or not. A text without a letter in any script ("8:00", "2-29") is no name, and neither is a picture, a colour or a choice. A graphic with only numbers has none.
4. **When a graphic waits.** It has a lost value, and
   - one of its names changed in this read, or
   - one of its names is itself lost, and another text with a letter, a list or a picture of it changed. Only numbers moving under a lost name go on, as in a match whose team name has an error for a moment.
   In every other case the values are written one by one, as today: a broken sponsor line never stops a live score.
5. **Waiting** means that nothing this graphic follows from that source is written. It is worked out anew at each read from what was last written, so it lasts as long as the read is like that, across reloads, a change of reading page and the server's reads. A name has changed when it differs from what was last written and also from what the production's data shows. When nothing was written yet (the first read after Publish) only the data counts. A reader that has no data (the server, or a page that has not read it yet) and no record of an earlier read does not write a graphic with a broken cell, nor one with a name that shares a value with such a graphic: it waits for a page that knows.
6. **Release.** When the cell is repaired, or the name goes back, all of it is written in one update.
7. **A value two graphics follow** is one value in the production's data, so it waits for both. For the second graphic it then counts as a value that is missing, and as a changed name if it is one of its names: rule 4 decides. If its name changed, it waits whole with the first; if not, only that value waits. A graphic that shares no value with the waiting one is never stopped.
8. **What the operator sees.** In the line under the monitors that never scrolls away, and below the pictures on Operate, as long as it lasts: "District keeps its old values until D5 (#N/A) is fixed", with a button "Show the new values". A graphic that is on air comes first and its sentence begins "On air:". One that waits only because it shares a value is named with that value: "Scorebug keeps its old Score A, waiting with Player card for D5 (#N/A)". A value without a cell is named with its trouble: "Candidates (missing)", "Candidates (twice)", "Counted (“abc”)". The same sentence comes first in the source's line, so it is also in the Data button, on the Data tab and in the Live dock, and the cue rows of the graphic have their warning mark (while the source is paused they show the pause, as today; the line under the monitors stays).
9. **The operator's Take and Update always work** and are never held up: they put on air what PREVIEW shows, which is the old values, whole. The line of rule 8 is there before the press, and begins "On air:" from the moment after it, whichever page, key or panel pressed. What the operator typed in the cue itself goes out as always.
10. **"Show the new values"** writes everything that waits for that source, at once, as before this part: the new values, with the broken cell's field keeping its old one. It works while the source is paused or cannot be read, with the values of the last good read. The values that wait travel with the source's status, so any page of the production can press, also one that is not reading; it writes them as the operator's own write. The reading page then sees the name on screen and goes on. After it the values are written one by one again. The next change of name is a new question. After a press for a lost name, that graphic does not wait for that lost name again until the name has been read once; a press for one graphic, for a broken figure or for another name does not count for it; the readers remember that between reads, and also the old text on screen of a value that no read has written yet, for the server, which cannot see it. What the press wrote counts as read: a value the operator corrects afterwards holds until its cell changes. While a graphic waits, the reading page reads the production's data anew before each read, so that it sees a press on another page.
11. **A value the operator writes** by hand on the Data tab still wins until its cell changes. If the operator writes the new name themselves, the graphic does not wait: the name is on screen already. The server does not see such a write, nor the button's, until a page has read once after it.
12. A press that cannot be written (no key, no network) says so in the page's note line; the graphic goes on waiting and the button stays.

#### The phone page and downloaded control pages

Issue #5086. High risk like the rest of this part: the button changes what is on air.

13. **The phone page asks, and reads no sheet.** While it is published, on the screen and online, and the show has a source that rule 1 protects with a connected field, it asks the server every 10 seconds which graphics wait, and at once when it opens, comes back or has pressed. The question is a new database function that only reads (`control_source_waiting`): it takes no lease, writes nothing and does not move the turn of the server's own reads. So the phone knows what the last reader said, be it a page or the server, and opening it still starts no reading (phone page AC-7). It answers with the graphics and their cells. A wait whose values are all on screen already is over and is not told; one of which a value is still to come is.
14. **What it shows** is the sentence of rule 8, above the foot, over the end of the rows, and the button. The note line keeps its place and its words. With more than one source waiting, the one with a graphic on air comes first, with "+1 more". "On air:" is said only while the page hears what is on air. Neither the sentence coming nor going moves a row, a card's button, the note line or the unlock button. The line goes at the first answer after the wait is over, so up to 10 seconds after the reader said so.
15. **"Show the new values" on the phone takes a hold of one second,** since it may come up where a finger is about to tap. A sentence that changes under the finger, "On air:" included, ends the hold. The button is greyed while the page is locked, offline or does not hear air.
    - The press is one request with the graphics and cells that the sentence named, and the server does the rest in one step (`control_source_let_go`): when the same graphics still wait for the same cells it writes every value that waits, the newest ones, by the operator's own door, and notes them as written with the names let through (rule 10). So nothing can come between the look and the write, and the values are written one by one again also when only the server reads. A read that was under way while it happened writes nothing and starts anew. A value whose field is not connected in the published show (disconnected while the sheet is paused, or connected seconds ago) is left out and holds nothing back; a wait of such values alone is not told.
    - When other graphics or cells wait by then, it writes nothing and the phone says "What waits has changed. Read the line and hold again." When nothing waits any more it writes nothing and the line goes.
    - It runs under the phone's 10 seconds and ends when the page locks. It is sent once and never again. Without an answer the note line says "Not confirmed: Show the new values. Look at the output." until an answer about what waits that was asked 5 seconds or more later, when the server is surely done with it. A refusal is said each time. All out does not end it.
16. **When the phone cannot learn it** (no answer, or a server without the function) it keeps the last sentence with "Last heard:" before it, and asks again after 20, 40 and then every 60 seconds. So does a page that comes back, until its first answer. Without a sentence from before it shows none: it never says that all is well.
17. **Play, Out, + and the rest** are the same with and without the line.
18. **A downloaded control page has nothing to say here.** Its graphics show the values that were in the show when it was downloaded, and what is typed there. The page follows no source of a published show and gets no word of what a reader found, so no graphic there waits, and none can be told. A graphic that reads a file or a sheet by its own code (the CSV file beside it, or the reader that some older graphics carry) is outside this part, there and everywhere: NoaCG does not make that read. So nothing is added to it.

#### What does not change

JSON addresses and files, news feeds, lists (`lines`, `table`, `schedule`, `standings`, `credits` hold as a whole already), graphics filled by another system, values typed in a cue, Pause and Resume, how often a source is read, the lease, the database (except the two functions of rules 13 and 15). A graphic whose values are all good is written exactly as today.

#### Not in this version

- A graphic that takes its name from one source and its figures from another, or its name from the cue. The read of one source does not know the other.
- More than 100,000 bytes waiting: written one by one, as before this part, since the published record has a size limit.
- A field connected seconds ago that the published show does not know yet is left out of a write, as today, so it can come one read after the others.
- A choice per graphic. The button is per source, since the graphics that wait share values.

#### Known cost

A graphic whose first words change during play (the batter on a cricket board) waits when a cell of it is broken at that moment and had a value. The same goes for a status in words before the numbers ("Preliminary" to "Final") and for "20 overs" on an innings card. A score that a waiting graphic also follows waits with it (rule 7). Under a team name that cannot be read, a clock that turns to a word ("FT") makes the score wait. A score kept in text fields makes the words before each of them names. The line says so and one press lets it go. A figure that the operator corrects in the few seconds between the press and the reading page's next turn (while paused, seen at Resume) can be written over by the sheet's value. The same goes for a correction made while paused when the wait was started by a server read right after Publish: the first good read then writes every value, as today. While a graphic waits, the reading page asks the server for the data at each turn, about 12 times a minute, also while paused. An open phone page of a show with such a sheet asks 6 times a minute what waits, one small read. A name whose cell never had a value on screen is not a name that changes: when it is first read while the list or a figure is broken or held back, it goes above the one that was there. When a page that is one read behind presses and the sheet then goes back to the name before, the pressed name stays until its cell changes again (rule 11), while the other values move on. With nobody at a page it waits until the cell is repaired: old and whole was chosen above new and mixed.

#### A show that is on air when this lands

Nothing changes until a page is loaded anew or the server reads for a show with no page open. A graphic on air keeps its values. From then on a read that changes a name with a broken cell waits instead of mixing. An older page that is still open goes on as before if it is the one that reads; it ignores the new part of the status.

#### Failure cases

Node (`scripts/whole-graphic.test.mjs`), each through `nextReadState`, which the page and the server share:

- The issue's example for a Sheet (CSV text), an Excel file's rows and a text file: nothing written, the line names District and the cell; repaired: three values in one update; name back: nothing waits.
- The same with a missing row, a name that stands twice, a value the field cannot hold, a broken name cell with other words, a broken name cell with only numbers.
- A broken sponsor with the score and the clock moving: written. The same after a new name was let through.
- Broken from the first read; last value empty; a field connected while the graphic waits.
- Two graphics: nothing shared; a shared name; a shared number only; a chain of three.
- Only the second team changes. Status words, and the kits' own graphics: which of their fields are names.
- The name changes twice while broken; the second name's cells are good.
- Kept across: a failed read, a pause, a reload, another page, the server's read, Publish (nothing kept, the data shows the old name), Publish and the page closed before its first read, through `runDataTick`; a name or a list that was broken already at the first read after Publish, then read by the server; thousands of random reads by pages and the server, where one name must never stand above another's list; a page that has not read the data yet.
- After the press: values go one by one; a new name asks again; a lost name does not ask again until it was read; a press for a broken list, for another graphic or for another name does not let a lost name through; a press that lands while the sheet is being read; the press seen by a page that is not the one that reads; the write refused.
- A feed, a JSON address and a list are as before.

The phone page (Node, `scripts/waiting-look.test.mjs` and `scripts/phone-verbs.test.mjs`): asks only while on the screen; one question at a time; keeps the last sentence as "Last heard" when an answer fails or the page slept, and slows down; a second hold while the first has no answer sends nothing; a locked page or the end of the 10 seconds ends the request and says "Not confirmed"; the next answer clears that; a refusal is said every time; an Out or a goal beside it is not touched.

The database functions (the migration's own check): only this show, only sources still connected; nothing is written by asking; a wait that is all on screen is not told; the press writes and notes everything; the server's next read with a new figure then writes it; other graphics or cells, or no wait: nothing written; a read under way at the press writes nothing; open to the same roles as the lease.

Browser, phone page (one journey on a real backend): the computer reads a sheet with a broken cell; the phone shows the sentence, locked and unlocked, with no request that writes; a tap sends nothing; Play works; a hold shows the new values on the output; both screens lose the line; the rows have not moved.

Browser (one journey): a file feeds a graphic on air; the lookup breaks with a new name; the output keeps all old values; the line and its button; Take; repair changes all three; again, with the button.

## Still to prove

Graphics with steps, uploaded designs, two people on one table, hosted outputs, the cost of one more
live copy on a weak laptop, desktop Excel with a file the page made, real phones, a first-time user.
