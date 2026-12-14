# Account style profile: what the agent knows about the user, kept in the account

Draft for the owner's approval. Answers issue #3435. Baseline: main `db9f6a9`, 2026-12-14; line
numbers are of that revision. Siblings: #3433 (`docs/work-specs/agent-polished-default/spec.md`,
whose working modes this profile stores) and #3434 (`docs/work-specs/agent-graphic-recipes/spec.md`,
recipes per graphic type). Outcome served: the agent door (`docs/GOALS.md`, scenario 2: need,
agent, graphics package in a production, on air). Authority: none yet (`work.json`, status draft).

## Why

The agent starts from nothing in every session. The user repeats their colours, fonts, tone and
how much they want to be asked, and cannot say "make it like the winner card, for second place",
because the agent cannot see that card. Much of what it needs already exists, but out of its reach:

- **Brands are in the account.** A brand is a saved look (`src/model/brand.ts:1`, payload
  `ProjectBrand`), stored as a `look` row in `documents` with owner-only access
  (`supabase/migrations/0001_documents.sql:29`, policies at `:56`). It carries palette, font, shape,
  logo and a free-text `notes` ("How should graphics in this brand look?") that nothing reads
  automatically (`src/model/brand.ts:80-85`). Several brands per account already work.
- **The default brand stays on one computer.** The pointer is in browser storage
  (`src/model/brand.ts:99`, read at `:136`), so another computer, or an agent, does not know it.
- **The CLI key cannot read the account.** `noacg login` mints a key with `graphics:create` and
  optional write scopes only (`src/entitlements/permissions.ts:80` and `:86`). Reading brands is
  `graphics:read`, which only the remote connector carries; its `noacg_library` lists brands with
  their notes (`api/_lib/me/connectorTools.ts:403`). `noacg whoami` names the key and the account,
  nothing about the user's preferences (`cli/src/commands/whoami.ts:29`).
- **Brands are personal, teams share productions.** Teams and members are in
  `supabase/migrations/0053_teams_and_membership.sql:43`; a team production names a brand, but the
  connector refuses a teammate's brand (`api/_lib/me/connectorSend.ts:398`).
- **The skill knows only what the prompt gives.** "The user's brand" takes colours and fonts from
  files or a website in the prompt (`cli/skill/noacg-graphic/SKILL.md:251`). There is no favourite
  graphic and no remembered way of working.
- **The studio has the place to show it.** Settings has a "Brand & style defaults" section and an
  "Agent access" section (`src/components/SettingsDialog.tsx:45`, `:133`).

## Goal

A signed-in user's agent, in Claude Code or Codex, on any computer, starts from what the account
knows: the named style the prompt picks, the working mode the user chose, and the graphics they
marked as favourites. The user sees and changes all of it in the studio, shares it with a team,
and switches it off for a session with one sentence.

## Non-goals

