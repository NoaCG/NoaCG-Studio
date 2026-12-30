# Agent operation

An agent on a person's computer (Claude Code, Codex, Antigravity) plays a show for them through the
`noacg` command line, on the production page they have open.

Phase A: **rehearsal**, productions that are not published (R1 to R14). Phase B: **on air**, published
productions (R15 to R24), decided by the owner on 25 December 2026 after phase A was seen working. Phase B
changes a rule of phase A only where it says so.

## Owner requirements

- An agent may operate one show at a time, after a person allowed it.
- The person reads the risks and allows it once. No question before each press after that.
- The production page is open. A Stop button is always in reach. Every press is recorded.
- It is tried in a rehearsal first, where nothing can reach air.
- On air (25 December 2026): the same, with Allow given once for each show, the show's page open with Stop
  always in view, every press listed, and graphics only: no clips, lights or other devices. It goes live once
  agents have been tried on a published test show.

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
  The command reads by itself in one case only, never on air: the first `action` on a graphic after this agent's own take
  or retake of it ran. The controls it knew are of an earlier cue, or of none (#5095). It keeps the controls of that one
  graphic and nothing else, so a cue edited since the agent read it is still refused, and it presses only
  while the cue it took is the one that is up.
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
  sends an `unknown` press again. A button that ran names the fields it sent and says which were empty, never a value
  (R13): an empty one may be meant, so it stays `ran` (#4894).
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

## Rules on air (phase B)

- **R15, a pass is for a rehearsal or for one publication.** Which is fixed at the ask, by whether the
  production is published then: `agent_passes.publication` holds that publication's `control_shows.created_at`,
  or nothing. A pass ends for good once that differs: a rehearsal's at Publish (R5), one for air when the production is
  unpublished, also when it was published again before anybody looked. So a yes given while nothing could
  reach air never becomes a yes on air. Publishing a published show again, by hand or by itself, keeps the
  row and ends nothing. This replaces R5's refusal of a published production.
- **R16, all three say which they mean.** For air there are functions of their own to ask, press, look and allow. Those
  of phase A mean a rehearsal and refuse or hide a pass for air, so a page, a command or a server from before phase
  B never sees, allows or presses one. The agent asks for air in so many words (`noacg operate ask --on-air`),
  and each press carries what the agent last read the pass to be. A command that does not say it knows of air is
  told to update, never that it rehearses. A practice page never answers a pass for air.
- **R17, the risks are read at Allow.** The line says that the show is published, that the agent takes, changes
  and removes graphics on air without asking each time, that it can make mistakes, and that this page must
  stay open. The button says "Allow on air". While the pass lasts the line says "on air" beside Stop, on
  every view of the production page.
- **R18, graphics only, by the page's own verbs.** R6 holds: an agent's press leaves through the same one sender
  as the operator's buttons (`graphicVerbs.ts`), so the numbered road, refusal of an overtaken press, timed cues, scene
  layers, place and size, and what the outputs lack all count as for a person. It never uses the dispatch that
  reaches Bridge, OBS, vMix, CasparCG, OGraf servers or a device.
- **R19, the page must know what is on air.** Until it has read the log and joined it, and whenever that link is
  down, every press but `out` and `all-out` is refused, and what the agent reads says that the list may be old. `out` then
  goes to the cue's graphic whatever the page believes is up. The agent also reads when no output reports that
  could show a graphic.
- **R20, an agent's press does not linger.** A person's press is sent until it lands, with "still sending" and
  Stop sending beside it. An agent's is given up 8 seconds after the page asked for it, and at once when Stop is
  pressed here, the page closes or it hears that the pass ended; a Stop made elsewhere therefore holds within
  those 8 seconds. What had not left never leaves, shared values that a button moves included: none is queued after that, and one
  still waiting is taken out. A copy already on its way can still land, so the answer is then `unknown`. Only the agent's own
  press ends, never a person's. PROGRAM on this page moves when the server's row comes back, never ahead of it, so one given up
  leaves no picture that is not on air.
- **R21, all out.** Takes off what the page's own All out would (`allOutTargets`: what this page or the server's record says
  is up, and when neither knows, every graphic without a record), except those of OBS scenes, each by its own Out. It
  stops no folder and no clip. It never answers that nothing was up while the page has not read it.
- **R22, the page where Allow was pressed.** On air R11's take-over does not hold: only that tab answers, through a
  reload too. Any other full production page shows the line with Stop. When the tab is gone the agent is refused `no-page`, and
  a person stops it and allows it again where they are. The Live dock, control links and outputs show nothing of it.
- **R23, two at once.** While a press of a person on that page, or a folder, is still being sent, an agent's press waits up to 2
  seconds and is then refused, also when the person pressed All out or stopped sending meanwhile, except all-out: on a slow link it would end the person's press and then be given up itself. `next` and a
  graphic's controls are refused when somebody else has moved that graphic (Take, Next, a control, Out) since the agent read
  it, so two people never turn two pages where one was meant. Between pages the server's order decides, and the press it
  refuses as overtaken is told so.
- **R24, the record says on air.** The list and its download say which passes were for air.

A show on air when phase B deploys changes nothing until somebody asks and a person presses "Allow on air".

## Which agent asked (#4557)

- **R25, an ask names its agent beside its sign-in.** Every agent on a computer shares one sign-in, so its name alone
  does not say who asks. The command names the agent when it recognises exactly one from what the agent sets for its
  commands (`CLAUDECODE`, `CODEX_THREAD_ID`, `ANTIGRAVITY_AGENT`), and no other agent's `AGENT`; the route takes only names of its own list; `agent_ask_named`
  (0204) writes "Codex (signed in as noacg CLI on PC)" on the ask it makes. The name is only shown and decides nothing. An
  open ask or pass keeps it, so it says who asked, as the person read it at Allow, not who pressed: two agents with one
  sign-in still share the pass (R2). An agent started by another carries the marks of both and is not named. One that
  carries only the mark of the other, or a person in a terminal that an agent opened, gets the wrong name. The
  mark of Codex was read in its source and that of Claude Code in a session; that of Antigravity is from lists that others keep.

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

Phase B lands twice too. First the database: `agent_passes.publication`, the functions that judge a pass, and those for air
(`agent_air_ask`, `_press`, `_look`, `_allow`). They are on the live surface since 0184, so the file waits for a quiet
moment. Once production has it, the route, the page and the command. Going back is the previous build of the site: its
route presses with phase A's function, which refuses a pass for air at once.

## Preserved behaviour

- A published show that no agent was allowed on, its outputs, its panels and its control pages send exactly
  what they sent. New on its production page is one read every 15 seconds while it is in view.
- Without an ask or a pass the production page moves nothing and shows nothing new but "Agents…", the
  record, in the Setup menu.
- Offline and signed out: no request, nothing drawn.
- An older `noacg` and an instance without the migration keep working: the command says that this
  instance cannot do it yet, and the page asks no more until it is opened again.

## Non-goals

Publishing and unpublishing, folders, holding a countdown, clips and device cues,
selecting, editing texts (except values given in a practice, practice-run Q19), more than one agent on a show, a browser agent's clicks (they are the signed-in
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

### AC-8: Nobody is let on air without reading that it is on air

Database: phase A's functions refuse a published production and neither show, allow nor press a pass for air; a rehearsal's pass
ends at publishing and one for air at unpublishing, also when it was published again at once; a page other than the
one Allow was pressed on gets no press. Page: "Allow on air" with the risks, and Stop in view on every view of the page.

### AC-9: A published show by command

Configured suite, the built command against the real page and a real output page: ask, Allow on air, Take, Update,
a control, Next, Out, All out. The output page shows each effect, the command's answer says it, the record lists
it as on air. Clips and device cues are refused by name.

### AC-10: What goes wrong on air

- Stop pressed while an agent's Take, or its control that moves a shared value, is being resent over a dead link: nothing of it
  lands when the link is back, PROGRAM never showed it, and a person's own press made meanwhile still lands.
- A person's Take still being sent: the agent's press on that graphic is refused, and the Take lands.
- The page's link is lost: Take is refused, and the command says why. The page closes: `no-page`, and another open page does not carry on.
- Stop on another page ends it. A press runs once.
- A person presses Next between the agent's look and its Next: the agent's is refused.
- Unpublished during a pass: it ends, and publishing again does not bring it back.

### AC-11: A fresh agent on a published test show

An agent that knows only the shipped guide runs a published test show of at least 10 cues with an output page open, on a
local copy. Every press is what was asked; it says rightly what is on air; Stop holds. Before the page part lands.

## Phase notes

First published show by an agent that knew only the shipped guide, 25 December 2026, on a local copy with an output page
open: 12 cues, a match, a quiz, a clock and a ticker. The output showed what was asked each time. The person took a cue meanwhile, which
the agent saw and reported, and the page's network was gone for 12 seconds, after which its press ran once. Asked to go on, it was
stopped in the middle: nothing more aired, and it said what was up and what was not done.

Second opinion on the page part, 25 December 2026: agree with corrections, all made. A press that waited for a person's could go up
after their All out (R23). A Next straight after the agent's own Take accused somebody of moving the graphic. A press given up is now
called the agent's. An all-out of very many graphics keeps the page's pace. A Take over a dead link and a person's Take still being
sent are in the browser test; that a control's shared value goes no further is in `scripts/graphic-verbs.test.mjs` and
`scripts/production-data-session.test.mjs`.

Second opinion on the rules on air before building, 25 December 2026: agree with corrections. Taken in: shared values
end with the press (R20), no take-over (R22), a person's press still being sent (R23), the publication itself (R15), PROGRAM
after the row (R20), out and all out on an unread page (R19, R21), reading (R16), functions of their own, times counted from
the ask for a press (R20), and a graphic somebody moved since (R23).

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
