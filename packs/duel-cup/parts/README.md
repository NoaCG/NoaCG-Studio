The sources of Duel Cup and Toon Cup. The pack build (`npm run build:packs`) runs `assemble.mjs`, which writes both sets' graphics from `graphics.mjs`, the shared `read.js`, each set's `common.*` and each graphic's own part. The written folders are not in git.

`python3 packs/duel-cup/parts/sheet.py` writes the two workbooks (needs openpyxl and LibreOffice). A field's title is the name of the row that fills it in the sheet's NoaCG tab. Player names are invented.

`../../toon-cup/parts/fonts` holds Lilita One and its licence.
