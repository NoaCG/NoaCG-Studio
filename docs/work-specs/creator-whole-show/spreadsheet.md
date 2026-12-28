# Spreadsheet for the show

Issue #4770, approved on 28 December 2026. V3 of [the spec of a whole show](spec.md) points here. The code is `creator/src/showbook.mjs` (the file) and
`creator/src/own.mjs` (Refresh). Nothing goes on air by it, but it decides which words belong to which graphic, so its class is high risk.

**Problem.** "Fill in a spreadsheet" makes a file for one graphic. In a hockey rehearsal the visiting team was changed there. The table followed.
The score bug, the goal graphic and "Back soon" kept the old name.

**What the person does.** They press "Spreadsheet for the show". One Excel file opens with the names, line-ups and tables of the project. They, or a
colleague, type and save. Refresh in Creator fills every graphic in one step, with one Undo.

**Typed once** holds where the titles agree. Otherwise the same name stands in neighbouring rows, and a graphic that is left behind is named.

**Not in the first version.** Google Sheets for this file, writing into a file that exists, cues with words of their own, a copy with another name
that is offered by itself, a grid for texts with "|", Studio's "Make my sheet", and anything on air.

## The file

- **S1. Making it changes no graphic.** It holds what the graphics show now, so a Refresh right after it says "Nothing new".
- **S2. "Texts" is the first sheet.** One row for each text: What (the field's title), Text, Shown in (the graphics), and a narrow grey column "NoaCG number".
  The rows are one Excel table, so sorting moves whole rows.
- **S3. Texts share a row only when both the title and the text are the same**, apart from capitals and spaces in the title, and only texts of one line. Numbers,
  menus, switches and empty texts never share. Rows with the same text stand together. To part two graphics, one is changed by hand and a new file is made.
- **S4. A list has a sheet of its own**, named after the graphic: a graphic of a kind whose list Studio knows, and one whose titles make a table, as in "Fill in a
  spreadsheet" today. Any other long text is one cell with line breaks.
- **S4a. A table that several graphics hold is typed once**, on one sheet named "Bracket and 6 more". They hold the same table when every table field that both have, by title, has the same kind, the
  same choices and the same value, numbers and empty cells included, and at least three different texts are among them. A graphic joins a sheet only if it agrees with every graphic in it. One with only
  some of the cells, such as the names, joins too. The last row of the sheet and the message name the graphics. Fields outside the table go to "Texts". There, numbers, menus and switches of these graphics
  share a row where title, kind, choices and value are the same; empty ones never do. If the joined table does not read back every value, each graphic keeps a sheet of its own.
  A graphic with another value in one of the cells is typed apart, on a sheet of its own or in "Texts". The message says which value, and a Refresh that changed the shared sheet but not that graphic names it again. A score that a
  button changes in one graphic is named as not filled there. Two line-ups with the same sample names share a sheet until one of them is changed and a new file is made.
- **S5. Left out:** pictures, colors, buttons, and what a button of the graphic changes, such as a score or a clock. Which these are is told by the rule that Studio has for
  cue files, shared with Creator, never guessed from a title.
- **S6. A hidden sheet says what each number and each sheet stands for:** the graphic's folder, the field, its title and kind, and the graphic's name. It holds the
  project's id. If the field has another title or kind now, or the graphic is gone, it is left out and named. A graphic's name may change. A chosen version keeps the folder by which the
  file knows it, so that it takes its own words and not those of the original. If a new file
  was made after the choice, Undo of the choice leaves the original out of that file. A version that
  came after the file is filled by it only when it says the same as the original's cells; otherwise it is named as not in the file.
- **S7. Which graphics the file fills is kept with each graphic**, where "Fill in a spreadsheet" keeps it, so that removing a graphic, Undo and choosing a version work as today.

## Refresh

- **S8. Refresh compares the file with what each graphic shows now.** So after Undo, a second Refresh brings the change again.
- **S9. A text changed by hand in Creator stays while its cell is as it was, and is named.** When the cell changes, the cell wins. That is the rule of "Fill in a spreadsheet" today,
  for each graphic of a shared row by itself. What each cell said last is kept for that, and a cell that cannot be read counts as unchanged. It is about the file, so Undo does not turn it back.
- **S10. A row is known by its number, never by its place.** Left out and named: a number on two rows, a text without a number, and a row whose "What" is not the one it was made
  with. If three or more rows hold the words that the graphics of the others show now, nothing changes and the message asks whether the rows were sorted without their
  numbers. "Use them as they are" goes on.
- **S11. Everything is read before the first graphic changes.** A file that cannot be read, has no hidden sheet or belongs to another project changes nothing, and the message says why. A copy
  of a project has another id: it offers "New spreadsheet".
- **S12. A broken cell is told apart from an empty one:** an error, a formula without a result, a word that a menu does not have. It keeps what the graphic had and is named by
  its cell. A list with a broken cell stays whole.
- **S13. An emptied text cell empties the text** in the graphics of its row. So do the cells of a table whose rows still have their names, which is
  how sample results are cleared in one place. An emptied list sheet, and a row or sheet that is gone, change nothing and are named.
- **S14. The only cue of a graphic follows** where it had the old words, in the same step. Every other cue that still has a replaced text is named. So is a graphic that offers it in a menu.
- **S15. The message** says which graphics changed, then what stayed and why, then which graphics still show a replaced text. A graphic whose own cell still holds the
  old text is named too, unless the text was replaced in another of its cells. If a changed graphic was
  added to Studio before, it says that Studio still has the old words.

## The project

- **S16. A graphic has one source.** One that follows a table is left out, and the message names it and the table. If graphics have a spreadsheet of their own, the button says which, and the person
  chooses: take them in, or leave them out. To take one in, its own file is read first; if that fails it is left out and named. Of a set's Excel file all graphics are
  taken in, or none. Files on the computer are never deleted.
- **S17. A graphic that comes later**, or one with new fields, is not in the file. The project says "2 graphics are not in the spreadsheet" with "New spreadsheet". If the present file has words
  that a Refresh would bring in, the button asks for a Refresh first. What a Refresh keeps and names does not count. If the file cannot be read or belongs to another project, the message says so, and a
  second press makes the new one. The old file stays where it is.
- **S18. The person may bring a copy with another name** by adding it. It takes the place of the file before, in one step with one Undo, and the message lists what changed, because an old copy
  brings old words back. It fills the graphics that the file before filled. Undo gives that file back too.
- **S19. The agent hears of it** as of every change of the project, is told which graphics the file fills, and does not write into it.

## Unchanged

- "Fill in a spreadsheet" for one graphic, tables that graphics follow, a set's own Excel file, and projects without this file.
- Adding to Studio: graphics go there with the words that they and their cues have.

## Failure cases to test

1. The visitor is changed in one cell. Score bug, goal graphic and "Back soon" change; one Undo brings back all, and a second Refresh brings the change again.
2. A player and a city with one name and two titles: two rows, one changed.
3. Two graphics share a row; one was changed by hand. Refresh; then the row changes; Refresh.
4. The sheet is sorted with and without its last column; a row is copied, deleted, added; a sheet is renamed, moved, copied, deleted.
5. The file is open in Excel; half saved; saved without the hidden sheet; of another project; of a copied project.
6. A cell with a date, a time "20:15", "007", "1,5", a formula, `#REF!` in a shared row, and a text that starts with "=".
7. A graphic is renamed, removed and brought back by Undo; another one gets its folder name; a version is chosen after the file was made.
8. The agent reorders the fields, so that `f0` is another field.
9. A single cue with its own words; two cues of one graphic.
10. An older copy with another name is added, with a sheet missing.
11. The real files of the hockey rehearsal and of the election practice. Count before building how many places of the visitor's name share a row.
12. Sorted and saved in desktop Excel, on Windows and in Finnish.
13. Three guests are typed in another order on purpose: the question comes once, and "Use them as they are" goes on.
14. Four graphics with one table; one with another score; one with only the names; "TBD" in every cell; a title that is a number here and a text there; two that contradict each other while a third
    agrees with both; the real StarCraft II evening, whose sample results are cleared on one sheet.
15. "New spreadsheet" with the present file deleted, of another project, and with only a text that was kept by hand.
