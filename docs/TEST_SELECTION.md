# Test selection: what runs for a change, and why that is enough

Written 2026-09-04 to the owner's ask: *"truthful timing and intelligent test selection, not simply
adding more runners to compensate for waste. We should never trade away safety, but 'run everything
just in case' should not be the default."*

This is the contract for the first half. `docs/VERIFICATION.md` owns the procedure - which suite to
run and how to read a run; this file owns the QUESTION BEHIND IT: given a change, which specs does
the gate believe it has to run, and what is the argument that the ones it skips are safe to skip.

The mechanism is `scripts/e2e-affected.mjs`. It is a pure function of a changed-file list, so every
claim here can be checked by calling it, and `scripts/e2e-affected.test.mjs` pins the ones that
matter. The rule the whole thing rests on is stated once:

> **A spec that the plan does not select must not be breakable by the change.** Every entry in this
> contract is a claim of that shape, and where the claim cannot be made honestly, the rule
> escalates. The script fails TOWARD running more: a path no rule recognises runs everything.

## Where the map lives: in each spec's header

Since 2026-09-27 the spec-to-source map is not a list. Each `e2e/*.spec.ts` declares in its leading
comment block what it covers (`// covers: <glob>, ...`, optional `// focus`, or
`// covers: none - <why>`), and `scripts/e2e-lists.mjs` builds the map from those headers; the
grammar is in `docs/VERIFICATION.md` "E2E is TIERED". The old hand-kept list was touched by 40 of
the 344 landings from 2026-09-06 to 2026-09-27, second only to the generated rule index, because the root rule made every project
write into it. Adding or re-mapping a spec now edits that spec only.

What stays central in `scripts/e2e-affected.mjs`, each for a reason no spec header can carry:

| central rule | why it is not in a spec header |
|---|---|
| `CORE` | the shared foundations whose change runs the full suite. The claim is "most specs", which is a fact about the file, not about any spec. |
| `IGNORE` | files no spec can observe. There is no spec to hold them. |
| `CATALOG_TRIGGERS` | raise the catalog calibration gate, a separate Playwright config over the whole catalog: one flag, not a spec a header could name. |
| catalog reach (`checkoutCatalogReach`) | the source the catalog specs render through, read off their Node imports and their in-page `import('/src/...')` calls. A file in it raises the catalog gate whatever else the plan does. Under sprint focus an escalation raises the gate unless every escalating file is a `src/` module outside that reach; a file the walk cannot see (a dependency manifest, the build config, a `public/` asset, an unknown root file) or an unknown reach raises it. |
| `CENTRAL` (`cli/`, `.claude-plugin/`, `benchmarks/agent/`) | source that is known and selects NO spec. Without the row it would read as unmapped and escalate. |
| `CONFIGURED_FULL` (`scripts/e2e-lists.mjs`) and the configured toolchain (`configuredToolchain`) | the configured suite's shared ground (its helpers, live config, `supabase/`, the workflows and actions that run it, dependency manifests, the planner and verdict) selects every configured spec, not one spec's sake. Every other configured selection is in a configured spec's header. |

Every row of the old map that named a spec moved into those specs' headers, the wide ones included.
`src/templates/**` is now written in 53 headers and the wizard directory in 40. That was a judgement,
not an accident: each line is a true fact about its spec (it enumerates the catalog, it walks the
wizard), the glob is a directory that does not churn, and keeping the widest rows central would have
left exactly the rows new specs most often join as the shared file everyone edits. The one cost is
the list of files split out of the production page, which used to be one constant
(`PRODUCTION_PAGE_PARTS`) spliced into four rows and is now a brace glob in ten headers; a part
split out later has to be added to the headers that should follow it.

The move changed no plan. `node scripts/e2e-plan-compare.mjs --sweep` ran the old planner at
`origin/main` and the header-built one over the last 50 landings, every unmerged branch and all
8140 paths git has ever recorded, with and without sprint focus, and every plan was identical.

