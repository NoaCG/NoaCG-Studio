The sources of Home Ground. The pack build runs `assemble.mjs`, which writes the graphics from `graphics.mjs`, `../../duel-cup/parts/read.js`, `common.*` and each graphic's own part. `scorebug.mjs` holds the score bug, whose clock is NoaCG's own match clock. The written folders are not in git.

`python3 packs/home-ground/parts/sheet.py` writes the two workbooks (needs openpyxl and LibreOffice) with the drawn tab of `../../workbook.py`, and tries the failure cases first. A field's title is the name of the row that fills it in the sheet's NoaCG tab. Teams, players and the league are invented. A field with `warnEmpty` in `graphics.mjs` makes the production page warn when every such field is empty (`src/control/emptyFields.ts`).

`fonts` holds Dela Gothic One and Fira Sans Condensed with their licences.
