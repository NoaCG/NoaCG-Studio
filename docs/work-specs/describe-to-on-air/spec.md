# From "describe a graphic" to on air

Planning spec, 2026-12-07. Serves `docs/GOALS.md` outcome 2 (the agent door) and outcome 5
(production, rundown and playout). Owner requirement for this row: plan only, no code; measure
today's path first, then name the target path and the steps. Baseline: `origin/main` `9123053`.
Builds on [agent delivery](../agent-delivery/spec.md), which made `noacg save --production`
deliver graphics, a production and its rundown in one command, and keeps its boundary: the agent
never publishes or takes anything to air.

## Problem

Two people want the same thing: a graphic on air from a sentence.

- **A**, an agent (Claude Code, Codex or any MCP client) using the CLI, the plugin skill, the
  editor, publish and control on the user's behalf.
- **B**, a non-technical person who only uses the app.

Nobody has timed either path from end to end since 2026-09-16, and that run was a driven bench
with no thinking or typing in it. The legs after delivery (open, Publish, put the output in a
player, Take) are where both users stop knowing what to do next, and no tool tells them.

## Today's path, measured

Measured 2026-12-07 on a cloud Linux container (4 CPUs, Node 22.23.5, Chromium from the image),
CLI 0.12.4 built from `cli/` at `9123053`, against this checkout's dev server
(`npm run dev:worktree`, port 5174). The dev server has no account backend, so login, save,
Publish and a public output could not run here; those legs cite the last measured run and say so.

### A: the agent

| Leg | What happens | Measured |
|---|---|---|
| Setup, once per machine | `/plugin install noacg --marketplace NoaCG/NoaCG-Studio` and a confirm in Claude Code, or two Codex commands, or `npx` with nothing installed | not run here (no interactive Claude Code); 16 s in the 2026-09-16 audit |
| Connect | `noacg doctor`, `noacg whoami`, then `noacg login`: the user presses Allow in the browser | doctor 2.2 s; whoami 0.1 s; login 4.6 s driven (2026-09-16) |
| Start | `noacg types`, `noacg scaffold --type lower-third --design lt11 --set ...` | 1.7 s, 1.8 s |
| Design loop | edit sources, `noacg validate --screenshots`, look, repeat | 5.6 s per validate; one WARN on an untouched catalog design (supporting text 22 px against a 24 px preference), so the loop starts by chasing the tool's own design |
| Operator check | `noacg inspect`, show the user the buttons | 1.8 s |
| Deliver | `noacg save a b --production "Show" --rundown cues.json` | refused in 0.1 s here (no backend); 7.0 s for `save` in 2026-09-16 |
| To air | a person opens the production link, presses Publish, puts the output in a player (browser source URL for OBS, vMix or a browser; the CasparCG switch and `noacg bridge` for CasparCG), presses Take | 8.4 s from `save` returning to a readable frame on the public output, driven (2026-09-16) |

Counts: about 8 CLI invocations plus one per design round, one consent click, then 3 to 4 browser
actions by a person. Tool time is about 15 s; the minutes go into the agent's design loop, which
is expected, and into the last leg, which is not.

Where the friction is:

1. **The delivery stops one step short and does not say what the rest takes.** `save --production`
   prints the production's link and that nothing is published or on air until the operator does
   it (`cli/src/commands/save.ts:358`). Neither the CLI nor the skill's final report says how:
   press Publish, where the output link appears, what to do for the player the user named. The
   agent knows the player from the brief and cannot pass that knowledge on.
