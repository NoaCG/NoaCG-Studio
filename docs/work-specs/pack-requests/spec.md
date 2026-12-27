# Request graphics

A wish list. A signed-in user tells NoaCG what their show needs. A person at NoaCG reads every
request, picks the ones that would help many shows, and NoaCG makes those as free community packs.

## Owner decisions (2026-12-24)

- A small row on the wizard's first page opens the form.
- Everything made this way goes to Community packs when it is good enough. That is the deal for
  getting it free. Graphics made only for one person are agreed by email instead.
- A person at NoaCG looks at the result before it is published.
- Limits, so that nobody can fill the list.
- The form is a few short questions. People ask for any graphic in their own words, with the usual
  kinds only as examples (2026-12-25; before that they picked from eight buttons).
- The requests are a wish list (2026-12-25). NoaCG picks what to make, and learns from the list what
  people need. Nothing promises an answer, a date or that a certain request is made. This replaces
  making each accepted request to order, and any plan to make them automatically.
- It is built switched off. It opens to users only after the owner has clicked through it and seen
  the new Privacy Policy text.

## Derived choices

- Name in code: `pack_request`. A `graphic_` name would count as live path, because the
  Companion module builds ids that start with it (`scripts/live-surface.mjs`).
- The switch is a row in the database that an admin flips from the Requests list. While it is off,
  admins still see the row and the form, so they can click through it.
- A request in its own words is stored with the kind `something-else`, so the table and the send
  function stay as they are and requests from the first form keep their names.
- A request sent by an admin is a rehearsal and takes no place on the list.
- The answers are a stranger's words and stay on the admin's list. The admin describes what to make
  in their own words, and there is no button that copies a request out. A request is marked ready
  with a pack that is already on the shelf.
- A request nobody picks: the sender can cancel it at any time and send another, and it is deleted
  90 days after it was sent if it has no answer by then. An admin can also decline it as not picked.
- The answer is emailed by hand, from a prepared draft.

## Acceptance criteria

### AC-1: While it is off, no user sees it and the server takes no request

The Entry step shows no row, offline or signed in, and `pack_request_send` refuses. An admin sees
the row and the form. Layer: configured suite, `e2e/configured/pack-requests.spec.ts`; the
migration's self-check.

### AC-2: A user sends one request and can take it back

Three answers, no links, and a tick that the result is public. Signed out, the
row asks for an account. The Entry step still fits 1366x768. A waiting request can be cancelled, and
its answers are deleted at once. Layer: configured suite.

### AC-3: The limits hold on the server

One open request per account, two sent in seven days (a cancelled one counts), and 100 waiting
in all (2026-12-26; ten during the first trial, which also ended after ten started). An account
that may not submit packs may not send one. Layer: the self-check, the configured suite.

### AC-4: An admin takes a request from waiting to its answer

Requests stand above Waiting for review on the Community packs shelf: Start, Decline
with one of five reasons, Mark ready with a live pack. The user's row says what happened, and
opens the pack. Layer: configured suite.

### AC-5: Requests are deleted

90 days after the answer, or 90 days after sending when there was none; with the account at once.
What is left of a cancelled request, its date, goes after seven days. Layer: the self-check.

### AC-6: The Privacy Policy and the Terms say it before it opens

Owner-approved text, landed before the switch is turned on. Layer: `e2e/legal.spec.ts`.

## Not in this work

Uploads and links in the form, automatic making, automatic email, a public list of requests.

## Phase notes

- Phase 1 lands AC-1 to AC-5 switched off. AC-6 waits for the owner's reading and is a separate
  change. Production needs a row in `moderators` before anyone can use the Requests list.
