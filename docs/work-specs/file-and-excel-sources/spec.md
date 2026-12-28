# More data sources: local files and Excel Online

Issue: [#1507](https://github.com/NoaCG/NoaCG-Studio/issues/1507). Serves `docs/GOALS.md` outcome 7
(data and automation). Parent: [data sources](../data-sources/spec.md), whose model, words (Fill and
Connect), adapters and rules apply here unchanged. Bridge reading a file is
[#2184](https://github.com/NoaCG/NoaCG-Studio/issues/2184)'s second step and is owned here.

## Problem

An operator with a CSV or Excel file on the computer can connect it since #2197. What the issue asked
for beyond that is missing, and the file reader trusts whatever it finds:

- Only the first sheet of a workbook is read. There is no way to pick another.
- Text and JSON files are not offered. Scoring programs often write one of the two.
- Only Chrome and Edge can hold a file, and a reload can ask for permission again.
- An Excel file kept in OneDrive or SharePoint has no route of its own, and nothing tells the operator
  which of today's routes works.
- A file read at a bad moment, or in an older text encoding, can put broken letters or an empty list on
  air ([#4059](https://github.com/NoaCG/NoaCG-Studio/issues/4059), reproduced).

## What exists

Checked on main at c871a7eb.

| The issue asks for | Today |
| --- | --- |
| One confirmed connection fills a graphic; nothing replaced silently | Done, for every source |
| CSV and `.xlsx`, watched | Done in Chrome and Edge (`src/control/fileSource.ts`): looked at every 5 s, read only when size or time moved, 1 MB at most |
| Fill once from a file, as a snapshot | Done: the Connect review's fill button copies the values and connects nothing |
| Hold the last values, say stale, never take | Done, through the Sheet reader. Exceptions: #4059 |
| A filled data template reconnects by Field ID | Done: the template's CSV can be connected as a file |
| Pick a worksheet | Missing |
| Plain text, JSON | Missing |
| A local component that reads the file | Missing. The Bridge reads no data file |
| Excel Online | Missing |

## Owner requirements

- The sources in the issue, through the same connection flow as a Google Sheet (2026-10-19).
- A local file through NoaCG Bridge when it is running, and also without it where the browser can do it.
  Bridge is never required (2026-11-05, #2184).
- Few visible words, usable without technical knowledge (`AGENTS.md`).

- Phases 2 to 4 are approved, at no new cost. Excel Online gets no Microsoft sign-in, only the timing
  test on the owner's computer, later (2026-12-24).

Everything below is **derived** from those.

## What each source needs from outside

| Source | New service, account or secret | Money |
| --- | --- | --- |
| CSV, `.xlsx`, text and JSON files, in the browser | None | None |
| The same files through NoaCG Bridge | None. A new Bridge release | None |
| Excel Online through its OneDrive folder | None for NoaCG. The operator uses the OneDrive program they already have | None |
| Excel Online through Microsoft sign-in | A Microsoft Entra directory and an app registration owned by the owner; for work accounts, in practice also a verified business in Microsoft's partner program | No fee found. Opening the Azure account the registration needs may ask for a payment card |
| Excel Online read with every page closed | All of the sign-in row, plus a secret on the server and stored access to users' files | Server time, small |

## Decisions

- **D1. A file stays one kind of source.** Text, JSON and a chosen sheet extend `file`. The reader,
  lease, Pause, stale rule and write road stay the Sheet reader's. No migration.
- **D2. One text file is one value or one list.** On a graphic with a list field the lines go through the
  parser that Paste rows uses (`pastedCells`). On any other graphic the whole text is one value, without
  its last line breaks, named after the file: `home_score.txt` is offered as "home score" and matches a
  field of that name by the existing rule. Nothing else is guessed; the operator picks the field.
- **D3. JSON uses the evaluator that exists.** The review offers a JSON file's values and lists as it
  does for a JSON address, with the same columns and value formats, through `sourceMapping.ts`. There
  is no second mapping language. The bracket adapter and live candidates stay with addresses.
  - A JSON file source has its own configuration (`v`, `configRevision`, `lists`, `mapping`) and one
    guarded write that updates it, refused when another tab changed it meanwhile. Today a reused file
    source keeps its record as it is (`connectShowSource`), so a second graphic's columns and formats
    would be lost. A later version's record is held read-only, as a connector's is.
  - Paths are `file.<id>.<leaf>`. These assume `external` today and take the kind as an input:
    `sourceMapping.ts` (`projectSource`), `jsonSource.ts` (`projectJson`), `connectorReview.ts` (the
    offers, the plan and the formats), `externalSource.ts` (`readExternalRegistration`, which also wants
    an address), `productionData.ts` (`externalReadOnly`) and the Connect review in `CueEditor.tsx`.
- **D4. A workbook with more than one visible sheet asks.** The review stays open with a **Sheet** list,
  the first visible one chosen. The source stores the sheet's name. When no sheet has that name the
  values hold, and the line says to choose again. The sheet's number inside the workbook is not used: a
  program that writes the workbook anew can give it to another sheet. With one visible sheet, that
  sheet's name is stored without asking. Choosing another sheet makes a new source. A source saved
  before this keeps reading the first sheet.
- **D5. An older page never misreads a newer source.** A tab opened before the update would read the
  first sheet in place of the chosen one. The file handle of a source that uses D2, D3 or D4 is therefore
  kept under a new key in this browser, so the older page finds none. That page would then offer **Choose
  the file…** and take any file with the stored name, so for a chosen sheet the name field holds a text
  no Windows file can have (`scores.xlsx > Results`) and the file's own name goes in a new field. The older page
  refuses every pick. It may hold a free lease for one read turn, as a page without the file does today.
- **D6. The file for the Bridge is chosen on the computer.** The page asks; the Bridge opens Windows' own
  file window, as it does for the vMix media folder. The Bridge keeps the path in its data folder, by
  production and source, because a copied production keeps its source ids. The path is never sent to the
  page, stored in the production or published. The page cannot name a path, so a paired page can read
  only files somebody chose at that computer. Disconnecting the source makes the Bridge forget the path.
  Only the four kinds, 1 MB at most, and never written to. Windows only, like the vMix folder window.
- **D7. The production does not say how a file is reached.** The browser's handle and the Bridge's path
  both belong to one computer. One browser uses one link to a source, the one chosen last there. Two
  browsers or two computers may each have one; the lease lets one read at a time, as today.
- **D8. Bridge hands over bytes, the page reads them.** Parsing, matching and limits stay in one place,
  and a Bridge from this release goes on working when the page learns another format.
- **D9. Excel Online starts with the OneDrive folder.** A file in a synced OneDrive or SharePoint folder
  is a file on the computer, so **Local file…** already takes it. What is unknown is how long an edit made
  in the browser takes to reach the folder. That is measured before anything is promised or built.
- **D10. No Microsoft sign-in in this plan.** The reasons are under "Microsoft sign-in" below.

## Phases

Each phase is one pull request in a fresh thread, landed before the next starts. All of them are on the
playout path, so each also gets the second opinion and the line about a show already on air. An open page
keeps the reader it loaded with, so a show changes only when its production page is reloaded.

### Phase 1: a file is read safely

Landed in #4069. Issue #4059. A repair of what is live, separate from the approval of the rest.

- **Decoding:** the byte order mark (UTF-8, UTF-16 both ways), else UTF-8, else Windows-1252, which is
  used when more of the file's accented letters are broken UTF-8 than whole. A last letter cut in half is
  an unfinished file. One helper for the file source, the rundown import and the Data tab's table import.
- **Settling:** a file that changed, or is read for the first time, is looked at again about half a second
  later and used when its size and time are the same. One that keeps changing is used between two writes,
  so a file written all the time keeps updating the graphic; one that only grows gets about 2.5 seconds
  first. So does one that gets smaller for the first time in a read, or was away: a new file is being
  written. Smaller a second time, or after it grew, it is written all the time. A file found empty must still be so at the next read before it clears anything.
- **A file that is away for a moment (#4595):** Excel saves by deleting the old file and giving a new one its
  name. A file that is not there, or that another program holds, is looked for every half second for 2.5
  seconds before the line says so. After that it is not waited for again until it has been found once. It
  writes and clears nothing meanwhile, and an empty file that was away must be found empty twice again.
  What was known of the file is forgotten when it is away or held, and when this computer has no file chosen,
  also through the Bridge: one with the same size and time may be another. A slow folder and a stopped Bridge forget nothing.
- **Excel cells:** an error cell has no value. Neither has a formula whose result is missing or empty,
  unless Excel marked the result as text: that is a real blank, and clears. (An untyped one reads as `0`
  today.) A keyed field without a value holds. In a list the cell is left empty and the other rows go on
  updating. The source's line names the cells. The rundown import leaves them empty and names them too. A
  CSV cell that is exactly one of Excel's error words is one as well (#4121), and so is such a cell in
  a Google Sheet (#4312). The empty cells a failed formula may have filled, to its right and below it, have
  no value either (#4316). An import at the very end of a list leaves no such cells when it fails, so the
  rows above it are still shown.
- **Lists that would show something wrong do more.** The list keeps what is on air when no row is left
  that its graphic would draw, or when credits lost every name. A schedule row without a time or a
  programme is left out. A credit whose role is lost goes with the names under it, and a ticker line whose
  label is lost no longer takes the label above. Standings hold whole when a heading, or a whole row
  between two teams, is lost.

Criteria: AC-1, AC-2. Environment: cloud worker and GitHub Actions.

### Phase 2: choose the sheet, and text files

D1, D2, D4 and D5. The picker offers CSV, TSV, Excel and text. The dialog's line becomes "Or link a file
on this computer: Excel, CSV or text. It is read again whenever it changes."

As built: the review shows the **Sheet** list only for a workbook with more than one visible sheet, and
such a source is named after its sheet, `scores.xlsx (Results)`. Only sheets with cells are offered, so
not a chart on a sheet of its own. A `.tsv` with a tab in it is split at its tabs. A cell that
is exactly one of Excel's error words has no value in a text file either, and an empty text file is asked
about before it is connected.
Checked once with a real stored file handle in a persistent Chromium profile: a chosen sheet reads on
after a reload with no new choice. The handle was the browser's own storage, not a file from the picker.

Criteria: AC-3, AC-4, AC-6. Environment: cloud worker and GitHub Actions. One check with a real Chrome
file handle in a persistent profile, on the cloud worker.

### Phase 3: NoaCG Bridge reads the file

D6 to D8, in two pull requests, because the page can offer only what a released Bridge can do.

- **3a, the Bridge.** Three routes behind the pairing token and the origin check: one opens the file
  window and answers the file's name and size; one answers a chosen file's bytes, or "unchanged" for the
  size and time the page already has; one forgets a file. On Windows, `/health` lists a `data-file`
  feature. Release it after the other Bridge work in flight, since they share files and the version.
- **3b, the page.** Still one button, **Local file…**. With a paired Bridge that lists the feature it
  opens the Bridge's window, and otherwise the browser's, so Firefox gets local files and Chrome stops
  asking for permission after a reload. When the Bridge is not running, the values hold and the line says
  "Start NoaCG Bridge to go on reading it." Files linked through Chrome before keep working as they are.

Criteria: AC-7, AC-8. Environment: cloud worker, GitHub Actions and the Windows build job, with the file
window replaced by a test double. **On a Windows computer, by the owner or a session the owner allows:**
the real file window, a workbook open and being saved in Excel, and a file on a network share. Those
checks do not hold the landing; until they pass, the release note says they are untested.

### Phase 4: JSON files

D3, with D5's new key. The picker and the dialog's line add JSON. It comes last because it changes the
most code for the fewest known users: a program that writes JSON can already push it (`/patch`) or serve
it at an address.

Criteria: AC-5, AC-6. Environment: cloud worker and GitHub Actions.

### Measurement: Excel Online through the OneDrive folder

It needs no code and no other phase, so it can run at any time. **On the owner's computer, only after a go
for this task:** a workbook in a synced folder, marked "Always keep on this device" and connected with
Local file…. Twenty edits in Excel for the web and twenty in desktop Excel with AutoSave, each timed until
the graphic shows it. Record the median, the slowest and any edit that never arrived.

- **At most 60 s for the slowest:** the documentation gives the steps and the measured time, and the
  Connect dialog's file line names OneDrive. That closes Excel Online for this issue.
- **Slower, or an edit lost:** the documentation says so plainly, and the sign-in route goes to the owner
  as a question, with the figures.

Criterion: AC-9. The 60 s is derived: it is what a Google Sheet takes with every page closed.

**Measured on 25 December 2026** ([the record](evidence/onedrive-latency.md)): desktop Excel with Ctrl+S
took 4 to 6 seconds. AutoSave through OneDrive took 105 to 132 seconds, 20 of 20 arrived. Of five edits in
Excel for the web none arrived within three minutes, so that part stopped there. The second outcome above
applies: the documentation and the Connect dialog say so, and Excel for the web is not offered as a live
source. There is still no Microsoft sign-in (D10); the figures go to the owner, who can reopen that.

## Microsoft sign-in: what it would take

Not planned. Kept here so the question need not be researched again (sources below).

- **How it would work.** The page signs the operator in to Microsoft, asks only for `Files.Read`, and
  downloads the workbook for the same parser. No secret is needed, because the browser holds the
  sign-in. The workbook is read whole: Microsoft's cell-by-cell Excel interface does not support
  personal OneDrive.
- **What the owner must own.** An Entra directory and an app registration, a privacy page and the
  sign-in address registered for the site. A self-hosted NoaCG needs its own registration.
- **What limits it.**
  - The sign-in ends after 24 hours, and the browser goes back to Microsoft to renew it.
  - It reads only while a page is open.
  - `Files.Read` covers the operator's own files. A file somebody shared with them needs a wider
    permission, which Microsoft's default setting reserves for an administrator.
  - An organisation can block an app whose publisher is not verified. Verification is free but needs a
    verified business in Microsoft's partner program.
- **Closed pages** would need NoaCG's server to keep lasting access to users' files. That is a security
  boundary this plan does not cross.
- **"Anyone with the link"** has no supported way in: for OneDrive for Business and SharePoint,
  Microsoft's sharing interface always needs a signed-in user. A direct download address is
  undocumented, so it is not planned.

## Not now

- A local file followed with every page closed: the Bridge would hold the production's data key and send
  the rows itself. Wait for a show that needs it.
- Named Excel tables, `.xls`, `.ods`, files over 1 MB, a whole folder, writing back to a file.
- Calculating formulas. NoaCG shows the result Excel saved.
- Cues made from a spreadsheet (#764), and template rows as a ready `.xlsx` (#2184, item 3).

## Risks

- **Changing a reader that shows already use.** Phase 1 changes what a linked file writes once the page is
  reloaded: a misread name corrects itself, and an error text in a list becomes an empty cell. The Sheet,
  feed and JSON tests must pass unedited. File tests that count time move by the settling delay, and the
  fake file gives bytes in place of text; no other expectation changes.
- **Windows-1252 is a guess.** A file from a system with another code page still shows wrong letters, as
  today; saving as "CSV UTF-8" fixes it.
- **Settling adds half a second** to a changed file's way to air, on top of up to 5 seconds. The figure is
  not yet tried against real scoring programs.
- **The Bridge gains a way to read files.** D6 is the guard, and the second opinion on 3a looks at it
  first.
- **OneDrive decides when it syncs.** NoaCG can say how old the file is, not that OneDrive is behind.

## Acceptance criteria

### AC-1: A name in any usual encoding reads right
`Järvinen` in a CSV saved as UTF-8 with and without a mark, UTF-16 and Windows-1252 reaches the field
unchanged; so does it through the rundown import and the Data tab's import. A UTF-8 file cut inside its
last letter never turns into wrong letters. Layer: Node tests on the helper and the three callers.

### AC-2: A bad moment never reaches air, and a good file never freezes
A file emptied and then written leaves the last good value on air; a file that stays empty clears its
list. A file rewritten every 200 ms still updates the graphic. An error cell and a formula with no saved
result hold a keyed field and leave an empty cell in a list whose other rows update; neither shows as `0`.
A formula that gives a real blank clears its field. The line names the cells. Layer: Node tests with the
fake handle and clock.

### AC-3: The operator picks the sheet
A workbook with three sheets offers the visible ones; the chosen one feeds the graphic, also after another
program writes the workbook anew with other numbers. Renaming or deleting that sheet holds the values and
says to choose again. A source saved by today's build reads the first sheet as before. Layer: Node tests;
the saved-show compatibility test; the local file journey in `e2e/production-data.spec.ts`.

### AC-4: A text file fills a list or one field
Lines reach a ticker in order. `home_score.txt` holding `3` and a line break is offered for the Home score
field as `3`, and nothing else is connected. A value the field cannot hold keeps the last one. Layer: Node
tests; the same journey.

### AC-5: A JSON file connects like a JSON address
The same payload, read from a file and from an address, offers the same values and lists and writes the
same text. A second graphic connected to the same file keeps its own columns and formats, and the first
keeps its. Malformed or half-written JSON writes nothing. Layer: Node tests that run both through one
fixture; the journey.

### AC-6: An older open page writes nothing wrong
With a source from phase 2 or 4, the file reader and the "Choose the file…" check as they were before find
no handle, refuse every pick and write nothing. Layer: a Node test that uses the old key and the old name
check.

### AC-7: The Bridge reads only what was chosen
The read route refuses an id nobody chose, a kind outside the four, a file over 1 MB, a wrong token and
another origin. A disconnected source's file can no longer be read, and choosing a file in a copied
production leaves the original's alone. No answer, log line or production record contains the path.
Layer: Bridge tests in `cli/test/`.

### AC-8: A file through the Bridge behaves like one through Chrome
In a browser with no file access, choose, change, stop the Bridge, start it again: the graphic follows,
holds and follows again with no new choice. An unchanged file sends no bytes. Layer: Node tests with a
fake Bridge; the journey with file access removed.

### AC-9: Excel Online has a measured answer
The timed edits (twenty from desktop Excel, and from the web until five in a row had not arrived) are in `evidence/onedrive-latency.md`, and the documentation says what they showed.
Layer: the record; the owner's computer.

## Sources

Read on 2026-12-24.

- [Excel in Microsoft Graph](https://github.com/microsoftgraph/microsoft-graph-docs-contrib/blob/main/api-reference/v1.0/resources/excel.md):
  business storage only.
- [Download a file](https://github.com/microsoftgraph/microsoft-graph-docs-contrib/blob/main/api-reference/v1.0/api/driveitem-get-content.md):
  `Files.Read` for personal and work accounts, and the route a page must use.
- [Shares](https://github.com/microsoftgraph/microsoft-graph-docs-contrib/blob/main/api-reference/v1.0/api/shares-get.md):
  a sharing link needs a signed-in user on business storage.
- [App consent policies](https://github.com/MicrosoftDocs/entra-docs/blob/main/docs/identity/enterprise-apps/manage-app-consent-policies.md),
  [publisher verification](https://github.com/MicrosoftDocs/entra-docs/blob/main/docs/identity-platform/publisher-verification-overview.md),
  [refresh tokens](https://github.com/MicrosoftDocs/entra-docs/blob/main/docs/identity-platform/refresh-tokens.md),
  [registering an app](https://github.com/MicrosoftDocs/entra-docs/blob/main/docs/identity-platform/quickstart-register-app.md).

No published figure was found for how fast OneDrive brings an edit to the computer, hence the
measurement.

## Phase notes

- 2026-12-24: phase 1 landed (#4069). Phases 2 to 4 approved.
- 2026-12-24: phases 2 (#4202), 3 (#4257, #4263) and 4 (#4275) landed.
- 2026-12-25: the timing test is done. In the same session a linked workbook was open and saved in desktop
  Excel through Chrome with no fault. A workbook already open in Excel cannot be chosen: Windows' file
  window refuses it, and a page cannot change that, so the dialog says what to do. Not checked: the
  Bridge's own file window, and a file on a network share.