2. **The tools contradict the catalog.** An untouched catalog design gets a readiness WARN, so an
   agent spends rounds tuning what NoaCG itself shipped ([#770](https://github.com/NoaCG/NoaCG-Studio/issues/770)).
3. **First-session rough edges** cost trust before the first graphic ([#769](https://github.com/NoaCG/NoaCG-Studio/issues/769)).
4. **Install needs the marketplace step** until the plugin is listed in the directories
   ([#808](https://github.com/NoaCG/NoaCG-Studio/issues/808), [#842](https://github.com/NoaCG/NoaCG-Studio/issues/842); owner-only, not planned here).

### B: the person in the app

Walked in Chromium at 1440 x 900 against the dev server, counting clicks and typed fields.

| Route | Path | Measured |
|---|---|---|
| Describe it (Create with AI) | Entry, Create with AI: the first screen is the coding-agent card (install a plugin in a terminal). One more press opens the NoaCG agent, whose first controls are project format, viewing distance, minimum text size and a drop zone; the description box comes after them, with "Create with AI needs a free NoaCG account" and a note that results are not yet proven to be consistently good | 2 clicks to reach the composer, before any typing or account; generation not run (no backend) |
| Template, shortest | Entry, Template, search, pick a design, Skip to finish, Add to the production, confirm | **5 clicks, 1 typed field, 4.7 s** to the production page with the graphic as cue 1 |
| Template, step by step | the same with Next through Fields, Style and Animation | 8 clicks, 3 typed fields, 5.3 s |
| Production to air | Take previews on the page only ("To: this page only") until Publish; Publish says "Needs a free account"; then the output goes into a player as in A | 1 click to a local Take; Publish and the player not measured here |

Where the friction is:

1. **Describing is not the fast route in the app.** The words a person types reach a graphic only
   through Create with AI, which asks for an account and four settings before the description,
   and whose engine is still an open owner decision ([#771](https://github.com/NoaCG/NoaCG-Studio/issues/771)).
   The fast route (5 clicks) takes no description at all.
2. **The leg from a production to a player is unmeasured** for a person who has never done it,
   so nobody knows how many actions it costs or where they get stuck.

## Target path

### A: the agent

One prompt with the brief and the player. The agent connects (one Allow the first time), builds
and checks the graphics without chasing false warnings, and delivers them with one
`noacg save ... --production`. Its final report ends with the production link and the exact
next steps for the named player: open the link, press Publish, add the output (the browser
source URL, or the CasparCG switch and `noacg bridge`), press Take. A person then needs at most
four actions to see the first frame on their player. The agent still never publishes or takes.

### B: the person in the app

Create with AI opens the NoaCG agent on the description box first, says before typing that it
needs a free account, and keeps the typed brief across sign-in. Format, viewing distance and text
size wait behind one line with sensible defaults. The result goes through Finish to a production
in the same two presses the template road uses today. The template road keeps its 5 clicks.

## Acceptance criteria

### AC-1: Both paths are timed end to end, the same way each time
One script walks A and B against a deployment with an account backend and writes a text receipt:
each leg's commands or clicks, typed fields and seconds, with the deployment and CLI version.
It extends `scripts/save-to-air-bench.mjs` rather than starting a second instrument. Layer: a
Node test for the receipt's counting, and scheduled validation after each CLI release.

### AC-2: The agent's delivery says how to go on air
After a successful `noacg save --production`, the human output and `--json` carry the production
link and the next steps for the player (Publish, then the output for OBS, vMix, a browser or
CasparCG), and the skill's final report repeats them for the player the user named. Nothing is
published or taken. Layer: a Node test in `cli/test/` for the save output; the skill's report wording is text.

### AC-3: From delivery to a first frame in at most four actions
On AC-1's walk, a person goes from the saved production link to a readable frame on a browser
source in at most four actions (open, Publish, add the output once, Take). A count above four is
filed as its own issue with the walk's receipt.

### AC-4: An untouched catalog design validates clean
`noacg validate` on a fresh scaffold of a catalog design reports no readiness WARN that the
design guide does not also make. Layer: as [#770](https://github.com/NoaCG/NoaCG-Studio/issues/770) names it.

### AC-5: Describing in the app starts with the description
In Create with AI, after choosing the NoaCG agent, the description box is the first control; the
account need is stated before typing; a brief typed while signed out is still there after sign-in.
The template road stays at 5 clicks and 1 typed field to a production page. Layer: a journey in
`e2e/ai.spec.ts` for the composer; the account half in `e2e/ai-signed-out.spec.ts`, because the
offline build `e2e/ai.spec.ts` runs on has no signed-out visitor; and the existing
`e2e/wizard-finish.spec.ts` Skip to finish journey for the template road.

## Preserved behaviour and non-goals

- The agent never publishes, plays or takes (agent delivery's boundary). An agent-side Publish
  would widen what a key may do, which is an owner decision, and is not proposed here.
- The coding-agent card stays the first screen of Create with AI (owner, 2026-09-28).
- No new player integration, no change to the control model, no engine choice for Create with AI.
- The plugin directory listings (#808, #842) and other owner-only items are not touched.

## Measured again: AC-1 and AC-3, 2026-12-22

`scripts/save-to-air-bench.mjs` now walks both roads and writes the receipt, and
`.github/workflows/time-to-air.yml` runs it after each CLI release on a local stack. First receipt,
CLI 0.13.0 against this checkout's dev server on a local Supabase stack (cloud container, 4 CPUs):

| Road | To the production | From the production to a readable frame |
|---|---|---|
| App, template | 5 clicks, 3 typed fields (the search and two names), 3.3 s | 4 actions, 5.1 s |
| Agent | 4 commands, 1 click, 12.0 s | **5 actions**, 7.2 s |

The playout panel that opens after Publish lay over Take at 1440 x 900, so a person had to close it
first ([#3829](https://github.com/NoaCG/NoaCG-Studio/issues/3829)). It now opens clear of Take, and
the same walk takes 3 actions (4.7 s) from the app and 4 (6.4 s) from the CLI. AC-1 and AC-3 hold.
The seconds are a dev server's and leave out thinking, reading and the agent's design rounds. A
second Take with the output open took 1.0 s to a readable frame.

## Steps

Each lands on its own, in this order.

1. Time both doors end to end (AC-1, AC-3): [#3160](https://github.com/NoaCG/NoaCG-Studio/issues/3160).
2. The delivery says how to go on air (AC-2): [#3161](https://github.com/NoaCG/NoaCG-Studio/issues/3161).
3. Validator and catalog agree (AC-4): [#770](https://github.com/NoaCG/NoaCG-Studio/issues/770).
4. A first CLI session without rough edges: [#769](https://github.com/NoaCG/NoaCG-Studio/issues/769).
5. Create with AI starts with the description (AC-5): [#3162](https://github.com/NoaCG/NoaCG-Studio/issues/3162). Its files sit under
   `src/components/wizard/`, so it starts after the pull request holding that folder lands.
6. One Create with AI engine that designs: [#771](https://github.com/NoaCG/NoaCG-Studio/issues/771) (owner decision).

## Issues, in order

1. [#3160](https://github.com/NoaCG/NoaCG-Studio/issues/3160) Time to air: walk both doors end to end and write a receipt (new; P2, agent door)
2. [#3161](https://github.com/NoaCG/NoaCG-Studio/issues/3161) Agent delivery: say how to go on air for the user's player (new; P2, agent door)
3. [#770](https://github.com/NoaCG/NoaCG-Studio/issues/770) Agent-made graphics: scaffolds, validator and examples agree (existing; P2)
4. [#769](https://github.com/NoaCG/NoaCG-Studio/issues/769) A first CLI session as smooth as working in the repo (existing; P1)
5. [#3162](https://github.com/NoaCG/NoaCG-Studio/issues/3162) Create with AI: start with the description box (new; P2, create)
6. [#771](https://github.com/NoaCG/NoaCG-Studio/issues/771) One Create with AI: pick the engine and make it really design (existing; P2, owner decision)
