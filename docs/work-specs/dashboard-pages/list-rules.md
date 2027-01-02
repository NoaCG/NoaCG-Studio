# Lists: one choice from a table, for several graphics

The rules of phase 2's second part in [the plan](spec.md): an election has more districts than buttons. High risk: it decides what *Update all* puts on air.
[The press rules](press-rules.md) and [the rules of quick buttons](quick-rules.md) stay as they are; the finger rules of Q3 hold here too.

The owner's rule: a choice changes nothing on air. *Update all* changes every one of its graphics that is on air. A graphic of the list that is off air shows the choice at its next Take.

## Where it lives

- `src/model/dashboardPages.ts`: a fourth kind of button, `list`. `target` is a table of the show (`Show.datasets`), `cues` the cues it fills, `option` the side of a two-sided graphic, absent for others. They say one thing
  with `kind`, so in a merge one person's whole list stands.
- New `src/control/listButton.ts`: the rows, which is chosen, which is on air, what waits and what a press asks. Pure. Which column fills which field is `cueDataRows` (`src/control/cueData.ts`), the editor's own *Load row*.
- `src/control/graphicVerbs.ts`: `updateTexts`, a partial update of several graphics in one send, beside the Live dock's `updateText`.
- `src/model/shows.ts`: one write that gives several cues their values at once.
- No new command, table, server function or saved mark: which row is chosen is read from the cues.

## L1. What a list can fill

- A table of the *Data* page, and each graphic cue of which a row fills at least one field: a column with the field's name, as *Load row* has it.
- Not a cue with typed OGraf data, nor one that this version cannot read. A field that is connected to Data, that a live candidate gives, or that a running vote counts is left alone, and a cue with no other field for the table is not
  offered. Since the list never fills such a field, what is wrong with one never stops *Update all*.
