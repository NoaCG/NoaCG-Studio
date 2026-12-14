# Consent setting and internal review of agent-made graphics

Draft for the owner's approval. Answers issue #3436. Related: #3434
([agent graphic recipes](../agent-graphic-recipes/spec.md), whose O3 and D6 wait on this review).
Outcome served: the agent door (docs/GOALS.md, scenario 2: need, agent, graphics package in a
production, on air).

## Why

The skill gets better only if someone sees what agents make for real users and how it is used.
Today nobody can, by design:

- An agent save stores the graphic and a receipt, never what the user asked for. The library row
  is a `documents` record with `origin {tool, version}` and AI provenance nulled
  (docs/AGENT_SAVE.md §3 step 6); the receipt `agent_deliveries` holds the operation, the key, a
  state (`saved`, `pending_install`, `installed`, `dismissed`) and the production
  (supabase/migrations/0092_agent_deliveries.sql:25). Later files (0093, 0094, 0144, 0145) add
  sets, productions, adds and new versions, still with no brief.
- What happened next is spread out and short-lived: a deleted graphic is `documents.deleted`, an
  edit moves `body_updated_at` (0107), and a Take is a row in `control_events`, pruned after
  14 days (0140's header); `usage_daily` counts per production, not per graphic.
- The only consent the product has is per browser: product analytics, off until allowed, stored
  in local storage (src/backend/events.ts:78, src/components/SettingsDialog.tsx:332). An agent
  saves through the CLI, not a browser, so that choice cannot govern it.
- The Privacy Policy promises that AI usage ledgers store no prompts or output
  (privacy.html, section 3). Collecting either needs new, separate consent and new policy text.
- The admin dashboard and `/api/admin/*` were retired by owner decision on 2026-10-17
  (docs/ADMIN.md). Operator work happens in trusted sessions; `admin_users` (0017) still exists.

## Goal

A user can allow NoaCG, in one plain account setting, to use their agent-made graphics to improve
NoaCG. For users who allowed it, reviewers see each graphic with its brief and what became of it,
record feedback on the look and on the use, and that feedback becomes recipe and skill changes.
A user can also share one graphic on purpose. A sample is reviewed every month.

## Non-goals

- Collecting anything from users who have not turned the setting on, or before they did.
- Graphics made in the studio editor or by the studio's Create with AI (question 2).
- Training or fine-tuning any model on user data. The purpose is review by people and the
  recipe and skill changes they write.
- A public gallery. Shared graphics go to the review, not to the Community shelf.
- Changing product analytics, its banner or its 90-day retention.
- Writing the recipes themselves; that is #3434's process, fed by this review.

## Key decisions

Owner's (issue #3436, binding):

- **O1.** One clear account setting: "Allow NoaCG to use my data to improve NoaCG". Off until the
  user turns it on, and possible to turn off (GDPR).
- **O2.** An internal back office lists agent-made graphics from users who allowed it: the
  prompt, the result, and whether it was kept, edited or aired.
- **O3.** Reviewers give feedback on the look and on the use (layout, how graphics combine, what
  the operator had to do). The feedback turns into recipes and skill changes.
- **O4.** Users can also share a single graphic as a recipe on purpose.
- **O5.** A regular, for example monthly, review of a sample of generated graphics.

Derived (mine, open to the owner's overrule):

- **D1. The setting lives on the account, on the server.** One row per account, default off,
  with every change kept (on or off, and when) as the record of consent. It shows in Settings
  under Privacy beside analytics, signed in only, with the issue's wording and one line naming
  what is used. Self-hosted copies get the setting off and have no review.
- **D2. Collection starts at the switch and never looks back.** Graphics saved while it was off
  are never included, even after it is turned on.
- **D3. The brief comes from the agent, only when allowed.** NoaCG never sees the user's prompt to
  their agent today. `noacg whoami` already answers the account (cli/src/commands/whoami.ts:27);
  it gains the setting, and the skill sends the brief (the user's request as the agent received
  it, shortened) with `noacg save` only when the setting is on. The server also drops any brief from an account with the setting off, so an old CLI or a
  wrong skill cannot leak one. The skill tells the agent to leave out names, contact details and
  anything private.
- **D4. Turning it off removes the user from the review.** Their briefs, review items and the
  feedback text about their graphics are deleted within a day; their graphics stay in their
  library untouched. Recipe and skill changes already written stay, because D7 keeps user content
  out of them. A shared graphic (O4) is its own consent, per graphic, and is withdrawn per graphic.
- **D5. Kept, edited and aired are read from what already exists**, for consenting accounts only:
  kept is the library row not deleted, edited is a later `body_updated_at`, installed is the
  receipt state, and aired is the first Take of a production copy. Because `control_events` is
  pruned after 14 days, a nightly job stamps first-aired on the review item before the prune.
- **D6. Review items are kept for 12 months**, then deleted with their briefs. A shared graphic
  (O4) is a copy taken when shared and follows the same retention and withdrawal.
- **D7. Public text never carries user content.** Recipes and skill text are public in this
  repository; they describe a need in general terms, never a user's brief, words, logo or data.
  A feedback entry links to the change that answered it, so the loop from review to skill is
  traceable without copying anything out.
- **D8. Only listed reviewers read review items**, through `admin_users` (0017) and the service
  key in a trusted session, and every read of an item is logged.

## Acceptance criteria

Each criterion lands as its own pull request in this order; each leaves the product working, and
nothing is collected before AC-2.

### AC-1: The setting exists, off by default, and the Privacy Policy says what it does

A signed-in account sees the setting under Settings, Privacy, off. Turning it on and off persists
across reload and another browser, and each change is recorded with its time. Signed out and on a
self-hosted copy without the backend, the setting is absent. privacy.html describes the purpose,
what is collected, who sees it, retention and how to withdraw, and its date changes. Check layer:
a journey in `e2e/configured/account.spec.ts` (signed in) for the toggle; the migration's self-check for the default
and the change record; `e2e/legal.spec.ts` for the policy text.

### AC-2: A brief is stored only for an account with the setting on

With the setting on, `noacg save` from the skill stores the graphic, its receipt and the brief as
one review item. With it off, the same save stores no brief and no item, and a brief sent anyway
is dropped. Graphics saved before the switch never appear. Check layer: a Node test of the save
API and the CLI; the migration's self-check for the server-side drop.

### AC-3: Turning the setting off removes the user's review data within a day

After turning off, the account's briefs, items and feedback text are gone by the next nightly
run, and its library is unchanged. An item older than 12 months is deleted the same way. Check
layer: the migration's self-check against a throwaway account in a rolled-back block.

### AC-4: Each review item shows the result and what became of it

For a consenting account, an item shows the brief, the graphic (rendered frames and buttons, as
`noacg inspect` reads them), and kept, edited, installed and first aired, each with its time. A
graphic taken on air and then left for 15 days still reads as aired. Check layer: a Node test of
the item reader over fixture rows, including the prune case.

### AC-5: Reviewers record feedback on the look and on the use

A listed reviewer opens the review list, newest first and filterable by type, and records
feedback per item: a look verdict, a use verdict (layout, how the graphics combine, what the
operator had to do) and a note. A user who is not listed cannot read any item. Feedback can be
linked to the recipe or skill change that answers it. Check layer: a Node test of the access rule
and the feedback write; the form of the list follows question 1.

### AC-6: A user can share one graphic for review on purpose

From a graphic in the library, a signed-in user can share it with NoaCG with an optional note,
whatever the account setting says. The share copies that graphic only, says so before it is
sent, and can be withdrawn by the user with the same effect as AC-3 for that graphic. Check layer:
a journey in `e2e/account-library.spec.ts`; a Node test for withdrawal.

### AC-7: A monthly sample is drawn and reviewed

On the first day of each month a sample of up to 20 items from the last month (all of them when
fewer), spread across graphic types, is marked for review, and the weekly product brief reports
how many sampled items still lack feedback. Nothing from an item appears in the brief or any
public log. Check layer: a Node test of the sampler; scheduled validation of the job.

## Open questions for the owner

1. **Where do reviewers work, given the admin dashboard was retired?** Recommendation: no new web
   page. A review command run in a trusted operator session lists items, opens frames and writes
   feedback, as the product brief already works (docs/ADMIN.md §1). If you want a page, AC-5 adds
   a small internal page signed in through `admin_users`, with its own access tests.
2. **Does the setting also cover graphics made inside the studio?** Covers the editor and the
   studio's Create with AI, whose prompts the Privacy Policy today promises are not stored.
   Recommendation: agent-made only for now, as the issue says, and widen it later with a policy
   change. If yes, AC-2 adds the studio's save paths and AC-1's policy text says so.
3. **Is 12 months the right retention, and is a shared graphic private to the review?**
   Recommendation: yes to both; a shared graphic is never shown to other users unless you later
   decide to promote it, with the user's renewed consent, to the Community shelf. If you want a
   shorter retention, D6 and AC-3 change with it; if shares should be public, AC-6 adds the
   Community shelf's moderation (0004).