The build refuses what the list used to let through silently (`auditSpecHeaders`, run by
`scripts/e2e-affected.test.mjs`): a spec with no `covers:` line, a glob or exclusion that matches no
file, a central rule naming a spec that does not exist, and a malformed header, named by file and
line. Sixteen specs say `covers: none` today: they were selected by no source path before the move
either, and their headers say why.

## The traced half: what each spec really executes

The headers are what a person believes a spec depends on. Since 2026-10-10 the plan also asks what
the browser actually ran. Each nightly records, per spec, which source files had a function
execute (V8 function coverage, `e2e/_trace.ts`), and lands the result as
`scripts/e2e-traced.json` through a bot pull request (`bot/e2e-traced`, regenerated and
force-pushed each night, never merged by hand). `scripts/e2e-traced.mjs` has the mechanism.

A pull request that changes the browser tests or the recorder also runs with the recorder on, and
so does main's second run of a failed spec (`recordsBeforeLanding`). Its record is thrown away: the
point is that a test the recorder cannot follow is red before it lands. The tests take 8 to 10%
longer.

The planner adds the specs the map names for a changed file to those the headers name. It never
removes one, and it never makes an unknown file look mapped: an unmapped path still escalates.

| the map | what the plan does |
|---|---|
| fresh, file executed by fewer than half the traced specs | adds those specs, and says which ones it added |
| fresh, file executed by more than half (`BROAD_SHARE`) | escalates like core (the focus set under sprint focus) and names the file; `BROAD_ESCALATES` switched off keeps only its covers selection |
| missing, unreadable, or older than `MAX_AGE_DAYS` (3) | escalates every file that would have asked it, and the CI plan annotates the run with the reason |
| `cli/` and other CENTRAL source | never asked: the browser cannot see it |

Why it exists: #927 changed `src/templates/importedDesign/svg.ts`, which
`editor-fidelity-trim.spec.ts` runs through its SVG drop, and the spec's header did not list it. Its
plan never ran the spec and `main` went red. With the headers as they were then, the traced map adds
that spec (`docs/work-specs/e2e-traced-selection/evidence/`).

Why executed, not loaded: the app imports most of `src/` eagerly, so every spec loads 600 or more
of its files. A load map would select nearly the whole suite for any change.

Why broad files escalate: a file most specs execute is one whose change can break most specs, and
its header rarely says so (`CanvasGuides.tsx` runs in 213 of 241 traced specs and its header named
1). Broad files kept their headers from 2026-10-10 to 2026-10-31 to save cost: replayed over 150
landings with sprint focus, the narrow union cost +13% planned test-minutes and escalating broad
files +25%. The cicd-improvement ci04 row reversed that as safety work; its evidence
(`docs/work-specs/cicd-improvement/evidence/phase-ci04.md`) has the remeasured cost.

What the map cannot see stays the headers' job: files a spec reads from Node (a baseline, a
fixture), what the dev server's own handlers run, and pages a spec opens in a context of its own.

## What runs, per kind of change

Measured against the table of 2026-09-04 (147 specs, 99.7 minutes) with the shared-change set
standing in for a full escalation, which is how CI runs it. "Focus set" below is that set: the
specs whose header says `// focus`, the journeys a change to shared or uncertain code must run
before merging (55 specs and 36.9 minutes when measured; 76 specs and 68.6 minutes on 2026-10-11).
Since 2026-10-12 it is the planner's default on every pull request and merge group, with no
environment variable to set; `--full-escalation` asks for the whole suite instead, and main's full
run is unaffected. Its membership review, with a reason per entry, is owed
(`docs/work-specs/e2e-suite-budget/evidence/selection-audit.md`).

