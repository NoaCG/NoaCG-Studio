# Agent operation

An agent on a person's computer (Claude Code, Codex, Antigravity) plays a show for them through the
`noacg` command line, on the production page they have open.

Phase A, this record: **rehearsal**, productions that are not published. Phase B, on air: a separate
owner decision after phase A has been seen working. Nothing here opens phase B.

## Owner requirements

- An agent may operate one show at a time, after a person allowed it.
- The person reads the risks and allows it once. No question before each press after that.
- The production page is open. A Stop button is always in reach. Every press is recorded.
- It is tried in a rehearsal first, where nothing can reach air.

Everything below is a derived choice.

## Rules

- **R1, the approval is given on the page.** A command asks (`noacg operate ask`). The page shows who
  asks and what it allows; a signed-in person who may edit the production presses Allow. No command, key
  or connector can allow, extend or hand on. An ask nobody answers lapses after 10 minutes.
- **R2, one production, one key.** The approval (a *pass*) names one production and the one agent key
  that asked. A production has at most one open ask or pass, and so has a key. No permission on an agent
  key grants it: `playout:operate` stays in `NEVER_ON_AGENT_KEYS`. Asking needs `productions:read`.
- **R3, what ends a pass.** Stop on the page; the agent's own `noacg operate stop`; pressing Publish; the
  key revoked or without `productions:read`; the key's account, or the person who allowed it, suspended or
  no longer holding the production (checked by their own ids against the `documents` row or
  `team_members`); 24 hours without a press; 15 minutes with no page answering. Revoking the key
  ends it in the same transaction, by a trigger. The other conditions are read at every call, and the
  first call that finds one ends the pass for good. It does not end while the agent
  works. Its state and arguments are cleared as it ends.
- **R4, the server decides each press.** The page receives a press only from the database call that marks
  it running, which checks R2, R3 and R5 in the same transaction, and never one sent more than 10 seconds
  ago. The page calls one at a time. It drops a press whose call took over 3 seconds, and a number it has
  had. So a press runs at most once, and none is handed over after Stop. One handed over just
  before a Stop made elsewhere (another window, or `noacg operate stop`) may still start within those 3 seconds. In the tab where Stop was
  pressed none starts from the click on; a Stop the server has not answered yet is kept in that browser
  and sent again, through a reload too.
- **R5, rehearsal only.** A production with a `control_shows` row, whoever holds it, is refused at the ask,
  at Allow, at the press and at the hand-over. Pressing Publish ends the pass first and waits for the
  running press, so nothing an agent started can cross into the published show.
- **R6, NoaCG sends nothing out.** An agent's press reaches the graphics in PROGRAM on this page. It has a
  way of its own to the graphic verbs, which checks that the cue is a graphic and the production
  unpublished, and never uses the page's Take, Out or All out dispatch, because those also reach NoaCG
  Bridge, OBS, vMix, CasparCG, OGraf servers and OSC, HTTP and MIDI targets. Cues of those kinds are
  refused by name. The agent's All out takes off the graphics that the page's own All out would, and
  leaves clips, devices and folders alone. As with the page's own buttons, a graphic control such as
  Goal +1 saves the value it moves. A page that practises is the one exception, because nothing can leave it
  (practice-run Q16).
- **R7, a press names its cue and its effect.** Take means on, never a toggle: `take`, `retake`, `update`,
  `next`, `out` name a cue; `action` names a graphic and one of the controls the page offers for it;
  `all-out` names nothing. The operator's selection and PREVIEW are never moved. While somebody is typing
  in a cue, Take, Re-take and Update of it are refused `typing`.
- **R8, an old view is refused.** Take needs the cue off air and the other cue verbs need it on air. A
  Take, Re-take or Update carries the revision of the cue the agent read: a hash the page makes of what
  the cue holds. A cue edited since is refused `stale`. A control carries the cue it was offered for and
  its declared arguments, and is refused as the Stream Deck protocol refuses one (`judgeAction`).
  What the agent reads (`noacg operate`) therefore holds each cue's texts, and what each graphic that is up
  was last sent, short and at most 60 KB in all; typed data is named, not shown. Its key may read the cues'
  texts anyway (`productions:read`). What is up can also hold texts from the production's data, which that
  permission does not give: seeing PROGRAM is part of what Allow gives. The state is cleared as the pass ends (R3), the
  record holds none (R13), and the command keeps none on the agent's computer. One from before 0.17.0 would, so the route
  gives texts only to a command that asks for them (`texts=1`).
- **R9, one press at a time.** A press is refused `busy` while another is waiting or running, and
  `slow-down` past 5 in 10 seconds, except `out` and `all-out`: taking something off never waits for the
  pace. The command waits its turn on `slow-down`, since that press was not taken. A press the page never confirmed having is settled `unknown` after 10
  seconds, one that never reported an outcome after 30.
- **R10, an honest answer.** `ran`, `refused` with a reason, `failed`, or `unknown`. The command never
  sends an `unknown` press again.
