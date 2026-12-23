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

Everything below is **derived** from those and waits for the owner's approval.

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
  parser that Paste rows uses (`pastedCells`). On any other graphic the whole text is one value, named
  after the file: `home_score.txt` is offered as "home score" and matches a field of that name by the
  existing rule. Nothing else is guessed; the operator picks the field.
- **D3. JSON uses the evaluator that exists.** The review offers a JSON file's values and lists as it
  does for a JSON address, with the same columns and value formats, through `sourceMapping.ts`. There
  is no second mapping language. Paths are `file.<id>.<leaf>`, so the evaluator takes the prefix as an
  input instead of assuming `external`. The bracket adapter and live candidates stay with addresses.
- **D4. A workbook with more than one visible sheet asks.** The review stays open with a **Sheet** list,
  the first one chosen. The source stores the sheet's name and its id inside the workbook. A read looks
  for the name, then for the id, so a renamed sheet is followed and a workbook written anew by another
  program still matches. When neither is there the values hold and the line says so. A source saved
  before this keeps reading the first sheet.
- **D5. An older page never misreads a newer source.** A tab opened before the update would read a text
  or JSON file as CSV, and the first sheet in place of the chosen one. The file handle of a source that
  uses D2, D3 or D4 is therefore kept under a new key in this browser. The older page finds no handle,
  says "this computer has not chosen the file" and never takes the lease.
- **D6. The file for the Bridge is chosen on the computer.** The page asks; the Bridge opens Windows' own
  file window, as it does for the vMix media folder. The Bridge keeps the path in its data folder under
  the source's id. The path is never sent to the page, stored in the production or published, and the
  page cannot name a path, so a paired page can read only files somebody chose at that computer. Only
  the four kinds, 1 MB at most, and never written to.
- **D7. The production does not say how a file is reached.** The browser's handle and the Bridge's path
  both belong to one computer. A computer has one link to a source: choosing it one way drops the other.
- **D8. Bridge hands over bytes, the page reads them.** Parsing, matching and limits stay in one place,
  and a Bridge from this release goes on working when the page learns another format.
- **D9. Excel Online starts with the OneDrive folder.** A file in a synced OneDrive or SharePoint folder
  is a file on the computer, so **Local file…** already takes it. What is unknown is how long an edit made
  in the browser takes to reach the folder. Phase 4 measures that before anything is promised or built.
- **D10. No Microsoft sign-in in this plan.** The reasons are under "Microsoft sign-in" below.

## Phases

Each phase is one pull request in a fresh thread, landed before the next starts. All of them are on the
playout path, so each also gets the second opinion and the line about a show already on air. Phases 2 and
3 do not depend on each other's code, but both change the Connect review, so they run in order.

### Phase 1: a file is read safely

Issue #4059. A repair of what is live, so it needs no approval of this plan.

- **Decoding:** the byte order mark (UTF-8, UTF-16 both ways), else UTF-8 when valid, else Windows-1252.
  One helper for the file source, the rundown import and the Data tab's table import.
- **Settling:** a changed file is looked at again about half a second later and used only when its size
  and time are the same. If it is still moving, the last good rows stand and the next read tries again;
  three such reads in a row are missed reads. A file found with no bytes must still be so at the next
  read before it clears anything.
- **Excel cells:** an error, or a formula with no saved result, has no value. A keyed field holds; a list
  that contains one holds whole. The source's line names the cell.

Criteria: AC-1, AC-2. Environment: cloud worker and GitHub Actions.

### Phase 2: choose the sheet, text and JSON

D1 to D5. The picker offers CSV, TSV, Excel, text and JSON. The dialog's line becomes "Or link a file on
this computer: Excel, CSV, text or JSON."

Criteria: AC-3 to AC-6. Environment: cloud worker and GitHub Actions. One check with a real Chrome file
handle in a persistent profile, on the cloud worker.

### Phase 3: NoaCG Bridge reads the file

D6 to D8, in two pull requests, because the page can offer only what a released Bridge can do.

- **3a, the Bridge.** Two routes behind the pairing token and the origin check: one opens the file window
  and answers the file's name and size; one answers a chosen file's bytes, or "unchanged" for the size
  and time the page already has. A `data-file` feature in `/health`. Release it after the other Bridge
  work in flight, since they share files and the version number.
