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
- The checkbox is kept in this browser, for all its tabs. An operator on another device sees it only by
  the order: while the rows still stand in the rule's order, an edit there orders them (#4524).
- A list filled from a sheet or another system comes in the order the source gives; the checkbox is not
  shown there. A row past what the graphic draws leaves the picture and stays in the boxes below it.
- The list is one value, so of two people changing one table the last Update stands, as today.
- On air the new order replaces the old at once. Rows that glide to their places are the graphic's own.

## How a value finds its place

Every value gets a unique word, the graphic draws them, the page notes where each word stands, and
the real values return before the next paint. No marks in the graphic are needed. In the catalogue
552 of 557 designs with text or numbers had every value found (two runs with
different words). It measures finding a value after Take, not typing in it. Not measured: later
steps, designs users bring, and a catalogue ticker standing still (the trial's ticker is its own).

## Still to prove

Graphics with steps, uploaded designs, two people on one table, hosted outputs, the cost of one more
live copy on a weak laptop, desktop Excel with a file the page made, real phones, a first-time user.