- **R11, one page answers.** The tab where Allow was pressed answers, through a reload too, signed in as
  the person it was allowed by or another who may edit the production. If it is gone for 15 seconds,
  another open page of that production takes over. With none, a press is refused `no-page` and never kept
  for later. Its timer is one a covered window does not slow.
- **R12, people always win.** The page's own buttons and keys work as before. An agent that stops or loses
  its connection leaves everything as it is.
- **R13, the record.** Each press: time, agent name, verb, the cue's or control's name, outcome. Each pass:
  who asked, who allowed it, when and why it ended. Readable by those who may read the production, kept 30
  days, downloadable from the page. No text values and no key.
- **R14, timed cues.** A cue set to go off by itself after some seconds still does. An agent's Take never
  starts the cue after it.

## How it travels

No Realtime topic and no change to a table or function a live show uses.

```
noacg operate ... -> /api/me/operate (checks the key) -> agent_* functions (service role)
production page   -> agent_* functions as the signed-in person
```

- `agent_passes`: production, holder, key, names, times, end reason, answering page, last state.
- `agent_presses`: pass, number, verb, target, revision, arguments, times, outcome, note.
- Both have RLS on and no policy. Only the functions read or write them.
- An open production page that is signed in, visible and unpublished asks every 15 seconds and on
  focus whether somebody asks. That is one indexed read.
- With a pass, the answering page calls one function: every half second while the agent works, every 2
  seconds after 2 quiet minutes and every 5 after 15. The call keeps the page's place, confirms the press
  it had, brings the last result and a changed state, and answers the next press. It writes a row only
  when one of those changed or 5 seconds passed.
- The command waits up to 12 seconds for the outcome.

## Landing order

The page may not call a function that production does not have yet (`scripts/surface-legs.mjs`), so this
lands twice: first the tables, functions and the server route (0182), which no page uses; then the page
and the command, with 0184, which puts the page's functions on the live surface.

## Preserved behaviour

- A published show, its outputs, its panels and its control pages run exactly the code they ran.
- Without an ask or a pass the production page moves nothing and shows nothing new but "Agents…", the
  record, in the Setup menu.
- Offline and signed out: no request, nothing drawn.
- An older `noacg` and an instance without the migration keep working: the command says that this
  instance cannot do it yet, and the page asks no more until it is opened again.

## Non-goals

Going on air, publishing, folders, holding a countdown, clips and device cues,
selecting, editing texts, more than one agent on a show, a browser agent's clicks (they are the signed-in
person's and cannot be told apart).

### AC-1: Nobody but a person on the page can let an agent in

Configured suite. A press before Allow, with another production's pass, or with another key of the same
account is refused. A stranger's session can neither see nor allow the ask. The API has no way to allow.

### AC-2: A whole rehearsal by command

Configured suite, the built command line against the real page: ask, Allow, Take, Update, a graphic's own
button, Next, Out, All out. PROGRAM shows each effect and the command's answer says it.

### AC-3: Stop ends it at once

Configured suite. Stop pressed while a press is waiting: it never runs and the command says the pass was
stopped. Graphics on PROGRAM stay. The next press is refused. Allow is needed again.

### AC-4: Nothing can reach air

Node tests for the page's judgement: every server and device cue kind is refused, and All out calls no
server verb. Publish pressed during a press: the press settles first and nothing of it is sent. Database: a production with a `control_shows` row is refused at each of the four points,
and publishing during a pass ends it.

### AC-5: An old view and a repeated press do nothing wrong

Node tests: a cue edited, taken or taken off since the agent read it is refused. Database: a press is
handed out once, and not after 10 seconds.

### AC-6: The record is true and limited

Every outcome above is in the list on the page with the agent's name. It holds no text values. The
prune removes ended passes after 30 days.

### AC-7: Nothing changes for others

The existing panel, production and configured suites pass unchanged. A page without a pass makes only the
15-second read, and an unsigned one makes none.

## Phase notes

Second opinion on these rules before building, 24 December 2026: agree with corrections. Taken in: ending
at the Publish click (R5), a way of its own to the verbs (R6), typing (R7), confirmations (R9), the holder
checks by id (R3), one pass per key (R2), timers and the kept Stop (R4, R11), timed cues (R14), what is
cleared (R3, R13). Left out: a trigger on `control_shows`, which would touch a live table for a case that
does no harm (published and unpublished again within 15 minutes with every page closed).

First whole show by an agent that knew only the shipped guide, 25 December 2026, on a local copy: 12 cues,
30 presses, one of them refused rightly because a person had edited the cue. PROGRAM showed what was asked each
time, and Stop held. Three faults, all in what the agent was told. It could not read the score that was up, or
what a refused cue had been changed to (R8 now gives the texts). It told the person that the score starts from
0 again, while a control's change stays in the cue (R6), which the command now says. And a press after Stop was
answered with how to ask again, where the reason belongs.
