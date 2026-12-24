# AC-7 evidence: the rehearsal

Spec: `docs/work-specs/audience-question-types/spec.md`, AC-7. Run on 24 December 2026 on a local
Supabase stack with 177 migrations, on a published production with one output page open. Two phone
sized browsers and a chat test source took part; a second run added 40 more senders and 120 voters.
No production in use was touched.

## The show

Everything below was on the rundown before anything was live: a rating on Rating Lower, a quiz on
Quiz Lower, and a Questions and answers on Audience Question Lower and Top Questions Full.

| Step | What it showed |
| --- | --- |
| Rating, lower third | Taken at 0 votes, then put live. Two phones and two chat voters voted, one chat voter changed their vote. The output went to 4 votes and average 4.0, with no press. |
| Rating, full screen | After Stop, Change moved the result to Rating Full. It aired the same 4 votes, 4.0. |
| Quiz, lower third | Two phones and two chat voters answered. Stop, then Reveal: nothing changed on air. Continue marked Jupiter and "50% right". |
| Quiz, full screen | After Change, Quiz Full aired one correct row and the same figures. |
| Questions, phones and chat | Two questions from phones and one from chat waited for approval. Approve all put the three on phones, and both phones upvoted one of them. |
| Question, lower third | The chosen question aired with 2 upvotes. |
| Questions, full screen | The top list aired the three questions, 2, 0 and 0. |

## The awkward cases

| Case | What it showed |
| --- | --- |
| 40 phones send at the same moment | 22 to 23 taken, 17 to 18 refused by the limit for one production. The refused text stays in the box (#4094). |
| A long list to moderate | All waiting questions were on the operator's page within 2 s. Approve all took under 1 s. |
| 300 upvotes at once | All counted. A second one from the same phone was refused. The panel showed them in under 3 s. |
| A question corrected | The cues took the new words. Air changed at Update, not before. |
| A question hidden while on air | It left phones at once. After Update the top list closed the gap and the lower third went empty. |
| The operator hides while offline | Nothing changed and the page said so, though it added the browser's own error text. |
| Upvotes switched off midway | The buttons left the phones, a late upvote was refused, and the top list dropped the counts and used the operator's order. Switched on again, the counts came back. |
| A phone loses its connection | Fault 2 below. |

## Faults found and fixed

1. **Counts on air stood still after Take.** The output's own report was read as an operator's
   press, so the production page stopped sending counts. Fixed in #4095.
2. **A phone with no connection lost its question.** The page showed "Not taking part right now"
   until the connection came back. It now keeps the question and the typed words, and Send says
   "Not sent. Check your connection and try again."
3. **The keyboard closed while typing.** The page was rebuilt at every read, about every five
   seconds, and the box lost its focus. What is typed into now stays in place, and a read that
   brings nothing new redraws nothing.

## Left open

- #4093: a vote prepared on both a lower third and a full screen follows on only one of them. For
  this reason the full screens of the rating and the quiz were prepared after Stop.
- #4094: how many messages a room may send at once, and what a refused phone says.
- #4096: after a reload, counts can move again although the operator had shown the result.
- Not covered here: real phones and their keyboards, a real weak network, and a real OBS.

## Proof in the repository

- `e2e/configured/audience-live.spec.ts`, the rehearsal walk: a phone goes offline with a typed
  answer, and an open output follows a vote sent after the Take.
- `e2e/production-audience.spec.ts`, "a viewer keeps typing while the page changes, and a phone
  that loses its connection keeps the question".
- `scripts/graphic-verbs.test.mjs`, "an output's own report after a Take leaves the vote's counts
  running, and does not delay them".
