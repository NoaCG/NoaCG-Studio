# Creator checks graphics without noacg.studio

Part of NoaCG Creator, run issue #4011. Risk class: raised from
significant to high risk (Risky in `docs/plan-runs/known-traps.md`), because it decides which version of the
checks a result belongs to.

## Problem

Every check of a graphic opens `https://noacg.studio/bridge` in a hidden Chrome or Edge. When that page cannot
be reached, nothing is checked: Creator says "Not checked yet" and tries again every minute, and templates,
packages and graphics from an SVG cannot be made at all. That happens without internet, on a network that
blocks the site, and while the site is down or refuses the browser.

An agent needs the internet itself. So without any internet this is for a person's own work: templates,
edits by hand, tables, Tune and exports. With internet but without noacg.studio it is for everything.

## Requirement (week plan of 27 December 2026)

Creator carries a checking page and uses it when noacg.studio cannot be reached. The result says which one was
used. "Done" and "Needs attention" are the same as online, for all templates and for a set of broken graphics.
Signing in and "Add to Studio" still need the internet and say so. Everything below is derived from that.

## What was measured on 27 December

- The page is 61 files of its own and 34 font files with their licences: 7.3 MB on the disk, 2.4 MB compressed. Creator's
  Windows installer is 123 MB.
- With those files handed to the browser under the address `https://noacg.studio`, and the network of the
  machine switched off, `scaffold`, `validate --screenshots` and `doctor` work, with the ordinary findings.
- An unreachable address fails in under half a second. A network that swallows requests takes the whole time
  limit, today 30 seconds. A refusal (HTTP 403) is answered at once, but the command still waits 30 seconds.
- **An old page is wrong about new graphics.** Ten graphics made with today's page were checked with the page of
  12 December. All ten were refused (`unsafe-js-network`), because that page does not know a part that every
  graphic carries since then. It also rewrote the generated files without the newer CasparCG part, and one
  layer number in the manifest stayed changed after today's page had checked the graphic again.
  The page of 26 November did the same.
- **Headers count.** The site answers with a `Content-Security-Policy`, and the frames inside the page inherit it. A
  graphic that submits a form to another address fails its check on the site, and passed with the same files served
  without that header (found by the review).
- **A file of the page that fails to load leaves no trace.** With the fonts of the site refused after the page was ready,
  a graphic without its font files was called good. That is so today as well.

That an old page is wrong decides the design. A page that only comes with the installer would be right on the day of
the release and wrong some weeks later, for everybody who did not update.

## Decisions

- **D1. Creator keeps the newest page, and the installer brings the first one.** The site publishes a list of the
  page's files. After each `noacg` command that used noacg.studio, and at its start, Creator compares the page there
  with the kept one and fetches a new one in the background.
- **D2. The site comes first, always.** The kept page is used only when noacg.studio cannot be reached: the
  connection fails, the answer is no success, no answer came after 8 seconds, or the page is not ready 15 seconds
  after the start. Without a usable kept page the limits stay as they are. A site that is reached and speaks a newer
  protocol is not "cannot be reached": the command says that it needs an update, as today.
- **D3. The same answer as from the site.** The browser gets the kept files under the address of the site, from the
  same contained context, with the headers that `vercel.json` gives that page. No server, no port, and nothing in
  the page has to know.
- **D4. It belongs to the command, behind a setting.** `NOACG_KEPT_PAGE=<folder>` names the folder that holds the kept
  pages, each under its commit, and the note of R1. Creator sets it for its own checks, for templates and for the tools of
  the agent. The npm package does not carry a page, and without the setting nobody gets a kept page.
- **D5. What goes into a library is checked by the site.** `save`, and `pack` with `--save` or a share, never use
  the kept page and fail with today's sentence. The MCP `save` refuses it too.
- **D6. The result says it, and keeps it.** In Creator the words "Done" and "Needs attention" stay, and a quiet line says
  "Checked without noacg.studio, with the page of 27 December". It is stored beside the result of those files, so it
  also stands under an edit without a message, and after a restart, Undo and Redo. A template that was only added is NoaCG's own
  and shows no result, so also no line, until its first edit.
