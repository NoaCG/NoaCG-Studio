The sources of Home Ice. The pack build runs `assemble.mjs`, which writes the graphics from `graphics.mjs`, `../../duel-cup/parts/read.js`, `common.*` and each graphic's own part. `scorebug.mjs` holds the two versions of the score bug, whose clock is NoaCG's own match clock. The written folders are not in git.

`python3 packs/home-ice/parts/sheet.py` writes the two workbooks (needs openpyxl and LibreOffice) with the drawn tab of `../../workbook.py`, and tries the failure cases first. A field's title is the name of the row that fills it in the sheet's NoaCG tab. Teams, players and the league are invented.

`fonts` holds Alumni Sans Collegiate One and Alumni Sans with their licences.