- Recipes per graphic type (#3434) and the default look and question rules (#3433). This spec only
  stores the working mode #3433 defines and lets the agent read it.
- A local profile or override file. The owner ruled it out.
- Memory the agent writes on its own: inferred tastes, logs of past sessions, analytics.
- A new look editor. Styles are edited where brands are edited today.
- The studio's built-in Create with AI. It may read the same profile later; not measured here.

## Key decisions

### Owner decisions (issue #3435, binding)

- **O1.** Stored in the NoaCG account: the same in Claude Code and Codex, on any computer, shared
  with a team, visible and editable in the studio.
- **O2.** Several named styles in one account (for example one per client), picked in the prompt.
- **O3.** Favourite graphics become recipes the agent can reuse.
- **O4.** "Ignore my profile" in the prompt makes the agent work for that session with no
  recommendations or memories. No local override file.

### Derived decisions (mine; each can be reverted on its own)

- **D1. A named style is a brand.** No second store for colours, fonts and logo. The brand's
  `notes` becomes its tone ("calm, no exclamation marks"), and the agent reads it. Brands made
  before this keep working unchanged.
- **D2. One small profile record per account** for what belongs to the person, not a brand: the
  working mode (#3433's three), the default style (moving today's browser-only pointer into the
  account) and the list of favourites. A favourite is a star on a graphic in the library, with an
  optional one-line note. Nothing else goes in the profile.
- **D3. One read door, one command.** `noacg profile` prints the profile, the styles with their
  notes and the favourites (name, type, note), short enough to read at the start of every session
  (at most 4 KB of text). `noacg profile favourite <name>` copies a favourite's files into a new
  folder, so the agent adapts a copy and saves it as a new graphic; the original never changes.
  The connector's `noacg_library` returns the same profile. Both carry a new read scope
  `profile:read`, offered at `noacg login` consent as its own line, so an old key keeps exactly
  what it had and is told to log in again.
- **D4. Picking a style.** The agent uses the style the prompt names; with none named, the default
  style; with no default, none (#3433's restrained default). A name that matches two styles gets
  one question, inside #3433's limit of one. The final report names the style it used.
- **D5. "Ignore my profile" is a skill rule, not a setting.** Said in any words or language, the
  agent does not run `noacg profile` for the rest of the session, uses no style, mode or
  favourite, and says so in one line of the report. Nothing is stored, so the next session reads
  the profile again.
- **D6. Team sharing follows team productions.** A style or a favourite can belong to a team;
  every member reads it, and members change it through the same compare-and-swap team writes
  productions use (`supabase/migrations/0054_team_productions.sql:21`). The personal profile
  (mode, default) is never shared. `noacg profile` marks which items are the team's.

## Acceptance criteria

Ordered so each step lands alone and leaves the product working.

### AC-1: The profile is in the account and the studio shows and edits it

In Settings, "Brand & style defaults" shows and changes the working mode and the default style,
and a graphic in the library can be starred with a note. Signed in on a second browser profile,
the same values appear. A brand made before this still applies unchanged. Check layer: a Node test
for the record's shape and sync; a journey in `e2e/configured/account.spec.ts` (the configured
suite, which signs in).

### AC-2: The agent can read it with one command, and only with consent

`noacg profile` prints mode, default, styles with notes and favourites, under 4 KB for an account
with ten styles and twenty favourites. `noacg profile favourite <name>` writes a folder that passes
`noacg validate`. A key without `profile:read` is refused with "run `noacg login` again"; the
consent page lists the new line; the connector returns the same profile. Check layer: Node tests
for the API door and the CLI commands.

### AC-3: The agent uses the named style and the chosen mode

Clean agent runs, one Claude Code and one Codex, each in a fresh container with only `noacg login`:
a short brief naming one of two styles gives a graphic whose colours and font, read in
`noacg inspect`, are that style's; an unnamed brief uses the default style; with the mode set to
"just do it" the agent asks nothing before building, and with "interview" it asks one question at a
time (#3433's AC-5 read from the profile). Check layer: clean-agent runs, transcripts and inspect
output summarised in a receipt.

### AC-4: A favourite is reused as a starting point

With a winner card starred, "make it like the winner card, for second place" in a clean run gives a
new graphic that keeps the card's layout, fonts and colours with the new text, and the starred
original is unchanged. A person judges the frames side by side. Check layer: clean-agent run plus
the owner's verdict on the frames, in a receipt.

### AC-5: "Ignore my profile" turns it all off for the session

The same brief as AC-3 with "ignore my profile", in both agents: no `noacg profile` call in the
transcript, no profile colour or font in `noacg inspect`, and one report line saying the profile
was not used. The next session without the sentence reads the profile again. Check layer:
clean-agent runs, receipt.

### AC-6: A team shares styles and favourites

A style and a favourite moved to a team appear in `noacg profile` for a second member, marked as
the team's, and a member's edit reaches the other. A former member no longer sees them. The
personal mode and default are never visible to teammates. Check layer: a journey in
`e2e/configured/teams.spec.ts` (the configured suite) plus a Node test for the read door.

## Open questions for the owner

1. **May the agent change the profile when the user asks it to?** For example "remember that I
   want fewer questions" or "save this one as a favourite". Recommendation: yes, only on the user's
   explicit words, through a separate `profile:write` consent line, and each change shown in the
   report; never on its own guess (non-goals). If no, the profile changes only in the studio, and
   "get to know them" means reading what the user set there.
2. **Should a favourite be reusable by teammates' agents as files, or only as a description?**
   Recommendation: as files, for team favourites only (D6), because "like the winner card" needs
   the real design. If description only, AC-4 works for personal favourites and AC-6 lists team
   favourites without the copy command.
3. **Is "brand" and "style" one thing to the user?** D1 makes a named style the existing brand, and
   the studio keeps the word "brand". Recommendation: keep "brand" in the studio and accept both
   words in prompts, so nothing is renamed. If you want "style" everywhere, AC-1 adds a rename of
   the brand surfaces and their copy.
