# Stream events in Messages: followers' gifts, members and raids on air

Issue [#2713](https://github.com/NoaCG/NoaCG-Studio/issues/2713). Baseline: main `1bd9fdb2`,
2026-12-24; line numbers are of that revision. Parents: [data sources](../data-sources/spec.md)
(messages, sources and "the inbox has no writer") and [timed cues](../../RUNDOWN_AUTOMATION_PLAN.md).
Status: draft. Nothing here is built until the owner approves it.

## Why

A stream gets events: a new member, a gift, a raid, a Super Chat. Four catalog designs (sn01 to sn04)
and any imported artwork with the Pop-up alert recipe can show one event, hold it for eight seconds
and take themselves off (`src/templates/types/eventNotification.ts:14`,
`src/templates/behaviours/alert.ts:29`). Today the operator types every event by hand.

- The built-in designs carry a hidden first-in, first-out queue, `queueNotification()`
  (`src/templates/streamNotifications/shared.ts:155`). Nothing in NoaCG or in any export target calls it.
- NoaCG already reads the two chats these events travel in, and throws the events away.
  The Twitch reader keeps only chat lines (`src/audience/twitchChat.ts:145`), and the YouTube reader
  skips everything but text: "superchats etc. are later material" (`src/audience/youtubeChat.ts:162`).
- Even an event pasted into Messages fills the card badly. Only a name and a body are copied, and the
  notification's name field is titled Actor, which is not a name title
  (`src/control/messageStaging.ts:34-35`). The card would air its sample name, label and amount.

## Goal

An operator who has connected a Twitch or YouTube chat sees its events in Messages, prepares the ones
worth showing, and airs each with a Take. Nothing airs that no operator chose.

## Non-goals

- Events from other services: Twitch follows (they need the channel owner's sign-in), StreamElements,
  Streamlabs, Ko-fi and donations in general. Each needs an account or a key held for the user (Q3).
- An event going on air that no operator chose. Data sources' rule stands: an intake has no writer.
- Sounds, spoken messages, goals, totals, "latest member" labels, and any sum of money.
- Reading events with no studio page open, and events in an exported package.
- A queue in imported artwork, and any new word in the graphics runtime.
- Several events after one Take. See "Left out: a run of events" below.

## Key decisions

All are derived (none is the owner's yet), and each can be reverted on its own.

- **D1 The queue is in the control page, not in the graphic.** An event becomes a candidate in Messages
  and then an ordinary cue. A queue inside a graphic is wrong for live use: the operator cannot see or
  empty it, a reload loses it, two outputs can hold different ones, and it airs content that no
  Take on the command log names, so ON AIR, PROGRAM and a rebuilt output would all disagree with the screen.
  This answers the issue's second question: imported artwork gains no queue. The inbox feeds one event
  at a time to the Pop-up alert that exists.
- **D2 `queueNotification()` stays as it is, uncalled.** It is in graphics people have already exported
  and is documented as a seam for a local adapter. Removing it would change those designs for no gain.
- **D3 Which hosts.** The production's page delivers events, unpublished and published, so every
  output that plays a NoaCG production (browser, OBS, CasparCG, vMix through the Bridge) shows them.
  An exported package keeps today's behaviour in SPX, CasparCG and OGraf: its host fills the fields and
  plays. No export target gains an inbox.
- **D4 Two providers, the ones already connected.** No new account, key, server or cost.

  | Service | Events | Extra cost |
  |---|---|---|
  | Twitch | subscription, resubscription, gift, raid (notice lines), and a cheer (a chat line with bits) | none; one more capability on the same anonymous connection |
  | YouTube | Super Chat, Super Sticker, new member, member milestone, membership gift | none; the same page of messages is read already |

  An event of an unknown kind is ignored. The exact names and fields are taken from the services'
  documentation and from recorded lines when AC-1 is built, never from memory.
- **D5 An event is a candidate with a kind.** `CandidateInput` and `AudienceSubmission`
  (`src/audience/audienceTypes.ts:76`) gain an optional `event`: `{ label, amount }`, short plain text.
  A candidate without it is a message, as now. A published production stores it in one additive,
  nullable column that the operator read and `audience_operator_add` carry (one migration, numbered when
  built). A page from before reads the event as a message with its author and text. `event` never
  reaches the join page. Many gifts, raids and memberships carry no words from the viewer, and every
  door refuses an empty body today. So `body` always holds text: the viewer's words, or a generated
  line ("Gifted 5 subscriptions") that never contains the person's name, so Anonymize still hides who it was.
  `event` also records which of the two it is, and preparing a cue writes the message field empty
  when the viewer wrote nothing.
- **D6 Events use the operator's door.** They go in through `addCandidates` with the service's own id, so
  an event read twice, or by two open pages, is one candidate. They do not use the viewer's door, whose
  three-in-thirty-seconds cap would refuse a generous viewer's gifts. A gift to many people is one
  event with a count, and the line per receiver that follows it is left out. Events skip the limit of ten
  in ten seconds that Twitch chat lines have (YouTube has none), because a busy chat would use it up in
  just the moments events arrive. They go through the queue that already batches and retries. A cheer is a chat line with the same
  id, so it enters once, as an event, unless it counted as a vote or answered the open question.
- **D7 An event fills four fields, found by title.** Beside the message's body and name:

  | Part | Titles |
  |---|---|
  | who | the message name titles, and `actor` |
  | what happened | `event label` |
  | how much | `amount / count`; `amount` or `count` only beside an `event label` |
  | message | the message body titles |

  A title of just `event` is not accepted: lower thirds use it for the name of the occasion
  (`src/templates/lowerThirds/lt72.ts`), which a gift must never replace. `actor` counts as a name for every message, which also repairs the sample-name fault above. A
  graphic is offered for an event when it has a message field, or a who field together with a what
  happened field. A part the event lacks is written empty, so no sample text airs. The avatar is
  emptied too: no picture is fetched from a service.

## Left out: a run of events after one Take

A burst could be prepared as neighbouring cues that follow one another through the timed endings cues have
(`CueAuto`, `src/model/shows.ts:206`). It is not in this plan, because timed endings do not fit
graphics that take themselves off. From the code, not tried in a running show:

- **Hold** stops the countdown, not the card. The card still leaves, and Resume takes the next one from an empty layer.
- **Out** between two cards does nothing, since the layer is already empty
  (`src/control/graphicVerbs.ts:1508`), and the next event airs anyway. Unpublished, All out is off too.
- **The time** a card needs is its entrance, its hold divided by its speed, and its exit. At the
  wizard's slower speed that is more than ten seconds, so a fixed length would cut cards off.
- **Two operator pages:** a page that has not yet read the new cues can win the change and end the run.
- **Writing the run** needs one save for all its cues; preparing writes one at a time today.

One Take per event works without any of this. If a user asks for runs, those five points are the work.

## Acceptance criteria

Each lands alone, in this order. Each is useful without the next one.

### AC-1: Events of a connected chat appear in Messages

With recorded Twitch and YouTube lines, each kind in D4 becomes one candidate with who, what happened, how
much and message, marked as an event with its source. A gift to twenty people is one candidate. The same
event read twice, or by two pages, is one candidate. An unknown kind and a malformed line add nothing. Chat
lines, chat votes and the YouTube quota estimate are unchanged. An event without the viewer's
words enters too, fifty events in ten seconds all enter, and a cheer enters once. Turning events off for a source keeps
its chat. An older page shows an event as a message; the join page never receives `event`.
Layer: Node tests of the two readers beside `scripts/chat-votes.test.mjs`; a migration test beside
`scripts/audience-operator-migration.test.mjs`; a step in the existing `e2e/production-audience.spec.ts` journey.

### AC-2: One press prepares an event on a notification

"Prepare cue" on an event writes one cue with the four fields of D7 on a built-in notification and on
imported artwork with those titles; no sample name, label, amount, message or picture is left in it, also when the viewer
wrote nothing. A lower third titled Event is not offered. The same press on
a pasted message fills the name on a notification. A vote board, a quiz board and a field bound to live data
are still refused. The cue is an ordinary one: it airs by Take, clears itself, and the ON AIR mark follows.
`noacg inspect` and the agent skill name the titles.
Layer: `scripts/message-staging.test.mjs` and `scripts/interaction-fit.test.mjs`; the same browser journey.

### AC-3: What must not change

No graphic's saved bytes, runtime table or export changes: `queueNotification()` still works as
`e2e/stream-notification.spec.ts` proves, and no entry is added to the runtime's reads. No event
airs unless an operator prepared it and pressed Take on it.
Layer: the existing specs, unedited, and a Node test that the event intake is handed no way to write a cue or
the command log.

## Phases and risk

| Phase | Criteria | Kind |
|---|---|---|
| 1 | AC-1, the readers, the column and the Messages row | Migration, so it gets the extra review; no effect on air |
| 2 | AC-2 and AC-3, the four fields | Ordinary; changes what a prepared message fills on a notification |

A show on air is not touched by any phase: open pages keep their code until they reload, and no graphic
changes. The main risks:

- **The services change their formats.** The readers ignore what they do not know, and the row's status
  says how many events were read.
- **Offensive names and messages.** They are audience text. They air only after an operator prepared them,
  and a prepared cue can be edited before Take.
- **Little use.** Most streamers have an alert tool in OBS already. What NoaCG adds is the show's own
  design and an operator's choice, which suits produced streams more than solo ones. See Q1.

## Open questions for the owner

1. **Build it, and when?** Recommended: approve the plan, but build it only once a user who
   streams with NoaCG asks for it. It opens no new use of the product by itself.
2. **One Take for each event?** Recommended: yes. Runs of events after one Take need changes to Hold,
   Out and the timed cues first (see "Left out").
3. **Follows and donations through other services?** Recommended: no. They need users' accounts and
   keys, and each service is a separate connection to keep working.
