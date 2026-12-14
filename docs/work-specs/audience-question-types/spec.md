# Audience question types: rating, quiz and Q and A, each with a result graphic

Issue #3440. Baseline: main `b31422e`, 2026-12-14; line numbers are of that revision. Parent:
[interaction](../interaction/spec.md) (D5 named three types and said results are chosen
afterwards). Moderation follows #3425. Authority: none yet; the owner approves this spec before
anything is built (`work.json`, status draft).

## Why

The Interaction page asks three kinds of question: Open, Multiple choice and Word
(`src/model/questions.ts:20`). Each has a way on air: vote boards in three layouts and three
placements, full, lower and side (`src/templates/poll/results.ts:42-45`); a word cloud, full
screen only (`src/templates/audience/wordCloud.ts:97`); approved open answers on a lower third
or a full-screen wall (`src/control/answerStaging.ts:1`, `src/templates/audience/answerWall.ts`).
Tonight a vote's result cue can be prepared before Go live and its counts follow the vote on air
(#3466, `src/control/resultFollow.ts`); a result cue carries the join link (#3474); a picker
marks a graphic that shows no scores (#3484, landing).

Mentimeter, Kahoot and Slido offer more. All three have rating scales and a quiz with points and
a leaderboard; Mentimeter and Slido have Q and A with upvotes and ranking; Mentimeter and Kahoot
have pin on image and number guess (vendor help pages, December 2026). The types that recur, and
that a live stream can show in one look, are rating, quiz and Q and A.

Much is already in place for them:
- A vote is one option index per phone, deduplicated by the database
  (`supabase/migrations/0035_audience_participation.sql:23`, `audience_votes`). A rating is the same shape with
  numbered options, and chat votes already accept a number (`src/audience/chatVotes.ts:4`).
- An older `quiz` round kind and a correct answer that is never sent to phones still exist
  (`src/audience/audienceTypes.ts:114,124`, migration 0114 line 37); the panel dropped them in
  the parent's phase 1 (interaction spec, R21).
- Fifteen catalog quiz boards reveal a correct answer on Continue (`src/templates/quiz/index.ts`).
- The catalog has a ranking that reorders itself (`src/templates/behaviours/ranking.ts`), a
  question queue (`src/templates/audience/questionQueue.ts`) and a viewer question card
  (`src/templates/audience/viewerQuestion.ts`).

Serves outcome 5 (production, rundown and playout) of `docs/GOALS.md`: a live production gets the
audience on air with as little friction as possible.

## Goal

An operator can ask a rating, a quiz question or a Q and A from the Interaction page, the phones
answer it as easily as a vote, and each type's result goes on air as a lower third and as a
full-screen graphic through the same "Add results to rundown" press. Nothing typed by the
audience airs without the operator choosing it.

## Non-goals

- Pin on image, 2x2 grid, 100 points, ranking, number guess, type answer and puzzle. Each needs
  a new kind of answer and a new graphic for little on-air gain now; each can be its own issue.
- Timers, speed points and anything that moves the board by itself. Vote boards lost their
  automatic timer (#2333); the reveal and Stop stay the operator's press.
- Results on phones and viewer accounts (parent non-goals, kept).
- A second cue or control system: results are ordinary cues (parent "Results to the rundown").

## Key decisions

### Owner decisions (issue #3440)

1. **Research the audience tools and propose the next types** worth adding for live streams.
2. **Every type has at least one result on air, as a lower third and as a full-screen graphic.**
3. **Audience text is moderated by the operator before it airs** (#3425).

### Derived decisions (mine; each can be reverted on its own)

- **D1 Three types, in this order: rating, quiz, Q and A.** Rating reuses the vote end to end;
  quiz reuses the vote plus the stored correct answer; Q and A needs new storage. Each step
  lands and ships alone.
- **D2 A rating is a vote over numbered options.** The operator picks a scale from 1 to 3 up to
  1 to 8 (default 1 to 5) and may name the two ends ("Poor", "Great"). Eight is today's option cap
  (`src/model/questions.ts:40`) and the highest chat vote (`src/audience/chatVotes.ts:40`); a 1 to
  10 scale would need both raised, so it is left out. It stores and counts as a vote, so chat votes, Clear
  results, allowChange, follow-on-air and the existing column boards work unchanged. New: an
  Average figure (one decimal) written into a field titled Average, which result graphics may
  carry.
- **D3 A quiz question is a Multiple choice question with one correct option.** The correct
  option is never sent to phones. Phones see only their own choice. The operator's Reveal press
  writes the correct option into the result cue; it reaches air only through Update or Continue,
  like every result value. The result adds "% right" (a field titled Correct).
- **D4 Q and A: phones send questions and upvote the approved ones.** A sent question lands in
  Messages for approval (#3425's rule). Only approved questions appear on phones, each with an
  upvote, one per phone per question. The operator can hide one later; a hidden question leaves
  phones and every cue. The result is the approved questions ordered by upvotes.
- **D5 Graphics follow the existing contract.** Each type's result fills fields by title as vote
  boards do (parent "Graphics"), so imported and CLI-made graphics can show it. The catalog adds
  only what no current board shows: a rating lower third and full board with the Average, a quiz
  result that marks the correct option, and a Q and A pair (one question with its count, a top
  five list).
- **D6 The picker filters by type.** "Add results to rundown" offers only graphics whose fields
  fit the question's type, with the existing No scores mark (#3484).

## Acceptance criteria

Ordered so each step lands alone: AC-1 and AC-2 ship rating, AC-3 and AC-4 quiz, AC-5 and AC-6
Q and A, AC-7 closes.

### AC-1: A rating question is asked, answered and counted

The operator adds a Rating question (scale up to 1 to 8, optional end labels), puts it live;
a phone shows the scale as one row of numbered buttons with the end labels; phone and chat votes
("4") count once each; Stop closes it; an older build reads and writes the question back
unchanged. Layer: Node tests in `scripts/interaction-questions.test.mjs` and
`scripts/chat-votes.test.mjs`; a journey in `e2e/production-audience.spec.ts`.

### AC-2: A rating's result airs as a lower third and full screen

"Add results to rundown" on a rating offers a lower third and a full-screen board, both showing
the distribution and the Average; before Go live the cue shows the scale at 0; while live, the
counts and Average follow on air as votes do today. An exported board shows the same values.
Layer: Node test of the Average and field fill in `scripts/answer-staging.test.mjs` or a sibling;
the catalog's configured suite renders both boards; the journey above extended to stage and take.

### AC-3: A quiz question keeps its answer from phones until the reveal

The operator marks one option correct; no response the join page receives carries the correct
option, live or closed; a phone shows only its own choice; Reveal writes the correct option and
"% right" into the result cue and nothing reaches air until Update or Continue. Layer: a
migration test beside `scripts/audience-operator-migration.test.mjs` for the join read; Node test
of the reveal staging; a journey in `e2e/production-audience.spec.ts`.

### AC-4: A quiz result airs as a lower third and full screen

The picker offers a lower third and a full-screen quiz result; before the reveal both show the
options and counts with no correct mark; after Reveal and Update the correct option is marked and
the others dimmed, with "% right". The existing catalog quiz boards take the question by the same
press. Layer: the configured suite renders both; the journey above.

### AC-5: Q and A questions are approved before phones or air see them

A phone sends a question; it appears in Messages under the Q and A, not on other phones; after
Approve (or Approve all) it appears on phones with an upvote; one upvote per phone per question,
refused twice by the database; hiding it removes it from phones and from every cue on the next
write. Layer: migration test for the upvote rule; Node test of the ordering; a journey in
`e2e/production-audience.spec.ts`.

### AC-6: A Q and A result airs as a lower third and full screen

The picker offers a lower third with one chosen question and its upvote count (next and
previous, as the open answer lower third does) and a full-screen top five by upvotes. An
unapproved or hidden question never appears in either. Layer: Node test of the field fill; the
configured suite renders both; the journey above.

### AC-7: The whole flow is rehearsed with the new types

The parent's rehearsal (interaction AC-15), on a published production with two phones and chat:
one rating, one quiz with reveal, one Q and A, each staged before Go live and taken on air as a
lower third and full screen. Layer: observed run, `evidence/ac-7-rehearsal.md`, naming what each
step showed.

## Open questions for the owner

1. **Is rating, quiz, Q and A the right next set?** Recommendation: yes; all three tools offer
   rating and quiz, and Q and A is the common live-stream format. If you would rather have
   ranking or number guess, that step replaces Q and A, with its own storage and graphic.
2. **Quiz points and a leaderboard across questions?** Recommendation: not yet. A leaderboard
   needs a nickname per phone, and nicknames are audience text the operator must approve before
   air. If yes, a step after AC-4 adds a nickname on the join page, approval in Messages, points
   for a correct answer (no speed bonus) and a top five lower third and top ten full board on
   the existing ranking graphic.
3. **Q and A upvotes: may the operator turn them off?** Recommendation: yes, one switch per
   question, default on; Slido cannot, and a show may want only the operator's order. If no,
   AC-5 drops the switch.