- **D7. No second check later.** When the site is back, nothing runs by itself. The next change is checked with
  the site, and "Add to Studio" always is.

## The rules

These decide what counts as checked. Each has a test.

- **R1. Never older than the last one.** With the setting, the command notes the commit and the build date of the site's page
  each time it opens it, in one small file for each address in the folder. Creator notes it too, when the site's list arrives.
  The command reads that note each time before it opens a kept page, and
  takes only one with that commit or with a later build date. Without a note, any kept page will do. When none
  fits, the graphic stays "Not checked yet", as today. One place in the code holds this for checks, templates, exports and
  the agent's tools, so a fetch that keeps failing never lets a computer drift behind.
- **R2. Whole or not at all.** When the command opens a kept page, every file has to have the size and the sum in the list.
  If one has not, there is no kept page.
- **R3. Only what the list names.** A request is answered from the list, never from a path made of what a graphic asked for.
  Anything else at that address is 404. Nothing comes from the network, so two versions never mix.
- **R4. Only for its own address.** The kept page notes where it came from, and is used only when `NOACG_URL` is that address.
- **R5. A page that breaks off judges nothing.** When a request of the page to the site's own address fails at the
  connection, or is answered with 403, 429 or 5xx, the command stops with "could not be reached" before it writes
  anything. A 404 stays a finding about the graphic. What was cancelled does not count, nor what the command refuses itself:
  `/api/`, and every request that is not a GET. This holds with and without the setting.
- **R7. A session never stays on a kept page.** An MCP session that opened a kept page, or whose page broke off, opens the
  page anew with its next call: the site first, then R1.
- **R6. The verdict names its page.** With the setting, the command says on stderr which page it used, the site's or the
  kept one, with commit and date. `validate --json` and `doctor` have `page: { from: "site" | "kept", commit, made }`. An answer
  of the agent's tool that rests on the kept page says so in its text.

## The parts

1. **The list, on the site.** `scripts/write-bridge-files.mjs` runs after `write-version.mjs` in `build` and `build:vercel`
   and writes `/bridge-files.json`: `{ v: 1, bridge: 1, commit, made, files: [{ path, bytes, sha256, headers }] }`,
   for the page, `version.json`, every file the page can load according to Vite's manifest, lazy ones too, the bundled fonts
   with their licences, and the licences of the code in it. Each file's headers are read from `vercel.json`, with the one that Vercel adds itself. The script checks its own
   result and fails the build when a file is missing. It is data only. It lands first and alone, because it
   changes the site's build.
2. **The command.** `cli/src/keptPage.ts` for R1 to R4, and the lines in `bridgeClient.ts`, `browser.ts` and `mcp.ts` for D2, D5 and R5 to R7.
3. **Keeping it.** `creator/src/page.mjs` reads the list, fetches into a new folder, compares each sum
   and size. It refuses a path that leaves the folder, more than 200 files or more than 30 MB, and a protocol that
   this version does not speak. Only a whole page is renamed into its place. The one before it stays until the next start, because a
   check can be reading it. The window's own network functions fetch it, so the proxy of the computer is used.
4. **The installer.** `package-window.mjs` calls the same function against noacg.studio. `--without-page` leaves it out
   for the tests that do not need it. A release without a page is refused. At the first start of a
   version Creator puts that page beside the kept ones. The size and `Licences.txt` of the program change with it.
5. **The window.** The quiet line in the state of the graphic and in the message, the sentence for templates without a connection, and
   one sentence in Privacy: Creator keeps a copy of the page on this computer. Agreed with the thread that owns
   `creator/app/ui` and `workbench.mjs`, and built last.

## What stays unchanged

- The check itself, its rules, its containment and what it writes. Chrome or Edge is still needed.
- With noacg.studio reachable, every check uses it, with the same verdict, findings and files.
- Nothing of a graphic leaves the computer. The list and the files are read without a sign-in.
- Ask and Auto, the sign-in, "Add to Studio", existing projects, and the `noacg` command without the setting. The one
  exception is R5, which repairs the silent loss of fonts there too (`docs/AGENT_CLI.md` gets a line).

## Failure cases

