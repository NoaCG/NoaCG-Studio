# How fast an Excel edit reaches the graphic

Measured on 25 December 2026, on one Windows 10 computer (build 19045) with desktop Excel 16.0.20326 and
Chrome 159, in an unpublished production. A workbook with one name was linked with Local file… and its lower
third was on PROGRAM. A script looked at the file every half second. Times run from Enter, or from the save,
to the first moment the new text was seen on PROGRAM, and usually include 1 to 2 seconds of looking.

| How the edit was made | Edits | Reached PROGRAM | Middle | Slowest |
| --- | --- | --- | --- | --- |
| Desktop Excel, AutoSave off, Ctrl+S | 6 | 6 | 5 s | 6 s |
| Desktop Excel, AutoSave on, synced OneDrive folder | 20 | 20 | 125.5 s | 132 s |
| Excel for the web, the same synced workbook | 5 | 0 within three minutes | none | none |

- **Excel for the web:** the file on the computer did not change, and Explorer said "Sync pending". The
  test stopped after five misses in a row instead of twenty. The fifth edit arrived after 257 seconds, while
  the workbook was being opened in desktop Excel.
- **AutoSave:** the fastest took 105 seconds. The file itself changed 100 to 126 seconds after Enter, so the
  wait is Excel's and OneDrive's. NoaCG showed each change within about 6 seconds of the file changing.
- **While linked:** Excel gave no warning about a lock or a read-only file. Activity showed one entrance and
  one update for each save, and nothing played again.

It is one computer and one account. Another network or another OneDrive can differ.

## Two more findings

- **A workbook that is open in Excel cannot be chosen.** Windows' file window says "This file is in use". The
  window belongs to Chrome and Windows, and a page has no setting for it. Once the file is linked it can be
  opened again. The page now says so.
- **The starter workbook** opened without a repair, and Å, Ä and Ö went through to the graphic. Its numbers
  had Excel's green triangles, because every cell is stored as text on purpose: otherwise "2-1" becomes a
  date and "007" becomes 7. The file now tells Excel to leave that check out. Not yet seen in Excel.

## What follows from it

The slowest edit is over the 60 seconds the plan set, and edits from the web were lost, so NoaCG does not
offer Excel Online as a live source. The documentation says what to do instead: desktop Excel with Ctrl+S,
or a Google Sheet.
