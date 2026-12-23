# End credits: the one field

A credit roll is a list of people, and a list of people is not a list of FIELDS. NoaCG's
end-credits designs therefore have exactly **one** field for the whole roll - a multi-line
`textarea` (`f0`) the operator pastes into, in the studio or later in SPX, CasparCG, the
NoaCG control page, or whatever else is driving the graphic. Nothing about a show with five
camera operators adds five fields to the template.

Which means the format has to carry the one distinction a credit roll is made of: **which part
of a line is the ROLE, and which part is the PERSON.**

## The rules

There is one mark to learn. **A colon ends a role. Everything else is a name.**

```
Director: Alex Rivera
```

A role with more than one person puts the colon at the end of its own line, and the people
follow beneath it:

```
Camera Operators:
Jonas Berg
Lena Fors
Petri Salo
```

That is the whole idea. A role heads its names for as long as no new role appears, which is why
"five camera operators" is typed the way you would write it on paper rather than as five lines
each repeating the word *Camera*.

The complete set:

| You type | You get |
|---|---|
| `Director:` | a role; every line under it is one of its names |
| `Director: Alex Rivera` | the same, written inline for a role with one person |
| `Camera: Kim Park, Jo Berg` | a role and several people on one line: a comma separates a role's names (not on Schedule Hold, where the text after a time is one item, commas included) |
| `Director` `<TAB>` `Alex Rivera` | the same - this is what a paste from a Google Doc table or a spreadsheet column looks like |
| `Director \| Alex Rivera` | the same, using the original separator; older lists keep working |
| `13:00 Lunch` | on Schedule Hold, a leading time (`13:00`, `9:30`, `13.00`, `8:14 PM`, `8:14 p.m.`) is the time whole, with or without a separator after it; a further pipe or tab inside the item stays in it as a pipe |
| `Alex Rivera` | a name: it joins the role above it, or stands on its own if there is none |
| `# PRODUCTION` | a department heading, above a run of roles |
| `KAMERAOPERATÖRER` | a role, **in a list that marks no role any other way** (no colon, semicolon, tab or pipe anywhere); every line under it is one of its names |
| *(a blank line)* | starts a new section; in imported credits, with the extra air the drawing leaves before a new team |

A **semicolon works everywhere a colon does** (`Camera;`), because that is the mark some other
template systems use and misremembering which one should not cost anybody an evening.

Three things worth knowing, in the order people hit them:

- **Nothing is required.** Paste a bare list with no marks at all and every line is read as a
  name, which renders as a clean column of names. That floor is deliberate: the first thing
  anyone does is paste.
- **Capitals are the text file's own mark.** A production that writes its credits as a text
  file types each team in capitals with its people beneath, and that file pastes as it is. The
  rule applies only where nothing else marks a role, so a list that uses colons reads exactly
  as before and a band called ABBA under `Music:` stays a name. A line with no letters, such as
  `2026`, has no capitals and stays a plain line.
- **A heading is marked or it is not a heading.** A line is never promoted to a heading because
  of where it sits, which is what lets a roll end on *"Special thanks to everyone who made this
  show possible"* without that sentence being set in accent capitals.
- **A sentence that happens to contain a colon is not a role.** The text before the colon has to
  be short (48 characters) to be read as a job title.

## Example

```
# PRODUCTION
Director: Alex Rivera
Producer: Sam Chen

# CAMERA
Director of Photography: Maria Santos
Camera Operators:
Jonas Berg
Lena Fors
Petri Salo

Special thanks to everyone who made this show possible
```

The second field (`f1`) is the year / copyright line the roll ends on, and designs that take a
logo have a third (`f2`) for the mark above it.