| Case | What happens |
| --- | --- |
| No kept page, or a damaged one | As today: "Not checked yet", again every minute |
| The fetch breaks off, a sum is wrong, the disk is full | The page before stays. The next check asks again |
| A deploy during the fetch | A sum differs, so nothing is taken |
| The site changed and its new page could not be fetched | R1: "Not checked yet" while the site cannot be reached |
| A graphic from somebody else, made with a newer page, on a computer whose page is older | It can be refused wrongly, and its generated files lose what the older page does not know. The date in the quiet line is the hint. Accepted, because it needs a computer that has not reached noacg.studio since that page |
| The site refuses the browser but answers the interface | Checks use the kept page. A save says that it could not be checked |
| Two checks at once | Each reads a whole page into memory when it opens it, and the note is replaced in one step |
| The connection breaks during a check | R5: "Not checked yet", nothing is written, and the next try can use the kept page |
| The site comes back during a conversation | R7: the next call of the agent's tools uses it |

## Acceptance

### AC-1: The same result without the network
For every design of every type, and for at least nine broken graphics (network use, a form sent to another address, an exit that
does not end, text out of the frame, text too small, a script that throws, a script that never ends, an unreadable definition, a file that is
missing), the check with the network off gives the same verdict, findings and files as with the same page from the site. The
two pages have the same commit: when a deploy comes between them, the test fetches again and starts over.
Layer: `creator/test/page.mjs`. The whole list once before the part lands, a fixed sample of twelve designs and all broken ones in
"Creator agent test".

### AC-2: It is the page that the last check used
After a check with a new page on the site, the kept page has its commit. A broken, incomplete, oversized or escaping list or file
changes nothing. When the list arrives and the files do not, the older page is not used (R1). A file that was damaged later (R2), a
request that the list does not name (R3) and another address (R4) are refused. A session that began on the kept page uses
the site once it is back (R7). A session that started before a newer page of the site was used refuses the older kept one (R1). Layer: Node tests with a server of their own.

### AC-3: The site comes first
Reachable: the kept page is never read. Refused, silent, broken and 403: it is used, ready within 20 seconds
of the start of the command. A font, and a lazy part, that break after the page is ready end the check before anything is written (R5).
A graphic that asks for a picture under `/api/` is judged, not tried for ever.
Layer: tests of the command with a server of their own and a browser.

### AC-4: The library needs the site
`save`, `pack --save` and the MCP `save` refuse without the site although a kept page is there. Signing in and "Add to
Studio" say that they need the internet. Layer: tests of the command, and the walk through the window.

### AC-5: A person sees what happened
In the window without noacg.studio: a template is added, an edit is checked, "Done" and "Needs attention" show with the
quiet line, also without a message, after a restart and after Undo, and nothing says "Not checked yet". Layer: `creator/test/window.mjs`.

### AC-6: The installed program has it
The installed program, never started before, checks a graphic without noacg.studio. The download grows by less than
4 MB. Layer: "Release NoaCG Creator", on Windows and the Mac.

### AC-7: The list is right
Every file in the list exists in the build with that sum, also in a build whose references are pinned to a deployment, and the page
works from those files alone. Layer: the script itself in both builds, a Node test, and AC-1. The release compares the list in production.

## Not in this part

- Checks without Chrome or Edge.
- The kept page for the `noacg` command of everybody, and using it to make checks with the site faster. It would save
  about 2 MB per check and is worth a look later.
- Pictures of the templates without a connection.
- A second check by itself when the site is back.

## Risks

- **The list says something else than the site.** It comes from the same build and the same address as the page that
  Creator already runs in its contained browser today, so it adds no new trust.
- **Traffic.** One fetch of 2.4 MB for each deploy that a person's checks meet. Each check loads about that much today.
- **Way back.** Without the setting the command is as before, except for R5. Taking the list off the site leaves the page of the
  installer in use, and the check with the site untouched.

## Other ways that were looked at

- **Only the page of the installer** (the first recommendation). It judges new graphics wrongly some weeks later, as
  measured above.
- **Only the kept page.** The installer would not grow, but a computer that never reached noacg.studio would have none.
- **A copy of the checks as a program of its own.** There would be two validators, against the parent spec.