- **3b, the page.** With a paired Bridge that has the feature, **Local file…** goes through the Bridge
  when the browser cannot hold a file, and a second button, **Choose with NoaCG Bridge…**, is there when
  it can. The existing "Allow" and "Choose the file…" states work for both. When the Bridge is not
  running, the values hold and the line says "Start NoaCG Bridge to go on reading it."

Criteria: AC-7, AC-8. Environment: cloud worker, GitHub Actions and the Windows build job, with the file
window replaced by a test double. **On a Windows computer, by the owner or a session the owner allows:**
the real file window, a workbook open and being saved in Excel, and a file on a network share. Those
checks do not hold the landing; until they pass, the release note says they are untested.

### Phase 4: Excel Online through the OneDrive folder

First measure, then decide. **On the owner's computer, only after a go for this task:** a workbook in a
synced folder, marked "Always keep on this device" and connected with Local file…. Twenty edits in Excel
for the web and twenty in desktop Excel with AutoSave, each timed until the graphic shows it. Record the
median, the slowest and any edit that never arrived.

- **At most 60 s for the slowest:** the documentation gives the steps and the measured time, and the
  Connect dialog names OneDrive in the file line. That closes Excel Online for this issue.
- **Slower, or an edit lost:** the documentation says so plainly and the sign-in route goes to the owner
  as a question, with the figures.

Criterion: AC-9. The 60 s is derived: it is what a Google Sheet takes with every page closed.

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

- **Changing a reader that shows already use.** Phase 1 changes what a linked file writes. Only file
  sources are affected; Sheets, feeds and addresses keep their code path, and the existing file tests
  must pass unedited, apart from the fake file giving bytes in place of text.
- **Windows-1252 is a guess** for a file with no mark that is not valid UTF-8. A file from a system with
  another code page still shows wrong letters, as today; saving as "CSV UTF-8" fixes it.
- **A half-second look adds half a second** to a changed file's way to air, on top of up to 5 seconds.
- **The Bridge gains a way to read files.** D6 is the guard, and the second opinion on 3a looks at it
  first.
- **OneDrive decides when it syncs.** NoaCG can say how old the file is, not that OneDrive is behind.

## Acceptance criteria

### AC-1: A name in any usual encoding reads right
`Järvinen` in a CSV saved as UTF-8 with and without a mark, UTF-16 and Windows-1252 reaches the field
unchanged; so does it through the rundown import and the Data tab's import. Layer: Node tests on the
helper and the three callers.

### AC-2: A bad moment never reaches air
A file emptied and then written, a file still growing, an error cell and a formula with no saved result
each leave the last good value on air. A file that stays empty clears its list. The line names the cell.
Layer: Node tests with the fake handle and clock.

### AC-3: The operator picks the sheet
A workbook with three sheets offers the visible ones; the chosen one feeds the graphic. Renaming it keeps
the connection, a workbook written anew with other ids matches by name, and deleting it holds the values
and says so. A source saved by today's build reads the first sheet as before. Layer: Node tests; the
saved-show compatibility test; the local file journey in `e2e/production-data.spec.ts`.

### AC-4: A text file fills a list or one field
Lines reach a ticker in order. `home_score.txt` holding `3` is offered for the Home score field and
nothing else is connected. A value the field cannot hold keeps the last one. Layer: Node tests; the same
journey.

### AC-5: A JSON file connects like a JSON address
The same payload, read from a file and from an address, offers the same values and lists and writes the
same text. Malformed or half-written JSON writes nothing. Layer: Node tests that run both through one
fixture.

### AC-6: An older open page writes nothing wrong
With a source from this phase, the file reader as it was before the phase finds no handle, writes nothing
and leaves the lease to the newer page. Layer: a Node test that uses the old key.

### AC-7: The Bridge reads only what was chosen
The read route refuses an id nobody chose, a kind outside the four, a file over 1 MB, a wrong token and
another origin. No answer, log line or production record contains the path. Layer: Bridge tests in
`cli/test/`.

### AC-8: A file through the Bridge behaves like one through Chrome
In a browser with no file access, choose, change, stop the Bridge, start it again: the graphic follows,
holds and follows again with no new choice. An unchanged file sends no bytes. Layer: Node tests with a
fake Bridge; the journey with file access removed.

### AC-9: Excel Online has a measured answer
The forty timed edits are in `evidence/onedrive-latency.md`, and the documentation says what they showed.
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

No published figure was found for how fast OneDrive brings an edit to the computer, which is why phase 4
measures it.

## Phase notes

None yet.
