# A graphic with many values

A bracket, a line-up, a results board: ten values or more that belong together. The operator should
neither type them one by one nor learn how data is connected. You prepare it; they fill in one sheet.

## 1. Titles that make a table

Name each field **row, then column**, the same way everywhere, and the operator's boxes and the sheet
become a table: `Quarter-final 1, upper player: name`, `Quarter-final 1, upper player: race`,
`Quarter-final 1, upper player: score`. The part before the last comma is a heading over its rows, what
follows the colon is the column, and a remark goes last in brackets, the same on every field of its
row: `Final, upper: score (winner of semi-final 1)`. It takes three rows and two columns, and no title twice. Later rounds use the same column
names, so that they are in the same table. The operator gets a **Clear all** over it: it empties the cells and
leaves the titles, and nothing changes on air until they press Update. A choice is emptied only if one of
its options is `None`, so give it one where an empty place is possible. Look at one frame with
every cell empty too: no lone "/" or "vs" may stay behind.

A list whose length changes (standings, results) is better one list field than numbered fields.
Name its columns in brackets at the end of its title, `Results (home | score | away)`, one to three words
each: the operator then gets a table with rows to add, remove and paste from a spreadsheet. The value stays
text, one row a line with `|` between the cells, so read it with every cell trimmed, and a missing or empty
cell as no text. Clear all keeps the first column where it names the rows (`Quarter-final 1`, `Quarter-final 2`).

**A ranking orders itself** when the graphic says how: a league table, a leaderboard, a race. Put the rule on the
element of the list field, in single quotes, with the column names of its title:

```html
<!-- its field: "ftype": "textarea", "title": "Table (Team | Won | Drawn | Lost | For | Against | Points)" -->
<div id="f2" data-order='{"by":[{"column":"Points","top":"high"},{"sum":{"For":1,"Against":-1},"top":"high"}],"count":{"Points":{"Won":3,"Drawn":1}}}'></div>
```

- `by`: what decides, in turn. `top` is `"high"`, or `"low"` for times, golf strokes and penalty points. Beside a
  column's name, `"gaps":true` reads "+0.4" as behind the best time and `"words":{"E":0}` gives a word a value.
- `count` (optional): a column that follows others as they are typed, here three points for each win. `place`
  (optional): the column that the places 1, 2, 3 are written in.

The operator's table then has a checkbox "Order by itself". They type a win or the points, the row moves when they
leave it, and Update sends the list in its order. The value that arrives is in order already: draw the rows as they
come and write no sorting. Put the sample in that order too: one in another order counts as sorted by hand, and the
checkbox starts empty. Say the rule to the user in a sentence ("points, then goal difference"), and ask when
the sport has more than one. `noacg validate` warns `list-order` when a rule cannot be read; without a readable rule
there is no checkbox. A list that a sheet fills keeps the order of the sheet.

Rows move, so a row that is lit is found by its name, never by its number: a number lights whoever stands there
after the next win. A ready design of the type `standings` needs two edits for this: write its columns into the
title of `f2` (`Table (Team | W | L | +/- | PTS)`, the same names as in `f3`) and put the rule on the element `f2`.
Its `f4`, "Highlighted row", takes the team's name; in a graphic made before that, `f4` is a number field: make it
a text one that `highlightedRow()` in `js/template.js` looks up by name.

Leave out of the operator's fields what nobody changes in a show: fixed words, "best of", round names.

## 2. The sheet

`noacg sheet ./bracket --out bracket.xlsx` writes it with the graphic's present values, `.csv` too. Put
the real values in when you have them, in the columns that are there. Rows and columns may be moved and
others added under names of their own (not `Score %` beside `Score`), but keep the names, and the words `NoaCG table` and `NoaCG values`.
Tell the user to type decimals the way their Excel does: a Finnish one wants 2,5 and can turn 2.5 into a date.

`noacg sheet ./bracket --check bracket.xlsx` says what every field takes from it, and names what does not
arrive. Run it after every change, and look at one frame with a few of those values
(`noacg screenshot --data`).

One sheet can fill a whole set: give `--check` the set's `.noacgpack.json` and it goes through every graphic
(`--graphic "<name>"` for one). In a workbook with several sheets it reads the one that fits best and says which.

NoaCG has two ready sets for StarCraft II events, **Duel Cup** and **Toon Cup**: opening, match, bracket, groups,
casters and champion, all filled from one sheet that also counts the scores. Do not draw that again. The user picks
the set under the kits when making a production. Its sheet is https://noacg.studio/packs/duel-cup/cup-sheet-empty.xlsx
(`cup-sheet-example.xlsx` there is filled in), and "Start here" in it says what goes where: read it first and pass it
on. The graphics follow its sheet "NoaCG". To check one you filled, the sets are at
https://noacg.studio/packs/duel-cup.noacgpack.json and `toon-cup.noacgpack.json`.

## 3. Connect it

- **A Google Sheet** follows by itself: a change in it reaches the graphic within seconds, also on air. Make it with your own access to
  the user's Google account if they gave you any. Otherwise give them the file: in Google Sheets, File,
  Import, Upload, with "Convert text to numbers, dates and formulas" off. The Sheet has to be
  shared with "Anyone with the link", so say that anyone who has the link can read it. Then run
  `noacg sheet ./bracket --check "<link of the tab>"`. It prints the `sheets` and `bindings` of the rundown:
  put them beside the cues and save a NEW production (`references/show.md`). Leave out the binding of
  a value the operator changes in the show with a button or a list, such as which match is on now.
- **An Excel or CSV file** on the studio computer, or a production that is there already: the user connects
  it once. Open the production, select the cue, press Connect data, choose the file or paste the link. The
  names match by themselves, so they only confirm.

Never say that it is connected before `--check` has read the filled-in sheet without a complaint.

## 4. What you tell the user

At most five short lines, in their language and with the names they see, for example:

1. The sheet: its link or file.
2. Where to write: "Names, races and scores in the table. The title is under it."
3. What happens: "A change shows on air within seconds", or "after you save the file".
4. What stays in NoaCG: "You choose the match that is on now in the cue."
5. What to do when something does not change: which of the two to look at first.
