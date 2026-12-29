The sources of Full Court. The pack build runs `assemble.mjs`, which writes the graphics from `graphics.mjs` (the fields), `motion.mjs` (all movement, and the buttons of the score), `common.*`, `start.js` and each graphic's own part. The written folders are not in git.

In the parts `.P` stands for the graphic's own class. `S(n)` is a length that follows `--scale`, and `Z(n)` a letter size that follows `--type-scale` too. The colours stand at the top of `common.css` and nowhere else.

`python3 packs/full-court/parts/sheet.py` tries the workbook's failure cases, then writes the two workbooks (needs openpyxl and LibreOffice) with the tab of `../../workbook.py`. A field's title is the name of the row that fills it in the sheet's NoaCG tab.

The typeface is Big Shoulders from `public/fonts`. Teams, players and the league are invented.
