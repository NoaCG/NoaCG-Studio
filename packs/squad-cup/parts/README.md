The sources of Squad Cup. The pack build runs `assemble.mjs`, which writes the graphics from `graphics.mjs`, `../../duel-cup/parts/read.js`, `common.*` and each graphic's own part. The written folders are not in git.

`python3 packs/squad-cup/parts/sheet.py` writes the two workbooks (needs openpyxl and LibreOffice). A field's title is the name of the row that fills it in the sheet's NoaCG tab. Event, team and player names are invented; the map marks are our own drawings.

`fonts` holds Saira Stencil One and Sofia Sans Extra Condensed with their licences.