- A cell that was never filled counts as empty: the list writes "" and compares with "". So a new row with no votes yet never shows the votes of the district before it. (*Load row* leaves such a field as it is, and stays so.)
- A newer file of the same name can replace the table (`src/model/tableReplace.ts`, #5421). It stays the same table, so its lists go on. No cue changes and nothing is sent: the list says "Changed" until the row is chosen again.
- Lists that come from a live source (a cue's *Live candidate*) are not in this part. Their cues are picked in the editor as today.

## L2. Choosing

- Choosing writes the row's values into every cue of the list at once, in one write, drawn before anything else can be pressed, as a figure counted off air is. So a Take pressed right after it airs the new row, and no Take waits.
  Nothing is sent. No other field, name or note of a cue changes.
- The rundown's history takes a choice as **one press over all its cues**: judged once, written once, then taken into every step it keeps. An older step that only changed those fields has nothing left to undo.
- In the fields the list fills, **the choice replaces what is typed**: in the open editor, in a save on its way and in the text kept for a reload. The rest of the typing stays. It opens no step of the rundown's Undo.
- The fields that a choice, or its *Undo*, writes count as edited on this page. So a figure that another page counted a moment ago, and this page still holds for its next send, ends there and is never laid over the new row's figure.
- *Undo* at the top of the list puts back what the cues held before the last choice, in every field that still holds what the choice wrote. A cue that goes back to the row on air gets what was counted there since the
  choice. Pressing the chosen row twice keeps the *Undo* of the first press. It is this page's own, one step. It is not the rundown's Undo, which goes on taking back edits
  of the rundown: a choice during a show is no edit of the rundown, as a counted figure is none.
- A cue of the list that is gone is left out. With none left the button says "Its cues were removed", and choosing does nothing.
- Choosing the chosen row again fills the cues again, so newer figures in the table are taken in.
- While editing is paused on this page nothing is chosen and the reason is said. A save that storage refuses later leaves the choice on this page and says "Chosen on this page, but not saved".
- In a practice run the choice stays in the practice (Q5).
- **Until *Update all*, what is pressed on air is about the row on air.** A cue *stages another row* when a text that the list fills differs from what its graphic was last sent. This is read from the cue, so it holds on every computer. 
  A row chosen on this page stays another row until a send of this page put it on air or this page saw it there, whatever is typed over it, or until the cue is put back to the row on air. The row that is on air already, chosen again with its figures as they are while no send of this page is out, never waits. Where the answer of its send was lost, a graphic that shows no name can leave it waiting until the next *Update all*. One difference is no other row: a name put right by hand, on a page that did not choose it.
  The name is then no row's while the one on air is, and nothing else of the list differed when it was first seen.
  A text put right by hand, as a candidate of a score, also leaves the cue on its row while another text in it is one that no other row has, and what was typed is no other row's. Only one text may differ, unless the text that stands names the row.
  Under this second rule an action, *Back* or *Reset* sends the corrected text as it was last sent, so it waits for its *Update*; under the first one, where nothing else in the cue shows the row, they send the name as the cue holds it. The figures are the row's own and are counted into the cue.
  So the next row typed by hand into a cue on air takes the counts until a second text of it is changed, also over a figure typed there by then. Choose it from the list, or type it into a cue that is off air. Where no such text is left, as when both candidates were corrected, the cue counts as another row until the *Update*. (On another computer, a chosen row whose name was then changed looks the same while both rows have equal figures; *Update all* asks. A graphic that shows no name cannot tell either: when a point on the old row reaches the chosen figure, the choice counts as over there, and *Update all* asks.) While a cue stages another row:
  - a figure counted on air (plus, a goal, a late answer, *Undo* of a new game) is not written into the fields of the cue that the list fills, since they are of the next row;
  - an action, *Back* or *Reset* sends the list's fields as they were last sent. So nothing but *Update all*, *Update* and a Take airs the choice.
  - With no record of what the graphic was last sent, the cue counts as staging another row, and an action leaves the list's fields out.

## L3. What it shows

- **Chosen:** the row whose values all of the list's cues hold. If no row matches whole, the one row whose name they hold, with "Changed": the table or a cue was edited since. A row's name is its first column that fills a
  text in every cue of the list, or else in one of them; without such a column only a whole match counts. A cue that has no field for the name is taken to be of the named row, unless it holds just what another row has. If the cues hold rows that differ, "Different rows". If they hold no row, "Nothing chosen".
- **On air:** in the list, the row whose name (or, with no graphic that shows the name, whose values) a graphic on air was last sent. Red only where the output is live, else "Up", as on the rundown. While the page does not know what is on air no row is marked. Where the table now has something else than a graphic that shows the name was last sent, the mark says what is on air: "On air: 21.45" beside a row that reads 22.00 (#5422). Choosing the row again takes the table's values in.
- **Two rows that look the same** are both marked. Nothing is guessed.
- The button is as wide as a figure: the table's name and the chosen row, and *Update all* with the number that waits. Both parts are always there, so nothing moves. With one cue it says *Update*.

## L4. What waits, and what *Update all* sends

- A cue waits when it is on air and a field that the list fills holds something else than its graphic was last sent. Only those fields count, and only they are sent. A text typed in another field goes on waiting for its own Update.
- A figure or text that another computer moved on air is newer there, and its save comes later. This page holds it for 15 seconds, and for as long as that computer goes on counting on that graphic, or up to five minutes on another one (`src/control/airCorrections.ts`). While it is held, the field does not wait and is not sent (#5463). Where another row is held, nothing of this cue's row waits. If it becomes so while a press waits for its turn, nothing is sent, and it says "The text changed while this waited. Press again."
- The press sends one update in one send, for all cues that waited when the finger went down, with the values they had then. No animation of a Take, no change of place, size or style, and no other cue.
- **Asked first.** Where the page cannot be sure, the first press sends nothing and says what it would do, and a second press within ten seconds of just the same sends. It asks when:
  - **only figures differ**, so the row on air is the same: another computer may have just counted, and its save is late. "On air Votes is 41, in the cue 40. Press again to send 40." It does not ask on the page that chose the row, while
    the figure on air is still the one from the choice: the new figures of a district go in one press;
  - the name in the cue is not in the table and was not chosen here: "<cue>: Anna is not in the table. Press again to send it instead of Anne.";
  - a graphic of the list that shows no name holds something else than the table has for the named row, and this page did not write it: it can be another row's figure with a point more;
  - a text and a figure differ, and the name on air and the name in the cue are not two different rows of the table: the same question. The name was corrected, or the row is gone, and the figure on air may be newer. The page that chose
    skips it only while the figure on air is unchanged since the choice;
  - the list's cues hold different rows: "These hold different rows. Press again to send them as they are.";
  - the page has no record of what a graphic on air was last sent: "This page has not seen what <cue> shows. Press again to send it."
- It takes its turn after every press, Take and Out of this page on those graphics. Then it is looked at again for each:
  - its cue is still the one on air: it goes. If it is not, that one is left out, the others go, and the status line says "<cue> is no longer on air, so it was not updated.";
  - the cue's values are no longer those of the press: nothing is sent at all, since the graphics could show different rows, and it says "The text changed while this waited. Press again.";
  - a field that was the same in both rows was counted on air by a press before this one, on any graphic of the list: nothing is sent, with the same words. It would leave the new name with the old row's figure. The next press sends that figure too;
  - its place, size or style also waits: the texts go with the look that is on air now, and the look goes on waiting.
- Each graphic is judged by itself in the answer: one that the output did not get is named and goes on waiting.
- **The Live dock**, which offers changed texts of a cue on air after three seconds and leaves figures out, does not offer them while the cue stages another row and a figure of the list differs too: one press would air the new name with
  the old figures. It says "Another row is chosen. Use Update all on the dashboard."
- Nothing waits: the part is dim and a press says "Nothing waits to be sent." Nothing of the list is on air: "None of these is on air." The page does not hear what is on air: a dash, and "Cannot see what is on air."
- No answer, refused, failed: Q4's marks on that part. A send without an answer is never repeated by itself, and the cues go on waiting.

- **A question names every figure** that would go over one this page cannot account for, up to four, with both values: "Score: Votes is 98 on air and 96 in the cue, Turnout is 61 on air and 60 in the cue." So a question about a name or a table never sends a figure unseen.

## L5. The list itself

- A press of the left part opens the list at the right, over the rundown, where *Edit cue* opens. It stays open after a choice, so that the next district is one press and *Update all* is at its top. ✕, Escape and another press of the button close it. A second press within half a second is the same press twice, and leaves it open.
- *Find* looks in every cell of a row. It is ready to type in after a mouse or key press, not after a finger, whose keyboard would cover the list. Enter chooses the first match; it sends nothing. The table's order is kept.
- A row shows its name and what its next two columns hold. 200 rows are drawn; past them, "300 more. Type to find."
- The list follows the table as it is edited. It closes if its button is removed or Arrange opens.
- Typing in *Find* never reaches the show's keys: Space is a space.

## L6. Two people

- The choice is a cue edit: the other computer sees it when it sees any cue edit, and its button then shows the same row and what waits.
- **A chosen row stays whole** (`src/model/rowChoice.ts`, #5372). When two saves meet and one side chose another row, every field the row fills comes from that side, in every cue the choice changed or that looks the same in every row ("Reds", "0"), whoever saved first. A cue that only one side has, or that held the chosen row before, is left as it is. A count or text of the other side in those fields was made on the row that was replaced. The person who made it is told what is gone: in the notice of the merge, or in the status line where the other computer's save brought it. Nothing is written back to the table. A figure being typed in such a field ends the same way; a name, a note or another field goes on.
- Nothing is saved for this: a choice is known by the cues going from one row of the table to another. *Undo* is one, the same row chosen again is none, and *Load row* is one for its cue.
- The saved version stands for the whole row, and this side's choice goes back in every cue, when both chose different rows, when the choice is over a minute old or this page did not make it, when a cue of it can only be taken whole from the saved version, and when a save without an answer meets another person's version.
- Where nobody chose a row, both changing one cue at the same moment goes as with every cue edit: the whole text of the earlier save stands. A point that this computer had already heard on air before an edit was made is no such moment: the edit stands (#5305).
- **Limits.**
  - A choice can't be told from counting where no cue of the list shows a text that tells the rows apart.
  - Nor can another computer's choice with a name put right by hand on top before the save, in a single cue or where the other cues look the same in every row, and its first choice, over cues that held no clear row, with a count on top.
  - Rows with equal texts are one row.
  - A name put back to the table's, with just the table's figures beside it, looks like a choice.
  - Another computer's choice in one list also takes the first count in a figure-only cue of a second list that shares a cue with it, where the figure was the chosen row's already (0 and 0).
- **A row that a save brings ends the held counts** of the row before it, in the fields it fills (#5468). One person counts and chooses the next row without sending it. Here the count was held, and the next row's name would have gone on air with it. Now *Update*, *Take* and *Snap* send the row as it was chosen. Counts heard after that are still of the row on air, so they are not held either until the chosen row is on air, or another is sent in its place. If a later save shows that the row was on air already, those counts are held after all. The same goes for *Load row* without a list, and for a page that was reloaded in between.
  - It is a row when a text of it changed to one that was not on air a moment ago, or, in a graphic that shows no name, when a figure is one that this page never saw on air. A late save of a count is neither.
  - Limits: a graphic without a name, where the new row's figure is one that was on air before, as 0 and 0, keeps the held count until its 15 seconds end. So does a next row typed by hand that no table has. With a single figure, a count by a step that comes nearer to the next row's figure than to the one on air is taken for that row.
  - A page that was just reloaded cannot tell an older row from a newer one. The row in its cue counts as chosen, as before: until the other computer's save arrives, *Update* and *Update all* send it.
- Both press *Update all*: the same values twice. Nothing moves the second time.
- If one updates while the other chooses, the one that updates sends what its page showed.

## L7. Adding one

- The add list has a third part, *Lists*: every table that fills a cue. Each names the cues it fills. A press adds the button with all of them, by the rundown's order. For a two-sided graphic there is one line for each side.
- Selecting the button in *Arrange* shows its cues under *Fills*, with a tick each.
- *Fill from the rundown* adds none: a table of teams would fill cues nobody means.

## L8. Who meets it

A page that is open from before this knows no `list` and shows "Reload the page to use this button" (Q8). A show on air when it deploys: nothing is sent and nothing changes until somebody adds a list and presses it.

## L9. Speed

A list finds its rows by an index of the table that is made once for each version of it, so a drawing costs under a millisecond, and a show without a list does none of it. With 2,500 rows and four cues a press is painted in under 100 ms, and other buttons keep their speed.

## L10. A Take of two rows asks once

*Update all* asks when its cues hold different rows. So does a press that would leave two graphics of a list with two rows (`src/control/mixedRows.ts`, #5387): "Topic has Harbour, Score has Old Town. Take anyway?" *Take anyway* in the line does it, and so does the same press again, except for a cue that asks first: there a short press asks that again. A press that two lists ask about names both.

- **What is judged** is what the list would show after the press. A cue that is sent counts with what it would send, typing included. Another cue on air counts with what its graphic was last sent, and the rest with what they hold. So does a cue whose graphic the press replaces. Two cues are a mix when each holds rows and they have none in common. One of the two is a cue that the press sends, so a mix that was there before and has nothing to do with the press is not asked about again.
- **Which row a cue holds** is read from its texts. A number tells no row, so counting never asks. Nor does a name that is no row's, two equal rows, an empty cue or a cue that was never filled. For a two-sided graphic only the list's side counts.
- **The next district, graphic by graphic, is normal work.** While this page chose the row that the cues hold, what is still on air is left out.
- **Which presses:** every Take and Re-take, by the button, SPACE, a pin, the dashboard, a folder, the phone page and a hardware panel, and *Update* of one cue, also in the Live dock. Published or not. A Re-take and an *Update* ask only where they would change a text of the list on air. Not in a practice run, and not a press that only goes to Preview.
- **A yes is for the list** and lasts until its cues hold other rows, or one row everywhere. So cues that are meant to differ ask once, not at every Take.
- An agent's Take, Re-take or *Update* is refused until a person said yes. The answer names no row, because it is recorded.
- An *Update* question is about the cue that is open, and ends when another one is opened.
- It comes after *Asks first* and before the question about our sample name.
- **Limits.** It compares cues with each other, so a mix inside one cue is L11's. It cannot see one in cues whose texts are the same in every row. Scenes of OBS and the published control page do not ask. A cue whose text was changed by hand so that it is no row's is not checked, and neither is a graphic on air when nobody knows what it was last sent. After a reload, and on a computer where somebody else chose the row, the page does not know that the next district is normal work: it asks at each district until the graphics agree. There a *One by one* step can also ask about the cue that it takes off itself.

## L11. Half a row is never sent

A correction that another computer just put on air is kept by the next press here until its save arrives (#3990). Where that correction is another row, the cue here would go out in two halves: the new row's name from air and the figure typed here for the old one (#5473). `rowStands` in `src/control/graphicVerbs.ts` judges each press by what it would send, as it sends it, after everything the press waited for.

- **Half a row:** the cue and its graphic hold two rows of the table, and of the fields that the list fills some would stay as they are on air and others would change. A figure whose press got no answer counts as staying. The row is the one that has all the texts of the cue. Where one of them was put right by hand, it is told by the name, or by the texts that only one row has. Lists are judged one by one, and asked about together.
- ***Update*, and a Take of a cue that is up,** send nothing and name both rows: "Score: South is on air and this cue has North. Nothing was sent. Update again to put North on air." The same press again sends the cue's row whole, from 0.6 s on and for ten seconds, and only while the two rows are the same. When the other computer's save puts another row in the cue between the two presses, the second one says which row the cue has now and sends nothing.
- **A Take of a cue that is off air, a folder's Take and each step of a folder** send the cue's row whole at once and say which row was not sent.
- **A Take that nobody pressed** (a timed cue, a publish) of a cue that is up leaves the row on air as it is.
- A yes to L10's question is a yes to the cue's row too. A hardware panel is told that the page asks, as in L10. An agent's press is refused, and never answers.
- Only the fields that the list fills are the cue's then. Others, the place and the style are kept as before.
- **After it** the other computer's save still arrives, and its row stays whole in the cue (L6). On air the row sent here stands until the next *Update*.
- **Limits.** Nothing is asked without a list, in a cue that shows only figures of the row, where the texts of the cue fit several rows or none, for typed OGraf data, and on the published control page. After 15 seconds without the other computer's save, an *Update* sends the cue as it is here, as it always did. Where the only text of a cue that still fits a row is no name, such as a state that one row has, putting that right can look like another row, and is asked about. A plus or minus that got no answer is not in the figure of a row that is sent whole: the figure goes as the cue has it. *Update all* does not come here: it sends only the fields that wait, and asks as L4 says.

## L12. A count made before the row is saved here

Another computer puts the next row on air, and its save arrives some seconds later. A plus pressed here meanwhile counts on the new row, while the cue still holds the one before. The count can't go into that cue (L2), and the save brings the row with its first figures. An *Update* for a corrected name then took the votes back, or sent the old row's figure (#5507).

- **Until the save arrives** the counted field is held as on air, like a correction of another page (#3990), so *Update*, Re-take and Snap leave the count alone. What is held for that graphic then lasts 15 seconds from the newest count, so a row never ends in halves, and five minutes at most. A hold that is over already is not renewed.
- **When the cue holds the row that was on air at the press,** told by every text that was another one in the cue then, the count is written into it, as a press writes its figure: outside Undo, and saved for everybody. It works the same with a list and without one.
- **Nothing is written** when the field was typed or edited here, when somebody else changed the figure on air, when another cue is on the layer, when the press is not known to have reached air, or when the cue holds a figure that this row never had on air: somebody put it there since. A press whose answer was lost counts from when it is heard.
- **A name put right here** while another computer counts is still the same row (L2), so what is counted here after that is in the cue too. Only where nothing but counts moved a figure on from what the cue holds: a figure that came with another row is that row's.
- A count never goes into a next row that was chosen and not sent, as before.
- **Limits.** A figure typed on the other computer that is the same as one this row had on air before the count looks like the row's own, and the count replaces it. After a reload the page does not know that the cue is behind.

## L13. A figure that was only counted on is newer for good

A cue can have an older figure than air for many reasons: the save of a count has not come, never comes, or came and lost against another edit of the same cue, or the name was being put right meanwhile (#5510, #5512). One rule covers them: what goes out never takes a count back.

- **The rule.** Each page remembers, for each figure of a cue, every value it had on air since something other than a count last changed it there. While the cue holds one of those and air shows a later one, the cue is behind: *Update*, Take, Re-take and Snap send the figure on air (`keptOf` in `src/control/graphicVerbs.ts`). No time ends this, unlike a correction of a text, which ends after 15 seconds.
- **Also after an *Out*,** and after another cue was on the graphic: a Take goes on from the last figure this cue had on air, and the same figure taken again goes on with its counts.
- **The cue's own figure goes where somebody put it there.** It was typed here, came with a row that was chosen and not sent, or was never on air since the last other change. And where the cue held a later figure and then got an older one: a score put back by another person, a minus pressed while the graphic is off air, the next match at 0-0. A cue that never held the later figure only missed a count. A figure that was counted down to on air, after what the cue held, is the late save of that count and no correction. That is so for a minute, and for 15 seconds once the graphic is off air. When that is over, and the other page alone counted after it and saved nothing newer, it was a correction after all and goes out. A row that is sent whole (L11) takes its own figures.
- **When the row on air comes into the cue,** its figures are judged as this row's: that the row before had a higher figure says nothing.
- **Of two saved figures the one counted last stands** (#4187), by the same record, also while the graphic is off air, and also where a count went away from a figure and came back to it. A figure typed by the other person, and one saved for the next Take, loses to a later count in the same way. Where both people changed one and the same name, the other person's name stands and a count made here on a figure they left alone stays, unless it was counted from 0: that can be the next guest, so the other person's cue stands whole (`mergeCue` in `src/model/teamShowMerge.ts`).
- **A count that got no answer** is no part of this: the figure stays back and the page asks, as before (#5445). One that did not go is forgotten, and the figure before it stands.
- **Nothing is written** into the cue by an *Update* or a Take for this rule, and nothing new is said.
- **Limits.** After a reload the page knows only what the cue holds. Until the other save comes the cue still shows the older figure. Only plain numbers count: "12 %" is text. An *Undo* of several figures at once is no count for the other page: what it brings back is held there for 15 seconds, or until it is saved. A next row that has exactly the figure on air goes on with the counts of the row before: with a list L11 asks, and without one, or under a name put right here and not sent, a figure of one row can go out with the texts of the other once 15 seconds are over. The next match that begins at 0-0 with only one name typed new looks like a name put right, so counts that were never saved go on under it. A minus that no save tells of for a minute is taken for a correction by hand, and so is the reverse: a figure that was on air for a moment between a minus and a plus, put back by hand within that minute, counts as a late save until the minute is over, and for good where this page counted after it. A minus pressed off air before the counts under it were saved goes the same way: the next Take on the other computer shows those counts. Two people who take different rows from each other, both without a save, each send the figures they know. *Update all* of a list sends the chosen row whole (L11) and never asks this rule.

## Failure cases

| | Case | Test |
|---|---|---|
| 1 | Choosing with the graphics on air: no command leaves. *Update all*: one send with every one of them | Node, browser |
| 2 | Another field of the cue waits; a connected field; a field of a vote or a candidate; a cue of typed data | Node: not sent, not counted |
| 3 | A choice, then plus and a goal on the row on air, then *Update all*: the new row's own figures air | Node, on the real verbs |
| 4 | A choice, then an action that carries a field of the list: it carries the old row's | Node |
| 5 | Another computer's point is on air and its save is late: asked. New figures chosen here: one press. Chosen elsewhere, or before a reload: asked | Node |
| 6 | A choice, then Take at once: the new row airs, also while typing in that cue is not saved | Node, browser |
| 7 | One graphic goes off, or gets another cue, before the turn: the others go, and it is named | Node |
| 8 | The choice changes between down and turn; between the question and the second press | Node |
| 9 | A graphic whose place or style waits; one that the output skips | Node |
| 10 | The send is refused, fails, gets no answer | Node |
| 11 | Two equal rows, two rows of one name, a new empty row, a row edited or deleted since, cues that hold different rows or none | Node |
| 12 | A cue removed, the table removed, a column added or renamed | Node |
| 13 | *Undo* after a choice, and after one of the cues was typed in since; the rundown's Undo of an older edit after a choice | Node, browser |
| 14 | Two computers, published: choose on one, update on the other; both update | configured |
| 15 | Space, Enter and Escape in *Find*; two hands | browser |
| 16 | A table of 2,500 rows | browser, with the speed |
| 17 | A choice over two cues with an older step of the rundown's Undo: the step survives, and undoes what it did | Node |
| 18 | A choice while a typed save of the same field is on its way: the choice stands | Node |
| 19 | A choice within 15 seconds of another page's plus, then Take and *Update all*: the new row's figure airs | Node |
| 20 | A name corrected in the table, chosen again, then plus, then *Update all*: asked | Node |
| 21 | *Back* and *Reset* after a choice: the old row stays on air | Node |
| 22 | The Live dock after a choice | Node |
| 23 | No record of what a graphic was last sent: an action leaves the fields out | Node |
| 24 | A choice on one computer and a count, a text or another choice on the other, saved in either order, with every figure at 0 too: one whole row in every cue | Node, configured |
| 25 | The same in a save that is merged twice, with a typed draft, with a cue removed or taken by a message, and a choice over a minute old | Node |
| 26 | Two cues of a list hold two rows: a Take by a button, SPACE, the cue's own key, a folder, a panel or the phone page asks once and is sent once; a double click is no answer | Node, browser |
| 27 | Counting over a chosen row, a corrected name, two equal rows, the next district taken graphic by graphic: no question | Node, browser |
| 28 | A yes, then another computer changes a row, or one row is chosen and the cues part again: asked again | Node |
| 29 | Another computer counts, its save late: nothing waits, over a run of counts too. It also counts while a press waits for its turn | Node |
| 30 | Another computer counts and chooses the next row without sending it: *Update* and Take air that row whole, also off air, after an Out, and after a reload | Node |
| 31 | A question about a name, where figures are newer on air too: it names them | Node |
| 32 | A figure typed for one row, and another computer puts another row on air: *Update*, a Take, after an Out, in a folder, by an agent, a panel or nobody, on both computers, while the press waits | Node, on the real verbs |
| 33 | Between the two presses another row comes on air, or the other computer's save arrives | Node, on the real verbs |
| 34 | Votes counted on another computer's new row, then a name corrected: before its save and after it, by plus and by a button, in a list and without one, with the same figure in both rows | Node, two pages on the real verbs and merge |
| 35 | The same with the save between the press and its answer, a press that did not go, a typed figure, a third row, both computers counting, and no save at all | Node, two pages |
| 36 | A first count where every figure starts at 0; a row chosen and not sent, also while the count waits to be written; a figure typed back; an answer that was lost; ten minutes of counting over a name that is never saved; a row from the other computer under a name put right here, with the other texts in common | Node, two pages |
| 37 | Random work on two pages: no *Update* moves a vote that nobody typed | Node, two pages |
| 38 | Counts whose save never came, then an *Out*, a Take, another cue on the graphic, a corrected name; a refused press among them | Node, two pages; browser |
| 39 | A figure put back by another person, by a minus off air, or by a next match at 0-0, with the same names and with new ones; a name and a figure put back in one save; the late save of a minus | Node, two pages |
| 40 | Random work on one row with Takes, a minute without a save, figures put back, counts off air and new matches: air shows what the last person meant | Node, two pages |