**Every product change also plans the critical journeys** (the twelve `// critical:` specs, 4.9
measured minutes; cicd-followup cf12, #1895). A product change is one that touches a file the offline
app can observe: past the ignore list, and outside `docs/`, `*.md`, `e2e/`, `scripts/`, `cli/`,
`benchmarks/`, `.claude-plugin/` and the Playwright configs (`isProductFile` in
`scripts/e2e-affected.mjs`). They join the plan beside what the rows below select, as a safety net and
not instead of them; the plan is a set, so a journey the change already selects runs once, and a
shared-change or full plan already holds them all. The plan JSON's `critical` field and the
`Critical journeys` annotation on the plan job say what the rule added and the shard count without it.

| A change to | plans | why that is enough |
|---|---|---|
| a doc, any `*.md` | nothing | no spec reads one. The carve-out is `docs/svg-samples/`, which three specs load as fixtures, so those three run. |
| `.github/` | nothing | Playwright drives a local dev server and never opens a workflow file. Its real gate is `check:workflows` in `npm run build`, which validates every workflow and composite action against the Actions schema. Running specs could not catch a workflow fault, so running them buys nothing. |
| `.claude/`, `.codex/`, `.agents/`, `.agent-workflows/` | nothing | the agent harness. Same argument as `.github/`, and the same evidence: five tracked non-markdown files across all four, every one of them configuration for the tools a session runs rather than for the product a spec drives. |
| `scripts/*.test.mjs` | nothing | a test cannot change the thing it tests, and each of these is named in the `node --test` block of `npm run build`, so it has a gate that runs on every change. |
| `scripts/` otherwise | nothing, except the named suite-critical files and every module the dev server loads, which plan their headers or escalate | local tooling the app never loads. **The exception list is load-bearing**: `dev-port`, `port-registry`, `e2e-runs`, `e2e-workers`, `build-player-host`, `e2e-affected` and `e2e-lists` are imported by the Playwright configs or by globalSetup, so a fault in one breaks every spec rather than one flow. They escalate. Measured the hard way on 2026-08-06: a rewrite of `e2e-runs` produced `mode: none` and a green gate that ran zero specs. The dev server's own modules are not listed: everything `vite.config.ts` imports, followed through their imports (`importClosure`), is read off the code, so a new plugin is covered with no edit (#957). |
| a script the spec jobs' setup action runs (`npm ci` or `npm run postinstall` in `.github/actions/node-modules`: `dev-port`, `gen-video-font-css`, `build-player-host`, their imports, and what they load or build by a path joined onto the repo root: `src/video/videoFonts.ts`, `player-host/`) | the critical journeys as a smoke set, plus the catalog gate, beside its own headers | a fault in one fails every shard and the catalog job before their first spec, so any one spec detects it, as for a Playwright setup module (#1334). Read off ci.yml, the actions its spec and catalog jobs use and package.json (`setupActionScripts`), so a script added to the chain is covered with no edit. Until #3308 `gen-video-font-css` planned nothing and `build-player-host` three specs and no catalog gate. |
| a module the dev server loads | its own rules, plus the catalog gate unless `DEV_SERVER_OUTSIDE_CATALOG` names it | the catalog tripwire starts `npm run dev`, and what it reads of that server is the `/app` page, the `src/` modules the specs import there and `/api/ai/config`, which its globalSetup (the offline guard) fetches. `app-clean-url` (which file `/app` is), `site-nav` (its HTML transform runs on app.html), `aiDevPlugin` and `apiRouteTable` raise the gate. `meDevPlugin`, `dataDevPlugin` and the public-page renderers (`catalog-pages`, `svg-files`, `whats-new`, `roadmap`, `agent-prompt`) are exempt by name: no catalog spec or setup calls /api/me or /api/data or opens a public page. A new plugin raises the gate until someone exempts it (#3303). |
| a file imported `?raw` | its own headers plus everything its importer plans | the text is inlined into the importer (the SVG runtime into `svg.ts`, GSAP and Lottie into every document), and the traced map never sees a string module run (#1138). |
| a file a spec reads by path or opens by route (a fixture, `output.html`, a font, a `scripts/` file a spec imports) | whatever its own rules plan, plus every spec that reads it | read off each spec and e2e module it imports (`readerIndex`): `new URL(..., import.meta.url)`, path-shaped string and template literals, and a root page's route (`/output?production=...`). Asked before IGNORE, so `scripts/fixtures/` is covered. It only adds: an unmapped fixture still escalates, and a path assembled at run time is not seen (cicd-improvement ci05). Before it, `output.html` planned 1 spec while 15 open `/output`. A module a spec loads counts as read: by its dev-server URL inside `page.evaluate` (`import('/src/store/templateStore.ts')`) or by an extensionless import (`'../src/control/playoutProtocol'`). That added 1,740 spec-to-module links no `covers:` line held, over 201 specs and 100 modules (cicd-followup cf11, #1921). A test fails when such a URL names no file, so a moved module cannot leave its readers behind. |
| one `e2e/*.spec.ts` | that spec | the median spec is 0.5 minutes and the heaviest 5.0, so this is usually the cheapest plan the gate can produce. |
| `e2e/_*` (shared helpers) | the specs that import it, directly or through another helper, plus the catalog gate when a catalog spec does; the focus set or full suite only for a helper a config loads (`_offline-guard`, `_trace`), one such a helper imports (`_env-probe`), or one nothing imports | a helper is Node code its importers load, so it can move only them (`helperReach`). Until #994 every helper escalated, and under sprint focus `_ografParity.ts` ran none of its three importers. The broad ones stay broad: `_create.ts` plans 121 specs. |
| `e2e/configured/**` | nothing here | see "the configured tier" below. |
| a wizard step | 37 specs, 36.2 min | the wizard rule names the surfaces the wizard specs drive, plus the components that MOUNT the shared pickers. Wide because the wizard IS the primary creation flow, not because nobody looked: `src/components/AGENTS.md` carries the per-surface split and the specs' own headers name the exceptions individually. |
| one catalog design | 46 specs, 45.6 min, plus the catalog calibration gate | the pack specs ITERATE the catalog, so a design added, renamed or re-declared changes what they assert. Six of them were reachable from no template path at all until 2026-08-08, and ten designs landed green because of it. |
| a shared foundation (`src/store`, `src/model`, `src/preview`, `src/validation`, the app shell, the router, `src/styles`, `package-lock.json`) | the focus set (55 specs, 36.9 min) under sprint focus, plus the specs the file's own `covers:` headers name (since cicd-improvement ci11: `src/model/project.ts` dropped `save-transaction.spec.ts`, the one spec that fails on the #1402 regression), plus the specs that read or load the file (since cicd-followup cf11, #1921: `src/store/videoProjectStore.ts` dropped `video-hyperframes.spec.ts`, which loads that store and asserts on it; `app.html` is the one exception, because every spec opens it; a catalog spec among them raises the catalog gate), plus the catalog gate unless the catalog reach proves the file outside it (`src/styles` is; `src/model/easings.ts`, `src/preview/composeDocument.ts` and `package.json` are not); the full suite and the catalog gate otherwise | genuine fan-out. Each is imported by most of the app, so no smaller claim can be made honestly. |
| a renamed file | both its old and its new path | `git diff --name-only` printed only the new path, so a file moved out of `src/preview/` planned what its new home selects (3c64200e3). |
| `src/components/spaceKey.ts` | the focus set under sprint focus, plus the specs its headers name | keyboard ownership for every surface; `ESCALATES_WITH_HEADERS` lets a header add a spec and never cancel the escalation. |
| a path no rule recognises | the focus set under sprint focus, plus the catalog gate unless it is a `src/` module outside the catalog reach; the full suite otherwise | the safe direction. It is also a REPORT: the plan names every unmapped file, and a file that keeps appearing there is a missing `covers:` line, not a fact of life. |
| only the WORDING of a `.tsx`, `.jsx` or `.html` file, or only the PAINT of classes in a `.css` file | the specs whose source or helpers name the old or new wording (or the class), plus covering specs with screenshot baselines, plus covering specs that measure geometry when the wording grew | words can only break a spec that reads them, or a fit when they get longer. `scripts/e2e-affected-copy.mjs` takes this path only when the code left once the words are set aside is token-for-token identical and every word kept its place; a changed condition, handler, test id, class, compared, indexed or called-with string, a moved label, a non-paint CSS property, or anything its scanner cannot follow plans as before. Never for `src/templates`, `src/blocks`, `src/assets` or plain `.ts`. A spec's regex literal that holds literal wording (`/save/i`) is run against the old and new wording, as Playwright would match it, not compared as a phrase (ci05). Measured on the 2026-10-07 wizard copy rows: `claude/i-wizard-leftovers` (cuts only) went from 43 spec files (544 tests) to 1 (3 tests); `ba939f4c7` (one FinishStep sentence made longer) from 47 (635) to 33 (536). `claude/e-wizard-copy`'s commit also changed conditions in eight files and still plans 51. |

## What the audit found

Replayed over the **119 first-parent commits on `main` to 2026-09-04** - every landing, not a
sample:

| | before | after |
|---|---|---|
| plans that run nothing | 68 | 72 |
| plans that run a subset | 51 | 47 |
| plans that run everything | 0 | 0 |
| median planned minutes | 0.0 | 0.0 |
| p75 planned minutes | 36.9 | **12.5** |
| p90 planned minutes | 45.6 | 45.6 |
| plans covering more than 80% of the suite | 3 (3%) | 3 (3%) |
| landings escalating through core/unmapped | 25 | **21** |

**The headline is that "run everything just in case" is already not the default here.** Not one of
119 landings ran the whole suite, 57% ran nothing at all, and 97% ran under 80% of it. The map is
curated per rule with an incident receipt attached to most of them, and the audit did not find a
lazy trigger hiding behind a wide one. What it found was four small ones, and they are fixed above:
eight landings escalated on `.claude/settings.json` or `.codex/config.toml` alone, and one on a test
file for the planner - each running 36.9 minutes of specs to prove something no spec can observe.

The p75 moving from 36.9 to 12.5 minutes is those cases leaving. The p90 is unchanged, and that is
the honest reading: **the wide plans are wide for reasons that survive scrutiny**, and the way to
make them narrower is better covers lines for `src/templates/` and `src/components/wizard/`, which is
design work per rule rather than a policy change.

## The narrowing that was NOT taken

A branch that has merged `main` is planned from the FORK POINT (`--integration`), so its plan is the
union of both sides. That is why an ordinary landing is the widest plan the gate ever produces: on
`claude/j-fields-step-per-field` the fork-point plan was **116 specs / 88.0 minutes** from 170 changed
files, where the branch's own seven files plan **71 specs / 65.2 minutes**.

There is a real argument for the narrow base. `main` runs the FULL suite on every push, so main's
side already has an independent green verdict; what has not been verified is the COMBINATION, and a
combination can only break a spec that at least one side's map selects. Take the narrow base only
when `main`'s tip carries a recent green full verdict - which `scripts/main-health.mjs` already
answers - and fall back to the union otherwise.

It is not taken here, for two reasons. It overturns a rule in the root `AGENTS.md` that exists
because 71 of the last 120 merge commits would have been planned differently without it, 8 of them
reporting `mode: none` on a combination nothing had run. And its safety rests entirely on MY side's
map having no holes, where the union's extra coverage is exactly the belt against such a hole. That
is a call worth making with its own evidence and its own gate, not as a side effect of a timing fix.
Filed as [`docs/backlog/integration-plans-run-both-sides-of-a-merge.md`](https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/integration-plans-run-both-sides-of-a-merge.md).

## The configured tier

`e2e/configured/**` is ignored by this planner on purpose: those specs need a real Supabase backend
and a signed-in account, which no ci.yml job has. `configured-suite.yml` runs them against a local
Supabase stack on the runner, with its own rolling issue and a guard set built around the one
failure mode that matters here - every spec calls `test.skip(!haveCreds)`, so a job checking only
the exit code would be permanently, silently green.

Keeping them out of the per-change plan is a decision rather than an omission: putting them in
would mean standing a Supabase stack up in every gate job, minutes per job on every change. What
the per-change gate does instead is SAY SO - a change that touches configured territory sets
`configured` on the plan, which is printed, so the branch knows what it did not run.

**It now also runs on every push to `main`, and until 2026-09-04 nothing ran it but a daily cron.**
That cost a day. `imported-quiz-output.spec.ts` went red on 2026-09-03 and naming the commit meant
diffing roughly 130 landings, because nothing narrower had ever run against any of them. The cause
turned out to be the analytics consent banner's bare `z-index: 1200`, which put it over every dialog
in the app and took the wizard's "Add it and go there" click - fixed in `443924df`, which also
landed `e2e/overlay-layers.spec.ts` in the offline tier so the layer scale is pinned on every push.

**Why the landing run rather than packing it into this plan.** That break is the argument. The file
that caused it was a stylesheet for a corner notice, which no honest surface rule for "the hosted
quiz output" would ever have named - and a per-change plan only runs what a change LOOKS like it
can break. This tier's value is that it sees the app assembled against a real backend, so what it
needs is to run OFTEN and be attributable, not to be predicted. The queue lands one branch at a
time, so a push run covers one landing and names it. It cannot block that landing: `auto-merge`
gates on `ci.yml` alone (`scripts/main-health.mjs` reads no other workflow), which is deliberate -
a Docker pull failing must not freeze the queue.

**What it costs, measured.** Run 33911280428 on main's tip, 2026-09-04 19:27: 42 tests, 4.3 minutes
of Playwright, no retries, `imported-quiz-output` among them at 25 s. The job around it was 14.3
minutes in the morning's run (33841739638) of which `npm ci` alone was 7.7; the install now goes
through `./.github/actions/node-modules` like every other job here, so the landing verdict costs
about seven minutes. It adds no latency to any gate, because it gates nothing.

**Four shards since 2026-10-24 (issue #1668).** By then it was 130 tests and 33.5 minutes of
Playwright on one worker, and a run met the 40-minute cap with no verdict. The suite now runs on
four runners, each with its own local stack and accounts, packed by the minutes earlier runs
measured (`scripts/configured-shards.mjs`, the packer ci.yml and the nightly use), and one verdict
job merges their reports before the floor, skip and quarantine checks.

**Two stacks on each runner (issue #3873).** The tests mostly wait: for a lease to end, a heartbeat to
be missed, or a window in which nothing may happen. So a runner whose files would take long enough
starts two local stacks and runs half of its files against each at the same time
(`scripts/configured-lanes.mjs`). The halves share nothing: each has its own database, accounts, dev
server and report, and no wait, limit or test changed. A spec that reaches Docker must name its own
stack's container with `NOACG_STACK_PROJECT`, because the runner may hold another.
The five-person test is heavy enough to slow a neighbour's pages, so it runs after the two halves with
nothing beside it (`ALONE` in `scripts/configured-shards.mjs`).

**Up to six runners for a pull request (2026-12-26).** A pull request waits for its selected configured
jobs, so its selection may use six runners (`SELECTED_SHARDS`), still one per ten measured minutes. The
full run on main keeps four, because nothing waits for it.

Each landing gets its own concurrency group, so the runs do not queue behind one another and a
verdict is about exactly one commit. A shared group would have made GitHub hold one pending run and
cancel the rest, which on a twenty-landing day is the attribution thrown away again.

## What one more graphic costs

The owner's condition on the weekly drawing cadence, 2026-09-04: *"it won't make our CI and E2E
tests take even longer, because right now iteration speed is still more important than a broad
template gallery."* The answer is a number, and it is REPORTED rather than argued:

```bash
npm run check:catalog-cost
```

It measures the build-side halves live and carries the CI slope from two real runs of
`catalog-gates.yml` that differ only in scope - one design against the whole catalog, same
workflow, same runner class, same day (33898338599 / 33900304138 against 33896869659). At 502
designs on 2026-09-04:

| what pays | when | per design | today |
|---|---|---|---|
| the prerender page loop | every build | **~1 ms** | 0.5 s for 502 pages, plus a catalog load of a few seconds that does not grow |
| the rendered catalog sweeps | only a change that can move a design, and only its designs | **1.25 s wall** | one design 0.5 min; the whole catalog 10.9 min wall / 15.1 runner min |
| the client bundle | whoever opens a page that pulls the chunk | **7 to 18 KB** | three chunks carry design ids; **two are in `/ograf`'s first payload** |

**So design 503 costs a millisecond on every build and nothing at all on an ordinary catalog
change.** The mechanism is `scripts/catalog-affected.mjs`: a change is scoped to the designs it can
move, which is why the one-design case is 0.5 minutes and stays there however large the catalog
grows. The slope only applies to a FULL sweep, and a full sweep happens when a SHARED file changes -
the one case where measuring everything is the entire point. At 600 designs a full sweep would be
13.0 minutes against 10.9 today. The weekly cadence is inside the noise for years, and the number to
re-check is the full sweep, because it is the only one that grows.

The *heavier site* half found a real defect, and the first version of the check missed it by
looking at two pages. This is a ten-page MPA, and enumerating `dist/*.html` instead says that
`/ograf` statically pulls **both** catalog chunks from its own entry - 3.7 MB, 502 design ids
between them - and `/bridge` pulls one of them, 2.3 MB. `/app` is the good case: it reaches its
catalog chunk (1.7 MB, 93 ids) through `await import(...)` shortly after boot, and `/` reaches none.

So the answer to *will more graphics make the site heavier* is: not for the pages a visitor lands
on, and yes for `/ograf` and `/bridge`, at about 7 KB per design. That is a chunking fault on two
pages rather than a reason to draw fewer graphics - filed as
[issue #793](https://github.com/NoaCG/NoaCG-Studio/issues/793). The lesson for the check itself is in
its own header: a hardcoded page list answers for the pages somebody remembered.

## Where the numbers come from

Selection decides which specs; `scripts/e2e-durations.json` decides how they are spread across
runners and whether that fits. The wall-clock model is `tests x testFactor + jobMinutes`, both terms
meant to be recorded from a real CI run - see `docs/VERIFICATION.md` and the header of
`scripts/e2e-durations.mjs`, including why the overhead half ships unrecorded. The two halves meet
in one place: when a plan is predicted too close to the 20-minute job cap, the warning names both
remedies, because either the per-job cost has grown or the plan is selecting more than the change
needs.

**The capacity line** (`npm run check:e2e-capacity`, `scripts/e2e-capacity.mjs`) is the same
arithmetic turned toward growth: the full suite on disk in table-minutes against the envelope of
eleven runners times the shard budget. Every pull request and merge group estimates it in the plan
job with its own spec files counted in, warns above 85%, and above 95% a change that adds minutes
needs an expiring exception in its work spec; the report job then measures those files from the
run's own blobs. The reasoning, the measurements and the maintenance loop around it are
`docs/work-specs/e2e-suite-budget/`.

## Changing this contract

- A selected spec cannot drop out of a CI shard unnoticed: ESLint refuses a committed `.only`,
  every Playwright config sets `forbidOnly` on CI, and the run-integrity reporter fails a shard in
  which a spec it was handed (`NOACG_E2E_EXPECTED_SPECS`) planned no test (cicd-improvement ci05).
- A new IGNORE entry is the only edit here with no alarm attached. Every other mistake fails toward
  running MORE; a wrong IGNORE runs FEWER specs and nothing goes red. Write the confidence argument
  into the code comment beside it, in the form "no spec can observe this, and here is its real gate".
- A new `covers:` line in the spec that really covers a file is cheap and reversible. If a file keeps showing up in the plan's `unmapped` list,
  that is the signal to write one.
- Widening CORE is the expensive edit, because it is what makes an ordinary change run the focus
  set. Prefer covers lines that name the surfaces, and put a file in CORE only when the honest answer
  to "which specs can this break" is "most of them".
