#!/usr/bin/env node
// gate: workflow ci.yml
// guards: e2e/**, scripts/e2e-durations.json
//
// Run the e2e specs that cover the files you changed - the inner loop locally, and the per-merge
// tier in CI (docs/DEPLOYMENT.md; the nightly still runs the whole suite).
//
//   npm run test:e2e:affected            # diff against the merge-base with main + working tree
//   npm run test:e2e:affected -- <ref>   # diff against an explicit base ref
//   npm run test:e2e:integration         # after taking main in: diff from the FORK POINT, so the
//                                        # plan covers BOTH sides' changes (automatic when HEAD
//                                        # is a merge of main; --no-integration opts out)
//   npm run test:e2e:affected -- --list  # print the plan without running Playwright
//   npm run test:e2e:affected -- --json  # print the plan as JSON, for CI to branch on
//   node scripts/e2e-affected.mjs --list --files <path> [<path>...]
//                                        # map PATHS (not a diff) through the SAME `// covers:`
//                                        # index, for planning BEFORE any branch exists - the
//                                        # orchestrator's collision pass (no git call at all)
//   npm run test:e2e:affected -- --help  # the accepted flags, generated from the one list
//
// AN ARGUMENT THIS CLI DOES NOT RECOGNISE IS AN ERROR, not a no-op (see `parseArgs`): a
// misspelt plan-only flag used to be dropped on the floor, leaving the plan to RUN.
//
// The mapping is CURATED, not traced, and each spec carries its own share of it in its header
// (`// covers:`, scripts/e2e-lists.mjs): it errs toward running more. Anything touching the
// shared core (store, model, preview composer, validation, the shell, build config) runs the full
// suite, because those files feed every flow. An e2e helper runs the specs that import it
// (`helperReach`), and escalates like core only when a config loads it or nothing imports it.
import { execFileSync, spawnSync } from 'node:child_process';
import { cloudPlanAdmission, executionProfile } from './execution-profile.mjs';
import { jobsDir, readJobs } from './jobs-store.mjs';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIGURED_BACKEND, CONFIGURED_COVERAGE, CONFIGURED_FULL, CONFIGURED_SPECS, COVERAGE, CRITICAL, FOCUS } from './e2e-lists.mjs';
import { COPY_PATH_FILE, copyEdit, scanScript, specsNaming } from './e2e-affected-copy.mjs';
import { measured } from './measured.mjs';
import { EXTRA as REGISTRY_EXTRA } from './e2e-module-registry.mjs';
import { DEPLOYED_BRIDGE_FILES } from './deploy-affecting-paths.mjs';
import {
  budgetMinutes,
  predictShardMinutes,
  readTable,
  specFilesOnDisk,
  SHARD_CAP_MINUTES,
  SHARD_SAFETY_MINUTES,
} from './e2e-durations.mjs';
import { quarantinedSpecs, readStore as readQuarantine } from './e2e-quarantine.mjs';
import { editedSpecs, planIdentity, specFilterArg, specPath } from './e2e-spec-names.mjs';
import { WHOLE_SUITE_ON_GITHUB } from './command-match.mjs';
import { BROAD_ESCALATES, readTracedMap, recordsBeforeLanding } from './e2e-traced.mjs';

/**
 * THE QUARANTINE, applied to a plan. A spec in e2e/quarantine.json failed and then passed on one
 * commit, so its verdict is not one the gate may block on; it leaves the blocking file list here
 * and quarantine.yml runs it on every push to main (scripts/e2e-quarantine.mjs has the mechanism
 * and the release rule). Pure, so the split is testable: `blocking` is what the shards get,
 * `quarantined` is what left, and their union is the input.
 *
 * A SPEC THE CHANGE ITSELF EDITS STAYS BLOCKING. The fix for a flake is an edit to the flaky spec,
 * and a plan that dropped that spec would land the fix untested until its release; the changed
 * set is the one place the planner knows the spec is the point of the change.
 *
 * A quarantined name that is not on disk is dropped silently - a spec deleted while quarantined
 * has nothing left to run - and a quarantined name that is not IN the plan is not reported: a
 * subset that never selected the spec has nothing to say about it.
 *
 * @param {string[]} specs planner names (`anim-engine.spec.ts`)
 * @param {string[]} quarantined store identities (`e2e/anim-engine.spec.ts`)
 * @param {{ changed?: string[] }} [options] repo-relative paths the change touches
 */
export function splitQuarantined(specs, quarantined, { changed = [] } = {}) {
  const bare = new Set((quarantined ?? []).map(planIdentity));
  const edited = editedSpecs(changed);
  const out = (s) => bare.has(s) && !edited.has(s);
  return {
    blocking: specs.filter((s) => !out(s)),
    quarantined: specs.filter(out).map(specPath),
  };
}

/**
 * THE CONFIGURED MANIFEST (cicd-improvement ci06): what ci.yml's selected configured job runs, as the
 * plan JSON carries it. `specs` are bare names in e2e/configured/; `all` says shared ground or an
 * uncertain dependency selected the whole set (`reasons.whole` names the files); `reasons.files`
 * maps each other contributing file to the specs it selected. A quarantined spec leaves the
 * blocking list exactly as the offline split does (`splitQuarantined`): it runs per landing under
 * the quarantine, unless this change edits it. `none` with no reasons is the untriggered case.
 * `reasons.files` is only read for the step summary, yet the plan travels through one argv string
 * and one env string (each capped at 128 KiB), so it keeps the first REASON_FILES_CAP files and
 * counts the rest in `reasons.omitted`: a 181-file rename (#3655) made it 157 KB alone.
 *
 * @param {{ configuredSpecs?: string[], configuredAll?: boolean, configuredReasons?: object }} plan
 * @param {string[]} quarantined store identities
 * @param {string[]} changed repo-relative paths
 */
export function configuredManifest(plan, quarantined, changed = []) {
  // The offline split, over planner names (`configured/<spec>`), so its edited-spec rule is the same one.
  const split = splitQuarantined((plan.configuredSpecs ?? []).map((s) => `configured/${s}`), quarantined, { changed });
  const specs = split.blocking.map((s) => s.slice('configured/'.length));
  return {
    mode: specs.length === 0 ? 'none' : plan.configuredAll ? 'all' : 'subset',
    specs,
    quarantined: split.quarantined,
    reasons: capReasons(plan.configuredReasons ?? { whole: [], files: {} }),
  };
}

export const REASON_FILES_CAP = 40;

function capReasons(reasons) {
  const entries = Object.entries(reasons.files ?? {});
  if (entries.length <= REASON_FILES_CAP) return reasons;
  return { ...reasons, files: Object.fromEntries(entries.slice(0, REASON_FILES_CAP)), omitted: entries.length - REASON_FILES_CAP };
}

/**
 * The plan as it will RUN once the quarantine has left it: an empty blocking list downgrades the
 * mode to 'none', because an empty file list handed to Playwright is not "no tests", it is every
 * test. One helper for both the JSON path and the local run, so the one rule this file calls
 * catastrophic is spelled once.
 */
export function effectivePlan({ mode, blocking }) {
  return { mode: blocking.length === 0 && mode !== 'none' ? 'none' : mode, specs: blocking };
}

export function quarantineOnDisk() {
  try {
    return quarantinedSpecs(readQuarantine());
  } catch (error) {
    // A store this build cannot read must not silently un-quarantine everything, nor hide the
    // suite: say so, and plan as if nothing were quarantined - the direction that runs MORE.
    process.stderr.write(`e2e-affected: ignoring e2e/quarantine.json - ${error.message}\n`);
    return [];
  }
}

/**
 * True only when this file was RUN, not imported. `planFor` below is exported for tests, and
 * without this guard importing it executes the CLI at the bottom - which, given no `--list` or
 * `--json`, means spawning Playwright and the whole offline suite. That is not hypothetical:
 * it happened on the first attempt to import this module, and a 150-test run had to be killed.
 */
const isEntrypoint =
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]).replaceAll('\\', '/').toLowerCase() ===
    resolve(fileURLToPath(import.meta.url)).replaceAll('\\', '/').toLowerCase();