The last field is the **speed** - `Scroll speed (%)` on a roll or a reel, `Crawl speed (%)` on a
crawl, `Page speed (%)` on the one-pager swap - as a percentage of the pace the design ships at.
**100 is exactly the authored pace**, 150 is half again as fast, 60 is a slow ceremonial read;
blank, zero or nonsense all mean 100 rather than "stop", and the value is clamped to 10-400 so a
roll always finishes. It is an operator control because a roll has to fit whatever is under it,
and that is decided at the desk (owner walk 2026-08-28). A value changed with the roll on air
(Update, or the dashboard's live-number buttons) changes the pace from that moment: the roll
keeps its place and does not restart, and the closing mark arrives sooner or later to match.
The static board has no speed field - nothing there moves.

**The list runs all the way through.** A roll travels until the last name has left the top of the
frame, and only then does the closing mark (logo + year) arrive on its own, centred - the same on a
crawl, along x. That is the default and there is nothing to switch on; a design with no mark simply
runs the list off and ends empty.

## The same text in any design

The format is deliberately **layout-independent**: it says what the content IS, never how it is
arranged. The same pasted list is:

- **cr01 Classic Roll Credits** - centred blocks, the role over its names.
- **cr02 Column Roll Credits** - the role right-aligned in a left column, its names stacked in the right,
  meeting at a central gutter.
- **cr13 Programme Roll Credits** - serif leader rows on paper.
- **cr14 Team Roll** - the show's logo above the list, teams in bold capitals over their people
  at one size, and the production company's logo, just as big, rolling up behind the last name
  to stop in the middle of the frame instead of arriving as its own beat. The wizard asks for
  the two pictures separately (`Start logo` f3, `End logo` f2); an empty one draws nothing.
  There is no year field: a year that belongs on the roll is the list's last line.

…and so on through the category, which is why switching design never means retyping the credits.

### Emphasis (cr01)

A credit is a role and the people who did it, and only one of the two can be the headline. cr01
hands that decision to you as **Emphasis** in the wizard's Style step:

- **Role** (the default) - the role big and bold, its names quieter beneath it. The department-list
  shape; it stays right when one role credits five people.
- **Name** - the name big, the role a small dim label above it. The film convention, and the better
  read when nearly every role has exactly one person.

In the generated code it is one class on `.credits-box`
(`credits-box--emph-role` / `credits-box--emph-name`), so it can also be flipped by hand later.

## Imported SVG credits: editable in your styling, or fixed artwork

Imported credits are the same one list. How they are drawn decides whether it stays editable.
`docs/SVG_AUTHORING.md` section 9 is the designer's guide; in short:

- **Editable, in the design's styling** (the default where the drawing can be read). Each role
  and each name is its own one-line text layer, in one role look and one name look, the role
  above its names or beside its first name. Choose **End credits** at import and pick the first
  role. The operator gets this page's list format in one field, so a paste from a spreadsheet,
  a linked Google Sheet or a last-minute edit on the production page all work, and every row
  copies the drawn role or name look. **Plays as** is a roll, one still page, or cards. A roll or
  cards on air keep the list they took until the next Take. **A roll moves everything drawn in the
  list's column as one text**: a show title above the first role, the rule under it and a closing
  line travel with the rows (`creditsRiders`). What is drawn below the last name, such as a closing
  logo, comes after the last row with the gap it was drawn with, however long the pasted list is,
  and it may be drawn below the artboard. Only what fills most of the window, such as a
  background, what sits beside the column, such as a corner logo, and a text that is an operator
  field of its own stay put. **The list's
  first line is the show title** where a title is drawn above the roles in a look of its own
  (`DesignSvgCredits.title`): a first line that is not a role is painted in that look, where the
  title was drawn, and the drawn title is never a field. A list that starts with a role has no
  title. Cards show the title on the first card.
- **Fixed artwork.** The text stays part of the artwork: it scrolls as drawn and cannot be
  edited on the production page. It is a deliberate choice (**Show as: Fixed artwork**), and
  then every role and name layer of the block scrolls as one piece. It is also the fallback
  where the drawing cannot be read as roles and names, such as one text object holding every
  line, and the import step says why in one line. To change a name, edit the source and import
  it again.

A fixed-artwork roll starts below the output frame and moves upwards at a constant pace until
its final line clears the top, with its fonts, glyph runs, alignment, transforms, line breaks
and spacing as drawn. Take again starts a new roll; Out cancels it. At **Scroll speed (%)** 100
the text travels 90 output pixels per second in a 1080-high frame; 200 doubles that pace and
50 halves it. A live speed change keeps the roll in place.

Previously saved editable SVG credits keep their pasted-list field, parser, styling and
optional Credits box. The catalog credits described above also keep their editable lists.

## For maintainers

- A design whose lines are items rather than names sets `oneItemPerLine` (`CreditsDesign`); its
  runtime reads through `parseCreditItems`, the same parser with no comma split, a leading time
  (`CREDITS_ITEM_TIME`) read whole and a later separator kept in the item. cr05 does.
- The parser is `parseCredits` in `src/templates/endCredits/shared.ts` (`CREDITS_PARSER_JS`),
  emitted into the catalog rolls and legacy editable imported-SVG rolls
  (`src/templates/importedDesign/creditsRoll.ts`, declared by `src/templates/behaviours/credits.ts`)
  alike. It escapes every value **on the way out** through its `escape` argument (`escapeHtml` by
  default), so a design's own row builders are safe to rewrite without remembering the rule; a
  renderer that writes `textContent` passes the identity.
- Imported credits read as roles and names save a `DesignSvg.behaviour.credits` binding and
  build in the drawn styling (`styledCredits` in `src/templates/importedDesign/creditsRoll.ts`),
  with the parser. Fixed artwork uses `src/templates/importedDesign/creditsArtwork.ts`, selected
  by the additive `DesignSvg.behaviour.options.artwork` marker, with `artworkLayers` naming the
  other layers of a block kept as artwork by choice. It moves the original text and does not
  emit the parser. Bindings with neither retain the legacy editable engine.
- It produces `{ type: 'group', role, names[] }`, plus `heading` and `entry`. A design that
  defines `renderCreditGroup(group)` receives the group whole - the only way one role can lay out
  above or beside several names. A design without one is served the group flattened into the
  original `credit` / `entry` row kinds (`creditGroupRows`), so every design in the category keeps
  working unchanged.
- `scripts/credits-parser.test.mjs` (`npm run test:credits-parser`, and part of `npm run build`)
  runs the rules against the **emitted** JavaScript rather than the TypeScript source, because the
  parser is authored inside a template literal where every backslash is doubled.
