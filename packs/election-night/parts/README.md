The sources of Election Night. The pack build runs `assemble.mjs`, which writes the graphics from `graphics.mjs`, `shared.*` and each graphic's own part. The full screens also share `full.*`. In a part, `@-name` becomes a class with the graphic's own name in front, `S(12)` is a size that follows `--scale`, and `Z(12)` one that also follows `--type-scale`. The written folders are not in git.

`runtime.js` is NoaCG's own runtime and interpreter as `noacg scaffold` writes them. `clock.js` is the output of `clockRuntimeJs('countdown', 'f3', 'f2')`, and `machine.json` holds the clock's buttons.

The rules for the numbers are in `shared.js`. Shares are worked out from the votes in whole numbers and a half is rounded up, each on its own. A cell that is not a number changes nothing: the graphic keeps the last good count, but never one of another election, district or person. In the sheet, one red cell holds every field that is said together with it.

`python3 packs/election-night/parts/sheet.py` writes the two workbooks (needs openpyxl and LibreOffice) with the drawn tab of `../../workbook.py`, and tries the faults first. A field's title is the name of the row that fills it in the sheet's NoaCG tab. The election, its parties, people and places are invented.

`fonts` holds Manrope with its licence.