// ── Which specs a source change selects ─────────────────────────────────────
// Each spec declares the source it covers in its own header (`// covers:`, scripts/e2e-lists.mjs),
// and every matching spec contributes (union). Adding or re-mapping a spec edits that spec only.
//
// What stays HERE is only what no single spec can hold, each with its reason:
//   - CORE below: the shared foundations whose change runs the full suite.
//   - IGNORE below: files no spec can observe.
//   - CATALOG_TRIGGERS below: the catalog gate is a separate config over the whole catalog, raised
//     as one flag, not a spec a header could name.
//   - CENTRAL: source that is KNOWN and deliberately selects no spec. There is no spec to carry
//     it, and without the row it would read as unmapped and escalate to the full suite.
//
// `components/spaceKey.ts` is in ESCALATES_WITH_HEADERS below. It answers who owns Space, Delete,
// Escape, Ctrl+C and the arrows for the canvas, the timeline, every modal and every focused
// control, so the set of specs a change to it can move is not a list anybody would keep correct.
// It used to escalate as unmapped, which a spec header could cancel without anyone deciding to: a
// `covers:` line naming it made it a one-spec file, and only the traced map's broad list still
// escalated it (cicd-improvement ci05).
export const CENTRAL = [
  // The CLI under cli/ has its own package tests (CI) and `npm run bench:cli`; a change there
  // runs no e2e spec by this rule. A spec that imports a cli/ file by path (e2e/bridge-ograf.spec.ts
  // imports the Bridge's server) is that file's reader and is planned for it (`readerIndex`, ci05).
  [/^cli\//, []],
  // The plugin marketplace entry (root .claude-plugin/) and the agent round's brief bank +
  // results (benchmarks/agent/): read by `claude plugin` and by scripts/agent-round-bench.mjs,
  // never by a spec.
  [/^(\.claude-plugin\/|benchmarks\/agent\/)/, []],
  // #1862 (cicd-followup cf14): each escalated as unmapped, so it ran the shared-change set and the
  // catalog gate for a change neither can observe. The catalog reach is asked before this list, so
  // nothing it reaches is routed around the gate. e2e/fixtures/jev-svg/ is not here: five of its
  // files are read by the jev-svg scripts alone, and every fixture must plan a spec (ci05).
  // The Companion module is its own package: `yarn test` in release-companion.yml tests it, and no
  // spec or app module imports it (e2e/downloads.spec.ts mocks its GitHub Release).
  [/^companion-module\//, []],
  // NoaCG Creator is a desktop app of its own: no spec or app module imports it, and creator.yml is
  // its test, which ci.yml requires for a change here ("Does this change touch Creator?").
  [/^creator\//, []],
  // The harness bench's cells and briefs: read by scripts/harness-bench.mjs and its helpers.
  [/^benchmarks\/harness\//, []],
  // Suites with their own Playwright configs and workflows (endurance.yml, hosted-latency.yml), and
  // the control walkthroughs run by hand (e2e/walkthroughs/): the offline and catalog configs never
  // load them. A `.spec.` or `.test.` file there would be
  // collected by playwright.config.ts (testDir ./e2e, default testMatch), so one stays unmapped.
  [/^(e2e\/(endurance|instruments|walkthroughs)\/(?!.*\.(spec|test)\.[cm]?[jt]sx?$)|playwright\.(endurance|instrument)\.config\.ts$)/, []],
];

/**
 * Files that escalate like CORE whatever their headers say, while keeping the specs those headers
 * name: a header adds coverage here and can never be what narrows the plan. CORE keeps a file's
 * header specs too (since ci11); this list names a file that escalates without being CORE.
 */
export const ESCALATES_WITH_HEADERS = [/^src\/components\/spaceKey\.ts$/];

// Anything matching these runs the FULL suite - shared foundations with fan-out everywhere.
const CORE = [
  /^src\/store\//,
  /^src\/model\//,
  /^src\/preview\//,
  /^src\/validation\//,
  /^src\/components\/App\./,
  /^src\/(App|main)\./,
  // The hash router. Every surface in /app is reached through it and browser Back/Forward are
  // part of what it promises, so a route-shape change fans out to every flow that navigates -
  // which is all of them. It reached the full suite anyway, as the unmapped fallback; naming it
  // here records that the escalation is DELIBERATE rather than a file nobody got round to.
  /^src\/app\/router\./,
  /^src\/styles/,
  // The bundled GSAP build is a shared foundation that happens to live under src/assets/, and
  // the `src/assets/**` spec headers are written for asset HELPERS (eraseRegion, assetInfo,
  // lottieSupport) - so without this line an upgrade of the animation engine ran the assets
  // and Pro specs and never anim-engine.spec.ts. Measured on the 3.10.4 -> 3.15.0 upgrade: 57
  // specs, none of them the one that pins editor-vs-runtime motion parity. Every preview and
  // every export inlines this file verbatim (imported `?raw`, so Vite never even transpiles
  // it), which is the definition of fan-out. Matching CORE as well as a header is harmless - the
  // full suite is a superset - and it fails toward running MORE, the direction this script
  // says its safety comes from.
  /^src\/assets\/gsap\.min\.js$/,
  // The flex-gap shim and its carrier are inlined into every composed document and every
  // export the same way GSAP is, so an edit there has the same fan-out. (`rawImportEdges` now
  // reaches both `?raw` files through their CORE importers too; these lines name the reason.)
  /^src\/assets\/flexGapShim\.js$/,
  /^src\/assets\/flexGapSupport\.ts$/,
  // With a `helpers` map, only the helpers `helperReach` cannot attribute to their importers reach
  // this line; a caller that passes no map (catalog-affected, collision-check) sends every helper.
  /^e2e\/_/,
  // The suite's own machinery, which lives under scripts/ but is imported by the Playwright
  // configs and by the offline globalSetup: the port every spec connects to, the worker count,
  // and the cross-checkout queue that runs before any test does. Naming them here rather than
  // leaving them to the unmapped fallback records WHY they escalate - they are foundations, not
  // files nobody got round to mapping. A CORE path is never ignored, so they reach this list
  // whether or not the setup closure finds them.
  // port-probe is here because dev-port LAUNCHES it (a child process, which the import closure
  // cannot see) and its answer decides the port every spec connects to.
  /^scripts\/(dev-port|port-registry|port-probe|e2e-runs|e2e-workers|execution-profile)\.mjs$/,
  /^playwright\.config\.ts$/,
  /^(package|package-lock)\.json$/,
  /^vite\.config/,
  // The template contract: TemplateVariant, WizardOptions, the palettes and the resolvers that
  // every catalog design and every wizard surface reads. It lived in src/model (CORE) until
  // domain row 1 moved it here, and moving a file does not narrow what depends on it - 617
  // template files and the whole wizard do. The files AROUND it keep their subset; this one
  // path escalates, which is what CORE is for (docs/ARCHITECTURE.md §6, the model/wizard.ts shim).
  /^src\/templates\/contract\.ts$/,
  /^app\.html$/,
];

// The page every spec opens: its readers are the whole suite, so CORE's reader rule leaves it out
// (it escalates like the rest of CORE, which is the bound #1921 asked for).
const APP_SHELL = /^app\.html$/;

// Files that never affect the offline e2e surface.
//
// `.gitignore` is here because it is VCS metadata: nothing imports it, nothing serves it, and
// no spec can observe it. Left unmapped it escalated a branch to the FULL suite on its own -
// measured on the 2026-07-31 merge of claude/ai-benchmark-harness-routing, where it was the
// only unmapped file and cost a 619-spec run plus the catalog gate to prove nothing.
//
// `benchmarks/corpus-eval/` is the visual eval set's CURATION (docs/SPX_EXAMPLES_CORPUS.md
// workstream 4): pairings and written observations, read only by scripts/spx-eval-set.mjs,
// which is local-only and already ignored above. It ships no code and no spec loads it -
// unlike benchmarks/creative/, whose brief bank creative-routing.spec.ts really does read.
//
// `scripts/` is ignored WHOLESALE on the premise that it is local tooling the app never loads,
// which makes the exceptions load-bearing: anything under it that the SUITE ITSELF loads must get
// past IGNORE, or a change to it runs no spec at all. What the Playwright configs and the offline
// globalSetup load is read off them (`suiteSetupModules`, #1334) rather than listed here: dev-port
// for the port, e2e-workers for the worker count, e2e-runs for the cross-checkout queue, rules,
// and their imports. A fault in any of those does not break one flow - it breaks every spec in the
// suite. Measured the hard way on 2026-08-06: a commit rewriting e2e-runs' checkout attribution,
// which globalSetup calls before a single test starts, produced plan `mode: none` and a green gate
// that had run zero specs. CORE names the port, worker and queue machinery, which escalates; the
// rest of the setup plans the critical journeys as a smoke set (planFor).
//
// Add to the IGNORE list only for a file that genuinely cannot change what a spec sees. The
// script's safety comes from failing TOWARD running more (an unmapped path escalates), so a
// wrong entry here silently runs FEWER specs - the one failure mode with no alarm attached.
// `e2e-affected` and `e2e-lists` are here for a different reason than the rest: they cannot
// break a spec, they decide WHICH specs run. Left ignored, the one change guaranteed to go
// unverified is a change to the thing that chooses the verification - a mistake in this file
// reports `mode: none`, the gate goes green, and nothing ran. Covering them costs one focus run.
// `.github/` is CI configuration. No spec can observe it: Playwright drives a local dev server
// and never reads a workflow file, so running one spec - let alone all 103 - proves exactly
// nothing about a change to it. Its real gate is `scripts/check-workflows.mjs`, which validates
// every workflow against the GitHub Actions schema and runs FIRST in `npm run build`.
//
// The one entry that looks like an exception is not one. `ci.yml` sets `E2E_SPRINT_FOCUS=1`, so
// it decides WHICH specs run - the same category as `e2e-affected`/`e2e-lists`, which are
// deliberately NOT ignored above. The difference is that escalating cannot catch the fault:
// running the full suite locally tells you nothing about whether a workflow's env block is
// right. Nothing is given up by ignoring it, because nothing was being gained. Measured
// 2026-08-07: `nightly.yml` was the unmapped file that turned a two-line gate addition into a
// 759-spec run.
// The last group are scripts a spec header names, so IGNORE must let them through to that header:
// the player host and pack builders. The test "every docs or scripts file a spec header names
// plans that spec" fails when a header names a script this list leaves ignored.
//
// What the DEV SERVER loads is not listed here: it is read off vite.config.ts's imports
// (`devServerModules`, #957) and passes IGNORE the same way. Nor is what the PLAYWRIGHT SETUP
// loads before every spec (dev-port, e2e-runs, e2e-workers, rules and their imports): it is read
// off the configs and their globalSetup and reporters (`suiteSetupModules`, #1334).
const SUITE_CRITICAL_SCRIPTS =
  'build-player-host|e2e-affected|e2e-lists|e2e-trace|e2e-dev-server-specs|e2e-build-sources|build-news-pack|build-production-pack|packs/';
// `.env.example` is a template a human copies; nothing loads it. Vite and the dev-server middleware
// read `.env`, and a spec drives a dev server that has never opened the example - so escalating on
// it ran 53 specs to prove nothing. It already has a real gate in `npm run build`:
// `scripts/ai-lite-bench.test.mjs` fails if it ships a concrete AI_LITE_PROMPT_VERSION, which is the
// one way this file has ever changed a deployment's behaviour.
//
// `.claude/`, `.codex/`, `.agents/` and `.agent-workflows/` are the AGENT HARNESS, and they are
// here for exactly the reason `.github/` is: no spec can observe them. Playwright drives a local
// dev server; it never reads a settings file, a skill adapter or a hook. Five tracked files
// across all four directories are not markdown (`.claude/settings.json`, `.codex/config.toml`,
// `.codex/environments/environment.toml`, two `agents/openai.yaml` adapters), and all five
// configure the tools a session runs, not the product a spec drives. Measured over the 119
// first-parent commits on `main` to 2026-09-04: eight of them escalated on nothing but
// `.claude/settings.json` or `.codex/config.toml`, each running the 55-spec focus set to prove
// something no spec can see. `.claude-plugin/` is NOT covered by this - it is the published
// plugin manifest and has its own CENTRAL rule.
//
// `scripts/*.test.mjs` is here because a test cannot change the thing it tests. The suite-critical
// exception above matches on a NAME, so `scripts/e2e-affected.test.mjs` was pulled back out of
// the wholesale `scripts/` ignore and escalated, which was an accident of the regex rather than a
// decision anybody took. These files have a real gate that runs on every change: the
// `node --test` block in `npm run build`, which names each of them.
// A NESTED `.gitattributes` declares how git MERGES and checks out a file - a merge driver and
// an end-of-line rule. Nothing it says reaches the browser, so no spec can observe it. It is
// here because phase 2b writes one into every migrated area (scripts/compile-contracts.mjs), and
// without this line each of the hundred-odd migration rows would run its area's whole spec map
// for two lines of git metadata - `src/templates/versus/.gitattributes` alone planned 46 specs
// plus the catalog gate. The ROOT `.gitattributes` is deliberately NOT ignored: it also carries
// the eol rules for every generated artefact in the repository, and a mistake there is the kind
// that makes a clean tree read as dirty.
const NESTED_GITATTRIBUTES = /\/\.gitattributes$/;
// `docs/` and every `.md` are prose no spec reads, EXCEPT the paths below, which a spec or the
// site build loads and whose spec headers say so. IGNORE runs before the header lookup, so a path
// missing here leaves its `covers:` line dead and its edits plan `mode: none`; the test "every
// docs or scripts file a spec header names plans that spec" fails when that happens. Each one:
//   - svg-samples/ and tutorials/template-library/: the practice SVGs the import specs and the
//     Template Library's downloads load (its README ships in every zip, so it counts too), and
//     template-library/coverage.json, whose built-in alternatives the library page shows.
//   - whats-new/ and GOALS.md: Vite builds the landing's What's new section, /whats-new and
//     /roadmap from the notes, roadmap.md and GOALS.md (scripts/whats-new.mjs, scripts/roadmap.mjs).
//     New content changes a page's height and so can move its footer by a pixel row, which is how
//     a content edit turned main red in #1198 with no E2E on its PR. The whats-new README is the
//     writers' guide; the build skips it.
//   - research/editor-r1-1d/baseline/: the recorded wizard baseline editor-fidelity-trim reads.
const DOCS_LOADED = String.raw`svg-samples\/|tutorials\/template-library\/|template-library\/coverage\.json$|whats-new\/|GOALS\.md$|research\/editor-r1-1d\/baseline\/`;
const MD_LOADED = String.raw`docs\/tutorials\/template-library\/.*\.md$|docs\/whats-new\/(?!README\.md$)|docs\/GOALS\.md$`;
// `contracts/` is the rule store and its retired list: read by the build gates, never by the product.
const IGNORE = [new RegExp(`^docs/(?!${DOCS_LOADED})`), new RegExp(`^(?!${MD_LOADED}).*\\.md$`), /^scripts\/[^/]*\.test\.mjs$/, /^e2e\/quarantine\.json$/, /^scripts\/e2e-traced\.json$/, new RegExp(`^scripts/(?!.*(${SUITE_CRITICAL_SCRIPTS}))`), /^e2e\/configured\//, /^render-worker\//, /^supabase\//, /^contracts\//, /^NoaCG-Brand-Kit\//, /^example_projects\//, /^benchmarks\/corpus-eval\//, /^\.dependency-cruiser\.cjs$/, /^\.gitignore$/, /^\.github\//, /^\.(claude|codex|agents|agent-workflows)\//, /^\.env\.example$/, NESTED_GITATTRIBUTES];

/**
 * WHETHER A CHANGED FILE IS PRODUCT, for the critical-journey rule in `planFor`: a file the offline
 * app can observe, past the ignore list (`IGNORE`: docs, CI, the backend's migrations, most
 * scripts) and outside the test tree itself (the e2e specs, their baselines and helpers, the
 * planner and its suite scripts, the Playwright configs). The documentation the public pages load
 * (`DOCS_LOADED`: What's new notes, GOALS.md, the SVG practice library) is content those pages'
 * own specs check, not code a journey runs, so it is not product either; nor is what `CENTRAL`
 * knows the app never loads (the CLI package, Creator, the plugin entry, the agent bench). App source, `api/`,
 * public assets, the root html and the build's inputs (package.json, vite.config.ts) are, and so
 * is any module the dev server loads (`planFor` asks `devServer` beside this), since the app under
 * test runs it. Asked only of files that got past `IGNORE`.
 */
export function isProductFile(file) {
  return !/^(docs|e2e|scripts|cli|creator|benchmarks|\.claude-plugin)\//.test(file) && !/\.md$/.test(file) && !/^playwright[^/]*\.config\.[cm]?[jt]s$/.test(file);
}

// Anything matching these also needs the catalog-wide gate (npm run test:e2e:catalog -
// e2e/catalog/catalog-bench.spec.ts, excluded from the default suite above). Same reasoning as
// type-floor.mjs/overflow-sweep.mjs: it only needs to run when the catalog itself, or the
// runtime bench it's calibrated against, could have changed.
// `src/model/fonts.ts` is here because a font change is a catalog-wide LOOK change: the
// registry decides every design's default face, and `tabularFigures` decides what its live
// numbers are set in (scripts/numerals.mjs). Editing it without the calibration gate is how a
// width budget silently moves under 430 designs at once.
const CATALOG_TRIGGERS = [
  // The gate's own config. It is the one file that can change what the tripwire MEASURES -
  // its worker count, its timeouts, its offline pinning - while touching no catalog source at
  // all, so no other rule here would ever raise it. Left unmapped it would escalate to `full`,
  // and until 2026-10-31 sprint focus dropped the catalog coupling of every such escalation: the
  // change to the catalog gate was the one change that never ran it. Naming it keeps that fact
  // independent of the fallback below.
  /^playwright\.catalog\.config\.ts$/,
  // The gate's own SPECS, for the same reason one line up and with the same failure if omitted:
  // they live outside the default suite, so no other rule here mentions them, and an unmapped
  // change used to escalate to `full`, which under sprint focus dropped the catalog coupling and
  // made a change to a catalog spec the one change that never ran that spec. Editing the rule and never
  // executing it is how a gate quietly stops measuring what it claims to.
  /^e2e\/catalog\//,
  /^src\/templates\//,
  /^src\/blocks\//,
  /^src\/assets\//,
  /^src\/model\/fonts\.ts$/,
  // The bundled font FILES the registry above names. Every design that sets a bundled face is
  // measured in it, so a re-cut or replaced file moves widths under the whole catalog exactly as a
  // registry edit does, and nothing imports a .woff2 for the reach below to find (it is fetched by
  // URL). Before 2026-10-31 a change here planned two specs and no catalog gate.
  /^public\/fonts\//,
  /^src\/model\/themeTokens\.ts$/,
  /^src\/validation\/runtimeBench\.ts$/,
  // The modules the bench MEASURES THROUGH, for the same reason as the line above: the catalog
  // gate is what says a bench rule does not fire on the house's own 502 designs, and a rule
  // whose measurement lives in its own file would otherwise be edited without ever running that
  // gate. `occlusion.ts` is the first of those; anything the bench comes to import for a
  // catalog-visible finding belongs here beside it.
  /^src\/validation\/occlusion\.ts$/,
  // The OGraf wrapper every exported Graphic runs in. e2e/catalog/ograf-parity.spec.ts mounts
  // every catalog design in it and compares it with the studio's own document, so a change to how
  // a Graphic mounts is measured over the whole catalog before it lands
  // (docs/work-specs/ograf-shadow-root/spec.md, AC-3 and AC-11).
  /^src\/export\/targets\/ograf\.ts$/,
  // The Basics, which long-value-containment.spec.ts fetches as the files users get.
  /^(public\/)?packs\/basics\//,
];

/**
 * THE DEV-SERVER MODULES WHOSE OUTPUT THE CATALOG RUN DOES NOT READ (#3303). The catalog tripwire
 * (playwright.catalog.config.ts) starts `npm run dev`, so every module vite.config.ts loads runs
 * under it, and `planFor` raises the catalog run for each one not named here: a new plugin is
 * measured until someone decides otherwise. What the catalog run reads of that server is the
 * `/app` page (e2e/_bench.ts `toApp`), the src/ modules the specs import into it, which the catalog
 * reach answers, and `/api/ai/config`, which its globalSetup (e2e/_offline-guard.ts) fetches. So
 * `app-clean-url.mjs` (which file `/app` is), `site-nav.mjs` (its `transformIndexHtml` runs on
 * app.html too), `aiDevPlugin.mjs` and `apiRouteTable.mjs` raise the run. These do not; each still
 * plans the specs its own rules select.
 */
export const DEV_SERVER_OUTSIDE_CATALOG = new Set([
  // /api/me and /api/data. No catalog spec or setup calls them.
  'scripts/meDevPlugin.mjs',
  'scripts/dataDevPlugin.mjs',
  // Generated lists on public pages (marker comments app.html does not hold) and their files.
  'scripts/catalog-pages.mjs', // /templates; reads the catalog, the specs do not read its page
  'scripts/svg-files.mjs', // /svg-templates and /downloads/
  'scripts/whats-new.mjs',
  'scripts/roadmap.mjs',
  'scripts/changelog.mjs',
  'scripts/agent-prompt.mjs',
  'src/docs/agentRoutes.ts', // the agent steps on /tools and /docs
]);

/**
 * WHICH SPECS AN E2E HELPER CAN REACH, read off the imports rather than assumed.
 *
 * A helper (`e2e/_*.ts`) is Node code a spec imports, so a change to it can move only the specs
 * that import it, directly or through another helper. It escalated as CORE instead, and under
 * sprint focus that escalation became the focus set: #988 changed `e2e/_ografParity.ts` and CI ran
 * none of its three importers, one of them a catalog spec, so the catalog gate went too (#994).
 *
 * Two kinds still escalate, through CORE, because the import graph cannot see who they reach: a
 * helper the Playwright configs load (`globalSetup`, the trace tsconfig's mapping) or one such a
 * helper imports, which runs before every spec; and a helper nothing imports, which this reading
 * has no evidence about. Both fail toward running more.
 *
 * @param {Map<string, string>} sources every `.ts` under `e2e/`, repo-relative path -> text
 * @param {string[]} configs the text of each file that loads helpers outside any spec
 * @returns {Map<string, { specs: string[], catalog: boolean, configured: boolean, suiteWide: boolean }>}
 *   per root helper: the default-suite specs it reaches (bare names), whether a catalog or a
 *   configured spec is among its importers, and whether a config loads it or an importer of it
 */
export function helperReach(sources, configs = []) {
  const importers = new Map();
  for (const [file, text] of sources) {
    for (const spec of importSpecifiers(text, String.raw`(?:\.{1,2}\/|\/e2e\/)`)) {
      const target = joinPath(spec.startsWith('/') ? '' : dirOf(file), spec).replace(/\.(ts|js)$/, '') + '.ts';
      if (target !== file && sources.has(target)) importers.set(target, [...(importers.get(target) ?? []), file]);
    }
  }
  // Named with or without its extension (`'./e2e/_offline-guard.ts'`, `"./_trace.ts"`).
  const loaded = (file) => {
    const stem = /^e2e\/(_[^/]+)\.ts$/.exec(file)?.[1];
    if (!stem) return false;
    const named = new RegExp(`/${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
    return configs.some((t) => named.test(t));
  };
  const reach = new Map();
  for (const helper of sources.keys()) {
    if (!/^e2e\/_[^/]+\.ts$/.test(helper)) continue;
    const all = importedBy(importers, [helper]);
    reach.set(helper, { ...specsAmong(all), suiteWide: all.some(loaded) });
  }
  return reach;
}

/** `start` and every module that imports one of them, directly or through another. */
function importedBy(importers, start) {
  const seen = new Set(start);
  const queue = [...start];
  while (queue.length) for (const by of importers.get(queue.pop()) ?? []) if (!seen.has(by)) { seen.add(by); queue.push(by); }
  return [...seen];
}

/** Of e2e modules: the default-suite specs (bare names), and whether a catalog or configured spec is among them. */
function specsAmong(files) {
  return {
    specs: files.filter((f) => /^e2e\/[^/]+\.spec\.ts$/.test(f)).map((f) => f.slice('e2e/'.length)).sort(),
    catalog: files.some((f) => /^e2e\/catalog\/.+\.spec\.ts$/.test(f)),
    configured: files.some((f) => /^e2e\/configured\/.+\.spec\.ts$/.test(f)),
    configuredSpecs: files.filter((f) => /^e2e\/configured\/[^/]+\.spec\.ts$/.test(f)).map((f) => f.slice('e2e/configured/'.length)).sort(),
  };
}

/**
 * The relative specifiers a module imports (`from '…'`, `import('…')`, a bare `import '…'`) that
 * start with `prefix`, a regex source. A comment line that quotes an import is not one: counting
 * it would narrow a helper nothing imports instead of escalating it.
 */
function importSpecifiers(text, prefix = String.raw`\.{1,2}\/`) {
  const code = withoutLineComments(text);
  const pattern = new RegExp(String.raw`(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](${prefix}[^'"]+)['"]`, 'g');
  return [...code.matchAll(pattern)].map((m) => m[1]);
}

/** The directory part of a repo-relative path (`''` at the root). */
const dirOf = (file) => file.slice(0, Math.max(0, file.lastIndexOf('/')));

/** `spec` resolved against the repo-relative directory `dir`, `.` and `..` folded. */
function joinPath(dir, spec) {
  const stack = [];
  for (const part of `${dir}/${spec}`.split('/')) {
    if (part === '..') stack.pop();
    else if (part !== '.' && part !== '') stack.push(part);
  }
  return stack.join('/');
}

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * EVERY MODULE THE DEV SERVER LOADS AT STARTUP: `vite.config.ts` and what it imports, followed
 * through each module's own relative imports (#957). Every spec drives a dev server built from these
 * files, so IGNORE's wholesale `scripts/` rule must not swallow one: a member the spec headers name
 * keeps that honest subset (any spec boots the server, so a startup fault still fails it), and one
 * they do not name escalates as unmapped. Read off the imports, so a plugin added to the config is
 * covered with no edit here.
 *
 * @param {string} entry repo-relative path of the root module
 * @param {(file: string) => string | null} read a repo-relative path's text, or null when absent
 * @returns {Set<string>} repo-relative paths, the entry included
 */
export function importClosure(entry, read) {
  const texts = new Map();
  const text = (f) => {
    if (!texts.has(f)) texts.set(f, read(f));
    return texts.get(f);
  };
  const found = new Set([entry]);
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop();
    for (const spec of importSpecifiers(text(file) ?? '')) {
      const base = joinPath(dirOf(file), spec.replace(/\?.*$/, ''));
      // As the bundler resolves it: the name as written, an added extension, a `.js` that is
      // TypeScript on disk, or a directory's index. `.tsx` too: an app module imports components.
      const candidates = [base, ...(base.endsWith('.js') ? [`${base.slice(0, -3)}.ts`, `${base.slice(0, -3)}.tsx`] : []), ...['.mjs', '.js', '.ts', '.tsx', '/index.mjs', '/index.js', '/index.ts', '/index.tsx'].map((ext) => base + ext)];
      const target = candidates.find((f) => text(f) !== null);
      if (target && !found.has(target)) { found.add(target); queue.push(target); }
    }
  }
  return found;
}

/**
 * WHO IMPORTS EACH `?raw` FILE (#1138). A `?raw` import inlines a file's text into its importer -
 * the SVG runtime into every imported graphic, GSAP into every document - so the file reaches every
 * spec its importer reaches, while no header can say so for a new one and the traced map never sees
 * it run (the module is only a string). `planFor` plans each importer beside the file.
 *
 * @param {Map<string, string>} sources repo-relative path -> text
 * @returns {Map<string, string[]>} raw file -> its importers, repo-relative
 */
export function rawImportEdges(sources) {
  const edges = new Map();
  for (const [file, text] of sources) {
    if (!text.includes('?raw')) continue;
    for (const spec of importSpecifiers(text)) {
      if (!spec.endsWith('?raw')) continue;
      const target = joinPath(dirOf(file), spec.slice(0, -'?raw'.length));
      edges.set(target, [...(edges.get(target) ?? []), file]);
    }
  }
  return edges;
}

/** A repo-relative path's text, or null when it is absent or a directory. */
function readCheckout(file, root = REPO_ROOT) {
  try {
    return readFileSync(join(root, file), 'utf8');
  } catch {
    return null;
  }
}

/** `importClosure` from vite.config.ts over this checkout, read once per process. */
let devServerCache = null;
export function devServerModules() {
  devServerCache ??= importClosure('vite.config.ts', readCheckout);
  return devServerCache;
}

/**
 * EVERY MODULE THE PLAYWRIGHT SETUP LOADS BEFORE A SPEC RUNS (#1334): each offline config, what it
 * imports, and the files it names by path for Playwright to load (`globalSetup`, `reporter`),
 * followed through their relative imports. A fault in one breaks every spec at setup, yet IGNORE's
 * wholesale `scripts/` rule swallowed most of them: scripts/command-match.mjs, imported by
 * e2e-runs, which globalSetup calls before any test, planned `mode: none` - the 2026-08-06 failure.
 * Read off the configs, so a module added to the setup is covered with no edit here.
 *
 * `offline` is what playwright.config.ts loads; `catalog` what playwright.catalog.config.ts loads
 * that the offline setup does not, which only the catalog gate can exercise; `install` what the
 * spec jobs' setup actions run before either (`setupActionScripts`, #3308).
 *
 * @param {(file: string) => string | null} read a repo-relative path's text, or null when absent
 * @returns {{ offline: Set<string>, catalog: Set<string>, install: Set<string> }}
 */
export function suiteSetupModules(read) {
  const closureOf = (config) => {
    // A string a comment line quotes is not loaded (playwright.config.ts mentions e2e/_trace.ts),
    // and neither is one on a line that reads `process.env`: that is a mode the PR gate does not
    // run (the trace reporter loads only under NOACG_E2E_TRACE, and pulls in the planner's graph).
    const lines = withoutLineComments(read(config) ?? '').split('\n').filter((l) => !l.includes('process.env'));
    const named = lines.flatMap((l) => [...l.matchAll(/['"](?:\.\/)?([\w-]+\/[^'"\s]+\.[cm]?[jt]s)['"]/g)].map((m) => m[1]));
    return new Set([config, ...named].flatMap((root) => (read(root) === null ? [] : [...importClosure(root, read)])));
  };
  const offline = closureOf('playwright.config.ts');
  return {
    offline,
    catalog: new Set([...closureOf('playwright.catalog.config.ts')].filter((f) => !offline.has(f))),
    install: setupActionScripts(read),
  };
}

/** `suiteSetupModules` over this checkout, read once per process. */
let suiteSetupCache = null;
export function checkoutSuiteSetup() {
  suiteSetupCache ??= suiteSetupModules(readCheckout);
  return suiteSetupCache;
}

/**
 * `rawImportEdges` over this checkout, read once per process. `?raw` is a Vite suffix, so only
 * Vite-built source under `src/` can carry one.
 */
let rawCache = null;
export function checkoutRawImporters() {
  rawCache ??= rawImportEdges(new Map(
    readdirSync(join(REPO_ROOT, 'src'), { recursive: true })
      .map((rel) => `src/${String(rel).replaceAll('\\', '/')}`)
      .filter((file) => /\.(m?[jt]sx?)$/.test(file))
      .map((file) => [file, readCheckout(file) ?? '']),
  ));
  return rawCache;
}

/** `helperReach` over this checkout: every `.ts` under e2e/, and the configs that load helpers. */
export function helperImporters(root = REPO_ROOT) {
  const sources = new Map();
  for (const rel of readdirSync(join(root, 'e2e'), { recursive: true })) {
    const file = `e2e/${String(rel).replaceAll('\\', '/')}`;
    if (file.endsWith('.ts') && !file.includes('/node_modules/')) sources.set(file, readFileSync(join(root, file), 'utf8'));
  }
  const configs = readdirSync(root).filter((n) => /^playwright\..*config\.ts$/.test(n)).map((n) => join(root, n));
  configs.push(...readdirSync(join(root, 'e2e')).filter((n) => /^tsconfig.*\.json$/.test(n)).map((n) => join(root, 'e2e', n)));
  return helperReach(sources, configs.map((p) => readFileSync(p, 'utf8')));
}

/** The helper map, read only when the change has a helper in it. */
const helpersFor = (changed) => (changed.some((f) => /^e2e\/_/.test(f)) ? helperImporters() : null);

/**
 * WHAT THE CATALOG GATE MEASURES THROUGH, read off its specs rather than listed (cicd-improvement
 * ci04). The calibration gate (`playwright.catalog.config.ts`, e2e/catalog/) renders every design
 * by importing source INTO THE PAGE - `await __noacgImport('/src/templates/catalog.ts')` (or `import(`),
 * `/src/preview/composeDocument.ts`, the bench - and its Node side imports more: helpers that build
 * packages through src/export (e2e/_ografParity.ts) and scripts whose text feeds assertions
 * (scripts/rules.mjs). A file in either closure can move a catalog measurement, so its change
 * raises the catalog flag whatever else the plan does: CATALOG_TRIGGERS names the obvious roots,
 * and this is what keeps a shared module such as src/model/easings.ts (imported by 21 template
 * files) from planning the shared-change set and no catalog gate, which it did until this rule.
 *
 * The walk is STRICT, because `outsideCatalog` treats a src/ module it did not reach as proven
 * outside: a relative import, CSS `@import` or `new URL(..., import.meta.url)` it cannot resolve
 * to a file, or an `import.meta.glob` it cannot enumerate, makes the whole answer null. So do no
 * catalog spec, no page import, and a page import naming no file. Null is not "outside the
 * catalog" - `planFor` then raises the catalog for every escalating file, as it did before sprint
 * focus existed.
 *
 * @param {string[]} specs repo-relative catalog spec paths, and any other catalog job step to walk
 *   from like one (`CATALOG_JOB_ROOTS`)
 * @param {(file: string) => string | null} read a repo-relative path's text, or null when absent
 * @returns {Set<string> | null} every repo-relative file those roots load, the roots included
 */
export function catalogReachOf(specs, readFile) {
  if (specs.length === 0) return null;
  // One read per path: a shared module is probed by every importer, and resolving tries several names.
  const texts = new Map();
  const read = (f) => {
    if (!texts.has(f)) texts.set(f, readFile(f));
    return texts.get(f);
  };
  const reach = new Set();
  const queue = [];
  const add = (file) => {
    if (!reach.has(file)) { reach.add(file); queue.push(file); }
  };
  for (const spec of specs) {
    if (read(spec) === null) return null;
    add(spec);
  }
  let pageImports = false;
  while (queue.length) {
    const file = queue.pop();
    const code = withoutLineComments(read(file) ?? '');
    if (/\bimport\.meta\.glob\b/.test(code)) return null;
    const relative = [
      ...importSpecifiers(code),
      ...[...code.matchAll(/@import\s+(?:url\()?\s*['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]),
      ...[...code.matchAll(/\bnew URL\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*,\s*import\.meta\.url/g)].map((m) => m[1]),
    ];
    for (const spec of relative) {
      // `'./${lib.lottie}'` is text a module EMITS (a quoted specifier with an interpolation can
      // only sit inside a template literal), not an import of its own.
      if (spec.includes('${')) continue;
      // A directory a spec reads from disk (`new URL('../fixtures/svg-corpus/', import.meta.url)`)
      // is kept as a prefix: every file under it is in the reach (`inCatalogReach`).
      if (spec.endsWith('/')) {
        reach.add(`${joinPath(dirOf(file), spec)}/`);
        continue;
      }
      const target = resolveModule(joinPath(dirOf(file), spec.replace(/\?.*$/, '')), read);
      if (target === null) return null;
      add(target);
    }
    // Page imports are named from the app root, and only from the Node side.
    if (file.startsWith('src/')) continue;
    for (const m of code.matchAll(/\b(?:import|__noacgImport)\(\s*['"`]\/(src\/[^'"`?]+)/g)) {
      if (read(m[1]) === null) return null;
      pageImports = true;
      add(m[1]);
    }
  }
  return pageImports ? reach : null;
}

/**
 * Source text with whole-line comments dropped: what `importSpecifiers` and the reach walk read.
 * Code after a comment that closes on its own line (a JSX pragma, `@vite-ignore`) is kept.
 */
function withoutLineComments(text) {
  return text.split('\n').map((l) => l.replace(/^\s*(\/\*.*?\*\/\s*)+/, '')).filter((l) => !/^\s*(\/\/|\/?\*)/.test(l)).join('\n');
}

/** The file a bundler resolves `base` to, or null: as written, `.js` that is TypeScript, an added extension, or an index. */
function resolveModule(base, read) {
  const exts = ['.ts', '.tsx', '.mjs', '.js', '.jsx'];
  const candidates = [base, ...(base.endsWith('.js') ? [`${base.slice(0, -3)}.ts`, `${base.slice(0, -3)}.tsx`] : []), ...exts.map((e) => base + e), ...exts.map((e) => `${base}/index${e}`)];
  return candidates.find((f) => read(f) !== null) ?? null;
}

/**
 * WHAT THE SUITE READS BY PATH (cicd-improvement ci05). A spec that reads a fixture from disk
 * (`readFileSync(new URL('./fixtures/x.svg', import.meta.url))`, `setInputFiles('e2e/fixtures/...')`)
 * or opens a page by its route (`page.goto('/output?production=...')`) depends on that file as
 * surely as on a module it imports, and no import graph or browser trace sees the edge. Before this
 * a changed fixture planned the shared-change set, which did not hold its readers, or nothing at
 * all under the ignored `scripts/` (`scripts/fixtures/youtube/`), and `output.html` planned one spec
 * while nine open `/output`.
 *
 * Read off each spec and each e2e module it imports, from its string and template literals as the
 * copy path's tokenizer reads them (`scanScript`: comments, regex literals and multi-line templates
 * are not mistaken for strings):
 *   - every path-shaped literal (`e2e/fixtures/...`, `./fixtures/x.svg` in `new URL(...)`,
 *     `public/fonts/inter.woff2`) is resolved both from the module's own directory and from the
 *     repository root; a reference that names no file costs nothing;
 *   - a template literal cut at its first `${`, or a literal ending in `/`, names a PREFIX
 *     (`fixtures/svg-shows/${name}.svg` reads everything under `fixtures/svg-shows/`); a plain one
 *     names that file or directory;
 *   - a module URL the dev server serves (`/src/store/templateStore.ts`, imported inside
 *     `page.evaluate`) names that repository file: the spec runs the module and asserts on it.
 * A root page `<name>.html` is read by every module with a literal (or template piece) that opens
 * its route: `/<name>`, alone or after a scheme and host, followed by `?`, `#`, `*`, `.html` or the
 * end (or `/` for `PATH_ROUTE_PAGES`, and `/<short>/` for `SHORT_ROUTES`). `/api/output` is not `/output`.
 *
 * What it cannot see, stated: a path built at run time from parts (`join(dir, 'fixtures', name)`)
 * and a route assembled from a variable. Such a reader is not found; the file then plans what it
 * planned before (its headers, or the unmapped escalation), so the index only ever adds specs.
 *
 * @param {Map<string, string>} sources repo-relative path -> text: every spec and module under e2e/
 * @returns {{ refs: Map<string, { path: string, prefix: boolean, all?: boolean }[]>, texts: Map<string, string[]>,
 *             importers: Map<string, string[]>, unread: string[] }}
 */
export function readerIndex(sources) {
  const refs = new Map();
  const texts = new Map();
  const importers = new Map();
  const unread = [];
  const has = (f) => (sources.has(f) ? f : null);
  for (const [file, text] of sources) {
    const dir = dirOf(file);
    for (const spec of importSpecifiers(text)) {
      const target = resolveModule(joinPath(dir, spec.replace(/\?.*$/, '')), has);
      if (target && target !== file) importers.set(target, [...(importers.get(target) ?? []), file]);
    }
    let literals;
    try {
      literals = literalsOf(text);
    } catch {
      // A module the tokenizer cannot follow is taken to read everything: its specs join every plan
      // that asks for readers until it can be read, and `unread` names it (a test keeps it empty).
      unread.push(file);
      refs.set(file, [{ path: '', prefix: true, all: true }]);
      texts.set(file, []);
      continue;
    }
    texts.set(file, literals.flatMap((l) => l.pieces));
    const found = [];
    for (const { text: lit, prefix } of literals) {
      // A module the dev server serves by its URL (`import('/src/store/templateStore.ts')` inside
      // `page.evaluate`) is the repository file at that path: the spec runs it in the page and
      // asserts on it (cicd-followup cf11, #1921). A query cut off (`?t=${now}`) leaves the file.
      if (/^\/src\//.test(lit)) {
        const path = lit.slice(1).replace(/[?#].*$/, '');
        // A cut template or a folder (`'/src/templates/' + name`) is a prefix; a cut query is not.
        found.push({ path, prefix: (prefix || path.endsWith('/')) && path === lit.slice(1) });
        continue;
      }
      if (!lit.includes('/') || /\s|^[a-z][\w+.-]*:|^\/|^[#?*@]/i.test(lit) || /^\.{0,2}\/?$/.test(lit)) continue;
      const isPrefix = prefix || lit.endsWith('/');
      const tail = lit.endsWith('/') ? '/' : '';
      for (const path of new Set([joinPath(dir, lit), joinPath('', lit)])) found.push({ path: path + tail, prefix: isPrefix });
    }
    refs.set(file, found);
  }
  return { refs, texts, importers, unread };
}

/**
 * A module's string and template literals, as `scanScript` tokenises them: `text` is a string's
 * value or a template's text up to its first `${` (`prefix` says it was cut there), and `pieces`
 * every literal piece, for routes. One pass with a stack, so a template nested inside `${}` is its
 * own literal. A file the tokenizer cannot follow throws, which a test over every e2e module pins.
 */
function literalsOf(text) {
  const out = [];
  const open = [];
  for (const t of scanScript(text)) {
    const top = open[open.length - 1];
    if (t.t === 'str') out.push({ text: t.v, prefix: false, pieces: [t.v] });
    else if (t.t === 'tplstart') open.push({ text: '', prefix: false, pieces: [] });
    else if (t.t === 'tplend') out.push(open.pop());
    else if (top && t.t === 'chunk') { top.pieces.push(t.v); if (!top.prefix) top.text += t.v; }
    else if (top && t.t === 'code' && t.v === '${') top.prefix = true;
  }
  return out;
}

/**
 * Does a reference name `file`: the file, a directory holding it, the module an extensionless import
 * names, or, for a prefix, any path that starts with it (a directory prefix keeps its `/`, so `svg/` is not `svg-shows/`). A one-segment
 * reference (`'e2e'`, a template cut to `src`) names nothing: it is a word, not evidence of a read.
 */
function refNames(ref, file) {
  if (ref.all) return true;
  if (!ref.path.replace(/\/$/, '').includes('/')) return false;
  if (ref.prefix) return file.startsWith(ref.path);
  if (file === ref.path || file.startsWith(`${ref.path}/`)) return true;
  // A module named as an import names it (cf11): `'../src/control/playoutProtocol'` and
  // `'../src/control/playoutProtocol.js'` are that `.ts`, as the bundler resolves them.
  const stem = file.replace(MODULE_EXT, '');
  return stem !== file && (stem === ref.path || stem === ref.path.replace(/\.js$/, ''));
}

/** The extensions an import may leave off, or write as `.js` for TypeScript. */
const MODULE_EXT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/**
 * The specs that read `file` by path or open it by route, through any module they import.
 * `catalog` and `configured` say a catalog or configured spec is among them.
 * @param {string} file repo-relative path
 * @param {ReturnType<typeof readerIndex>} index
 * @returns {{ specs: string[], catalog: boolean, configured: boolean }}
 */
export function readersOf(file, index) {
  const page = /^([\w-]+)\.html$/.exec(file)?.[1];
  const route = page && page !== 'index'
    ? new RegExp(String.raw`^(?:[a-z][\w+.-]*://[^/]*)?/(?:${page}(?:[?#*]|\.html|$${PATH_ROUTE_PAGES.includes(page) ? '|/' : ''})${(SHORT_ROUTES[page] ?? []).map((short) => `|${short}/`).join('')})`, 'i')
    : null;
  const direct = [];
  for (const [from, list] of index.refs) {
    if (list.some((ref) => refNames(ref, file)) || (route && (index.texts.get(from) ?? []).some((piece) => route.test(piece)))) direct.push(from);
  }
  return specsAmong(importedBy(index.importers, direct));
}

/**
 * The pages the dev server also serves under `/<name>/<segment>` (scripts/app-clean-url.mjs
 * `PATH_PAGES`), so a route with a further segment opens them too, and the short prefixes that open
 * them as well (`SHORT_PATHS`: `/j/<name>` is the join page). Any other `/<name>/...` is a different
 * page (the docs tree under `/docs/` is not docs.html). Pinned against that module by a test.
 */
export const PATH_ROUTE_PAGES = ['join'];
export const SHORT_ROUTES = { join: ['j'] };

/** `readerIndex` over this checkout's e2e/ modules, read once per process. */
let readerCache = null;
export function checkoutReaders(root = REPO_ROOT) {
  if (readerCache && root === REPO_ROOT) return readerCache;
  const sources = new Map();
  for (const rel of readdirSync(join(root, 'e2e'), { recursive: true })) {
    const file = `e2e/${String(rel).replaceAll('\\', '/')}`;
    // Fixture `.js` files are page scripts a spec reads as text, not modules it runs.
    const module = file.startsWith('e2e/fixtures/') ? /\.(mjs|ts)$/.test(file) : /\.(m?[jt]s)$/.test(file);
    if (module && !file.includes('/node_modules/')) sources.set(file, readCheckout(file, root) ?? '');
  }
  const index = readerIndex(sources);
  if (root === REPO_ROOT) readerCache = index;
  return index;
}

/**
 * The catalog job's steps that are not a catalog spec, walked from like one (#3280). The job in
 * ci.yml runs `npm run check:catalog-emit` before the specs; until it was a root here, that script
 * and the fingerprints it reads (e2e/catalog-baseline.json) planned no catalog run when they
 * changed. scripts/catalog-gate-scripts.test.mjs reads the job and fails when a step it runs is
 * outside the reach.
 */
const CATALOG_JOB_ROOTS = ['scripts/check-catalog-emit.mjs'];

/** `catalogReachOf` over this checkout's e2e/catalog specs and the catalog job's other steps, read once per process. */
let catalogReachCache;
export function checkoutCatalogReach() {
  if (catalogReachCache !== undefined) return catalogReachCache;
  let specs;
  try {
    specs = readdirSync(join(REPO_ROOT, 'e2e', 'catalog'), { recursive: true })
      .map((rel) => `e2e/catalog/${String(rel).replaceAll('\\', '/')}`)
      .filter((f) => f.endsWith('.spec.ts'));
  } catch {
    specs = []; // no catalog directory: the reach is unknown, and catalogReachOf says so
  }
  catalogReachCache = specs.length ? catalogReachOf([...specs, ...CATALOG_JOB_ROOTS], readCheckout) : null;
  return catalogReachCache;
}

/**
 * THE CATALOG JOB'S OWN DEFINITION (#3300). `.github/` is in IGNORE, since no spec can observe it,
 * yet the catalog job is defined there: an edit to its steps, its env or a composite action it uses
 * is only proven by running that job, and planned none. Raising the flag on every ci.yml edit would
 * cost the 25-minute gate on the many edits that never touch the job, so the rule is narrower: an
 * edit raises it when it changes what the catalog job runs with. That is the job's own block (every
 * job gated on `needs.plan.outputs.catalog`) and the top-level `env`, `defaults` and `permissions`,
 * which reach every job, compared without comments or blank lines outside a block scalar; and a
 * file under a `.github/actions/<name>/` that one of those jobs uses, directly or through another
 * local action.
 */
export const CI_WORKFLOW = '.github/workflows/ci.yml';

/** Each job of a workflow that reads one of the plan's `outputs`, as its lines (the `  <id>:` line first). */
function jobsReading(workflow, outputs) {
  const lines = (workflow ?? '').split('\n');
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  if (start < 0) return [];
  const jobs = [];
  for (const line of lines.slice(start + 1)) {
    if (/^[^\s#]/.test(line)) break; // a top-level key after `jobs:`
    if (/^ {2}[\w-]+:\s*(?:#.*)?$/.test(line)) jobs.push([line]);
    else jobs.at(-1)?.push(line);
  }
  // Anywhere in the job, so a block-scalar `if:` or a step-level one counts too.
  const read = new RegExp(String.raw`needs\.plan\.outputs\.(?:${outputs.join('|')})\b`);
  return jobs.filter((job) => job.some((l) => read.test(l)));
}

/** Each job of a workflow gated on the plan's catalog flag, as its lines (the `  <id>:` line first). */
export const catalogJobs = (workflow) => jobsReading(workflow, ['catalog']);

/** The workflow's top-level keys that reach what every job runs: `on`, `name` and `concurrency` do not. */
const JOB_REACHING_KEYS = new Set(['env', 'defaults', 'permissions']);

/**
 * Lines without the YAML that means nothing: full-line comments, blank lines and trailing spaces.
 * Inside a block scalar (`run: |`) a `#` line or a blank line is part of the command, so its body
 * is kept as written, less the blank lines that only separate it from the next key.
 */
function meaningfulLines(lines) {
  const out = [];
  let block = null; // the indent of the key that opened the block scalar being read
  let blanks = 0;
  for (const raw of lines) {
    const line = raw.trimEnd();
    const indent = /^\s*/.exec(line)[0].length;
    if (block !== null && (line === '' || indent > block)) {
      if (line === '') blanks++;
      else {
        for (; blanks > 0; blanks--) out.push('');
        out.push(line);
      }
      continue;
    }
    block = null;
    blanks = 0;
    if (line === '' || /^\s*#/.test(line)) continue;
    out.push(line);
    if (/:\s*[|>][+-]?\d*\s*(?:#.*)?$/.test(line)) block = indent;
  }
  return out;
}

/** What the catalog jobs run with: the top-level keys that reach a job, and the jobs themselves. */
export function catalogJobView(workflow) {
  const topLevel = [];
  let key = null;
  for (const line of (workflow ?? '').split('\n')) {
    if (/^[^\s#]/.test(line)) key = /^([\w-]+):/.exec(line)?.[1] ?? null;
    if (JOB_REACHING_KEYS.has(key)) topLevel.push(line);
  }
  return [...meaningfulLines(topLevel), ...catalogJobs(workflow).flatMap(meaningfulLines)].join('\n');
}

/** Whether an edit of ci.yml from `before` to `after` changes what the catalog jobs run with. */
export const catalogJobEdited = (before, after) => catalogJobView(before) !== catalogJobView(after);

/** The `.github/actions/<name>` directories the catalog jobs use, followed through each action's own `uses:`. */
export const catalogJobActions = (workflow, readFile = readCheckout) => actionsUsedBy(catalogJobs(workflow), readFile);

/** The `.github/actions/<name>` directories some jobs use, followed through each action's own `uses:`. */
function actionsUsedBy(jobs, readFile) {
  const usesOf = (text) => [...(text ?? '').matchAll(/^\s*(?:- )?uses:\s*['"]?\.\/(\.github\/actions\/[\w.-]+)/gm)].map((m) => m[1]);
  const found = new Set();
  const queue = usesOf(jobs.flat().join('\n'));
  while (queue.length) {
    const dir = queue.pop();
    if (found.has(dir)) continue;
    found.add(dir);
    queue.push(...usesOf(actionText(dir, readFile)));
  }
  return found;
}

const actionText = (dir, readFile) => readFile(`${dir}/action.yml`) ?? readFile(`${dir}/action.yaml`);

/** The `run:` commands among some YAML lines: one per single-line `run:`, one per line of a block scalar. */
export function runCommands(lines) {
  const commands = [];
  for (let i = 0; i < lines.length; i++) {
    const run = /^(\s*)(?:- )?run:\s*(.*)$/.exec(lines[i]);
    if (!run) continue;
    if (!/^[|>]/.test(run[2])) {
      commands.push(run[2]);
      continue;
    }
    // A block scalar: every following line indented deeper than `run:` belongs to it.
    const indent = run[1].length;
    while (i + 1 < lines.length && (lines[i + 1].trim() === '' || /^\s*/.exec(lines[i + 1])[0].length > indent)) commands.push(lines[++i]);
  }
  return commands;
}

/** What `npm ci` and `npm install` run of the package's own scripts, in npm's lifecycle order. */
const INSTALL_LIFECYCLE = ['preinstall', 'install', 'postinstall', 'dependencies', 'preprepare', 'prepare', 'postprepare'];

/**
 * The repo files a shell command runs: `npm run <name>` (and the install lifecycle of `npm ci` or
 * `npm install`) followed through package.json's `scripts`, then every script or config path it names.
 *
 * @param {string} command
 * @param {Record<string, string>} scripts package.json's `scripts`
 * @returns {Set<string>}
 */
export function filesRun(command, scripts, seen = new Set()) {
  const files = new Set();
  // `npm run x` runs `prex` and `postx` around it.
  const names = [...command.matchAll(/\bnpm run (?:-s |--silent )?([\w:.-]+)/g)].flatMap((m) => [`pre${m[1]}`, m[1], `post${m[1]}`]);
  // The root package's install lifecycle, unless the command installs elsewhere or runs no scripts.
  if (/\bnpm (?:ci|install|i)\b/.test(command) && !/(?:^|\s)(?:-g|--global|--ignore-scripts|--prefix)\b|\bcd\s/.test(command)) names.push(...INSTALL_LIFECYCLE);
  for (const name of names) {
    if (seen.has(name) || !scripts[name]) continue;
    seen.add(name);
    for (const f of filesRun(scripts[name], scripts, seen)) files.add(f);
  }
  for (const m of command.matchAll(/(?:^|[\s='"])(?:\.\/)?((?:scripts|e2e)\/[\w./-]+\.(?:mjs|cjs|js|ts)|playwright[\w.-]*\.config\.ts)\b/g)) files.add(m[1]);
  return files;
}

/**
 * THE SCRIPTS THE SPEC JOBS' SETUP ACTIONS RUN (#3308). The offline shards and the catalog job each
 * install dependencies through a composite action (`.github/actions/node-modules`), and that action
 * runs `npm ci` or `npm run postinstall`: scripts/dev-port.mjs, scripts/gen-video-font-css.mjs and
 * scripts/build-player-host.mjs today. A fault in one fails every such job before its first spec,
 * like a Playwright setup module (#1334), so `planFor` treats it like one: the critical journeys as a
 * smoke set, and the catalog run. Read off ci.yml (the jobs that read the plan's spec or catalog
 * outputs), the actions they use and package.json, so a script added to the chain is covered with no
 * edit here; each file found brings its relative imports.
 *
 * @param {(file: string) => string | null} read a repo-relative path's text, or null when absent
 * @returns {Set<string>}
 */
export function setupActionScripts(read) {
  let scripts;
  try {
    scripts = JSON.parse(read('package.json') ?? '{}').scripts ?? {};
  } catch {
    scripts = {};
  }
  const jobs = jobsReading(read(CI_WORKFLOW), ['catalog', 'matrix']);
  const commands = [...actionsUsedBy(jobs, read)].flatMap((dir) => runCommands((actionText(dir, read) ?? '').split('\n')));
  const found = new Set();
  const queue = commands.flatMap((c) => [...filesRun(c, scripts)]);
  while (queue.length) {
    const root = queue.pop();
    if (found.has(root) || read(root) === null) continue;
    for (const f of importClosure(root, read)) {
      found.add(f);
      for (const path of repoPathsJoined(read(f) ?? '')) {
        if (path.endsWith('/')) found.add(path);
        else queue.push(path);
      }
    }
  }
  return found;
}

/**
 * The repo paths a script names as `join(<root>, 'a', 'b.ts')`, where `<root>` is its own repo-root
 * constant (`resolve(dirname(fileURLToPath(import.meta.url)), '..')`): a computed `import()` or a
 * file it reads (src/video/videoFonts.ts for both postinstall scripts), or a directory it builds
 * from (player-host/), returned with a trailing slash when the last segment has no extension.
 */
function repoPathsJoined(text) {
  const roots = [...text.matchAll(/\b(?:const|let)\s+(\w+)\s*=\s*resolve\(\s*dirname\(\s*fileURLToPath\(\s*import\.meta\.url\s*\)\s*\)\s*,\s*['"]\.\.['"]\s*\)/g)].map((m) => m[1]);
  const paths = [];
  for (const root of roots) {
    for (const m of text.matchAll(new RegExp(String.raw`\bjoin\(\s*${root}\s*((?:,\s*'[\w.-]+'\s*)+)\)`, 'g'))) {
      const path = [...m[1].matchAll(/'([\w.-]+)'/g)].map((p) => p[1]).join('/');
      paths.push(/\.\w+$/.test(path) ? path : `${path}/`);
    }
  }
  return paths;
}

let catalogActionsCache;
/** `catalogJobActions` over this checkout's ci.yml, read once per process. */
export function checkoutCatalogJobActions() {
  catalogActionsCache ??= catalogJobActions(readCheckout(CI_WORKFLOW));
  return catalogActionsCache;
}

/**
 * The ci.yml edit a diff from `base` makes, for `planFor`'s `ciWorkflow`: the file at the diff's
 * old side (the merge-base, as `changedFilesSince` and `copyContext` read it) and in the working
 * tree, null for a side where it does not exist. Empty when ci.yml did not change, or when git
 * cannot answer, which `planFor` treats as an unknown edit and raises the catalog run for.
 *
 * @param {string} base
 * @param {string[]} changed
 * @param {string} [cwd]
 */
export function workflowContext(base, changed, cwd = undefined) {
  if (!changed.includes(CI_WORKFLOW)) return {};
  try {
    const root = cwd ?? gitIn(cwd, 'rev-parse', '--show-toplevel');
    const old = gitIn(cwd, 'merge-base', base, 'HEAD');
    let before = null;
    try {
      before = execFileSync('git', ['show', `${old}:${CI_WORKFLOW}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20, ...(cwd ? { cwd } : {}), windowsHide: true });
    } catch {
      // not on the old side: added by this change
    }
    return { ciWorkflow: { before, after: readCheckout(CI_WORKFLOW, root) } };
  } catch {
    return {};
  }
}

/**
 * Whether the reach PROVES a file cannot move a catalog measurement: a source module under src/ that
 * the import walk can see, and that it did not reach. Anything else - a dependency manifest, the
 * build config, app.html, a public/ asset fetched by URL, an unknown root file, or any file at all
 * when the reach is unknown - is a dependency the walk cannot resolve, and fails toward the gate.
 *
 * "Outside" is about the measurement, not the page. `e2e/_bench.ts` opens `/app` before every
 * catalog spec, so app code runs in the gate's page too; the designs are measured in iframes that
 * `composeDocument` writes, which that code cannot style. An app that no longer starts fails the
 * offline suite, which every such change still plans.
 */
export function outsideCatalog(file, reach) {
  return reach !== null && /^src\/.+\.(m?[jt]sx?|css)$/.test(file) && !inCatalogReach(file, reach);
}

/** A file is in the reach when it is a member, or sits under a directory member (one ending in `/`). */
const reachDirs = new WeakMap();
export function inCatalogReach(file, reach) {
  if (!reach) return false;
  if (reach.has(file)) return true;
  if (!reachDirs.has(reach)) reachDirs.set(reach, [...reach].filter((e) => e.endsWith('/')));
  return reachDirs.get(reach).some((dir) => file.startsWith(dir));
}

/** Only a src/ file or a catalog spec's Node-side import can be in the reach, so other changes never read it. */
const mayBeInReach = (changed) => changed.some((f) => /^(src|e2e|scripts)\//.test(f));

/**
 * THE CONFIGURED SUITE'S TOOLCHAIN (ci06): the scripts that decide which configured specs run, pack
 * them, run them and judge the report, read off their imports. A change to any of them can change
 * what the selected configured job proves, so it selects the whole configured set
 * (`CONFIGURED_FULL` in scripts/e2e-lists.mjs holds the fixed paths).
 */
export const CONFIGURED_TOOLCHAIN_ENTRIES = [
  'scripts/e2e-affected.mjs',
  'scripts/configured-shards.mjs',
  'scripts/configured-lanes.mjs',
  'scripts/configured-verdict.mjs',
  'scripts/e2e-run-integrity.mjs',
  // The local stack every configured job runs against (its images, its readiness check).
  'scripts/configured-stack.mjs',
  'playwright.live.config.ts',
];
let toolchainCache = null;
export function configuredToolchain() {
  toolchainCache ??= new Set(CONFIGURED_TOOLCHAIN_ENTRIES.flatMap((entry) => [...importClosure(entry, readCheckout)]));
  return toolchainCache;
}

/** Whether a changed file is shared configured ground: the whole configured set runs for it. */
export function configuredFullFor(file, toolchain, devServer) {
  if (CONFIGURED_FULL.some((r) => r.test(file))) return true;
  // Only a script or a root config can be in the toolchain or the dev server's startup modules (its
  // /api plugins serve every configured spec), so nothing else reads them.
  if (!/^(scripts\/|playwright\.|vite\.)/.test(file)) return false;
  return (toolchain ?? configuredToolchain()).has(file) || (devServer ?? devServerModules()).has(file);
}

/**
 * THE APP'S IMPORT GRAPH (cicd-improvement ci06), for the configured selection: every module under
 * src/ and api/ with the relative imports it makes (static, side-effect, literal `import()`, `?raw`,
 * CSS), resolved as the bundler does (`resolveModule`: .ts, .tsx, .mjs, .js, .jsx, index files, a
 * name written with its extension such as `x.css`). `unresolved` names every module with a relative
 * import that names no file: what lies behind it is unknown.
 *
 * @param {Map<string, string>} sources repo-relative path -> text, of every module
 * @param {Set<string>} [files] every file an import may name (a `?raw` text, a `.json`), modules included
 * @returns {{ importers: Map<string, string[]>, imports: Map<string, string[]>, unresolved: Set<string> }}
 */
export function sourceGraph(sources, files = new Set(sources.keys())) {
  const importers = new Map();
  const imports = new Map();
  const unresolved = new Set();
  const has = (f) => (files.has(f) ? f : null);
  for (const [file, text] of sources) {
    // Imports a literal walk cannot follow (a glob, a template import()) leave the module unknown.
    if (/import\.meta\.glob\s*\(|\bimport\s*\(\s*`[^`]*\$\{/.test(withoutLineComments(text))) unresolved.add(file);
    const out = new Set();
    for (const spec of importSpecifiers(text)) {
      const target = resolveModule(joinPath(dirOf(file), spec.replace(/\?.*$/, '')), has);
      if (!target) unresolved.add(file);
      else if (target !== file) out.add(target);
    }
    for (const target of out) {
      if (!importers.has(target)) importers.set(target, []);
      importers.get(target).push(file);
    }
    imports.set(file, [...out]);
  }
  return { importers, imports, unresolved };
}

/** `sourceGraph` over this checkout's src/ and api/, read once per process. */
let sourceGraphCache = null;
export function checkoutSourceGraph() {
  if (sourceGraphCache) return sourceGraphCache;
  const sources = new Map();
  const files = new Set();
  for (const dir of ['src', 'api']) {
    // Files only: a directory in the set would resolve `./templates/x` to the directory, not its index.
    for (const entry of readdirSync(join(REPO_ROOT, dir), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = `${relative(REPO_ROOT, join(entry.parentPath ?? entry.path, entry.name)).replaceAll('\\', '/')}`;
      files.add(file);
      if (/\.(m?[jt]sx?|css)$/.test(file)) sources.set(file, readCheckout(file) ?? '');
    }
  }
  // NoaCG Bridge's own rules, which a practice page runs too: modules with imports of their own.
  for (const file of DEPLOYED_BRIDGE_FILES) {
    files.add(file);
    sources.set(file, readCheckout(file) ?? '');
  }
  // The files outside src/ and api/ a source module imports: the e2e registry's EXTRA modules
  // (scripts/e2e-module-registry.mjs), the env probe. Each is a leaf, so knowing it exists is enough.
  for (const path of REGISTRY_EXTRA) files.add(path.slice(1));
  sourceGraphCache = sourceGraph(sources, files);
  return sourceGraphCache;
}

/**
 * THE CONFIGURED SPECS A SOURCE CHANGE REACHES THROUGH IMPORTS (ci06, the rule model reassessed after
 * two /so rounds). A configured spec depends on its declared files (its `covers:` lines) and on every
 * module they import, transitively: a changed file selects each configured spec that declares the
 * file itself or any module that imports it, directly or through others. A spec whose declared
 * files reach a module with an unresolvable import has an unknown closure, and every src/ or api/
 * change selects it. `outside` says no declared closure holds the file.
 *
 * @param {string} file repo-relative path under src/ or api/
 * @param {ReturnType<typeof sourceGraph>} graph
 * @param {{ spec: string, test: (f: string) => boolean }[]} coverage the configured specs' covers
 * @returns {{ specs: string[], outside: boolean }}
 */
const unknownSpecs = new WeakMap();
export function configuredByImports(file, graph, coverage) {
  const up = importedBy(graph.importers, [file]);
  const specs = new Set(coverage.filter((c) => up.some((f) => c.test(f))).map((c) => c.spec));
  const outside = specs.size === 0;
  // The specs whose closure is unknown, once per graph: they do not depend on the changed file.
  if (!unknownSpecs.has(graph)) {
    const behind = importedBy(graph.importers, [...graph.unresolved]);
    unknownSpecs.set(graph, coverage.filter((c) => behind.some((f) => c.test(f))).map((c) => c.spec));
  }
  for (const s of unknownSpecs.get(graph)) specs.add(s);
  return { specs: [...specs].sort(), outside };
}

/** Whether `file` reaches src/backend/ through its imports, directly or through others. */
export function reachesBackend(file, graph) {
  const seen = new Set([file]);
  const queue = [file];
  while (queue.length) {
    for (const next of graph.imports.get(queue.pop()) ?? []) {
      if (/^src\/backend\//.test(next)) return true;
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return false;
}

/**
 * THE CLASSIFICATION, as a pure function of a changed-file list.
 *
 * Split out from the CLI so it can be tested without a git repository and a real diff. That is
 * not tidiness: this function decides how much of the suite runs, and its worst failure - saying
 * "nothing to run" when something should have - is silent by construction. It shipped exactly
 * that on 2026-08-06 (a change to files the Playwright configs import, hidden by the blanket
 * `scripts/` exemption) and the gate went green having executed zero specs. A pure function is
 * one that can be pinned with a list of realistic merges and an expected size for each.
 *
 * A CHANGED SPEC THAT NO LONGER EXISTS PLANS NOTHING. The diff lists a deleted file like any
 * other, and a deleted spec's tests are gone, so there is nothing of it to run; planning its
 * name anyway handed CI a ghost that `emitJson` rightly refuses. `specsOnDisk` is the bare spec
 * names in `e2e/` (`specFilesOnDisk()`); the function stays pure because the caller supplies it,
 * and leaving it out keeps the old behaviour for callers that only reason about names.
 *
 * A FILE WHOSE EDIT IS ONLY COPY is planned by the specs that name what changed
 * (scripts/e2e-affected-copy.mjs), not by its covers lines or the core escalation. `copyEdits`
 * maps such a file to its edit, as `copyEdit` classified it from the two versions; a file absent
 * from it is planned exactly as before, and with no map at all nothing changes. `specTexts` is
 * every spec's source with the e2e helpers it imports, which the naming search reads. Of the
 * file's normal coverage two kinds stay: `baselined`, the specs with screenshot baselines, since a
 * picture compares every pixel; and, when the wording GREW, `measuring`, the specs that measure
 * geometry, since longer words are how a fit breaks. The catalog and configured flags are asked
 * first either way.
 *
 * A CHANGED E2E HELPER is planned by the specs that import it (`helpers`, from `helperReach`),
 * raising the catalog or configured flag when one of those is a catalog or configured spec. A
 * helper the map has no specs for, or one a config loads, falls through to CORE as before, and
 * with no map at all nothing changes.
 *
 * A FILE A SPEC READS BY PATH OR OPENS BY ROUTE (`readers`, from `readerIndex`; this checkout's
 * by default, null to leave it out) adds those specs wherever a header's specs would be added, and
 * before IGNORE as well. It never replaces an escalation: an unmapped fixture still escalates, and
 * its readers come on top (listed in `readPlanned`). A CORE file keeps its readers too, except the
 * app shell every spec opens (cf11, #1921).
 *
 * Two import graphs default to this checkout's: `devServer` (`devServerModules`), the modules the
 * dev server loads at startup, which IGNORE never swallows; and `rawImporters`
 * (`checkoutRawImporters`, read only when the change touches src/), which adds each changed `?raw` file's importers to the plan (listed in
 * `rawPlanned`). A caller that loads a planner from elsewhere passes both.
 * `central` replaces the CENTRAL rules, so a replay can plan with and without a mapping.
 *
 * @param {string[]} changed        repo-relative paths, forward slashes
 * @param {{ sprintFocus?: boolean, specsOnDisk?: string[] | null,
 *           copyEdits?: Map<string, { kind: 'text'|'class', terms: string[], grew?: boolean }>,
 *           specTexts?: Map<string, string>, baselined?: string[], measuring?: string[],
 *           traced?: { files: Map<string, string[]>, broad: Set<string>, problem: string | null } | null,
 *           helpers?: ReturnType<typeof helperReach> | null,
 *           devServer?: Set<string>, rawImporters?: Map<string, string[]>,
 *           suiteSetup?: { offline: Set<string>, catalog: Set<string>, install?: Set<string> }, quarantined?: string[] }} [opts]
 *   `suiteSetup` (`suiteSetupModules`) is what the Playwright setup loads; `quarantined` the store
 *   identities its smoke set leaves out (read from e2e/quarantine.json when omitted).
 *   `traced` is the nightly's map (`readTracedMap`); null leaves it out, which only tests do.
 *   `ciWorkflow` is ci.yml's `{ before, after }` text for a change that edits it (`workflowContext`);
 *   omitted, an edit of ci.yml is unknown and raises the catalog run. `catalogActions` is the set
 *   of `.github/actions/` directories the catalog jobs use (`catalogJobActions`), read from this
 *   checkout when omitted.
 * @returns {{ mode: 'none'|'subset'|'full', specs: string[], catalog: boolean, unmapped: string[],
 *             focusApplied: boolean, copyOnly: string[], helperPlanned: string[], rawPlanned: string[], readPlanned: string[] }}
 */
export function planFor(
  changed,
  { sprintFocus = false, specsOnDisk = null, coverage = COVERAGE, copyEdits = new Map(), specTexts = new Map(), baselined = [], measuring = [], traced = null, helpers = null, devServer = devServerModules(), suiteSetup, quarantined, rawImporters = null, catalogReach, readers, ciWorkflow, catalogActions,
    configuredCoverage = CONFIGURED_COVERAGE, configuredOnDisk = CONFIGURED_SPECS, configuredShared = configuredFullFor, appGraph, critical = CRITICAL, central: centralRules = CENTRAL } = {},
) {
  // Built on first use: a change of only specs, helpers or CORE files never reads e2e/ for it.
  let readIndex = readers;
  // Read lazily: `outsideCatalog` is false for every non-src file whatever the reach says, so a
  // change with nothing the reach could hold has no use for it.
  const reachAsked = catalogReach !== undefined || mayBeInReach(changed);
  const reach = catalogReach !== undefined ? catalogReach : reachAsked ? checkoutCatalogReach() : null;
  // Every `?raw` file lives under src/, so a change with nothing there skips reading the tree.
  const rawEdges = rawImporters ?? (changed.some((f) => f.startsWith('src/')) ? checkoutRawImporters() : new Map());
  const onDisk = specsOnDisk ? new Set(specsOnDisk) : null;
  const specs = new Set();
  let full = false;
  let catalog = false;
  // THE CONFIGURED SELECTION (ci06): which configured specs this change selects, and why. `whole`
  // names the files that select the whole configured set; `why` maps every other contributing file
  // to the configured specs it selected.
  const configuredOn = new Set(configuredOnDisk);
  const configuredSel = new Set();
  const configuredWhole = new Set();
  const configuredWhy = new Map();
  const selectConfigured = (file, list) => {
    const kept = list.filter((s) => configuredOn.has(s));
    if (!kept.length) return;
    for (const s of kept) configuredSel.add(s);
    configuredWhy.set(file, [...new Set([...(configuredWhy.get(file) ?? []), ...kept])].sort());
  };
  const unmapped = [];
  // The changed files the offline app can observe (`isProductFile`): any one of them makes this a
  // product change, which runs the critical journeys (below).
  const productFiles = [];
  const copyOnly = [];
  const helperPlanned = [];
  const readPlanned = [];
  /** Plans the specs that read `file` by path or route (those `keep` allows), with their flags. */
  const addReaders = (file, keep = () => true) => {
    if (readIndex === undefined) readIndex = checkoutReaders();
    if (!readIndex) return;
    const read = readersOf(file, readIndex);
    const kept = read.specs.filter((s) => keep(s) && (!onDisk || onDisk.has(s)));
    // Configured readers are never narrowed by `keep`: the configured set has no screenshot rule.
    selectConfigured(file, read.configuredSpecs ?? []);
    if (!kept.length && !read.catalog) return;
    readPlanned.push(file);
    for (const s of kept) specs.add(s);
    if (read.catalog) catalog = true;
  };
  const fromTrace = new Set();
  const tracedEscalated = [];
  const tracedBroad = [];
  // Whether any file that asked for the whole suite could move the catalog: the question sprint
  // focus leaves open once it has turned that escalation into the shared-change set.
  let escalationReachesCatalog = false;
  // A file that escalates is uncertain for the configured suite too: it selects the whole configured set.
  const escalate = (file) => {
    full = true;
    configuredWhole.add(file);
    if (!outsideCatalog(file, reach)) escalationReachesCatalog = true;
  };
  // A changed `?raw` file plans the module that inlines it as well as itself, with that module's
  // whole coverage: the copy path never narrows an importer brought in this way.
  const rawPlanned = changed.filter((f) => rawEdges.has(f));
  // THE SETUP SMOKE SET (#1334): the critical journeys this run will actually block on. Read only
  // when a changed file needs it; the quarantine leaves a journey out exactly as the run will.
  const setupPlanned = [];
  let setupSmoke = null;
  const smokeSet = () => {
    if (setupSmoke) return setupSmoke;
    const out = new Set((quarantined ?? quarantineOnDisk()).map(planIdentity));
    setupSmoke = critical.filter((s) => !out.has(s) && (!onDisk || onDisk.has(s)));
    return setupSmoke;
  };
  // Read for every change: the setup actions' scripts load src/ and build player-host/ too (#3308).
  const setup = suiteSetup ?? checkoutSuiteSetup();
  const installSet = setup.install ?? new Set();
  const installDirs = [...installSet].filter((f) => f.endsWith('/'));
  const installs = { has: (file) => installSet.has(file) || installDirs.some((dir) => file.startsWith(dir)) };
  const inSetup = (file) => setup.offline.has(file) || setup.catalog.has(file) || installs.has(file);
  const viaRaw = new Set(rawPlanned.flatMap((f) => rawEdges.get(f)));

  for (const file of new Set([...changed, ...viaRaw])) {
    // Asked BEFORE the ignore list, deliberately: `e2e/configured/**` and `supabase/` are ignored
    // for the offline plan (those specs cannot run here), and that is precisely the file set whose
    // change most needs the configured suite. An edited configured spec (or its baselines) runs
    // itself; shared configured ground runs the whole set; a covers line runs its spec.
    const configuredSpec = /^e2e\/configured\/([^/]+\.spec\.ts)(?:-snapshots\/|$)/.exec(file)?.[1];
    // App source reaches the configured specs whose declared files import it (`configuredByImports`).
    // Outside every declared closure, backend-facing source, or a module that imports src/backend/
    // directly, is uncertain and selects the whole set.
    // A backend-facing file no header names is shared by every spec that calls the backend, whatever
    // its import closure says (api/_lib/http.ts sits in 13 declared closures and serves every route).
    let configuredNamed = configuredCoverage.filter((c) => c.test(file)).map((c) => c.spec);
    let backendOutside = !configuredNamed.length && CONFIGURED_BACKEND.some((r) => r.test(file));
    if (/^(src|api)\//.test(file)) {
      if (appGraph === undefined) appGraph = checkoutSourceGraph();
      if (appGraph) {
        const imported = configuredByImports(file, appGraph, configuredCoverage);
        configuredNamed = [...new Set([...configuredNamed, ...imported.specs])];
        if (imported.outside && reachesBackend(file, appGraph)) backendOutside = true;
      }
    }
    if (configuredSpec) selectConfigured(file, [configuredSpec]);
    else if (configuredShared(file, undefined, devServer) || backendOutside) configuredWhole.add(file);
    selectConfigured(file, configuredNamed);
    // The catalog reach is asked before IGNORE for the same reason: a script a catalog spec imports
    // (scripts/rules.mjs) or the catalog job runs (scripts/check-catalog-emit.mjs) is ignored for
    // the offline suite and is still something the gate runs.
    if (inCatalogReach(file, reach)) catalog = true;
    // The catalog job's own definition and the actions it uses (#3300), asked before IGNORE too:
    // `.github/` is ignored for the offline suite, and the job is still only proven by running it.
    if (file === CI_WORKFLOW && (!ciWorkflow || catalogJobEdited(ciWorkflow.before, ciWorkflow.after))) catalog = true;
    const action = /^(\.github\/actions\/[^/]+)\//.exec(file)?.[1];
    if (action && (catalogActions ??= checkoutCatalogJobActions()).has(action)) catalog = true;
    // A script a spec job's setup action runs (#3308) fails every shard and the catalog job before
    // their first spec, so any one spec and the catalog run detect it: the smoke set and the flag,
    // asked before IGNORE (scripts/build-player-host.mjs is past it; gen-video-font-css.mjs is not).
    if (installs.has(file)) {
      catalog = true;
      if (!setupPlanned.includes(file)) setupPlanned.push(file);
      if (critical.length > 0 && smokeSet().length === 0) escalate(file);
      else for (const s of smokeSet()) specs.add(s);
    }
    // A dev-server module raises the catalog run unless it is exempt by name (#3303): the catalog
    // tripwire starts `npm run dev`, and only it measures what that server hands the catalog specs.
    if (devServer.has(file) && !DEV_SERVER_OUTSIDE_CATALOG.has(file)) catalog = true;
    // The specs that read this file by path or open it by route (`readerIndex`), asked before
    // IGNORE too: a fixture under the ignored `scripts/` is still something a spec reads. They join
    // the plan wherever a header's specs would, and never stand in for an escalation.
    const ignored = IGNORE.some((r) => r.test(file));
    if (ignored && !devServer.has(file) && !inSetup(file) && !CORE.some((r) => r.test(file))) {
      addReaders(file);
      continue;
    }
    // A module the Playwright setup loads, which IGNORE would have swallowed (#1334). Its fault
    // breaks every spec at setup, so any one spec detects it: it runs the critical journeys as a
    // smoke set, not the whole suite (scripts/rules.mjs alone changes several times a week), beside
    // its readers and headers. A setup module CORE names (the port, the worker count, the run queue)
    // still escalates below, and a dev-server module keeps its own rule. With no journey left to
    // block on it escalates, so the run is never empty; a caller that passes `critical: []` asks for
    // covering specs only (collision-check) and gets its readers.
    if (ignored && !devServer.has(file) && !CORE.some((r) => r.test(file))) {
      if (!setupPlanned.includes(file)) setupPlanned.push(file);
      addReaders(file);
      for (const c of coverage) if (c.test(file)) specs.add(c.spec);
      if (setup.catalog.has(file) || installs.has(file)) catalog = true;
      else if (critical.length > 0 && smokeSet().length === 0) escalate(file);
      else if (setup.offline.has(file)) for (const s of smokeSet()) specs.add(s);
      continue;
    }
    if (CATALOG_TRIGGERS.some((r) => r.test(file))) catalog = true;
    if (isProductFile(file) || devServer.has(file)) productFiles.push(file);
    if (/^e2e\/[^/]+\.spec\.ts$/.test(file)) {
      const name = file.replace(/^e2e\//, '');
      if (!onDisk || onDisk.has(name)) specs.add(name); // a deleted spec has nothing left to run
      continue;
    }
    // A spec's screenshot baselines (`<name>.spec.ts-snapshots/`) are that spec's own input: a
    // re-recorded picture runs the spec that compares against it, and nothing else.
    const baselineOf = /^e2e\/([^/]+\.spec\.ts)-snapshots\//.exec(file)?.[1];
    if (baselineOf) {
      if (!onDisk || onDisk.has(baselineOf)) specs.add(baselineOf);
      continue;
    }
    const copy = viaRaw.has(file) ? null : copyEdits.get(file);
    if (copy) {
      copyOnly.push(file);
      for (const s of specsNaming(copy, specTexts)) specs.add(s);
      const kept = (spec) => baselined.includes(spec) || (copy.grew && measuring.includes(spec));
      for (const c of coverage) if (kept(c.spec) && c.test(file)) specs.add(c.spec);
      // Its readers are coverage too, and keep it on the same terms: a reader with screenshot
      // baselines, or one that measures when the wording grew.
      addReaders(file, kept);
      continue;
    }
    const helper = helpers?.get(file);
    if (helper && !helper.suiteWide && (helper.specs.length > 0 || helper.catalog || helper.configured)) {
      helperPlanned.push(file);
      for (const s of helper.specs) if (!onDisk || onDisk.has(s)) specs.add(s);
      if (helper.catalog) catalog = true;
      selectConfigured(file, helper.configuredSpecs ?? []);
      // A helper that says a configured spec imports it but cannot name which is uncertain.
      if (helper.configured && !(helper.configuredSpecs ?? []).length) configuredWhole.add(file);
      continue;
    }
    const covering = coverage.filter((c) => c.test(file));
    if (CORE.some((r) => r.test(file))) {
      escalate(file);
      // A CORE file keeps the specs whose own header names it, beside the shared-change set: a
      // `src/model/project.ts` change planned the 77 shared specs, none of which reads a
      // reservation, and dropped save-transaction.spec.ts, which names the file and fails on
      // the #1402 regression (cicd-improvement ci11, fault F2).
      for (const c of covering) specs.add(c.spec);
      // And the specs that read it by path or import it by its URL (cicd-followup cf11, #1921): a
      // `src/store/videoProjectStore.ts` change planned the shared-change set and dropped
      // video-hyperframes.spec.ts, which imports that store in the page and asserts on what it holds.
      // The bound is the app shell: every spec opens /app, so app.html's readers are the suite.
      if (!APP_SHELL.test(file)) addReaders(file);
      continue;
    }
    const central = centralRules.filter(([r]) => r.test(file));
    // THE TRACED HALF: the specs whose browser executed this file on the last nightly
    // (scripts/e2e-traced.mjs), added to whatever the curated headers name. A map that cannot be
    // trusted escalates the file instead of being skipped. A file most of the suite executes is
    // BROAD: it escalates like CORE and the plan names it, unless `BROAD_ESCALATES` is switched
    // off, when it keeps only its curated selection (the cost of each is measured there). CENTRAL
    // source is known to be invisible to the browser, so it never asks.
    if (traced && central.length === 0) {
      if (traced.problem) {
        tracedEscalated.push(file);
        escalate(file);
      } else if (traced.broad.has(file)) {
        tracedBroad.push(file);
        if (traced.broadEscalates) escalate(file);
      } else {
        for (const s of traced.files.get(file) ?? []) if (!onDisk || onDisk.has(s)) fromTrace.add(s);
      }
    }
    // A `?raw` file's importer is planned beside it, so that is its mapping even when no header
    // names the file itself; an unmapped importer still escalates on its own turn.
    addReaders(file);
    if (covering.length === 0 && central.length === 0 && !rawEdges.has(file)) {
      unmapped.push(file); // Unknown territory: be safe, run everything, and say why.
      escalate(file);
    } else {
      for (const c of covering) specs.add(c.spec);
      for (const [, list] of central) for (const s of list) specs.add(s);
      if (ESCALATES_WITH_HEADERS.some((r) => r.test(file))) escalate(file);
    }
  }

  // Only what the curated rules did not already name, so the plan can say what tracing added.
  const traceOnly = [...fromTrace].filter((s) => !specs.has(s)).sort();
  for (const s of traceOnly) specs.add(s);

  // The escalation that would have run everything runs the SHARED-CHANGE SET instead (the specs
  // whose header says `// focus`, union with whatever the mapped rules already named), unless the
  // caller asked for the whole suite by name. The full->catalog coupling below is kept for an
  // intercepted run only where the catalog reach cannot rule it out (`outsideCatalog`): a
  // styles.css tweak, which no catalog spec loads, stops paying the 25-minute catalog gate, while
  // package.json, an unknown root file, or any escalation while the reach is unknown, still pay it. Until
  // 2026-10-31 the coupling was dropped for every intercepted run, so src/model/easings.ts and
  // package.json planned no catalog gate at all.
  let focusApplied = false;
  if (full && sprintFocus) {
    full = false;
    focusApplied = true;
    for (const s of FOCUS) specs.add(s);
    if (escalationReachesCatalog) catalog = true;
  }
  // A core/unmapped change gets the same conservative default the offline suite gets: assume it
  // could touch the catalog too, rather than trusting CATALOG_TRIGGERS to have named every path.
  if (full) catalog = true;

  // THE CRITICAL JOURNEYS RUN ON EVERY PRODUCT CHANGE (cicd-followup cf12, #1895): the
  // `// critical:` specs join a product change's plan, as a safety net beside what its headers
  // select, not instead of it. The plan is a set, so a journey the change already selected (its
  // header, the shared-change set, a full run) runs once; `criticalAdded` is only what this rule
  // put in, which is what the rule costs. Quarantined journeys still leave the blocking shards
  // later (`splitQuarantined`), like any other planned spec.
  const criticalAdded = [];
  if (!full && productFiles.length > 0) {
    for (const s of critical) {
      if (specs.has(s) || (onDisk && !onDisk.has(s))) continue;
      specs.add(s);
      criticalAdded.push(s);
    }
  }

  const list = full ? [] : [...specs].sort();
  // `configured` never changes `mode`: the configured suite runs in its own job on its own local
  // stack (ci.yml `configured`, cicd-improvement ci06), so a change that touches ONLY its territory
  // reports 'none' for the offline gate and its configured selection below.
  const mode = full ? 'full' : list.length === 0 && !catalog ? 'none' : 'subset';
  const configuredAll = configuredWhole.size > 0;
  const configuredSpecs = configuredAll ? [...configuredOn].sort() : [...configuredSel].sort();
  const configured = configuredSpecs.length > 0;
  return {
    mode, specs: list, catalog, configured, configuredSpecs, configuredAll,
    configuredReasons: { whole: [...configuredWhole].sort(), files: Object.fromEntries([...configuredWhy].sort()) },
    unmapped, focusApplied, copyOnly, helperPlanned, rawPlanned, readPlanned, setupPlanned,
    critical: { product: productFiles.length > 0, added: criticalAdded },
    traced: full ? [] : traceOnly,
    tracedProblem: tracedEscalated.length > 0 ? traced.problem : null,
    tracedEscalated,
    tracedBroad,
    catalogReachUnknown: reachAsked && reach === null,
  };
}

/**
 * How much runner time one shard should be worth, in minutes of measured test execution.
 *
 * SET FROM THE FIXED COST OF ADDING A SHARD, which is about a minute when nothing is wrong: 0.3
 * of job setup (checkout 0.08, setup-node 0.03, a cached install 0.13, the browser cache 0.08)
 * and about 0.7 inside the step for Playwright's own start and the dev-server boot. Measured on
 * run 32301623379: three shards, 22.0 table-minutes, 7.8-9.7 min per job - which the model
 * `minutes / n + 1.0` predicts to within a few seconds, and which the nine-shard full runs
 * beside it match too.
 *
 * "WHEN NOTHING IS WRONG" IS NOT AN ASSUMPTION ANY MORE, and it should never have been one. That
 * 0.3 was a reading from a good day: over the 90 shard jobs of the ten runs to 2026-09-04 08:43
 * the install alone averaged 6.4 minutes and reached 10.2 at the p90, which is what actually
 * killed the two shards this file's packer was meant to save. `budgetMinutes`
 * (scripts/e2e-durations.mjs) now carries the MEASURED per-job cost, `shardsFor` sizes against
 * the job cap as well as against this target, and a plan that cannot fit says so instead of
 * discovering it one cancelled shard at a time.
 *
 * At three minutes a shard the setup is ~25% overhead, and below that an extra runner stops
 * paying. It is deliberately much lower than it could have been before 2026-08-19: until the
 * apt call in `.github/actions/playwright-chromium` was tied to the browser cache miss, adding a
 * shard cost 3.5 minutes of setup rather than one, and the old workflow comment's "beyond four,
 * the 52 s of per-shard setup costs more than it saves" was understating its own case. Making a
 * shard cheap is what makes sharding finely correct.
 *
 * The full plan is now 209.9 slow-runner minutes (2026-10-17, six runs to 39000659873 plus the
 * save-transaction matrix measured in run 39048521384's retry), so this target asks for 70 shards
 * and the ceiling below holds it. Whatever the target says, a full run always gets exactly
 * MAX_SHARDS runners, so that ceiling is what decides whether the suite fits.
 */
export const SHARD_TARGET_MINUTES = 3;

/**
 * The ceiling, for the reasons ci.yml's `strategy` comment gives: every shard is an independent
 * runner, so the chance one of them hits an infrastructure hiccup grows with the count, and the
 * account's 20-concurrent-job limit is a real constraint here - runs starting while two other
 * branches were mid-gate waited 22 to 45 minutes for a runner over the 60 runs to 2026-08-19.
 *
 * SET AS THE SMALLEST COUNT THAT KEEPS THE THREE-MINUTE SAFETY MARGIN on the latest measured
 * full run, which is how it went from nine to ten on 2026-10-03 (run 37149189106) and from ten to
 * eleven on 2026-10-11. In that week 32 new spec files took the suite from 132 to 154-169
 * measured minutes; the table, still from 2026-10-04, packed them at the 0.25-minute median, and
 * two full runs on main lost a shard at the 20-minute cap (issue #1020). Re-recorded from run
 * 38144735534, ten bins predict 17.5 minutes each, over the 17 the margin allows; eleven predict
 * 16.0, and 15.7 when packed by that run and replayed on run 38149569873's file costs. When
 * `emitJson` warns that the plan does not fit again, re-record the table first and raise this
 * only if the re-recorded plan still does not fit.
 *
 * ELEVEN TO THIRTEEN on 2026-10-17, and the margin is now checked against the SLOWEST RUNNER, not
 * the table. Eleven lost a shard at the cap on 32 of the 55 full main runs from 2026-10-15 04:00
 * to 2026-10-17 04:00 while the table said 15.6 minutes: a one-run table hid the runner lottery (scripts/e2e-durations.mjs header).
 * Re-recorded at the slow-runner percentile over six runs, the suite is 183.3 table-minutes, not
 * 165.9. Twelve bins then predict 15.8 and pass the rule above, but scored with each spec's fitted
 * cost at every runner speed seen in 152 shards (14 full main runs to 2026-10-17), the heaviest of
 * twelve reaches 18.4 on the slowest runner and is inside the three-minute band for 10% of
 * shard-runner pairs; the heaviest of thirteen reaches 16.7, outside it for all of them. So the
 * rule is now: the smallest count whose heaviest bin keeps three minutes on the slowest runner
 * measured. Two more shards cost about one runner-minute per full run (each adds ~0.4 of setup
 * and ~0.15 of Playwright start; the tests are the same minutes split thinner), against the
 * ~45 a shard killed at the cap costs in its dead 20 minutes and the retry's re-run.
 *
 * THIRTEEN TO FIFTEEN on 2026-10-17 (issue #1405), for a suite that had grown without the table
 * knowing: e2e/save-transaction.spec.ts was never recorded (every full run since it landed lost
 * its shard at the cap, and the table is recorded from green runs only), so the packer priced its
 * 107 cases at the 0.4-minute median while they cost 26.7 minutes on one runner - the retry job of
 * run 39048521384 is the complete measurement, and shard 7 of that run and of 39046375406 died
 * carrying them. No shard count fits a 26.7-minute file under a 20-minute cap, so the matrix is
 * six files now (e2e/_saveMatrix.ts says which rows went where), each weighted in the table from
 * that retry. The suite is then 209.9 table-minutes: thirteen bins of 16.15 reach 19.1 on the
 * slowest runner measured (0.9 of margin), fourteen of 15.0 reach 17.7 (2.3), fifteen of 14.0
 * reach 16.6 (3.4) - so fifteen by the rule above. MAIN_RUNNERS (scripts/e2e-capacity.mjs) does
 * NOT follow: the budget line reads 98% of thirteen runners, which is the truth about the suite
 * and the pressure the budget spec asks for, and raising the envelope is a reviewed decision of
 * its own.
 */
export const MAX_SHARDS = 15;

/**
 * HOW MANY RUNNERS THIS PLAN IS WORTH, from measured minutes rather than from a file count.
 *
 * The old rule was `full ? 9 : min(4, floor(files / 4))`, and the cap was the expensive half:
 * under sprint focus and the curated map, a "subset" is routinely 70-100 of the 128 spec files,
 * so 80% of the suite ran on 44% of the runners and a targeted run finished LATER than the full
 * one. Measured on run 32174589727: 103 specs, 58.3 min of tests, 4 shards, 14.6 min each -
 * against 7.4 min a shard on the full run beside it.
 *
 * A spec the table has never measured counts as the MEDIAN rather than as zero: a new spec file
 * must be able to raise the shard count, and zero would let a plan made entirely of new specs
 * ask for one runner. This function still decides only the runner COUNT and never which tests
 * run, so a wrong number here cannot cost coverage - but since `packShards` began spending the
 * same durations on balance, the accuracy matters more than it did, and `emitJson` names every
 * spec it had to guess at rather than guessing quietly.
 *
 * TWO REASONS TO ASK FOR A RUNNER, and the bigger one wins. The target above is an EFFICIENCY
 * question - below three minutes an extra runner stops paying for itself. `budgetMinutes` is a
 * DEADLINE question - how much a shard can carry and still come in under ci.yml's 20-minute cap,
 * given the measured per-job overhead. The target has always asked for more runners than the cap
 * needs, so on a healthy day this second term changes nothing; it earns its place on an unhealthy
 * one, where it is what makes `emitJson` able to say the plan does not fit instead of finding out
 * from a cancelled shard.
 *
 * @param {{ mode: 'none'|'subset'|'full', specs: string[] }} plan
 * @param {{ minutes: Record<string, number> }} [table]
 * @returns {number} shard count, at least 1
 */
export function shardsFor({ mode, specs }, table = readTable(), suite = specFilesOnDisk()) {
  if (mode === 'none') return 1;
  const minutes = planMinutes({ mode, specs }, table, suite);
  const forThroughput = Math.ceil(minutes / SHARD_TARGET_MINUTES);
  const forCap = Math.ceil(minutes / budgetMinutes(table));
  return Math.min(MAX_SHARDS, Math.max(1, forThroughput, forCap));
}

/**
 * The measured minutes a plan is worth, over THE FILES IT WILL ACTUALLY RUN.
 *
 * A full plan's file list is the e2e DIRECTORY, not `specs` (which a full plan deliberately
 * leaves empty) and not the table's keys. Summing the table's keys instead - which is what this
 * did until the review of 2026-09-04 - gets both ends wrong in the same direction the sizing
 * cannot afford: a spec on disk that the table has never measured contributes ZERO rather than
 * the median, so a stale table under-asks for runners exactly when the cap term exists to catch
 * it, and an entry left behind by a deleted spec is counted for work nobody will do. `packShards`
 * and the prediction beside it already enumerate from the directory, so this is also what makes
 * the two agree about the same plan.
 */
export function planMinutes({ mode, specs }, table = readTable(), suite = specFilesOnDisk()) {
  return minutesFor(mode === 'full' ? suite : specs, table);
}

/**
 * WHAT ONE SPEC IS WORTH, as a function bound to a table.
 *
 * The one place the "unmeasured counts as the median" rule lives. Sizing, packing and the
 * wall-clock prediction all need it and all used to carry their own copy, which is how two of
 * them can come to disagree about the same plan.
 */
function weigher(table) {
  const median = medianOf(Object.values(table.minutes));
  return (spec) => table.minutes[spec] ?? median;
}

/** What a list of spec files is worth, in measured minutes (an unmeasured spec at the median). */
export function minutesFor(files, table) {
  const weight = weigher(table);
  return files.reduce((sum, spec) => sum + weight(spec), 0);
}

/** The middle measured duration - what an unmeasured spec is worth to both sizing and packing. */
function medianOf(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : 0;
}

/**
 * ONE SPEC FILE, as a Playwright positional filter that matches THAT FILE AND NO OTHER.
 *
 * Playwright's positional arguments are REGULAR EXPRESSIONS matched against the whole test-file
 * path, not file names, so a bare `control.spec.ts` also selects `ai-more-control.spec.ts` and
 * `hosted-control.spec.ts`. Five such collisions exist in `e2e/` today (`control`, `format`,
 * `import`, `project`, and the pairs above), and under the old `--shard=i/n` split they cost
 * nothing: the filter was the whole plan and Playwright divided the union, so a file pulled in
 * twice was still run once. Handing each runner its OWN file list removes that protection - the
 * same spec would land on two shards, run twice, and unbalance both.
 *
 * The leading separator class is what anchors it, and it has to be a class rather than `/`
 * because the path is built by the OS: `C:\...\e2e\control.spec.ts` on a developer's machine,
 * `/home/runner/.../e2e/control.spec.ts` on the runner. Verified both directions against
 * `playwright test --list`.
 */
// The builder itself lives with the other spec-name conversions (scripts/e2e-spec-names.mjs), so
// the quarantine and the retry can use it without loading the planner; re-exported here because
// ci.yml's shard step and the tests reach it through this module.
export { specFilterArg };

/**
 * WHICH SPEC FILES EACH RUNNER GETS, bin-packed by measured duration.
 *
 * WHY THIS REPLACED `--shard=i/n`. Playwright shards by test COUNT, so the spread inside a shard
 * set is whatever the split happens to give. Measured over the 30 ci.yml runs on `main` from
 * 2026-09-02 23:06 to 2026-09-04 02:23, per-shard mean wall clock on the 26 green runs was:
 *
 *   shard 1  8.8 min      shard 4  12.5     shard 7  13.0
 *   shard 2 14.6 min      shard 5  11.0     shard 8  12.3
 *   shard 3 10.1 min      shard 6  11.1     shard 9  12.4
 *
 * A 1.66x spread with nothing wrong: shard 2 sat at 14.6 against the job's 20-minute cap while
 * shard 1 idled at 8.8. Ordinary runner variance on top of that is what tipped 4 of those 30 runs
 * over the cap - and a shard killed by its own `timeout-minutes` is recorded by GitHub as
 * `cancelled`, which makes the whole RUN cancelled and poisons every instrument downstream
 * (measured on the shard-cap row, whose handoff was drained on 2026-09-09 and prints from
 * `git show ba427e57:docs/handoffs/2026-09-04-t-shard-cap-poisons-every-gate.md`).
 * Longest-processing-time-first packing pulls every shard to within a few percent of the balanced
 * 11.1 min, which turns shard 2's 2.6 minutes of headroom into about eight.
 *
 * WHAT MAKES IT SAFE, and it is the objection ci.yml raised for three weeks: an explicit per-shard
 * file list means a spec missing from the assignment is a spec nobody runs, where a missing
 * DURATION used to cost only wall clock. So the packer takes the suite from `allSpecs` (the
 * DIRECTORY, via `specFilesOnDisk`) and the table supplies weights only; an unmeasured spec is
 * packed at the median, never dropped. The union of the returned bins is then asserted to be
 * exactly the input, and a mismatch THROWS - failing the plan job loudly rather than quietly
 * testing less than it claims.
 *
 * Bins are returned non-empty and at most `shardCount` of them: an empty list handed to Playwright
 * is not "no tests", it is EVERY test, so a shard with nothing to do must not exist at all.
 *
 * @param {string[]} specs the files to divide - the whole suite for mode 'full'
 * @param {number} shardCount the ceiling from `shardsFor`
 * @param {{ minutes: Record<string, number> }} [table]
 * @returns {string[][]} one sorted file list per runner, heaviest bin first
 */
export function packShards(specs, shardCount, table = readTable()) {
  const files = [...new Set(specs)];
  const bins = Math.max(1, Math.min(Math.floor(shardCount), files.length));
  if (files.length === 0) return [];

  const weight = weigher(table);

  // Longest-processing-time-first: heaviest spec onto the lightest bin. A 4/3-approximation in
  // the worst case and far better than that here, where no single spec is a large fraction of a
  // bin - the slowest file in the table is 7.5 min against a 14-min bin. A file heavier than a
  // bin never fits, however many bins there are (MAX_SHARDS, 2026-10-17).
  const packed = Array.from({ length: bins }, () => ({ total: 0, files: [] }));
  const order = [...files].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b));
  for (const spec of order) {
    let lightest = packed[0];
    for (const bin of packed) if (bin.total < lightest.total) lightest = bin;
    lightest.files.push(spec);
    lightest.total += weight(spec);
  }

  const result = packed
    .sort((a, b) => b.total - a.total)
    .map((bin) => bin.files.sort());

  // THE COVERAGE ASSERTION. Everything above is arithmetic that decides what gets tested, so it
  // states its result rather than trusting it. Cheap, total, and the only thing standing between
  // a packing bug and a gate that silently runs less than the whole plan. The length check is not
  // redundant with the membership one: it is what catches a spec assigned TWICE.
  const assigned = result.flat();
  const seen = new Set(assigned);
  const missing = files.filter((f) => !seen.has(f));
  if (missing.length > 0 || assigned.length !== files.length) {
    throw new Error(
      'packShards did not assign every spec exactly once - refusing to plan a run that tests less than it claims. ' +
        `Got ${assigned.length} assignment(s) for ${files.length} file(s)` +
        (missing.length ? `; never assigned: ${missing.join(', ')}` : ''),
    );
  }
  return result;
}

/**
 * THE RUN LIST, as a pure function of a plan. One entry per Playwright invocation this command
 * is responsible for: the mapped/full suite, and the catalog calibration tripwire, which is a
 * SEPARATE config and therefore a separate process.
 *
 * @param {{ mode: 'none'|'subset'|'full', specs: string[], catalog: boolean }} plan
 * @returns {{ name: string, args: string[], env?: Record<string, string> }[]}
 */
export function runsFor({ mode, specs, catalog }) {
  const runs = [];
  // An empty spec list handed to Playwright is not "no tests", it is EVERY test - which is why
  // `full` names the suite with no arguments and `subset` only ever runs with a non-empty list.
  // A subset runs exactly its files, as anchored filters, and names them for the run-integrity
  // reporter, as a CI shard does: a selected spec that plans no test fails the run instead of
  // passing without it, and the config starts the dev server when a listed file needs it (#1868).
  if (mode === 'full') runs.push({ name: 'suite', args: ['playwright', 'test'] });
  else if (specs.length > 0) {
    runs.push({ name: 'suite', args: ['playwright', 'test', ...specs.map(specFilterArg)], env: { NOACG_E2E_EXPECTED_SPECS: specs.join(' ') } });
  }
  if (catalog) {
    runs.push({ name: 'catalog gate', args: ['playwright', 'test', '--config=playwright.catalog.config.ts'] });
  }
  return runs;
}

/**
 * Run everything the plan named and report the FIRST FAILURE's status, never the last run's.
 *
 * This command can spawn two Playwright processes, and the catalog gate is the one that usually
 * goes second. Returning only its status would mean a failing suite followed by a passing gate
 * exits 0 - a green light over a red run, on the command that IS the per-merge gate
 * (docs/DEPLOYMENT.md). Both runs still execute on a failure: the gate's verdict is information
 * worth having even once the suite has gone red, and skipping it would turn one red run into two
 * round trips.
 *
 * `runOne` is injected so this is testable without spawning Playwright - the point being that a
 * defect here is silent by construction, exactly like `planFor`'s.
 *
 * @param {{ mode: 'none'|'subset'|'full', specs: string[], catalog: boolean }} plan
 * @param {(run: { name: string, args: string[] }) => number|null|undefined} runOne
 * @returns {{ status: number, runs: { name: string, args: string[], status: number }[] }}
 */
export function runPlan(plan, runOne) {
  const runs = [];
  let status = 0;
  for (const run of runsFor(plan)) {
    // A spawn that was killed by a signal, or never started, reports a null status. That is a
    // failure, not a pass - the one case where "no exit code" must not read as zero.
    const code = runOne(run) ?? 1;
    runs.push({ ...run, status: code });
    if (code !== 0 && status === 0) status = code;
  }
  return { status, runs };
}

/**
 * WHAT A RUN MAY DO ON THIS MACHINE. The whole suite runs on GitHub Actions: CI plans every pull
 * request and every merge group from this same file and runs the plan there, sharded. So off CI a
 * plan that is the whole suite (`full`, `--all`) or its stand-in (the sprint focus set an
 * escalation collapses to) is refused, and the catalog gate, a whole-catalog run, is left to CI.
 * A mapped subset runs as before, whatever its size: it is targeted, and a risky change or a CI
 * failure to reproduce may need a large one.
 *
 * @param {{ mode: 'none'|'subset'|'full', focusApplied?: boolean, catalog?: boolean }} plan
 * @param {{ ci?: boolean }} where  `ci` is true on GitHub Actions
 * @returns {{ refusal: string|null, catalog: boolean }} the refusal to print, or null, and whether
 *   the catalog gate runs here
 */
export function localRunPolicy({ mode, focusApplied = false, catalog = false, specs = [] }, { ci = false, profile = { kind: 'local' }, minutes } = {}) {
  if (ci) return { refusal: null, catalog };
  if (mode === 'full' || focusApplied) return { refusal: WHOLE_SUITE_ON_GITHUB, catalog: false };
  if (profile.kind !== 'cloud' || mode === 'none') return { refusal: null, catalog: false };
  const estimated = minutes ?? minutesFor(specs, readTable());
  const limit = estimated <= 5 ? 5 : profile.broaderMinutes;
  const refusal = !Number.isFinite(estimated) || estimated > limit
    ? `Affected selection exceeds the ${limit}-minute execution-site budget; use a smaller named selection and leave the larger set to GitHub Actions.` : null;
  return { refusal, catalog: false, boundMinutes: limit, workers: profile.workers };
}

/** One argument quoted for the spawn shell, so an anchored filter's `\\`, `[` and `$` reach Playwright as written. */
export const shellArg = (arg) => (process.platform === 'win32' ? `"${arg}"` : `'${arg}'`);

/** True on GitHub Actions, the one place the whole suite runs. Not `CI`: local tools set that too. */
const onCi = () => process.env.GITHUB_ACTIONS === 'true';

/** The one-line verdict, naming each run - so a red overall status says WHICH run went red. */
export function summariseRuns(runs, status) {
  const parts = runs.map((r) => `${r.name} ${r.status === 0 ? 'passed' : `FAILED (exit ${r.status})`}`);
  return `e2e-affected: ${parts.join('; ')}. Overall: ${status === 0 ? 'passed' : `FAILED (exit ${status})`}.`;
}

/**
 * `git`, in a named repository. `undefined` keeps the process's own directory, which is what this
 * file's own CLI wants; `catalog-affected.mjs` passes its repository root, because it pins every
 * git call there rather than to wherever the process was started.
 */
function gitIn(cwd, ...cmd) {
  return execFileSync('git', cmd, { encoding: 'utf8', ...(cwd ? { cwd } : {}), windowsHide: true }).trim();
}

/**
 * THE CHANGED-FILE LIST: everything committed since `base`, plus the working tree.
 *
 * Exported because `scripts/catalog-affected.mjs` asks the same question of the same repository
 * and had a byte-identical copy of this, comment-free - including the porcelain-prefix regex whose
 * reason is the next paragraph. Two copies of "what changed" is two answers waiting to differ.
 *
 * BOTH SIDES OF A RENAME (cicd-improvement ci05). With rename detection on (git's default)
 * `--name-only` prints only a renamed file's NEW path, so moving a core file out of `src/preview/`
 * planned what its new home selects and never escalated (seen in 3c64200e3). `--no-renames` lists
 * a rename as the deletion of the old path and the addition of the new one, in the diff and in the
 * working tree, as `scripts/deploy-affecting-paths.mjs` already reads it. `-z` turns off git's
 * quoting of unusual paths, and `--untracked-files=all` names the files in a new directory rather
 * than the directory (both measured in scripts/review-request.mjs `workingTreePaths`).
 *
 * @param {string} base  a ref; the diff is `base...HEAD`
 * @param {string} [cwd] the repository to ask - a linked worktree passes its own root
 * @returns {string[]} repo-relative paths, forward slashes, deduplicated
 */
/**
 * Does a change to these files need the catalog calibration gate? The same answer `planFor` gives
 * a branch, read off the flag alone: a catalog trigger, a core file (which escalates and so
 * assumes the catalog) or an unmapped path all say yes.
 * @param {string[]} changed
 * @param {{ ciWorkflow?: { before: string|null, after: string|null } }} [context] `workflowContext`'s answer
 */
export function catalogForChange(changed, context = {}) {
  return planFor(changed, { sprintFocus: false, ...context }).catalog;
}

/**
 * The catalog flag for a FULL run that still knows what moved: main's push diffs `before..sha`.
 * Until 2026-10-12 every full run on main ran the 4.5-minute catalog gate because `--all` meant
 * "assume everything", about 140 times a week for landings that touched no template; the gate had
 * already run on the pull request and the merge group wherever the change could move a design.
 * No ref, the null sha of a first push, or a ref git cannot diff all answer TRUE - the failure
 * direction stays "measure more".
 * @param {string | boolean | undefined} ref
 * @param {(line: string) => void} [log]
 */
export function catalogSince(ref, log = () => {}) {
  if (typeof ref !== 'string' || ref.trim() === '' || /^0{40}$/.test(ref)) return true;
  let changed;
  try {
    changed = changedFilesSince(ref);
  } catch (e) {
    log(`e2e-affected: cannot diff ${ref} - raising the catalog gate (${String(e?.message ?? e).split('\n')[0]}).`);
    return true;
  }
  const catalog = catalogForChange(changed, workflowContext(ref, changed));
  log(`e2e-affected: catalog gate ${catalog ? 'raised' : 'not needed'} by ${changed.length} changed path(s) since ${ref.slice(0, 9)}.`);
  return catalog;
}

export function changedFilesSince(base, cwd = undefined) {
  const opts = { encoding: 'utf8', maxBuffer: 64 << 20, ...(cwd ? { cwd } : {}), windowsHide: true };
  const committed = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', `${base}...HEAD`], opts).split('\0');
  // `XY path` per NUL-separated entry; with --no-renames no entry carries a second path field.
  const working = execFileSync('git', ['status', '--porcelain', '--no-renames', '--untracked-files=all', '-z'], opts)
    .split('\0')
    .filter((entry) => entry.length > 3)
    .map((entry) => entry.slice(3));
  return [...new Set([...committed, ...working])].filter(Boolean).map((f) => f.replace(/\\/g, '/'));
}

/**
 * WHAT THE COPY PATH NEEDS FROM THE REPOSITORY: each changed file's edit, read from the file at
 * the diff's own old side (the merge-base `changedFilesSince` diffs from) and from the working
 * tree, plus every spec's source and which specs carry screenshot baselines. A file either side
 * cannot be read for - added, deleted, renamed - gets no entry, which is the normal plan.
 *
 * @param {string} base the ref `changedFilesSince` was given
 * @param {string[]} changed its answer
 * @param {string} [cwd]
 */
export function copyContext(base, changed, cwd = undefined) {
  const root = cwd ?? gitIn(cwd, 'rev-parse', '--show-toplevel');
  const old = gitIn(cwd, 'merge-base', base, 'HEAD');
  const read = (f) => readCheckout(f, root);
  const copyEdits = new Map();
  for (const file of changed) {
    if (!COPY_PATH_FILE.test(file)) continue;
    let before;
    try {
      before = execFileSync('git', ['show', `${old}:${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20, ...(cwd ? { cwd } : {}), windowsHide: true });
    } catch {
      continue;
    }
    const edit = copyEdit(file, before, read(file));
    if (edit) copyEdits.set(file, edit);
  }
  const specTexts = new Map();
  const baselined = [];
  const measuring = [];
  if (copyEdits.size > 0) {
    const names = readdirSync(join(root, 'e2e'));
    // A spec reads the wording its helpers read: `_video.ts` clicks a button by its name for
    // every spec that imports it, so the helper's text counts as the spec's own.
    const helpers = new Map(names.filter((n) => /^_.*\.ts$/.test(n)).map((n) => [n.replace(/\.ts$/, ''), read(`e2e/${n}`) ?? '']));
    const withHelpers = (text) => {
      const seen = new Set();
      const queue = [text];
      let all = '';
      while (queue.length) {
        const t = queue.pop();
        all += `\n${t}`;
        for (const m of t.matchAll(/from\s+['"]\.\/(_[\w-]+)(?:\.ts)?['"]/g)) {
          if (helpers.has(m[1]) && !seen.has(m[1])) { seen.add(m[1]); queue.push(helpers.get(m[1])); }
        }
      }
      return all;
    };
    for (const name of names) {
      if (name.endsWith('.spec.ts')) {
        const own = read(`e2e/${name}`) ?? '';
        specTexts.set(name, withHelpers(own));
        if (MEASURES_GEOMETRY.test(own)) measuring.push(name);
      } else if (name.endsWith('.spec.ts-snapshots')) baselined.push(name.replace(/-snapshots$/, ''));
    }
  }
  return { copyEdits, specTexts, baselined, measuring };
}

/** A spec that measures layout - the kind longer wording can break without naming it. */
const MEASURES_GEOMETRY = /scrollHeight|scrollWidth|clientHeight|clientWidth|offsetHeight|offsetWidth|getBoundingClientRect|boundingBox\(|toBeInViewport/;

/**
 * The main refs this checkout actually has.
 *
 * A worktree's local `main` is routinely stale here - the merge queue moves `origin/main` and
 * nothing moves the local ref - while a checkout that was pulled but not fetched has the opposite,
 * and a CI checkout of a feature branch has NO local `main` at all, because `actions/checkout`
 * creates a branch only for the ref it checked out. Every caller below has to survive each case,
 * so the question is asked once, and each caller decides which of the refs to trust.
 */
function mainRefs(cwd) {
  return ['main', 'origin/main'].filter(
    (ref) =>
      spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { stdio: 'ignore', cwd, windowsHide: true }).status === 0,
  );
}

/**
 * The ordinary base: where this branch left main. Exported for `catalog-affected.mjs`, which
 * needs the same answer and used to hardcode `main` - unresolvable on a CI checkout.
 *
 * `cwd` for the same reason `changedFilesSince` takes one: catalog-affected pins every git call
 * to the repository root rather than to wherever it was invoked from, and a base resolved in one
 * repository and diffed in another is not a smaller answer, it is a crash.
 *
 * THE NEWEST MERGE-BASE WINS. A stale ref is an ancestor of the fresh one, so its merge-base with
 * HEAD is older, and diffing from it charges this branch with everything that landed since: a
 * seven-file branch was planned as the whole suite on 2026-09-15 because its local `main` was
 * behind `origin/main`. Whichever ref is fresh, its merge-base contains the other's, so that one
 * is taken. Two merge-bases neither of which contains the other (a HEAD that merged both) take the
 * first, which can only plan wider.
 */
export function branchBase(cwd = undefined) {
  const refs = mainRefs(cwd);
  if (refs.length === 0) throw new Error('neither main nor origin/main exists in this checkout - cannot compute a base');
  const bases = refs.map((ref) => gitIn(cwd, 'merge-base', 'HEAD', ref));
  return bases.find((b) => bases.every((other) => other === b || isAncestor(other, b, cwd))) ?? bases[0];
}

/**
 * True when HEAD is a merge commit - which, on a feature branch, means main was just taken in.
 * Module scope and exported for the same reason `integrationBase` is: `catalog-affected.mjs`
 * asks the same question and the two must answer it identically.
 */
export function headIsMainMerge(cwd = undefined) {
  return gitIn(cwd, 'rev-list', '--parents', '-n', '1', 'HEAD').split(/\s+/).length > 2;
}

/** True when `maybeAncestor` is contained in `ref`. Exit status, so no output to parse. */
function isAncestor(maybeAncestor, ref, cwd) {
  return spawnSync('git', ['merge-base', '--is-ancestor', maybeAncestor, ref], { stdio: 'ignore', cwd, windowsHide: true }).status === 0;
}

/**
 * THE INTEGRATION BASE - the fork point, for a branch that has taken `main` in.
 *
 * The default base is `merge-base HEAD main`, which answers "what has this branch changed".
 * After `git merge main` that base IS `main`, so the plan covers only the branch's own files
 * and everything main just brought in is invisible to the gate. That is the wrong question at
 * exactly the moment the right one matters: a clean textual merge says nothing about whether
 * the COMBINED state holds, and the two sides are individually green by construction - each was
 * verified against a tree that no longer exists.
 *
 * So when HEAD has taken main in, diff from where the two sides diverged instead: for the most
 * recent first-parent merge whose SECOND parent came from main, that is `merge-base P1 P2`. The
 * resulting file list is the union of both sides' changes since the fork, which is what "verify
 * the combined state" means in terms this script can classify. It is deliberately
 * over-inclusive - the same direction every other fallback here fails in - and the cost is
 * bounded by sprint focus, which collapses the escalation to the 34-spec set rather than 103.
 *
 * Walking the first-parent chain (rather than only looking at HEAD) keeps this working after
 * follow-up commits: the integration is not verified until it is verified, and adding a commit
 * on top does not make the merge older news. The walk stops at the first merge that is ALREADY
 * contained in main - see the comment on that line; below it there is nothing of this branch's
 * to integrate.
 *
 * Exported because `scripts/catalog-affected.mjs` needs the identical answer and must not grow a
 * second implementation of it: the two planners already share `changedFilesSince`, and a fork
 * point that drifted between them would mean the E2E gate and the catalog gate disagreed about
 * what a post-merge branch had changed.
 *
 * @returns {string|null} the fork point, or null when this branch has merged nothing from main
 */
export function integrationBase(cwd = undefined) {
  // "Came from main" is asked of `origin/main` as well as `main` (see `mainRefs`): a branch that
  // merged `origin/main` directly would otherwise look like it had merged nothing, and the silent
  // answer would be the old, narrower base - the exact failure this exists to prevent.
  const refs = mainRefs(cwd);
  const merges = gitIn(cwd, 'rev-list', '--merges', '--first-parent', '--max-count=50', 'HEAD')
    .split('\n')
    .filter(Boolean);
  for (const merge of merges) {
    // A MERGE THAT IS ALREADY ON MAIN IS NOT THIS BRANCH'S INTEGRATION TO VERIFY. Landing a
    // branch leaves a merge commit on main, so every branch cut from main afterwards inherits it
    // in its first-parent chain - and without this line the walk finds that one, hands back a
    // fork point from somebody else's work, and a six-file branch gets planned as if it had
    // merged half the repository. It was measured doing exactly that on run 32301201748: a
    // six-file push planned 6 shards instead of 3, because this branch was cut from a `main`
    // whose tip happened to be a merge commit. Everything below such a merge is main's own
    // history and was verified when it landed, so stopping here is the whole answer, not a skip.
    if (refs.some((ref) => isAncestor(merge, ref, cwd))) return null;
    const [, p1, p2] = gitIn(cwd, 'rev-list', '--parents', '-n', '1', merge).split(/\s+/);
    // A merge with one parent is an octopus artefact or a grafted history; skip rather than
    // guess. `p2` came from main only if a main ref still contains it.
    if (!p1 || !p2 || !refs.some((ref) => isAncestor(p2, ref, cwd))) continue;
    return gitIn(cwd, 'merge-base', p1, p2);
  }
  return null;
}

/**
 * What the traced map did to a plan, for the JSON: the specs it added, and the reason and files
 * when it escalated instead. ci.yml turns a `problem` into a run annotation, because CI reads the
 * JSON and never sees the narration that says it locally.
 */
function tracedReport({ traced = [], tracedProblem = null, tracedEscalated = [], tracedBroad = [] }) {
  return { added: traced, problem: tracedProblem, escalated: tracedEscalated, broad: tracedBroad };
}

/** The plan, as CI consumes it. `mode` covers the specs to run; `catalog` is independent of it,
 *  because a catalog change can need the calibration gate while needing no feature spec.
 *
 *  `shardSpecs` is the ASSIGNMENT - one explicit file list per runner, bin-packed by measured
 *  duration (`packShards`) - and `shards` is simply how many of them there are, so the matrix
 *  size and the assignment cannot disagree. For mode 'full' the suite comes from the directory
 *  rather than from `specs`, which stays `[]` because that is what the rest of the CLI means by
 *  "no filter"; the two are consistent because every runner is now handed its files explicitly. */
function emitJson({ mode, specs, catalog, base, changedFiles, traced = null, plan = {} }) {
  const changed = changedFiles === null ? null : changedFiles.length;
  const onDisk = specFilesOnDisk();
  const planned = mode === 'full' ? onDisk : specs;

  // The quarantine split comes AFTER the ghost check below so a ghost is still reported, and
  // BEFORE sizing and packing so the shards are sized for the files they will actually run.
  const store = quarantineOnDisk();
  const { blocking: suite, quarantined } = splitQuarantined(planned, store, { changed: changedFiles ?? [] });
  if (quarantined.length > 0) {
    process.stderr.write(`e2e-affected: ${quarantined.length} quarantined spec(s) left the blocking shards for quarantine.yml: ${quarantined.join(', ')}\n`);
  }

  // A SPEC NAME THAT NAMES NOTHING used to be harmless: Playwright took the plan as filters and
  // simply matched nothing extra. Now each name becomes one runner's whole file list, so a ghost
  // left behind by a rename can land alone in a bin and red that shard with "no tests found" -
  // a central-rule typo reported as a test failure. The build refuses one first (`auditSpecHeaders`
  // in scripts/e2e-lists.mjs, run by `e2e-affected.test.mjs`); this is the line behind it.
  const ghosts = planned.filter((spec) => !onDisk.includes(spec));
  if (ghosts.length > 0) {
    throw new Error(`the plan names ${ghosts.length} spec file(s) that do not exist: ${ghosts.join(', ')} - fix CENTRAL in scripts/e2e-affected.mjs`);
  }

  const table = readTable();
  // The same `suite` goes to the sizing and to the packing, so the runner count and the
  // assignment are answering about one file list rather than two.
  const { mode: effectiveMode } = effectivePlan({ mode, blocking: suite });
  const shardSpecs = effectiveMode === 'none' ? [] : packShards(suite, shardsFor({ mode: effectiveMode, specs: suite }, table, suite), table);
  const shards = Math.max(1, shardSpecs.length);

  // UNMEASURED SPECS ARE NOW LOUD. They are packed at the median, which was a harmless guess while
  // the table only sized the shard COUNT (capped at 9, so drift changed nothing). Bin-packing
  // spends those weights on balance, and the median is a bad guess for the specs that most need a
  // good one: on 2026-09-04 the table was 15 days stale and the two heaviest files in the whole
  // suite - counting-settle.spec.ts at 4.96 min and import-svg-corpus.spec.ts at 3.36 - were both
  // missing from it, so each would have been packed as 0.51. A bin holding both would have run
  // roughly seven minutes over its planned 11.
  const unmeasured = suite.filter((spec) => table.minutes[spec] === undefined);
  if (unmeasured.length > 0) {
    process.stderr.write(
      `e2e-affected: ${unmeasured.length} spec file(s) have no measured duration and were packed at the median - ` +
        `shard balance is a guess for them. Refresh with \`npm run record:e2e-durations\`.\n` +
        `  ${unmeasured.join('\n  ')}\n`,
    );
  }

  // WHAT EACH SHARD IS PREDICTED TO COST IN WALL CLOCK, and whether that fits the job's cap.
  //
  // The table measures TEST time; a runner also checks out, installs, starts Playwright and
  // boots a dev server. Until 2026-09-04 nothing carried that second term, so the packer aimed
  // nine bins at 11.1 table-minutes each, called it comfortable against a 20-minute cap, and two
  // shards of the first run under it were killed at exactly that cap - each carrying 9.8 measured
  // minutes behind a ten-minute `npm ci`. `predictShardMinutes` applies the measured overhead, so
  // the plan states the number it is betting on rather than implying one.
  //
  // An over-cap plan is a WARNING and not a refusal: a shard that might run out of clock still
  // tests more than a shard that never starts. But it is said out loud, in the plan job's own
  // log and as a run annotation, because the alternative is what the last fortnight was - the
  // gate discovering it one cancelled run at a time, with every downstream instrument reading a
  // verdict that was never reached.
  const predicted = shardSpecs.map((bin) => Number(predictShardMinutes(minutesFor(bin, table), table).toFixed(1)));
  const critical = criticalCost(plan.critical, suite, table);
  // The line is the cap MINUS the variance margin, not the cap itself. The same shard index
  // varied by 2-3 minutes run to run over the 26 green runs to 2026-09-04 with nothing wrong, so
  // a prediction that only just clears 20 is a shard that fails on an ordinary bad day - and a
  // warning that waits for the average to fail is a warning that arrives after the cancellations.
  const limit = SHARD_CAP_MINUTES - SHARD_SAFETY_MINUTES;
  const overCap = predicted.filter((m) => m > limit).length;
  if (overCap > 0) {
    process.stderr.write(
      `e2e-affected: ${overCap} of ${predicted.length} shard(s) are predicted at more than ${limit} min ` +
        `(worst ${Math.max(...predicted)}), which leaves less than the ${SHARD_SAFETY_MINUTES}-minute variance margin ` +
        `under the ${SHARD_CAP_MINUTES}-minute job cap. Either the per-job overhead has grown - re-measure with ` +
        '`npm run record:e2e-durations` - or the plan selects more than the change needs (docs/TEST_SELECTION.md).\n',
    );
  }

  process.stdout.write(
    `${JSON.stringify({ mode: effectiveMode, specs: mode === 'full' ? specs : suite, catalog, shards, shardSpecs, predicted, overCap, unmeasured, quarantined, base, changed, traced, records: recordsBeforeLanding(changedFiles), critical, configured: configuredManifest(plan, store, changedFiles ?? []) })}\n`,
  );
}

/**
 * WHAT THE CRITICAL-JOURNEY RULE ADDED TO THIS PLAN, priced (cicd-followup cf12): the journeys it
 * put in that still run in the blocking shards, their measured test-minutes against the whole
 * blocking plan's, and the shard count the same blocking plan would get without them. The runner-minutes it costs are those minutes
 * times the table's test factor plus the per-job overhead of every extra shard; the plan job
 * prints this as an annotation, so a run's added cost is readable from its own history.
 * @param {{ product: boolean, added: string[] } | undefined} rule  `planFor`'s `critical`
 * @param {string[]} suite  the blocking specs the shards run
 */
export function criticalCost(rule, suite, table = readTable()) {
  if (!rule) return { product: false, added: [], addedMinutes: 0, planMinutes: 0, shardsWithout: null };
  const added = rule.added.filter((s) => suite.includes(s));
  const without = suite.filter((s) => !added.includes(s));
  const shardsWithout = without.length === 0 ? 0 : shardsFor({ mode: 'subset', specs: without }, table, without);
  return { product: rule.product, added, addedMinutes: Number(minutesFor(added, table).toFixed(2)), planMinutes: Number(minutesFor(suite, table).toFixed(2)), shardsWithout };
}

/**
 * EVERY FLAG THIS CLI ACTS ON, and the one line of help each gets.
 *
 * The list is the contract `parseArgs` enforces. Adding a flag to `main` without adding it here
 * makes the CLI refuse its own callers, which is a loud failure on the first run - the direction
 * this whole file is supposed to fail in.
 */
const KNOWN_FLAGS = new Map([
  ['--all', 'the whole suite and the catalog gate, with no diff at all'],
  ['--catalog-since=<ref>', 'with --all: raise the catalog gate only if the change since <ref> can move the catalog (an unusable ref raises it)'],
  ['--focus', 'accepted for older callers: a core/unmapped escalation already runs the shared-change set'],
  ['--full-escalation', 'run the whole suite on a core/unmapped escalation instead of the shared-change set'],
  ['--no-focus', 'the older name of --full-escalation'],
  ['--integration', 'move the base to the FORK POINT, covering both sides of a merge of main'],
  ['--no-integration', 'force the plain branch-only diff, never the fork point'],
  ['--json', 'print the plan as one JSON object and run nothing (implies --list)'],
  ['--list', 'print the plan and run nothing'],
  ['--files', 'classify the given PATHS instead of a git diff - no ref, no repository state'],
  ['--help', 'print this and exit'],
]);

/** The usage text, generated from KNOWN_FLAGS so it cannot drift from what is accepted. */
function usage() {
  const rows = [...KNOWN_FLAGS].map(([f, why]) => `  ${f.padEnd(18)}${why}`);
  return [
    'usage: node scripts/e2e-affected.mjs [<base-ref>] [flags]',
    '       node scripts/e2e-affected.mjs --files <path> [<path>...] [flags]',
    '',
    'With no base ref the diff is against the merge-base with main, plus the working tree.',
    '--files maps PATHS through the same `// covers:` index a diff would, with no git call at',
    'all - for planning before any branch exists (the orchestrator collision pass).',
    '',
    ...rows,
  ].join('\n');
}

/**
 * PARSE THE ARGUMENTS, AND REFUSE THE ONES WE DO NOT UNDERSTAND.
 *
 * This used to accept anything: unrecognised flags were filtered out by `startsWith('--')` and
 * then never looked at again. That is the most expensive fail-open in the repository, because
 * the flags people mistype are the plan-only ones. `--print` is not `--list`, so `listOnly`
 * stayed false, and a command whose author expected a printed plan instead spawned
 * `npx playwright test` with NO spec arguments - which is not "no tests", it is all 1179 of
 * them - plus the 25-minute catalog gate. It happened twice in one day, once beside another
 * session's live run on a laptop where one browser job per machine is the standing rule
 * (`root/enqueue-browser-driving-work-rather-than`). A typo must not be able to start the most
 * expensive thing this repository can do.
 *
 * Single-dash arguments are flags too, so `-h` is a named error rather than being taken as a
 * base ref and handed to git (no git ref may begin with `-`). A SECOND positional is refused
 * for the same reason the first unknown flag is: the old code silently used the first and
 * dropped the rest, so `e2e-affected <old> <new>` planned from a base its author had corrected.
 *
 * `--files` changes what the positionals MEAN, not the git ref rule above: with it present they
 * are PATHS to classify (one or more, no upper bound - the orchestrator hands it a whole row's
 * `TOUCHES`), and the ref mode's "at most one" limit does not apply. Without `--files`, ref mode
 * is exactly as it was.
 *
 * Pure and exported so the refusal is testable without a git repository or a Playwright install.
 *
 * @param {string[]} args  process.argv.slice(2)
 * @returns {{ ok: true, flags: Set<string>, base: string|undefined, files?: string[] }
 *          | { ok: false, message: string, help: boolean }}
 */
export function parseArgs(args) {
  // The one flag that carries a value is written `--catalog-since=<ref>`, so it can never be
  // mistaken for a base ref: an unquoted empty value (`--catalog-since=`) means "no ref".
  const since = args.find((a) => a.startsWith('--catalog-since='));
  const catalogSince = since === undefined ? undefined : since.slice('--catalog-since='.length);
  const rest = args.filter((a) => a !== since);
  const flags = rest.filter((a) => a.startsWith('-'));
  const positional = rest.filter((a) => !a.startsWith('-'));
  const unknown = flags.filter((f) => !KNOWN_FLAGS.has(f));
  if (unknown.length > 0) {
    return {
      ok: false,
      help: false,
      message: [
        `e2e-affected: unrecognised ${unknown.length === 1 ? 'flag' : 'flags'}: ${unknown.join(', ')}`,
        'Refusing to run. An ignored flag here means running the FULL suite by accident.',
        '',
        usage(),
      ].join('\n'),
    };
  }
  if (flags.includes('--help')) return { ok: false, help: true, message: usage() };
  if (flags.includes('--files')) {
    if (positional.length === 0) {
      return {
        ok: false,
        help: false,
        message: [
          'e2e-affected: --files needs at least one path.',
          '',
          usage(),
        ].join('\n'),
      };
    }
    return { ok: true, flags: new Set(flags), base: undefined, files: positional, ...(catalogSince === undefined ? {} : { catalogSince }) };
  }
  if (positional.length > 1) {
    return {
      ok: false,
      help: false,
      message: [
        `e2e-affected: expected at most one base ref, got ${positional.length}: ${positional.join(', ')}`,
        'Refusing to run rather than silently planning from the first one.',
        '',
        usage(),
      ].join('\n'),
    };
  }
  return { ok: true, flags: new Set(flags), base: positional[0], ...(catalogSince === undefined ? {} : { catalogSince }) };
}

/**
 * THE NARRATION a classified plan gets printed with - shared between a live diff (about to run
 * what it names) and `--files` (only asking what a diff WOULD say for that same file list). One
 * function so the two cannot drift into describing an identical `planFor` result differently,
 * which a first draft of `--files` already did once by copying the checks without the words:
 * `hypothetical` is the one thing they say differently, because `--files` never runs anything.
 *
 * @param {(...a: unknown[]) => void} log
 * @param {ReturnType<typeof planFor>} plan
 * @param {{ count: number, noun: string, hypothetical: boolean }} opts  `count` and `noun` name
 *   the input list ("N changed files" for a diff, "N path(s)" for `--files`).
 */
function narratePlan(log, { mode, specs: plan, catalog: catalogAffected, configured, configuredSpecs = [], configuredAll = false, configuredReasons = { whole: [] }, unmapped, focusApplied, copyOnly = [], helperPlanned = [], rawPlanned = [], readPlanned = [], setupPlanned = [], traced = [], tracedProblem = null, tracedEscalated = [], tracedBroad = [], catalogReachUnknown = false }, { count, noun, hypothetical, catalogHere = true }) {
  // What made the plan escalate, so the line that says so names the cause the reader has to fix.
  const why = ['core/unmapped', tracedProblem && 'untraced', tracedBroad.length > 0 && BROAD_ESCALATES && 'broad'].filter(Boolean).join('/');
  if (catalogReachUnknown) {
    log('e2e-affected: the catalog reach could not be read off e2e/catalog (an import it cannot resolve), so every escalation raises the catalog gate, and any other file raises it only by its path (checkoutCatalogReach).');
  }
  if (tracedProblem) {
    log(`e2e-affected: ${tracedProblem} - so these escalate instead of trusting it (scripts/e2e-traced.mjs):`);
    for (const f of tracedEscalated) log('  -', f);
  }
  if (tracedBroad.length > 0) {
    log(
      `e2e-affected: the last nightly saw most of the suite execute these, so ${BROAD_ESCALATES ? 'they escalate like core' : 'they keep their covers selection'} (BROAD_ESCALATES, scripts/e2e-traced.mjs):`,
    );
    for (const f of tracedBroad) log('  -', f);
  }
  if (traced.length > 0) {
    log(`e2e-affected: the traced map added ${traced.length} spec(s) the covers headers do not name: ${traced.join(', ')}`);
  }
  if (copyOnly.length > 0) {
    log(`e2e-affected: ${copyOnly.length} file(s) changed only wording or class styling - planned by the specs that name what changed (scripts/e2e-affected-copy.mjs):`);
    for (const f of copyOnly) log('  -', f);
  }
  if (readPlanned.length > 0) {
    log(`e2e-affected: ${readPlanned.length} file(s) a spec reads from disk or opens by route - their readers are planned beside them (readerIndex):`);
    for (const f of readPlanned) log('  -', f);
  }
  if (setupPlanned.length > 0) {
    log(`e2e-affected: ${setupPlanned.length} module(s) the Playwright setup loads, or a spec job's setup action runs, before every spec - the critical journeys run as a smoke set (suiteSetupModules):`);
    for (const f of setupPlanned) log('  -', f);
  }
  if (helperPlanned.length > 0) {
    log(`e2e-affected: ${helperPlanned.length} e2e helper(s) planned by the specs that import them, directly or through another helper:`);
    for (const f of helperPlanned) log('  -', f);
  }
  if (rawPlanned.length > 0) {
    log(`e2e-affected: ${rawPlanned.length} file(s) imported \`?raw\` also plan the module that inlines them:`);
    for (const f of rawPlanned) log('  -', f);
  }
  // Printed before mode 'none' returns: a change confined to hosted Pro's wire contract or to
  // e2e/configured/ leaves this gate with nothing to run, and that verdict on its own reads as
  // "covered" when the covering suite is the one that never ran.
  if (configured) {
    const why = configuredAll ? ` - the whole set, for ${configuredReasons.whole.slice(0, 3).join(', ')}${configuredReasons.whole.length > 3 ? ` and ${configuredReasons.whole.length - 3} more` : ''}` : '';
    log(`e2e-affected: this change selects ${configuredSpecs.length} CONFIGURED spec(s)${why}. A pull request runs them in ci.yml's configured job on a local stack; locally: \`npm run test:e2e:live:queued\` (needs a configured env file and a throwaway test account).`);
  }
  if (unmapped.length > 0) {
    log(`e2e-affected: no mapping for these files (falling back to the ${focusApplied ? 'SPRINT FOCUS set' : 'full suite'}):`);
    for (const f of unmapped) log('  -', f);
  }
  if (focusApplied) {
    log(`e2e-affected: SPRINT FOCUS - a ${why} ${hypothetical ? 'path' : 'change'} would run the full suite (${specFilesOnDisk().length} files); the plan is the ${plan.length}-spec student-critical set instead (npm run test:e2e:focus; nightly still runs everything).`);
  }
  if (mode === 'full') {
    log(
      hypothetical
        ? `e2e-affected: ${why} path(s) detected - the FULL suite would run (${count} path(s)).`
        : `e2e-affected: ${why} change detected - the plan is the FULL suite (${count} changed files).`,
    );
  } else if (mode === 'none') {
    log(
      hypothetical
        ? 'e2e-affected: these paths touch nothing the offline e2e suite covers.'
        : 'e2e-affected: changes touch nothing the offline e2e suite covers - nothing to run.',
    );
  } else if (plan.length > 0) {
    log(`e2e-affected: ${count} ${noun} -> ${plan.length} spec files:`);
    for (const s of plan) log('  -', s);
  }
  if (catalogAffected) {
    let catalogLine = 'e2e-affected: catalog/bench-affecting change detected - will also run npm run test:e2e:catalog.';
    if (hypothetical) catalogLine = 'e2e-affected: catalog/bench-affecting path detected - would also run npm run test:e2e:catalog.';
    else if (!catalogHere) catalogLine = 'e2e-affected: catalog/bench-affecting change detected - the catalog gate runs on GitHub Actions; here, run the battery `node scripts/catalog-affected.mjs` prints.';
    log(catalogLine);
  }
}

/** Everything the CLI does: resolve the diff, classify it, report it, and run what it named. */
function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.ok) {
    // stderr, never stdout: with --json stdout is a data channel, and CI captures it into a
    // shell variable. An empty capture plus a non-zero exit fails the step, which is the
    // verdict we want; a usage message on stdout would be parsed as a plan.
    (parsed.help ? console.log : console.error)(parsed.message);
    return parsed.help ? 0 : 2;
  }
  // The parsed flags, asked directly. Rebuilding an argv array here just to call `.includes` on
  // it would leave a second, looser copy of "was this flag given" beside the one `parseArgs`
  // has already validated - and the looser copy is the one that would drift.
  const has = (flag) => parsed.flags.has(flag);
  // SPRINT FOCUS (docs/GOALS_ARCHIVE.md "Student release", scripts/e2e-lists.mjs): while the sprint
  // runs, a CORE/unmapped escalation runs the student-critical focus set instead of the full
  // suite. Opt-in via env so nothing changes for a checkout that has not set it; --no-focus
  // forces the honest full escalation for a one-off. Mapped subsets are NOT intersected - they
  // are already small and precisely targeted, and intersecting would run zero relevant specs
  // for a paused-area fix. The nightly still runs everything.
  // `--focus` is the same switch as the env var, spelled so an npm script can carry it: Windows
  // runs package scripts through cmd.exe, where the posix `VAR=1 cmd` prefix is a syntax error,
  // so the env-only form could never be baked into `npm run` and every local run had to remember
  // it by hand. It could not, which is why a core change on this laptop kept escalating to the
  // full 103-file suite while CI - where ci.yml does set the env - ran the 34-file focus set.
  // THE SHARED-CHANGE SET IS THE STANDARD ESCALATION (since 2026-10-12). Until then it was the
  // "sprint focus", switched on by `E2E_SPRINT_FOCUS=1` in ci.yml for a sprint that had closed on
  // 2026-08-22, and off everywhere else: a core change planned 76 specs on CI and the whole suite
  // on a laptop, from the same planner. A change to shared or uncertain code now runs the specs
  // whose header says `// focus` (the journeys a shared change must not break) plus whatever the
  // headers mapped, on every pull request and merge group; the whole suite is main's full run,
  // `--all`, or `--full-escalation` asked for by name. `--no-focus` is the older name of that
  // flag and `--focus` is accepted and means nothing new.
  const sprintFocus = !has('--no-focus') && !has('--full-escalation');
  // --json prints the plan as one machine-readable object and runs nothing, which is how CI
  // decides between "skip the suite", "run these specs" and "run everything". It implies
  // --list, and it silences the human commentary: in this mode stdout is a data channel and a
  // stray progress line would corrupt it.
  const asJson = has('--json');
  const listOnly = asJson || has('--list');
  const baseArg = parsed.base;
  const log = asJson ? () => {} : console.log;

  // THE POPULATION THIS PLANNER SELECTS FROM. The plan itself is allowed to be empty - a change
  // touching nothing e2e covers honestly plans `mode: none` - but the suite on disk is not. If
  // `specFilesOnDisk` ever stopped resolving, every plan would collapse to `mode: none` and every
  // run would report green having run nothing, so the size of the suite is what gets said out
  // loud, on every path including --json: `measured` writes to stderr precisely because ci.yml
  // captures this script's stdout whole and hands it to `JSON.parse`.
  measured(specFilesOnDisk().length, 'e2e spec files on disk');

  // --files: classify PATHS through the SAME index `planFor` uses for a diff, with no git call at
  // all. This is the orchestrator's collision pass: it needs to know which specs a row's
  // `TOUCHES` shares with another row BEFORE either branch exists, so there is no ref to diff yet
  // and `changedFilesSince` would have nothing to ask git. The narration below is `narratePlan`,
  // the same function ref mode calls further down, so this cannot drift into describing an
  // identical `planFor` result differently.
  if (has('--files')) {
    const changed = [...new Set(parsed.files)].map((f) => f.replace(/\\/g, '/'));
    const plan = planFor(changed, { sprintFocus, specsOnDisk: specFilesOnDisk(), traced: readTracedMap(), helpers: helpersFor(changed) });
    narratePlan(log, plan, { count: changed.length, noun: 'path(s)', hypothetical: true });
    if (asJson) {
      emitJson({ mode: plan.mode, specs: plan.specs, catalog: plan.catalog, base: null, changedFiles: changed, traced: tracedReport(plan), plan });
      return 0;
    }
    // --files answers a planning question, not "run this now": it has no branch to run Playwright
    // against, so unlike ref mode it does not fall through into `runPlan` when --list is absent.
    return 0;
  }

  // --all is "the whole suite, with no diff at all" - what `main` and an unusable diff base both
  // want. It lived as a hand-written `{"mode":"full",...}` literal inside ci.yml, which meant the
  // two paths that run the MOST tests were the two the tested code never saw, and neither could
  // be given a shard count without duplicating the arithmetic in YAML. Sprint focus deliberately
  // does not apply: this is the honest full escalation, which is the point of asking for it.
  if (has('--all')) {
    const catalog = catalogSince(parsed.catalogSince, log);
    if (asJson) {
      emitJson({ mode: 'full', specs: [], catalog, base: null, changedFiles: null, plan: { configuredSpecs: CONFIGURED_SPECS, configuredAll: true, configuredReasons: { whole: ['--all (no diff)'], files: {} } } });
      return 0;
    }
    log(`e2e-affected: --all - the FULL suite${catalog ? ' and the catalog gate' : ', without the catalog gate'}, with no diff.`);
    if (listOnly) return 0;
    if (!onCi()) {
      console.error(WHOLE_SUITE_ON_GITHUB);
      return 2;
    }
    const { status, runs } = runPlan({ mode: 'full', specs: [], catalog }, ({ args: a }) =>
      spawnSync('npx', a, { stdio: 'inherit', shell: true, windowsHide: true }).status,
    );
    log(summariseRuns(runs, status));
    return status;
  }

  // INTEGRATION MODE. `--integration` asks the question a post-merge run has to ask - "does the
  // COMBINED state hold" - by moving the base back to the fork point (see `integrationBase`).
  // It is also taken automatically when HEAD is itself a merge that brought main in, because
  // that is precisely the moment someone is about to push an unverified combination and the
  // ceremony of remembering a flag is what fails. `--no-integration` forces the plain
  // branch-only diff for a one-off.
  //
  // A BASE ARGUMENT AND `--integration` COMPOSE, and that is what CI needs. Passing a base used
  // to switch integration off entirely ("it was asked for"), which was right for a person naming
  // a ref by hand and wrong for the automated caller: ci.yml passes `github.event.before`, so on
  // a merge commit the plan diffed the pre-merge branch tip against the merge and saw only the
  // files MAIN had brought in. Measured over the last 120 merge-of-main commits in this
  // repository, 71 of them (59%) would have been planned differently from the fork point: 17
  // skipped the catalog calibration gate the combined tree needed, and 8 skipped E2E altogether
  // with `mode: none` - a green verdict on a combination nothing had run. The fork point is
  // always an ancestor of the push base, so preferring it fails toward running MORE, which is
  // the direction every other fallback in this file fails in. Without the flag the old rule
  // stands untouched: a bare `e2e-affected <ref>` still means exactly that ref.
  const wantsIntegration = !has('--no-integration');
  const askedForIntegration = has('--integration');
  const integration =
    wantsIntegration && (askedForIntegration || (!baseArg && headIsMainMerge())) ? integrationBase() : null;
  const base = integration ?? baseArg ?? branchBase();
  if (integration) {
    log(
      `e2e-affected: INTEGRATION base ${base.slice(0, 8)} - this branch has taken main in, so the plan covers BOTH sides' changes since the fork, not just the branch's.`,
    );
  }
  const changed = changedFilesSince(base);

  if (changed.length === 0) {
    if (asJson) emitJson({ mode: 'none', specs: [], catalog: false, base, changedFiles: [] });
    log('e2e-affected: no changes vs', base, '- nothing to run.');
    return 0;
  }

  const planResult = planFor(changed, { sprintFocus, specsOnDisk: specFilesOnDisk(), traced: readTracedMap(), helpers: helpersFor(changed), ...copyContext(base, changed), ...workflowContext(base, changed) });
  const { mode, specs: plan, catalog: catalogAffected } = planResult;
  const full = mode === 'full';

  // A change confined to hosted Pro's wire contract or to e2e/configured/ leaves this gate with
  // nothing to run, so the 'none' verdict below has to be printed BEFORE it returns, or it reads
  // as "covered" when the covering suite is the one that never ran; `mode === 'none'` always
  // means `catalogAffected` is false (see `planFor`), so returning here early loses no message
  // `narratePlan` would otherwise have printed.
  if (asJson && mode === 'none') {
    emitJson({ mode: 'none', specs: [], catalog: false, base, changedFiles: changed, plan: planResult });
    return 0;
  }
  const here = localRunPolicy(planResult, { ci: onCi(), profile: executionProfile() });
  if (here.boundMinutes) log(`e2e-affected: executing-worker profile: ${here.workers} workers, ${here.boundMinutes}-minute bound (queue with --cap ${here.boundMinutes}).`);
  narratePlan(log, planResult, { count: changed.length, noun: 'changed files', hypothetical: false, catalogHere: here.catalog });
  if (mode === 'none') return 0;

  if (asJson) {
    // `mode` is only ever none/subset/full; the catalog gate rides alongside as its own flag,
    // because a catalog-only change needs that gate and no feature spec at all - and that case
    // is exactly why the empty plan must report 'none' rather than 'subset'. An empty spec list
    // handed to Playwright is not "no tests", it is EVERY test, so a mislabelled subset would
    // quietly run the whole suite.
    emitJson({ mode, specs: plan, catalog: catalogAffected, base, changedFiles: changed, traced: tracedReport(planResult), plan: planResult });
    return 0;
  }

  // Locally, a quarantined spec leaves a SUBSET the same way it leaves the shards: a known flake
  // must not stand between a person and a verdict on their change - unless the change edits that
  // spec, which is the fix. A full run passes Playwright no file list and so still includes it,
  // which is fine at a laptop - the point of the split is what the GATE blocks on, and nothing
  // local is a gate. Said before `--list` returns, so a listing is the run it describes.
  const local = full ? { mode, specs: plan } : effectivePlan({ mode, blocking: splitQuarantined(plan, quarantineOnDisk(), { changed }).blocking });
  if (!full && local.specs.length < plan.length) {
    log(`e2e-affected: skipping ${plan.length - local.specs.length} quarantined spec(s) (e2e/quarantine.json): ${plan.filter((s) => !local.specs.includes(s)).join(', ')}`);
  }
  if (listOnly) return 0;
  if (here.refusal) {
    console.error(here.refusal);
    return 2;
  }

  const profile = executionProfile();
  const job = profile.kind === 'cloud' ? readJobs(jobsDir()).find((j) => j.id === process.env.NOACG_QUEUED_JOB_ID && resolve(j.checkout) === resolve(process.cwd())) : null;
  const admissionProblem = cloudPlanAdmission({ profile, boundMinutes: here.boundMinutes, job, source: profile.kind === 'cloud' ? gitIn(process.cwd(), 'rev-parse', 'HEAD') : null });
  if (admissionProblem) { console.error(admissionProblem); return 2; }
  const { status, runs } = runPlan(
    { ...local, catalog: here.catalog },
    ({ args, env }) => spawnSync('npx', (here.boundMinutes ? [...args, `--workers=${here.workers}`, `--global-timeout=${here.boundMinutes * 60_000}`] : args).map(shellArg), { stdio: 'inherit', shell: true, windowsHide: true, env: { ...process.env, ...env } }).status,
  );
  if (runs.length > 1 || status !== 0) log(summariseRuns(runs, status));
  return status;
}

// exitCode, not exit(): exit() ends the process before a piped stdout drains, so a plan over
// 64 KiB (a wide rename, #3655) reached `$(...)` cut off at 65536 bytes and failed to parse.
if (isEntrypoint) process.exitCode = main();
