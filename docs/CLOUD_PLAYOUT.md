# Cloud playout — the Browser Output workflow

The binding contract for **Productions**: one persistent browser-output URL a production client
(CasparCG HTML producer, OBS Browser Source, vMix Web Browser input, any Chromium) loads once,
plus the operator workflow that prepares and airs graphics through it. This doc governs
`src/output/`, the production surfaces in `src/components/home/`, the cue additions to
`src/model/shows.ts`, and migration `0029_cloud_playout.sql`.

Read `docs/CONTROL_LAYER.md` first — cloud playout is a THIN layer over the hosted-control
system (migration 0008), not a second control architecture. The command log, the RPC surface,
the staged-vs-take model, the recovery doctrine, and the receiver semantics are all inherited
unchanged.

An open output never reloads, so the RPCs, tables, topics and policies it and the operator pages
use are a public contract: the **live-path contract**, named in `supabase/AGENTS.md` ("Live-path
migrations wait for a quiet window"). A migration that changes it declares so in its header and
applies only when no production is live, or when a person names it.

## What was reused, and what is new

Reused verbatim (the audit that chose this is summarized in §9):

- **The durable command log** — `control_events` + `control_send`/`control_tail` (0008): the
  INSERT is the send, DB order is the truth, gap-fill + hole detection recover a reconnect.
- **The capability model** — an unguessable slug in the URL is the authorization; SECURITY
  DEFINER RPCs are the gate; owning/publishing needs sign-in (RLS), operating does not at the
  server function level. The one operator surface, the production page, needs sign-in.
- **Staged-vs-take** - nothing airs because it was typed; airing is an explicit Take. The
  production page keeps an edit as a draft on the page (the retired hosted page staged through
  `control_stage` and the shared `staged` buffer).
- **Recovery doctrine** — reset is two operations, recovery is both: the data half (update),
  then the visual half (snap — timers arm). The renderer rebuilds from its own last
  `control_report`.
- **Rendering** — `composeDocument(template, { liveControl: true })` in a
  `sandbox="allow-scripts"` iframe (the GraphicControlPage pattern), commands crossing as
  `previewProtocol` postMessages.
- **The record layer** — `Show` (sync kind `'show'`, packet conventions) grows cues
  additively; `ControlEntry` stays the per-graphic saved data row; the library resolvers
  (`resolveSavedGraphicDoc`, `templateForSavedGraphic`) stay the one lookup.

New:

- **`output.html`** — a 4th Vite MPA entry: the persistent transparent renderer page.
- **Cues on the Show record** — a first-class ordered cue list (§2).
- **Migration 0029** — `output_slug` + `output` payload on `control_shows`, two output RPCs,
  a `cue` status row in the send allowlist, owner pruning of old log rows.
- **The Productions UI** — the Home rail section + `#/production/<id>` page (§5).

## 1. The three activities, separated

1. **Create and edit graphics** — the editor, unchanged.
2. **Prepare a production** — the production page: pick graphics, write cues, publish.
3. **Operate the live production** — the operator surfaces driving the output URL.

A **production** is the user-facing name for the `Show` record (the UI word "Rundown" is
retired; the model file keeps its name — renaming `shows.ts` would churn sync kind `'show'`
for nothing). One production = one output URL + one cue rundown.

## 2. The data model

### Cues (local, additive on `Show`)

```ts
/** One prepared, orderable data row of the production — "what airs next", not a graphic. */
interface ShowCue {
  id: string;              // uuid — stable across edits and reorders
  sourceId: string;        // the pool entry (SavedGraphic.id) this cue drives
  label: string;           // "Anna Andersson — Presenter"
  values: Record<string, string>; // fieldId -> value, the cue's prepared data
  note?: string;           // operator note, shown in the rundown
}

interface Show {
  // ...existing fields unchanged...
  cues?: ShowCue[];        // ADDITIVE OPTIONAL — rundown order; absent = no cues authored
  outputSlug?: string;     // the published output URL's capability, like hostedSlug
}
```

- `Show.graphics` stays the graphic POOL: which templates the production can air, each once
  (the name-keyed add is unchanged — one renderer instance per pool graphic). **Cues are data
  rows over the pool**: many cues may reference the same pool graphic (`sourceId`), which is
  how "speaker lower third" airs Anna at cue 2 and Ben at cue 7 without a second copy of the
  template. This dissolves the same-graphic-twice problem without touching the name-keyed
  channel identity every receiver already ships with.
- Both fields are additive optional — no version bump, no migration, an older build reads and
  writes the record untouched (rule 6). `makeConflictCopy` strips `outputSlug` exactly as it
  strips `hostedSlug`: the published pages belong to the original record.
- Adding a graphic to a production turns each of its saved entries (`ControlEntry`) into a cue
  with the entry's name and values. A graphic with none gets one cue seeded from the template's
  field defaults, so the cue rundown is never empty-but-working. A cue OWNS its values: editing
  one never writes back to an entry (docs/SAVED_CONTENT_MODEL.md §4).

### The published payload (server, migration 0029)

`control_shows` grows two columns:

- **`output_slug text unique`** — a second, independent capability: holding it authorizes
  RENDERING the production, nothing else. It never appears in `control_show_by_slug`, so an
  operator holding the production's slug cannot derive it, and the output URL cannot operate the show beyond
  what rendering requires (`control_report`). **It does resolve the show's uuid**, because a
  renderer needs it to follow the log — so the id is an ADDRESS and never an authority, and
  anything keyed on it (a realtime topic, most of all) has to be able to refuse a writer on its
  own. It could not for one morning in September 2026, and migration 0056 is that repair;
  `e2e/configured/output-url-cannot-push.spec.ts` is what holds this paragraph to its word.
  Generated URL-safe
  (`translate(encode(gen_random_bytes(9),'base64'),'+/','-_')`) — the 0008 slug's raw base64
  survives only inside a query parameter; this one must also survive being hand-typed.
- **`output jsonb`** — the renderable payload, written at publish:

```jsonc
{
  "v": 1,
  "resolution": { "width": 1920, "height": 1080, "label": "…" }, // the production canvas
  "graphics": [{                                // one renderer instance per pool graphic
    "key": "Lower third",                       // = the 0008 graphic name key, unchanged
    "html": "…", "css": "…", "js": "…",
    "assets": [{ "path": "images/logo.png", "data": "data:…" }],
    "resolution": { "width": 1920, "height": 1080, "label": "…" }, "fps": 50
  }],
  "cues": [{ "id": "…", "graphic": "Lower third", "label": "Anna",
             "values": { "f0": "Anna Andersson" }, "note": "after the intro" }]
}
```

**Publishing pins a version.** The payload is a snapshot taken at publish; editing a graphic
in the library changes the output only on the next publish. This deliberately inverts the
live-resolution doctrine (`templateForSavedGraphic`) that the hosted PANEL spec keeps: an
operator page should always match the current design, but a renderer that has been on air for
three hours must never change under the operator's feet. The production page shows a "changes
not yet published" hint when the library template or cue list is newer than the last publish.

**The newest saved edit of each graphic is what a publish puts up**, whichever page presses it
(`docs/work-specs/publish-guard/spec.md`). A teammate's page builds a graphic from the copy the
production embeds, so Publish first copies every design this page's library holds a newer edit of
into that copy, and for a team production pulls the latest record and saves it before building.
The stamp (`ver.t`) names when each design was last edited; a publish that would put an older
design over a newer one stops on the page's failure line with nothing written, and the write lands
only on the stamp it read, so a publish landing in between is pulled in and published over once.

### Server changes (migration `0029_cloud_playout.sql`)

1. `control_shows.output_slug` + `control_shows.output` (above), plus
   `control_shows.output_seen_at timestamptz` — the renderer's heartbeat.
2. **`control_output_by_slug(p_output_slug)`** → `(id, title, output, live, last_event_id)`.
   SECURITY DEFINER, granted to anon — the renderer's one resolve call. Returns neither
   `panel`, `staged`, nor the control slug.
3. **`control_output_tail(p_output_slug, p_after)`** — `control_tail` addressed by the output
   capability (the renderer must not hold the control slug).
4. **`control_output_seen(p_output_slug)`** — stamps `output_seen_at`; the renderer calls it
   every 60 s. Operator surfaces read the staleness as the "renderer connected" indicator.
   **It is only shown once there IS an output to ask about** (owner walk, 2026-08-29): publishing
   mints the output slug whether or not anybody wants a browser output, so the slug cannot answer
   the question and a header reading "output not seen lately" beside a production with no browser
   source anywhere reads as a fault. The production page asks it when the operator has TAKEN the
   output URL (`Show.outputOpenedAt` - copied the link or downloaded the template file) or when a
   renderer has ever reported in, and says nothing about an output otherwise.
5. **`control_send` allowlist grows `'cue'`** — a STATUS row (`{t:'cue', cue: <id>}`) the
   control surfaces write on Take so every open page agrees on which cue is live. Receivers
   ignore unknown `t` by construction (verified against `receiverScript.ts` and
   `hostedReceiver.ts` — the row is backward-compatible with already-exported graphics).
   The row has always named its GRAPHIC (`control_events.graphic`), so the log was per-layer
   from the start; making a production multi-layer (0034) changed only the row snapshot below
   and the clients reading it, never the wire.
5b. **`control_send_many(p_slug, p_items)`** — a multi-part verb (Take is update → stop
   previous → play → cue) as ONE atomic, log-ordered insert: one RPC round-trip of on-air
   latency instead of four, and it cannot fail halfway. Validated per item, burst-checked
   once for the batch, capped at 8 items (a verb, not an ingest API).
   Since **migration 0056** it also BROADCASTS the same commands, in the same transaction, on
   the production's private topic `cmd-<show id>` — the FAST ROAD every following surface
   applies on arrival (median 97 ms against the durable row's 131 with a slow mode past 600).
   An item rides it when the caller marks it `"fast": true`; that mark is transport and is never
   inserted. RLS on `realtime.messages` lets anon READ that topic and gives no client an INSERT
   policy, so the only writer is this function and the only key to it is the CONTROL slug — which
   is what stops a holder of the read-only output URL pushing a command onto air
   (`e2e/configured/output-url-cannot-push.spec.ts`).
6. **Owner pruning** — a DELETE policy on `control_events` for the show's owner; the publish
   path deletes rows older than 7 days. Keeps the append-only log from growing without bound
   under a 24/7 output URL (the 0008 schema has no retention at all).
7. `control_show_by_slug` grows `output` in its return. It was added for the hosted control
   page's PREVIEW, and that page was retired 2026-11.

Entitlement: the whole surface rides **`control.hosted`** — publishing writes `control_shows`
(already gated by the 0022 restrictive policy), and every operator write already passes the
RPC-internal owner check. The output READ RPCs stay open like `control_show_by_slug`
(0022 doctrine: reads render and explain themselves; commands are what the gate refuses).
A separate `playout.*` key can split the two features later without schema changes.

## 3. The output renderer (`/output?production=<output_slug>`)

A 4th MPA entry (`output.html` → `src/output/`), following the `/admin` build shape (own
entry module, own CSS, no `styles.css`, no `trackPageVisit()`) with the OPPOSITE access
model (the `?chat=` capability pattern: the slug in the query IS the auth).

The page:

- **Stage** — a fixed-size stage at the production resolution, CSS-scaled to the viewport
  (predictable broadcast scaling: 1920×1080 design pixels regardless of window size),
  transparent background (`html, body, iframe { background: transparent }`,
  `<meta name="color-scheme" content="dark">` on BOTH the page and every srcdoc — the
  Chromium opaque-iframe rule).
- **One sandboxed iframe per pool graphic**, all built at load (preload). Each iframe is
  `composeDocument(reconstructedTemplate, { liveControl: true })` — templates start invisible
  by the SPX contract, so a stacked idle graphic shows nothing.
- **A frame is hidden, with its commands queued, until its document loads**, and **no font can
  hold that off for long.** A web font requested during the first layout holds back `load`, so a
  font host that never answers used to keep every graphic off air while the output counted each
  Take (PLAYOUT_ISOLATION_RESEARCH.md §5.2). A document that is parsed but not loaded
  `FRAME_HOLD_CAP_MS` (3 s) later reports the families it is waiting for, and the stage releases
  it onto its fallback faces; `&debug=1` prints that as the `fonts` line. A font that loads inside
  the cap is in place before the first Take, as before. One that arrives after a release swaps in
  on air, which is ordinary `font-display: swap` behaviour and can move text by the difference
  between the two faces' metrics.
- **Every graphic is a LAYER, and pool order is the stack** — index 0 furthest back, the last
  entry on top, carried through the published payload's `graphics` array to the stage, which
  states it as an explicit `z-index` rather than relying on append order. The production page
  authors it (§5) and a re-publish is what moves it, like every other pinned fact. Several
  layers are on air at once by design: a bug, a lower third and a ticker are three graphics,
  so taking a cue on one leaves the other two exactly as they were. That is why a cue's
  identity is its GRAPHIC — one cue per layer, never one cue per production.
- **Transport** — the `hostedReceiver` behavior implemented app-side over supabase-js:
  resolve via `control_output_by_slug`, seed `lastId` from the RECOVERY BASELINE (below),
  rebuild each graphic from `live[key]` (update, then snap), subscribe to `control_events` INSERTs filtered by
  show id, **re-tail on every `SUBSCRIBED`** (the reconnect gap the audit found in the hosted
  page; a rejoin waits a random 0-5 s so outputs dropped together do not read at once),
  **re-tail every `CONTROL_POLL_MS` whatever the socket is doing** (the floor below),
  dedupe by row id, tail-fill on holes, **apply a row that commits late below the cursor**
  (ids are taken at insert, so they commit out of order; the poll and a rejoin re-read the
  cursor as it stood 60 s earlier, `src/control/logFollow.ts`), route each command to its graphic's iframe as
  a `previewProtocol` message, report applied state back via `control_report` (debounced),
  heartbeat `control_output_seen` every 60 s.
- **The live path, seen** (`src/control/livePath.ts`, Phase 6 Step 1). Every renderer knows a
  per-tab instance id, its host engine in words ("CasparCG · Chromium 71", "OBS · Chromium 127"),
  its build and the live-path protocol version. Every command a page sends carries `snd`: the
  sender's instance, build, protocol and PRESS time, riding the log beside `oid` with no
  migration. The renderer counts per road (fast, log, tail), duplicates dropped, holes, refills
  and late commands (press to receive over 2 s; exact only when sender and output share a clock),
  and times press to receive to stage to first frame. All of it is on the `&debug=1` line, on
  `window.__noacgLive`, and in the renderer's Realtime PRESENCE entry on the private topic
  `live-<show id>` (migration 0068). Report-only: nothing acts on it yet.
  **Presence has a budget.** Supabase Realtime allows 5 Presence calls (track or untrack) per
  client per 30 s on every plan and closes a client that goes over ("Client presence rate limit
  exceeded"), and the project as a whole gets 50 Presence messages per second on Pro. The first
  build re-announced every 5 s and had its live channel closed 25 to 27 s after every join. Every
  Presence call a page makes now passes one gate per page (`src/control/presenceGate.ts`): at
  most one call per 10 s, coalesced to the latest state, so at most three in any 30 s, with room
  for a rejoin. The first announce on a quiet page is immediate; counters on the Presence entry can
  be up to 10 s behind, and the `&debug=1` line stays live.
- **READY, the renderer's own answer** (`src/control/readiness.ts`, Phase 6 Step 3,
  `docs/work-specs/playout-ready/spec.md`). Each graphic is checked once its document has loaded
  and the boot recovery has run: one off-air `warm` command (an `update` with the graphic's first
  cue values, only for a graphic no command or recovery has touched, so a graphic on air keeps
  its values), then every declared font face loaded, every image decoded, and the document's
  answer (`spx-preview-ready`): faces that fell back, broken images, and what threw. An error on
  the load-time channel before that answer makes the graphic "not prepared (script error)". The
  renderer puts `ready: {n, of, v, is}` (graphics prepared, of how many, the version stamp it
  booted with, what fails) and its `&name=` in its Presence entry, and says the same on the
  `&debug=1` line. The version stamp is `output.ver` (`src/control/payloadVersion.ts`), written by
  every publish: a digest per graphic and one over them all, and a number for the label.
- **Taking a newer version, one graphic at a time** (`src/output/prepare.ts`, `src/output/swap.ts`;
  docs/work-specs/per-graphic-replacement/spec.md). An open renderer keeps its graphics while a
  newer version is checked. The production page publishes with **Publish** (the first time) and
  **Publish changes** (after that); the Playout panel's **Check now** checks again without
  publishing, and CasparCG's **Load** stays separate. Cue-only versions adopt their new stamp
  without rebuilding byte-identical graphics. When the action asks (a `prep: {id, n, h}` in the
  production page's own Presence entry), the renderer re-reads the published payload and compares
  each graphic's digest with the frame it runs. A changed graphic is built in a hidden frame beside
  its running one, one at a time, and checked as a boot checks it. One off air here takes over as
  soon as its old frame stands still; one on air keeps its frame until its Out, All out or a
  Stop/Clear, or until a Take replaces it, which then airs the new body. Live content (Update,
  events, data) keeps reaching the frame on air meanwhile, and a frame that takes over is first
  given the values its graphic holds. A change that fails keeps the old frame ("Change failed:
  Glass Quiz"). New graphics join at once; removed ones leave once off air. Nothing reloads for a
  graphic change: the entry says which graphics wait (`chg.w`, "Waiting for clear: Scorebug"), and
  its version becomes the published one once every graphic holds it. Each output does this on its
  own, with no command of its own on the log. The page reloads, through the boot recovery above
  and once its own URL answers, only for another stage resolution or a new renderer build at its
  URL, and only when nothing is on air here, read again once the URL has answered, so a Take that
  lands during that check keeps the page up (`src/output/reload.ts`). Each answer names the
  request it answers, a request is accepted once (session storage keeps the ids across a reload),
  and preparation starts at most every 15 s. "On air" is what this renderer last applied to the
  graphic, else the log's own head summary on the numbered log.
- **The command path ping** (migration 0072, Phase 6 Step 3 landing c). `control_ping_seq` writes
  one row `{t: 'ping', id, at}` with an empty graphic under the next number, with the same locks
  and burst cap as a Take, so it takes a Take's road on both protocols (the per-row `log-`
  broadcast and the `seq-` frame). `at` is the server's clock at the commit. The renderer never
  hands it to the stage: it answers in its Presence entry with `ack: {id}` (`late: true` when its
  catch-up read brought the ping over 5 s after it was sent), and no time: its clock and
  the server's are not the same one. A renderer from this landing on always carries `ack` (empty until a ping arrives), so a
  page can tell one that cannot answer from one that did not. Older renderers and pages ignore the
  row: its type is unknown to them and its graphic names nothing they hold.
  Prepare for Live sends it with its request, under the same id, and the renderer starts that
  preparation from it (#5183): it reads the published stamp (`control_output_version`) and prepares
  what the server holds. It keeps "preparing", "ready" and the answer back until the preparation
  ends, for 2.5 s at most (`output/prepHold.ts`), so they are one Presence call: a page may make one
  per 10 s, and three in a row made every publish read "checking" for 11 to 29 s. A preparation that
  starts before the check of the same publish has come waits for it too, within the 2.5 s. What a command
  did is never held. A row only pages read (the page writes one with every publish) is said with the
  next call, or 2.5 s later. A ping found in the boot's history is not answered. An answer lost to a reload
  or to another page's ping is asked for once more, when every output has settled.
  The production page also sends one once its follow has first joined the numbered log and read the tail that join asks for (#1797,
  `control/sessionWire.ts`): a renderer that lost a `seq-` frame while the page loaded sees the
  ping's number with a gap in front of it, reads the tail and applies what it missed, rather than
  waiting for the next row or the 30 s poll. Its id starts `handover`, and a renderer does not
  answer it (`answersPing`), so it never replaces the answer a Prepare for Live press waits for.
  The page follows the same topic, so it confirms the ping: one whose row has not come back live
  within 3 s, or one refused for a moment, is sent again, twice at most. It covers a frame lost
  before the page's follow joins; a frame lost later still waits for the next row or the poll.
- **Nothing on air but graphics.** No UI, no connection text — a disconnected renderer keeps
  the last applied state and recovers silently. `&debug=1` overlays a status readout for
  setup and rehearsal; without it the page renders nothing but the stage.
- **The recovery baseline is per graphic, and it is what the renderer APPLIED** (migration
  0033). Every report writes `live[graphic].event` — the last log row that renderer had
  applied when it captured that truth. Boot rebuilds each graphic from its own report and
  then follows the log from the OLDEST of those baselines, dropping only rows a graphic's own
  snapshot already contains. The rule it replaces looked identical and was not: 0029 seeded
  the cursor with the log HEAD, so anything commanded between the last report and the boot
  counted as applied and was dropped. A running renderer reports within ~800 ms of any
  command, so the hole was invisible in rehearsal — but while the renderer is DOWN the hole is
  the whole outage, which is the exact case recovery exists for (kill the output page, take a
  cue, bring it back: the pre-kill picture returned and the cue never aired; found on prod
  2026-08-03 by §8's step 5). A snapshot with no baseline (pre-0033 row or renderer) is
  replayed rather than trusted — a needless re-animation is recoverable, a lost take is not.
  Catch-up is paged: the tail RPC answers 500 rows, so `followControlLog` keeps pulling while
  pages come back full instead of recovering only the first page of a long outage.
- **A production nobody has rendered starts at the log START, never at its head** (2026-08-25).
  0033 left one case behind: with NO baseline anywhere — no renderer, hosted or relay, has ever
  reported for this production — the boot fell back to the log head, and the head is a claim
  about the renderer ("everything up to here is already on air") made about a log nothing had
  ever followed. So a cue taken before the browser source finished booting was dropped for good:
  no snapshot to recover from, no row left to replay, a dark layer until an operator happened to
  send another command. Taking a cue and THEN pasting the output URL into OBS is the everyday
  shape of it; the boot itself is the same race in miniature, since the take only has to beat the
  resolve. It is what made `quiz-output` and `scorebug-output` flaky on CI on 2026-08-24 — both
  dark for their polls' full 30 s, both green on retry, never failing on a warm laptop.
  Replaying that log is the FIRST airing rather than a re-airing, and it settles off air like
  every other catch-up. The whole rule lives in `control/outputRecovery.ts`, pure and outside the
  boot closure for the reason the match clock's does — this page runs only against a live
  backend, so a decision left inside it can be verified by no offline spec.
  `e2e/productions.spec.ts` drives the rule; `e2e/configured/output-cold-boot.spec.ts` walks it
  end to end on the real wire (take first, open the renderer second).
- **The RELAY receiver shares that rule, with one stated divergence** (2026-08-25). The block
  appended to an exported graphic (`control/hostedReceiver.ts`) follows the same log for one
  graphic and had the same bug on the plane published packages run on: seeded from
  `last_event_id`, a graphic loaded after the cue was taken dropped that cue for good. It now
  calls `receiverFollowFrom` — `control/outputRecovery.ts`, beside the renderer's rule, emitted
  into the block as ES5 because that plane can import nothing, and the two forms are asserted
  equal by `e2e/hosted-control.spec.ts` rather than trusted. The boot also READS the log itself
  now, before the socket, instead of relying on `ws.onopen` to do it.
  **Where it differs, and why:** a report with no `event` baseline is trusted here (start at the
  head) where the renderer would replay from the log start. `control_report` (migration 0008)
  has no `p_event` parameter, so a report written on this plane can never carry a baseline —
  the renderer's pre-0033 edge case is this plane's every report — and a graphic is its own
  stage, with no `setVisible(false)` to settle a replay behind, so replaying a 7-day log would
  play the outage's history out on screen. **So the outage window a report cannot date is still
  lost on the relay plane**, and closing it is two changes together: `p_event` on
  `control_report`, plus a catch-up pass that hides the graphic. Walked on the real wire by
  `e2e/configured/relay-cold-boot.spec.ts`, which proxies the block's own RPCs to the stack.
- **THERE IS A FLOOR UNDER REALTIME: every follower re-reads the log every 30 s**
  (`CONTROL_POLL_MS`, 2026-08-25). Every recovery above is triggered by something the SOCKET
  does — a row arriving with a hole in front of it, or a `SUBSCRIBED` after a reconnect. A
  channel that opens and is never joined does neither: it never closes, so nothing reconnects,
  and it never delivers, so no row can expose a gap. The renderer held whatever its boot
  catch-up had fetched and aired nothing else for the rest of the show. It is not exotic — a
  venue proxy that passes the WebSocket upgrade and eats the frames, a Realtime incident, a
  phone suspended past its rejoin, an old CEF.
  **Why 30 s specifically.** It is a floor, not a transport: when Realtime works it delivers in
  well under a second and every poll returns nothing, so the only thing it buys on a healthy
  production is load. Against the concurrency budget below, one `control_tail` per follower per
  30 s is 0.03 req/s each — 100 productions with a renderer and two operator pages apiece cost
  ~10 req/s on PostgREST, under 2% of the ~600 req/s the audience plane already spends at that
  scale and which is what actually breaks first. At 5 s it would be ~60 req/s, a tenth of that
  ceiling, spent almost entirely on empty answers. Longer is worse than useless: a take that
  airs a minute after the press is indistinguishable from one that never aired.
  **And a channel that never joins is DIAGNOSABLE, not silently retried.** `subscribeControlEvents`
  used to swallow every status but `SUBSCRIBED`; it now reports all of them, `followControlLog`
  tracks whether the channel has ever joined, and `/output` says `NOT JOINED … polling every
  30 s` on the `&debug=1` overlay plus once on the console — which is what reaches a CasparCG or
  OBS log when nobody thought to add `&debug=1` first. The receiver block warns the same way.
  A renderer running on the floor instead of the stream is a production on a 30 s delay, and it
  looks identical to a quiet show from every seat unless it says so.
  `e2e/configured/output-realtime-floor.spec.ts` intercepts the socket and takes a cue through
  it; `e2e/hosted-control.spec.ts` does the same offline for the relay block.
- **Recovery is never watchable.** The doctrine is data, then SNAP — instant, timers arm — and
  catch-up rows break it by their nature: they are ordinary commands, so replaying them animates.
  A reopened output would air the outage's history (a graphic entering, a cue leaving, another
  entering) before settling. So the whole boot pass — the rebuild AND the replay — runs off air
  (`setVisible`, the renderer's own surface, never the graphics' state), and comes back when the
  replay has stood still. Nothing to replay hides nothing, so an ordinary reopen still paints at
  once.
- **Off air means TRANSPARENT FROM THE INSIDE, because a hidden frame stops running.** This used
  to be an `opacity: 0` on the stage, on the reasoning that the documents would keep compositing
  behind it. They do not. Chromium throttles the rendering of an iframe its embedder has made
  invisible, and every graphic is a sandboxed cross-origin frame: measured on a real CasparCG
  2.5.0 on 2026-09-22, a replayed entrance advanced about 0.03 s per second behind a hidden
  stage, and the rest of it — and the exit queued behind it — then played ON AIR the moment the
  stage came back. That is the whole-output flash an operator sees a second after loading the
  URL. `setVisible` now sends each DOCUMENT the `offair` command (previewProtocol.ts): its root
  paints transparent while the frame stays visible to the compositor, so the replay runs at full
  frame rate and is over before air returns.
- **When to come back is asked, not guessed.** Each document answers `motion` on its ordinary
  state reply — the summed playhead of its animations that have an end (endless motion, such as
  a drifting background, is how a graphic looks at rest) — and the renderer waits for two asks in a
  row that come back ANSWERED with the same number (a document mid-replay answers nothing at
  all, and silence is not stillness). A floor of 1.2 s covers the fonts wait every entrance goes
  through, and a 6 s ceiling covers a very long move with an end (a credits roll), which
  is the one case where a replay can still be seen finishing. `e2e/output-first-paint.spec.ts`
  pins all of it against the real shell.
- **A MATCH CLOCK is the one value a snapshot cannot rebuild, so it carries its own origin.**
  Everything else on the wire is a value somebody sent; a clock keeps moving with nobody
  commanding it, and until 2026-08-19 the only copy of "67 minutes" was in the renderer's own
  memory — so a browser source reloaded at 67 minutes came back at 0:00, on air, with nothing on
  the operator's screen saying so. The clock's field value now carries the instant it was true
  (`"45:00@1755600000000"`) and every renderer paints `value ± elapsed`, which also ends the
  two-renderer drift and the background-tab throttle. The stamp is DERIVED, not invented: it is
  the `clockStart` row's own `created_at`, so every renderer computes the same one and a
  boot-time replay of the log reconstructs it exactly. `control/matchClockWire.ts` reads the
  clock out of the published markup (no design declares anything) and decides what each row does
  to it (`clockRowEffect`); `output/main.ts` writes that into `mergedData` — which is what the
  report persists and what boot recovery replays, so the recovery is the ordinary one. Runtime
  half: `templates/shared/matchClock.ts`.
  **The decision is PURE and lives outside the renderer on purpose.** This page only ever runs
  against a live backend, so anything decided inside its boot closure can be verified by no
  offline spec — and "which event stamps what, in which order, against which held value" is
  exactly where a bug here would hide, on air. `e2e/productions.spec.ts` walks a whole match
  through it (kick-off, a goal re-sending the value set, half time, the second half resuming
  from 45:00, a reset) and is mutation-tested against the ordering and both banked values.
  **THIS PAGE IS THE ONLY PLANE THAT DERIVES THE ORIGIN FROM THE ROW**, which is the one way
  several renderers agree EXACTLY rather than within delivery skew. Since 2026-08-20 the
  exported operator pages stamp one too (`control/matchClockPageJs.ts`, the dependency-free
  copy of this module's arithmetic), so a reload is recovered off the hosted plane as well.
  `docs/SPORTS_PACK.md` carries the per-plane table. A relay-driven browser source recovers a
  reload as well, by the bounded off-air replay in `control/localReceiver.ts`.
  A value its template throws on costs only itself there: the page comes back with the newest
  values the template can take, and is always shown again.
- **A DEBATE BOARD'S TWO SPEAKING CLOCKS carry the same origin, and the STAMP says which one is
  running.** Everything above applies twice on the speaking-timer type (dc01), where two clocks
  alternate — and the hard part is not the arithmetic but "who has the floor", which is the
  machine's floor-group pointer. The wire does not learn to read machine graphs to find it. The
  invariant is a property of the wire's own values: **at most one of the two clock fields carries
  an origin stamp, and that one is running.** `switch` banks the stamped clock held and stamps
  the other (neither stamped → the first, because somebody has to open); `penalty` docks whichever
  is stamped; `reset` returns both to the allowance on screen; going off air banks the stamped
  one. No edge is read, no state id is named but where a snap names one, and it agrees with the machine because the
  design's own engine already alternates the same way (`scoreboards/debateFloor.ts`
  `debateStart`). The design DECLARES its clocks with one attribute vocabulary —
  `data-speaking="a" | "b" | "allowance" | "penalty"` — because unlike the match clock there is
  no pre-existing class contract to read. Wire half: `speakingClocksFromHtml` /
  `speakingClockRowEffect` in `control/matchClockWire.ts`; runtime half: `speakingClockUpdate` in
  `templates/scoreboards/debateFloor.ts`. `e2e/productions.spec.ts` walks a whole debate through
  the log and then reads the snapshot mid-speech, and boots the real board against a stamped
  value; both are mutation-tested. The walk folds as `output/main.ts` does, so it expects the slotted
  values, and it checks a report from before #2161, which holds plain values: a Switch still passes
  the floor, an Out banks the running side plain, and an Update's time is taken over a plain value,
  which cannot tell a resend from a correction. From the first update each clock's value now also carries what the cue last sent
  (`speakingClockAfterUpdate`), so an Update that resends the cue's allowance moves neither clock,
  and a time retyped to anything else still applies. A Take on air is a resend too, and the board
  keeps the floor with the running speaker through its entrance, so machine, wire and screen name
  the same one (a board saved before this keeps its own engine, #2182); a snap that names the floor
  moves the stamp with it, and one to armed holds both clocks; after an Out both clocks are marked
  off air and come back up on what the cue sends.
  `e2e/output-debate-clock.spec.ts` walks that on a real `/output`.
- **EVERY OTHER CLOCK OF A GRAPHIC DECLARES ITS EVENTS (#769).** The match clock is found by its class
  and answers to fixed names, so a graphic has one. A further clock (a shot clock, a penalty) names the
  events that move it on its element: `data-start-on`, `data-stop-on` and `data-reset-on`, each a list,
  beside its field id, `data-count` and `data-start`. The wire then treats it as a native clock with
  those verbs (`declaredClocksFromHtml`, `declaredClocksEffect`), on the output, both PROGRAM monitors
  and the exported pages. One event may move several clocks; one in both the start and the reset list
  starts the clock over. A Stop or Start the match clock has sent along with a row moves the declared
  clocks that name it, as the graphic hears it too. A match clock that ends by itself, a countdown at
  0:00 or one that counts up at its `data-stop-at` (#4737; "zero" here is either),
  writes no row, so the clocks that name `clockStop` are held where they stood at that instant by the
  first event or Update after it (`stoppedAtZero`, #4535; an Update whose row has no time waits until
  10 seconds past the zero), and Start pressed there starts none of
  them. A typed time that ends the match clock, 0:00 in a countdown (#4743) or one at or past the stop,
  is a Stop at that Update's instant: the graphic gets `clockStop`, and so does every clock that names it.
  A clock whose only start event is `clockStart`, with `clockStop` among its stops and no `data-new-run`, FOLLOWS the match clock (`followsMatch`, #5375): a time
  given to it, by a press's payload or typed, runs from that row's instant while the match clock runs and is
  held while it stands (`givenValue`). Its typed time therefore always waits for the server's instant. The
  update that carries the value says `settle: true`, and the page then runs the press's own calls first
  (`src/assets/settlePress.ts`), so a graphic whose function puts its clock back cannot undo it. No catalog design declares one; Home Ice's penalties do (`packs/home-ice`).
- **A CLOCK FOR ONE COMPETITOR AFTER ANOTHER STARTS OVER WITH ANOTHER CUE (#4861).** Two cues of one
  score bug and two competitors on one run clock are the same rows, so the graphic says which it is:
  `data-new-run` on the clock's element (match clock or declared, never imported). A Take of such a graphic names its cue
  (`run`) on its update, always, so the page remembers nothing, and the clock's value keeps the cue
  beside what it was last sent, `0:11@/0:00/0:00~<cue>`, through a reload, a report and a replay. For another cue
  a held clock takes the time as typed (`clockValueAfterUpdate`). A running clock runs on. One that
  ended by itself has stopped (#4872): from its end on, the Take is a time typed after the end, so the
  graphic gets `clockStop` with it (left out, as for a typed time, where a declared clock listens to it), and within 10 seconds of that end it takes the slow road
  (`clockValueAfterRow`, `needsServerInstant`). The clocks that stop with the match clock are held at its
  end first. A Take just before the end runs out under the next cue. A run stopped before its own cue is
  taken is lost, and so is a stopped time from before the attribute was published. Only the cue taken last is remembered:
  going back to an earlier one starts that one over too. The page reads the attribute from the library copy, so a
  change of it needs publishing again. A Take that never lands leaves this page's monitor on the next cue's time
  until a Reset, a Take of another cue that lands, or a reload; air is right. The exported
  production controller keeps the cue in the value the same way and starts the clock over by the same rule, from
  its own press's instant (#5123, `clockTakenBy`, `clockOwnTime`): its rows carry no `run`, a value that names no cue moves as it did
  until the next Take, and while it still reads the log a Take goes as an Update does. A stopped clock there takes any
  cue's own time as typed (#4406). "Own time" is what the cue's box shows: a clock
  stopped at 0:18 and started again comes back at 0:18. The single-graphic panel does not follow these clocks: a press
  there sends a value with no cue, so the controller's next Take moves as before, and Reset puts it right. PREVIEW stops the graphic's
  match clock before it shows another cue's own time: a declared clock that listens to that Stop can stand still
  there while it runs on air, and one that carries the attribute beside a match clock without it can count on there.
- **THE STAGE IS SENT WHAT THE RENDERER HOLDS FOR A CLOCK FIELD, not what the row carried.** A cue
  stores a plain time forever, so every Take and ✎ Update re-sends it. The template's own resend
  guard can only compare against the value it last RECEIVED, so once a clock has moved away from
  what the cue stores — a debate's second speech, a match clock restarted after the interval —
  the resend is no longer recognisable as one and pulls a running clock back. `output/main.ts`
  forwards the merged value instead: a stamped value is time-relative, so re-sending it is always
  safe, and a genuine correction has already replaced it in `mergedData` by then. Both PROGRAM
  monitors fold every command through `programItems` in `control/airState.ts`, and a stage rebuilt
  after boot takes the clocks the monitor held: the production page's.
- **Snap resets the graphic first, and the reset is blunt** (`clearProps: 'all'` over the root's
  subtree). It clears inline styles the DATA layer owns, not just the motion's: an image field
  with no picture hides itself inline, so recovery used to put a broken-image box on air beside
  the caption (seen in CasparCG, 2026-08-03; every design with a `filelist` field was exposed).
  Two guards now, because the runtime lives in two places: the emitted interpreter re-hides every
  srcless field image after its reset, and the renderer restates the data AFTER the snap — which
  is what repairs graphics whose code was published before the interpreter learned the rule.
  `e2e/snap-recovery.spec.ts` is the gate: it drives every image-bearing design through recovery
  and fails if a snap changes what the fields decided to show. The reset keeps what the design
  placed inline before its first cue, a `style="left:..."` in its markup included
  (`noacgPutInlineBack`, #4457); a style written later is still cleared. It also keeps the
  `transform` attribute an SVG element is drawn with: GSAP moves such an element through that
  attribute and clearing it takes the attribute too, so the reset notes it while GSAP is not
  holding it and puts it back (`noacgClear`; `scripts/double-stop.test.mjs` is the gate).
- **It must parse on an OLD CEF.** CasparCG 2.3.x LTS — the ordinary school/student install
  — embeds a Chromium 71 browser. A real 2.3.2 server rejected the first build outright
  (`Uncaught SyntaxError: Unexpected token ?`: `?.`/`??` need Chromium 80), showing a dead
  layer with nothing on air and no clue why. Two rules follow, and neither is optional
  while 2.3.x is a supported target: **the Vite build target stays at `es2017`** (it covers
  every bundle, including the dynamically imported supabase client), and **`output.html`
  carries the runtime shims** for the APIs that engine lacks (`globalThis`,
  `Object.fromEntries`, `AbortController`, `queueMicrotask`). The template code inside the
  iframes is emitted text that Vite never transpiles, so the same bar applies to
  `ANIM_INTERPRETER_JS` and every design-owned runtime: no `?.`, no `??`. None of this is
  caught by `npm run build` or the e2e suite — only a real old-CEF server shows it, which
  is why it is written here.
- Offline build, bad slug or unpublished production: the page stays transparent. A layer or
  source that reloads onto an unpublished production is on air, so the "Output not available"
  words show only with `&debug=1`; without it the reason is on `body[data-unavailable]` and in
  the console.
- A boot that cannot load the supabase-js chunk retries it like any unanswered resolve. Chromium
  keeps a failed module fetch for the life of the document and an old deployment's chunk is gone
  for good after a deploy, so after three failures in a row the page reloads itself, but only
  when its own URL answers: a reload during an outage would put the browser's error page on air
  (`e2e/output-boot-resilience.spec.ts`).
- A page opened while one of its own scripts is refused or lost runs none of its code, so nothing
  above can help it. A small script in `output.html` notices that `main.ts` never started: 3 s after
  loading ends, then at growing intervals up to 30 s, it asks for the page and for the scripts the
  page names now, and reloads once every one of them answers and the page is ours, not a sign-in
  page that answers 200 (#4503). A page that is itself refused
  or unreachable when it is opened runs nothing of ours: only the playout program can load it again.
- A studio page (`/app`) left open across a deploy asks for the old deploy's code
  files when it opens something new, and they answer 404. It reloads itself
  (`src/app/deploySkew.ts`, issue #758), but only with nothing on air or on its way from that page
  and no unfinished wizard draft or brand edit, once its own URL answers and saved work is on disk (a failed save
  refuses it), and at most once in two minutes from the same build, so a
  network that blocks the files leaves the page's own error rather than a reload loop. A
  production with a graphic up waits for air to clear; until then the feature that needed the
  file says it did not load. The output page has no such files beyond supabase-js (above).
- On Vercel, with Skew Protection on for the project, every built file reference carries
  `?dpl=<deployment id>` (`scripts/skewProtectionPlugin.mjs`), so an open page keeps loading its own
  deploy and the reload above is the fallback for a deploy older than Skew Protection's maximum
  age (one day by default).

The URL is persistent by construction, and that now includes unpublishing. IDENTITY (which URLs
address a production) and PUBLICATION (whether they resolve) are separate: publication is the
`control_shows` row, which unpublish still DELETES, so every capability 404s honestly the moment a
production is taken down; identity is a `control_show_identity` row that the delete does not touch
(migration 0040), and two triggers on `control_shows` remember every slug on the way out and hand
the same four back on the way in - control, output, join and presenter alike.

So a production's output URL, once pasted into CasparCG or an OBS browser source, is good for the
life of that production. It was NOT before 0040: unpublishing dropped the row and re-publishing
re-minted every slug from its column default, which contradicted what this section and the app's
own publish confirmation both promised. The fix is in the database rather than in the publish path
on purpose: restoring identity is an invariant of the table, not a step a writer can forget, and it
changes no function, policy or authorization path, so it cannot leave a door open behind an
unpublished production.

0040 was written partly as the one mechanism that would have explained acceptance round 2's
unexplained "the CasparCG URL stopped working" report. **Do not read it as that report's diagnosis.**
The symptom as the owner describes it is that a production page's GRAPHIC stopped working, which
need not involve the URL at all; it happened once, it has not been reproduced, and the address half
is now closed and verified regardless. The owner parked the case on 2026-08-20 rather than keep an
un-reproducible item open - so it is not on anyone's list, and it gets reopened by a second
occurrence, not by another round of speculation about the first.

One consequence worth knowing: a readable join name stays reserved by the production that held it
even while that production is unpublished, so claiming it from another production is refused as
taken. That is the same promise seen from the other side. The refusal reaches the operator as the
ordinary "already taken" message and not as a raw database error: the unique index that stops it
is the one on `control_show_identity`, it is violated inside the AFTER trigger, and a unique
violation raised in a trigger still propagates as SQLSTATE 23505 - which is the code
`claimJoinName` (`control/hostedControl.ts`) already translates.

**Applied on production 2026-08-12, and confirmed by CALLING it on 2026-08-20.** Worth writing down
because the obvious check is the one that cannot answer the question: `supabase migration list
--linked` reports a version number, so a `0040` in the remote ledger says only that *something*
numbered 0040 ran - the duplicate-number trap, where two branches mint the same number and `db push`
silently skips the loser while still reporting success. Reading the catalog is no better: finding
the table, the two triggers and the RLS state proves shape, not behaviour. What was actually
measured, as `authenticated`, inside a transaction deliberately aborted so production kept nothing:
publish a throwaway production, unpublish it the way the app does, publish it again, and compare all
four addresses - control, output, join and presenter all came back identical, and the identity row
survived the delete. A second walk claimed a readable name on a production, unpublished it, and had
another production try to take the name: refused, 23505, as the paragraph above promises. The
back-fill ran over the 29 productions published at the time and no published production is missing
its identity row today. Re-run either walk the same way if the question ever comes up again; the
follow-up that closed the two functions' EXECUTE grants is migration 0042.

## 4. The operator surfaces

One operator surface: **the production page** (`#/production/<id>`, in-app, the owner's
cockpit, §5). Several signed-in operators can open the same production, and each page is a
client of the same log: the four-renderers doctrine of `docs/CONTROL_LAYER.md` extended by a cue
vocabulary. Preview is LOCAL; program is only ever changed by an explicit send. An old
`?control=<slug>` link (the hosted control page, retired 2026-11) only resolves its slug and
opens `#/production/<id>` (`components/OldControlLink.tsx`).

The production page presents:

- **The cue rundown** — ordered cues with label, graphic, note; every LIVE cue marked (from the
  `cue` status rows + `live` reports). Selecting a cue stages nothing by itself. There is no
  single live cue: one per layer that is up, so several rows carry the mark at once.
- **Preview** — a local sandboxed iframe settled with the selected cue's values. Pure local
  render; the wire is never touched, so editing or previewing can never modify program. The
  PRODUCTION page deliberately previews the LOCAL (to-be-published) template — it is the
  authoring cockpit, and the "changes not yet published" hint names any divergence from what
  the renderer runs.
- **Field editing** — the selected cue's values through the shared `FieldDescriptor`
  controls. An edit changes that cue only and never airs by itself: Take and Update send it. A
  figure that has to follow every cue of a graphic (a running score) is a bound field. The
  hosted control page (retired 2026-11) staged its edits through `control_stage`, scoped per cue
  (`control/cueStaging.ts`, #1036); the function stays on the server.
- **The verbs, and the layer each one addresses.** Every verb below Take acts on ONE LAYER —
  the layer of the SELECTED cue. There is no longer a "the live graphic" for a header button to mean, so
  the surface has to name which layer it is about, and the operator's own selection is the
  least ambiguous answer.
  - **Take** — air the selected cue AS PREPARED: `update` (the cue's values, including its
    unsaved draft edits) + `play` + the `cue` status row to its
    OWN graphic — one atomic batch (`control_send_many`). It stops nothing. Taking a second
    cue on the SAME graphic re-airs that one instance, which is what makes two cues over one
    lower third replace each other rather than stack; taking a cue on ANOTHER graphic leaves
    the first up, because that is another layer. The send RPCs mirror
    each cue marker onto `control_shows.live_cue` (0031, per-layer since 0034), so a reloading
    surface recovers what is on air from the row rather than scanning a log window that global
    event ids can defeat.
    A graphic can also leave on its OWN: a match event card, an event notification, a chat
    highlight or a transition ends by its timer, or by a Continue that ends it, and no row says
    so. Each page then clears its marker from the outputs' reports, only once an output that has
    run the newest Take says off and none says on, and sends nothing. The rules, and where the
    PROGRAM monitor stands in for the outputs, are at the top of `control/selfClear.ts` (#4163).
    A hand-written graphic with no state machine that leaves by itself says so with its own
    `noacgMachineState()`, answering `{ shown: true | false }` (#4860), for a graphic with one step; one that says nothing is moved
    by Takes and Outs alone.
    An output on the older row-id road says nothing of what it has run, so there the marker stays.
    With several screens (or a timed cue) on one graphic, the last cue row in the log is what each
    page marks, its own rows included: an answer that comes later never marks over it. The rules
    are at the top of `control/markerSender.ts` (#4565).
  - **Update** — send the selected cue's edited values to its layer without replaying it
    (`update`). Legal only while that cue is the one on air on its layer: pushing another
    cue's data onto a live layer would be a take nobody asked for.
  - **Next** — advance that layer's state machine (`next`).
  - **Out** — animate that layer off (`stop` — the SPX contract's out IS stop) + a `cue: null`
    status row. The other layers stay up.
  - **All out** — every live layer off, in batches of four layers (`control_send_many` takes
    eight items and Out costs two). With per-layer Out no single verb clears the frame any
    more, and "get everything off" is the one an operator reaches for under pressure. Published,
    it clears what the server's heads say is on as well as what this page has up
    (`control/allOut.ts`; playout-workflow-simplification D11), every graphic a Take of this page may
    have put on air without an answer, on its way or owed (#5089), and every graphic of the
    production when neither the page nor the heads know of any. It reads Clearing… until the heads say each is off,
    and names one that is not. Sent late, more than 4 s after the press because no answer came, it
    first reads the log from the press on, for at most 1.5 s: what another page put on air since
    stays up and is named (`control/lateAllOut.ts`, #5092).
  - **A folder that still has members to send** (All together, with delays) is ended on every page by
    its Out and by All out (#4862). Their rows carry `ends`, which a page still holding members stops
    on, and the graphics still to come get the same `stop`, so a page that did not hear it is refused.
    Each Take's `cue` row names the ending presses its page knew of (`seen`). Renderers read neither
    (`control/folderEnds.ts`, `control/folderPlayout.ts`).
  - **Preview** — no verb on the wire; the local iframe above.
- **Status** — the playout status (§4a), whose panel lists the outputs
  (`components/control/OutputHealth.tsx`, words from `control/readiness.ts`, read through
  `useReadinessView`), on a phone too: each output's
  own READY answer in the plan's words ("Preparing 18 of 24", "Ready for
  playout", "Not ready: Glass Quiz (script error)", "Waiting for clear: Scorebug", "Change failed:
  Glass Quiz", "Commands may arrive up to 30 s late"), and an output that was connected and is gone as "CasparCG 1-20 not answering
  (40 s)", red after 15 s. It is a button; its panel lists every output and what to do. The
  production page remembers the outputs it has seen per production in the browser and announces
  them, its published version and its stamp in its own Presence entry. READY is a status, never permission: no verb waits for it. With no output
  reporting READY (a server without the live topic, or outputs loaded before it) the line is the
  health line underneath: the outputs' Presence entries, or `output_seen_at` (the production page
  polls it every 30 s).
  Every live layer with its cue + machine state + applied values (from `live` reports), publish
  freshness.
- **Prepare for Live** — production page only, in the Playout panel
  (`components/control/PrepareForLive.tsx`, decisions in `control/prepareLive.ts`). Optional and
  never a gate. Before the press it says whether unpublished changes will be included; pressed, it
  publishes them (or says "Nothing changed since v12"), asks every output to prepare that version,
  checks NoaCG Bridge and CasparCG when they are configured (`control/prepareBridge.ts`: a VERSION
  round trip, whether the output layer holds this production's output URL, and whether every
  server clip and template the rundown cues is on the server - read-only), sends one ping
  through the command path with that request, waits up to 60 s for every output to settle and from
  then up to 15 s for each output present to answer the ping (said on its line: "Desk A: Ready for playout · commands reach it",
  amber "· commands did not reach it in 15 s"; a server without migration 0072 gets one note
  instead), and ends in a checklist and a stamp: "Ready for Live, checked 14:02
  (v12)", or the warnings and problems counted. The stamp is kept per production in the browser,
  announced in the page's Presence entry, and after a later change reads "Checked 14:02 on
  v12, 1 change since". Editing goes on during and after it.
- **Every publish also prepares** (owner, 2026-10-01; docs/work-specs/studio-day-playout AC-10).
  ⟳ Publish changes on a started production sets the same prepare request Prepare for Live sets,
  without its checklist, so every output loads the new version before the next take rather than
  at it. The request is cleared after the same 60 s, and the status reads "Preparing N of M" in
  amber until the outputs report the new version, then green.

Mobile: a phone opens the same production page, in its phone layout (`docs/PLAYOUT_DASHBOARD.md`).

## 4a. Two states, and no Rehearse mode

**A production is either published or it is not, and the header's playout status says which**
(`PlayoutStatusControl.tsx`, `data-testid="production-status"`, `data-started`;
`docs/work-specs/playout-workflow-simplification`). Before the first publish it is grey and
reads "Not published" (or "CasparCG ready" when the CasparCG switch is on and the Bridge
answers), with **Publish** beside it. The record's own slugs say so, and they reach the account's
other devices with the save after the publish; a page that opens a record without them asks the
server once and takes up the publication it finds (`home/useHeldPublication.ts`). A publication is not taken down from the page: its links
stay valid, and there is no Go offline. Once published, the colour and short text come from
`describePlayoutStatus` (`src/control/playoutStatus.ts`), always with words: grey "Not connected"
while no renderer reports (never an alarm before one has), green "Connected" once a graphics
renderer reports ready, amber for something to attend to (waiting for clear, commands slow),
red for a renderer seen this session and lost, a Take with no usable output, or a real fault
(the Bridge or CasparCG not answering, the slot holding another production or unreadable, a
graphic that cannot play). CasparCG counts only while the production's CasparCG switch is on.
One action slot beside it holds at most one button: Publish, Load on the CasparCG slot, or
Publish changes when a change the outputs draw is waiting. A press on the status opens the
Playout panel: problems, then outputs with their command path, the browser source, CasparCG.
The links live in Setup › Links…. The monitor says the
same thing in its heading: "PROGRAM · ON AIR" when started, "PROGRAM · NOT PUBLISHED" when not, except
while server media this page took is playing: NoaCG Bridge airs that either way, so the monitor is
on air then too. There
is no third state and no mode to choose.

A REHEARSE mode was built and then removed (`docs/PLAYOUT_DASHBOARD.md` §6). It was a second way
to do what the surface already does: **preview is local and always available, published or not.**
Choosing a cue shows it, the transport verbs drive it, and none of that reaches air. The mistake
rehearsal could produce - believing you were rehearsing while you were live - went with it, and
`ProgramStage.tsx` records the removal where the stage it used to build is now the PROGRAM
monitor.

- **Unpublished, the verbs still work and stay on the machine.** `runVerb` applies the batch to
  the local PROGRAM monitor, appends the same rows to the activity log, and sends nothing
  (`ProductionPage.tsx`). So the whole rundown is drivable and provable offline, which is what
  `e2e/productions.spec.ts` exercises: it takes two cues, asserts both layers are up and that the
  values reached the rendered documents, then Outs one layer and All-outs the rest.
- **Published, the page is not the authority on what aired.** Verbs go on the wire and come back
  through the log follower; nothing is applied locally, or every command this page sends would be
  applied twice.
- **The monitor renders the LOCAL show, not what was published**, because the authoring cockpit's
  job is to show what it is about to publish. Checking a change before publishing it is therefore
  the ordinary case rather than a mode.

### PROGRAM drawn again shows the graphics at rest

The page builds PROGRAM anew when it loads and when a graphic joins or leaves the production, from the
reports and what it aired (`control/airState.ts` `restoreItems`). A graphic with a state machine is set to
its position. One without is played in, and that Take and the steps after it are drawn settled, as a scene
link's Take is: no press was made, and a second "GOAL!" reads as a new goal (#5019). An imported OGraf
package is asked to skip its animation. A press plays as always.

- An event or a step newer than the report runs in sight. Settling it would set the graphic to its state
  again, and a countdown would start from its full length.
- A card whose whole life is one move, such as a celebration of two seconds or a fade that waits and
  runs back by itself, is gone after a rebuild.

### A dropped press leaves PROGRAM

A published press moves this page's PROGRAM at once, before the server answers. When a late press is
dropped (fix-4830) and no copy of it can have reached the server, PROGRAM goes back to what it showed
before the press, together with the ON AIR mark and the page's record of what is aired (#5062,
`control/ownPicture.ts`). It goes back at the drop, about four seconds after the press, not when the
connection returns, and the status does not say "not confirmed" for it.

- Several presses of one graphic are kept in order. A dropped one is left out, and the picture is
  rebuilt from what stood before it with what landed or was heard from other screens since. When a later
  Take or Out of this page is still there, nothing is drawn again. When an earlier Take landed while the
  dropped one was still out, its entrance runs once more on this monitor.
- A press whose outcome is unknown takes nothing back: the picture and "not confirmed" stay. That
  includes a computer with Wi-Fi up and no internet behind it, where a copy may have left. When the row of
  such a press is heard, it has landed, and a later dropped press is taken back as usual.
- Known limit: a Take whose place on screen is still being measured when another Take of the graphic is
  pressed and dropped goes back to its place before the measurement, on this monitor only.
- While a Take is owed, Out goes on its graphic though no mark says that it is up (`failedSends.ts`
  `owedTakes`): it may be on air, and pressed without a connection the Out is sent when it returns. That
  holds for every failed Take PROGRAM still shows, one the server refused too, where Out clears this
  monitor. It ends with the Take's own row, or a Take or Out of the graphic from this page that lands.
- A folder's Out, on the verb bar, its keys and its pinned chip, follows it for each member whose cue is
  the newest owed Take of its graphic (#5078, `folderPlayout.ts` `takesInDoubt`). Those Outs leave at the
  press, each as a send of its own and never tried again: refused, because another screen took the graphic
  since, it leaves that Take on air and holds back nothing else. Known limit: where a cue from outside the
  folder is marked on the graphic, the folder's Out leaves it alone and says so. A pinned cue's Out
  follows it too; the Out on a graphic's live card does not. All out is always there.
- A graphic held for typed data this build cannot read is left as it is.

## 4b. The action log

The command log has always recorded everything, because that is what makes recovery possible —
and nothing ever showed it to the person driving the show. "Did that take actually go?" was a
question the system could answer and did not. The production page's **Activity** panel is that
answer: the log read back in the words an operator would use, newest first.

- **It shows COMMANDS — what somebody asked the production to do.** The two meta rows are
  deliberately absent. `staged` rows were the retired hosted page's typing (nothing writes them
  now, and old ones stay hidden); `live` is the RENDERER reporting back, a different fact with
  its own surfaces (the live chips, the renderer-connected indicator). A feed carrying all three
  is unreadable, which is the usual failure of an event log.
- **A Take prints as two lines, "Played in" and "Took".** It is `update` + `play` + `cue`, and its
  data row takes no line: "Updated" is kept for an Update. The rows of one press are known by the
  sender's stamp (`livePath.ts` `withSender`).
- **An Update says how many values changed.** It sends every value, so the line holds them against
  what the graphic was last sent. When that is not known, it says only "Updated".
- **It can be saved.** On a published production the panel's **Save as CSV** reads the log again, as
  far back as it goes, and writes what was sent to air with one line per press (`src/control/asRun.ts`
  holds the folding rules, #975). It says what was sent, never that a screen showed it.
- **Cues are named, never numbered.** `describeLogRow` resolves a cue id to the label the
  operator wrote, and the id never reaches the screen. The lookup reads the DRAFT first, for the
  same reason a Take sends draft values: a verb runs in the same tick as its own `flushDraft()`,
  so reading the stored record alone logged the name a cue had *before* the rename that just
  happened — precisely when someone is most likely to be reading.
- **An unpublished production keeps its own log**, built from the same `ControlSendItem`s
  through the same `describeLogRow`. That is what makes the panel identical published or not,
  and it is the only reason any of this is provable without a backend.
- The hosted control page (retired 2026-11) carried the same panel from 2026-08-19, with the
  same `describeLogRow`, cap and history seed.
- Opening a published production seeds the panel with recent history (one tail read behind the
  log head — `followControlLog` starts AT the head by design, being recovery rather than a
  history reader). Global event ids mean that window is a ceiling on rows READ, not on rows
  shown: on a busy instance it simply yields fewer of this show's rows. Entries are capped
  (`LOG_LIMIT`) so a 24/7 production cannot grow the page without bound.
- Timestamps are real: `control_tail` has returned `created_at` since 0008, and a Realtime
  INSERT payload carries the whole row — surfacing them needed no migration, only a widened
  type. A row with no time says `—` rather than guessing.

## 5. Where it lives in the app

- **Home rail**: the `rundowns` section becomes **Productions** (`#/home/productions`) —
  create, list, open; shows the output link and renderer status per production.
- **`#/production/<id>`**: the production page — name, status, links (copy output URL), publish ("Start production" = publish + verify the renderer connects; it
  never airs anything), the cue rundown editor (add from library or pool, edit values/notes,
  reorder, delete), the **layer stack** (the pool, listed FRONT TO BACK like every layer panel,
  with ↑/↓ moving a graphic forward and back, its layer number, and an on-air mark), the
  **mode strip** (§4a) and the operator surface of §4. The stored pool stays in PAINT order — index 0 furthest back, which
  is what the payload and the stage read — and only the list is reversed, so there is one
  ordering in the data and one convention on screen.
- **Pictures** (`src/templates/picture.ts`): "＋ Add pictures…" beside the pool uploads stills
  straight into the rundown - one CUE per picture, all of them on ONE generated picture graphic,
  so taking picture 3 replaces picture 1 on that layer instead of stacking a second still over
  it. It is the cue model of §2 with no new architecture under it: no migration, no wire change,
  no schema change. Four things are deliberate. The graphic is **pool-owned, never a library
  record** - the production page may not write into a document it only references, which is the
  rule the cue editor's image picker already states; its name is made unique against the library
  because `resolveSavedGraphicDoc` falls back to a NAME match when there is no `graphicId`.
  Uploads are **downscaled in the browser** (`importImageFile`, capped at the stage's long edge)
  because every asset is base64'd into the published `output` row. That row is why
  **`MAX_PICTURES` is 20** - a real ceiling, not taste; past it the answer is externalizing
  assets to a bucket, not a bigger number. And assets are **pinned at publish**, so a picture
  added to a published production reaches the renderer on the next publish - which the upload
  says out loud rather than leaving to be discovered on air.
- **The editor's Control tab**: its Rundowns block renames to Productions and links out to
  the production page; adding the current graphic to a production stays.
- The wizard Finish step and Home rows keep their existing doors; a graphic's "add to
  production" is reachable from the production page (pool + cue add), not a new wizard branch.

  *Amendment (2026-08-04, the student-release pivot - docs/GOALS_ARCHIVE.md "Student release" step
  6): REVERSED. The wizard's Finish step now leads with a production door - pick or name a
  production and land on its page with the graphic pooled, its first cue seeded, and the
  look captured onto a production that had none - because the primary workflow is
  wizard → production → playout URL. The production page keeps its own add paths, and the
  constraint that Finish stays the wizard's ONE branch still holds: the door is a Finish
  card, not a new step.*

## 6. Export parity (nothing removed)

The six zip targets and the whole-show export are untouched. (The whole-PACKAGE export
retired with packages themselves - step 3 of the student release; whole-show export covers
the need.)
`buildShowZip` keeps producing the offline `show_controlpanel.html` + per-graphic folders. Since
2026-08-05 an exported graphic carries no hosted receiver (`showExport.ts` strips it, see the known
limits below): the playout host drives the package, and a hosted production airs through
`/output`. The long-term output model:

1. **NoaCG Cloud Output** — the `/output` URL (this doc), plus the **output embed**
   (`src/export/outputEmbed.ts`) for a host that loads template FILES and has nowhere to paste a
   URL. It is downloaded from the Links block beside the URL, and it is that same live output:
   one SPX-legal `.html` framing it, whose Play/Stop move the FRAME while cues stay with the
   operator. It carries the output capability only — a template able to air a cue would have to
   carry the control slug onto a playout machine. The opaque-iframe rule above applies to it one
   level up: the embed is itself framed by the host (SPX's renderer declares no scheme), so its
   `color-scheme: dark` sits on its iframe ELEMENT, matching the output page, and its page
   declares none. A page-level meta made SPX paint it as an opaque dark card
   (`docs/SPX_ON_A_REAL_SERVER.md` §4 and §9).
   Because the embed is served from another origin or a file path, `/output` is the one page any
   origin may frame: `vercel.json` sends it no `X-Frame-Options` and no `frame-ancestors`, while
   every other page keeps `frame-ancestors 'self'`. It holds only the render capability, so a
   framing page has nothing to click; `scripts/vercel-frame-headers.test.mjs` guards both halves.
2. **Self-hosted NoaCG Output** — the exported package driven by its own local relay and
   controller (the hosted receiver it once carried was removed on 2026-08-05).
3. **Portable package export** — the six targets (existing; offline, archival, restricted
   networks).

## 7. The automatic-data direction (the first slice is built)

The browser-output architecture must not need replacing when external data arrives. What this
milestone fixes in place:

- **One ingress.** External data becomes `update` rows in the SAME log, written server-side —
  a connector is a producer next to the operator, never a second path into the renderer. The
  renderer stays dumb: it applies log rows in order, whoever wrote them.
- **Normalized fields.** A connector maps provider payloads to the graphic's own `fN` fields
  server-side (the normalized-schema layer); the graphic never learns provider field names.
  The Google-Sheets polling block (`control/liveData.ts`) remains the client-side stopgap and
  is superseded by server-side connectors, not extended.
- **Credentials stay server-side.** Provider keys live in the backend (the sealed-key /
  gateway patterns already exist for AI); the output page never holds them. The backend
  fetches once, validates, caches, and fans out through the log — renderers never poll
  providers.
- **Operator precedence.** Operator commands and data updates are ordered by the one log, so
  "manual override / freeze" is a connector-side gate (stop writing), not renderer logic.
- **Local venue data** (timing/scoring systems on closed networks) will need a small local
  bridge maintaining an outbound connection that writes the same log — nothing in this
  design assumes a source is cloud-reachable.

**Built (the first slice): the Production Data API** - `POST /api/data/update`
(`api/data/[...path].ts`, migration 0047, integrator docs in **`docs/DATA_API.md`**). It is
exactly the ingress above: a per-production data key (update-only, revocable - deliberately
NOT the control slug, which is a full operator capability and, since 0040, unrotatable)
authorizes a server-side write of ordinary `update` rows through `control_data_send`
(control_send's ingest twin: same checks, rows marked `src:'api'`), with field values
addressed by the graphic's own field LABELS (the dataset binding's normalization) and an
ingest budget - 25 of any 5 s window, the operator keeping the rest - enforced in the
DATABASE, so operator headroom holds globally rather than per serverless instance.
Connectors (pollers, venue bridges) are CALLERS of this endpoint, not new paths.

Recommended first experiments, after this MVP is proven in a real production:
**A.** a published-CSV Google Sheet driving a ticker through a server-side poller (validates
mapping, freshness, override, reconnect); **B.** one legitimate stock-data provider through
the backend (validates credentials, caching, rate limits, delayed-data labeling,
last-known-good). Choose concrete providers only after licensing/cost review.

## 8. Live-verify checklist (real Supabase — a green build never counts)

1. `supabase db push` applies 0029 cleanly; `supabase migration list --linked` shows it.
2. Signed in: create a production, add two graphics, author 3 cues (two on one graphic),
   publish → both links appear; `control_shows` row has `output_slug` + `output` payload.
3. Load `/output?production=<slug>` in a plain browser tab: transparent, nothing visible,
   `&debug=1` shows connected + graphics loaded; `output_seen_at` advances.
4. From the production page: Preview cue 1 (program unchanged), Take cue 1 (airs), edit a
   field + Update (live text changes without replay), Next (state advances), Take cue 2 on
   the OTHER graphic — **both are now on air**, each on its own layer, cue 1 untouched — then
   Out on cue 2's layer (only that one exits) and All out (the frame clears).
4b. **Layers**: with two graphics up that overlap on screen, type a higher `Playout layer` for
   one of them in the cue editor (docs/PLAYOUT_DASHBOARD.md §5 — the number, not an ordering
   gesture), re-publish, and reload the output: the higher number paints over the other. Take a
   third cue on the SAME graphic as cue 1: it replaces cue 1 rather than stacking, because a
   graphic is one layer and one renderer instance.
5. Kill the output tab, reload → it snaps back to the pre-kill on-air state (data, then
   snap). Kill the network briefly → commands sent meanwhile apply on reconnect, in order.
6. Sign in on a phone and open the same production (`#/production/<id>`): cue strip + fields +
   verbs usable; a Take from the phone airs on the output tab; the live chip agrees on both
   screens. An old `?control=<slug>` link lands on that page.
7. OBS Browser Source and CasparCG HTML producer (`CG 1-20 ADD 1 "<url>" 1` — channel-layer
   BEFORE `ADD`, as in the generated CasparCG export README): transparent, correct scale at
   1920×1080, survives a CasparCG channel restart.
8. Unpublish → the output URL goes dead and an old control link says "This link no longer works"; re-publish → same record,
   new session, output URL unchanged only if the row was updated rather than deleted.
9. **The Data API (migration 0047 + `/api/data/update`) — NOT YET RUN LIVE.** A green build
   proves the function compiles, NOT that the platform routes it (the hosted-Pro lesson):
   after the deploy, curl the deployed URL before trusting anything else.
   - `supabase db push` applies 0047; `supabase migration list --linked` shows it; existing
     `control_shows` rows all have a `data_key` (the volatile-default backfill ran).
   - `curl -X POST https://<host>/api/data/update` with no token → the app's own JSON 401
     (routed); a platform NOT_FOUND here means the route never deployed.
   - With a wrong token → 401 "Unknown data key". With the production's real `data_key` and
     `{"values": {"Score A": 1}}` → 200 with `applied: {"f1": "1"}`, and the score changes on
     the open `/output` page and on the operator surfaces within a second.
   - Operator precedence: take a cue, run `scripts/data-api-demo.mjs`, then type a different
     score on the production page and Update - the operator's value lands and stays (later
     log rows win; the feed's next tick overwrites again, which is also correct - freeze is
     stopping the feed).
   - Hammer the endpoint (a loop without sleep) → 429 with `Retry-After`, and the operator
     page keeps working while the feed is refused.
   - Unpublish + re-publish → the old data key answers 401, the new one works (rotation);
     the output URL and the production's slug are unchanged (0040 identity).
10. **Pictures — NOT YET RUN.** The picture graphic (§ pool list, `src/templates/picture.ts`)
   ships covered by `e2e/productions.spec.ts`, which is the LOCAL half: it never publishes,
   so the one thing pictures add to the wire, a multi-megabyte base64 payload in the published
   `output` row read whole by the renderer AND by every operator resolve (`control_show_by_slug`), has
   never been carried by a real backend. Needs a real Supabase, so it cannot be run from a
   spec: add two pictures to a production, publish, load `/output?production=<slug>`, take
   picture 1 (it airs full-frame), take picture 2 (it REPLACES picture 1 on the same layer
   rather than stacking), kill the output tab and reload (it comes back showing picture 2).
   Watch the payload size and the reload time while doing it — that is what `MAX_PICTURES = 20`
   is a guess about, and this walk is the first measurement of whether twenty is the right
   number.

## 9. Why not… (decisions with their reasons)

- **A new `production` record kind?** The Show record already carries identity, order, sync,
  tombstones, and the hosted-control linkage (`control_shows.id = Show.id`). Cues are
  additive. A parallel kind would duplicate all of it and orphan existing rundowns.
- **A new command transport?** The 0008 log already has ordering, recovery, gap-fill, shared
  staging, and burst caps, and its RPCs are live on prod. The renderer is a new CONSUMER of
  the same log.
- **Realtime Broadcast for the renderer?** Fire-and-forget (no replay) — a renderer that
  reconnects must recover exactly what it missed; only the durable log gives that.
- **Serving composed HTML from a Vercel function?** Costs a function slot (2 of 12 left),
  loses HMR/dev parity, and duplicates `composeDocument`. A static entry + client-side
  compose reuses the proven path and keeps the renderer self-updating on deploy.
- **Templates in the panel spec instead of a second payload?** The panel spec is deliberately
  live-resolved and light (operator pages re-publish cheaply); the output payload is
  deliberately pinned and heavy. Different lifecycles, different columns.
- **The production's DATASETS on the output payload, so the hosted control page (retired
  2026-11) could match rows itself?** No: the output payload is what the OUTPUT capability URL serves, and a dataset is
  operator material - a question bank holds the answers. Publishing the matched ROWS onto the
  `panel` spec instead (`dataRows`, 2026-08-19) keeps them behind the control slug, ships less,
  and needs no migration: `panel` is jsonb with no version, so an older row simply carries none
  and normalizes to `[]` on read.
- **`hello`/`graphic-online` on the wire?** The hosted path's boot recovery is self-service
  (the renderer rebuilds itself from `live`); the announce round-trip is a BroadcastChannel
  affordance and stays there.

## Concurrency budget (what many simultaneous productions cost)

Load-tested on a local copy on 2026-12-24 with `scripts/capacity-load.mjs`; method, runs and what was
not tested: `docs/research/capacity-2026-12-24.md`. Run it again after changing a poll.

**Requests a second are the limit.** The local copy, with 2 cores as the hosted machine has, held about
750 a second whoever sent them, and answered in seconds instead of milliseconds soon after. Production's
machine is slower per call, so plan with half: **about 375 a second** (an estimate). Production's
busiest minute of 24 December was 5 a second.

| surface | Realtime connections | requests |
|---|---|---|
| operator page | 1 | 22 a minute (30 before `team_overview`, migration 0192), 18.5 in a production that does not use the audience (`src/components/home/useAudienceInbox.ts`) |
| `/output` | 1 | 5 a minute, and 1 per Take or Out |
| phone on `/join` | 0: **HTTP polling, never Realtime** (`src/audience/audienceData.ts` - an authorization decision, not a performance one: the capability model cannot be expressed to Realtime row filters) | 3 a minute while nothing is asked, 12 while a question is live and for 5 minutes after (`JOIN_POLL`, `src/audience/joinSurface.ts`), paused while hidden |

What that carries, a press every 10 s in each show:

| each show has | requests/s per show | held on the local copy | plan for production |
|---|---|---|---|
| 2 operator pages, 1 output, no phones | 0.9 | 800 shows | about 400 shows |
| the same and 30 phones, nothing asked | 2.5 | 300 shows | about 150 shows, 4,500 phones |
| the same and 30 phones, a question live | 7.0 | 100 shows | about 50 shows, 1,500 phones |
| 5 operator pages, 2 outputs, 20 phones, a question live | 6.3 | 100 shows | about 50 shows |
| five people editing one production at once | 19 | not run at scale | counts as 19 quiet shows |

Limits in the order they are met:

1. **Requests a second**, most of them phones when a show has an audience. An operator sees Takes
   seconds late or "Send it again"; a phone keeps its last picture and a vote takes seconds.
   Supabase's Medium size has the same 2 shared cores as Small and twice the memory, so it is not the
   answer to this one. Large has 2 cores of its own, XL has 4.
2. **Teams that exist, live or not, for pages that do not use `team_overview`** (#4318): their three team
   reads slow down with each one, and at 3,000 the local copy stopped with 100 shows. With it, 3,000
   teams make no difference.
3. **Realtime messages: 2,500 a second**, sends and deliveries together. A show above costs about 2.2,
   so about 1,100 shows.
4. **Realtime connections: 10,000** on every paid plan, with or without the spend cap ([limits](https://supabase.com/docs/guides/realtime/limits),
   read 2026-12-24; it was 500 with the cap on in August). 500 is now what the plan includes: above
   it a month's peak costs $10 per 1,000. With the spend cap on Supabase writes first and gives a grace
   period. The project's own setting may be lower than the plan's; it is under Realtime, Settings in
   the dashboard. Saving that screen disconnects every client, so never during a show.
5. **Realtime messages a month: 5 million included**, about 630 hours of such shows, then $2.50 a
   million.

The database's `max_connections` (90 on Small) is not in the list: PostgREST shares a small pool, and
the count stayed at 21 in every run.

**Boot payload egress:** 100 renderers booting a heavy show is ~690 MB in a burst (see the
payload-size limit below - one existing row is 6.9 MB, the average is 244 kB). Trivial against the 250
GB/month egress quota even with reloads, but a 7 MB fetch over a venue's wifi is dead air before the
first frame. Latency, not quota, is the reason to slim it.

**The early warning is requests a second**: `sum(calls)` of the statements starting
`select set_config('search_path'` in `extensions.pg_stat_statements` counts one per request; read it
twice and divide by the seconds between. Yellow at 100, red at 200.

## People on one production (tested numbers, not limits)

Live-publishing AC-6, measured 2026-11-14 and 2026-11-17 on one cloud machine (4 CPUs) against a local backend,
every page and one output in one browser run, automatic updates and partial writes on, the bundled
build. One team production, ten minutes (the single-page row and the pairs: 45 s rounds,
interleaved), every person a signed-in account: one takes and outs,
one adds messages, one presses a quick button, the rest edit a cue of their own every 4 s; one page
reloads, one goes offline for 20 s. Evidence: `work-specs/live-publishing/evidence/phase-8.md`.

| Pages | Takes lost | Press to ran p95 | Goals counted | Messages made cues | Editors whose last text stood |
|---|---|---|---|---|---|
| 1 (the taker alone) | 0 | 35 ms (24 interleaved pairs) | | | |
| 5 | 0 | 73 to 82 ms (72 ms in 24 interleaved pairs) | all | all | 2 of 2, in every run |
| 10 | 0 | 186 to 255 ms; 199 ms with #2573 | all | all | 4 of 7 before any fix, 1 of 7 with #2565's first fix (#2570), 0 of 7 with #2567 and #2573: texts on screen, saves behind (#2589) |
| 15 | 0 of 91 (the test machine stalled after 6.5 min) | 560 ms | not run | 38 of 39 | 2 of 12 |

These are what was tested, not a limit: a hosted backend, the studio network and people on separate
computers were not part of it, and every page shared one machine's CPUs (at 15 pages that machine,
not the product, was the limit). At 10 pages with #2573 the editors' saves fall behind (the text
stays on screen with a note); in one 8-minute run without #2573 they kept up, so it is taken for a
defect (#2589), not a capacity limit. #2565 and #2572, met on the way, are fixed (#2567, #2573).

## Publication lifecycle (what staying published costs, and when a publication ends)

**Decided 2026-09-23: a publication stays until its owner unpublishes it or deletes the
production. There is no time-based expiry.** The owner asked for the decision to follow the real
cost rather than a round number, so this is what was measured on production that day:

| what | measured |
|---|---|
| published productions | 19, across 6 owners |
| `control_shows`, the whole table | 13 MB (8.9 MB of it output payloads; the largest row 6.7 MB) |
| `control_events`, the command log | 3.7 MB, 1,377 rows, already pruned at 14 days (0039) |
| the whole database | 63 MB, on a plan with 8 GB |
| renderers seen in the last 7 days | 3 of 19 |

What one publication costs **while nobody has it open**: its one row, nothing else. Publishing
uploads nothing to Storage, runs no Vercel function, and holds no connection; the output page is a
static file. The costs in "Concurrency budget" above (a Realtime connection, a 30 s poll, the 60 s
heartbeat, the boot payload's egress) exist only while an output or production page is
OPEN - which is somebody using the production, and exactly what an expiry must never stop. An
expiry would save a few hundred kilobytes per production and would break the one promise the
output URL makes: load it once in OBS or vMix, and it keeps working for next month's show.

**The real leak was deletion.** Deleting a production tombstoned its synced document and left the
publication live, with a working output URL and control page. Five of the nineteen were that. Two
changes close it:

- **The studio unpublishes on delete** (`ProductionsSection.tsx`): a published production's delete
  confirm reads "Delete and unpublish?", and the publication goes before the tombstone. The delete is
  refused only while an output is open: one that reported in the last 7.5 minutes, by the server's
  clock, read at the press (`unpublishForDelete`, #4405). The refusal points to "Stop publishing" below,
  which takes the graphics off first. Nobody unpublishes first, and a graphic left on with no output
  open does not hold it. Deleting a team takes
  its productions with it, so it is refused while an output of any of them is open; their publications are left to the sweep. In a
  browser that is offline, or signed out, a personal production goes with nothing asked, and its
  publication is left to the sweep too.
- **A nightly sweep** (migration `0061`, pg_cron `noacg-unpublish-deleted-productions`, 03:41
  UTC) catches the deletes that request missed - made offline, on another device, or in a tab that
  closed. It removes a publication only when its owner's own document for that production is a
  tombstone older than a day AND no renderer has reported in for a day. The migration ran it once
  on apply, so the five existing orphans went with it.

Unpublishing keeps the production's addresses (`control_show_identity`, 0040), so publishing
again, from a restored copy or a new device, hands back the same four URLs.

**Tidying up is the owner's press (decided 2026-12-14, #2304).** Nobody unpublished after a show,
so the productions list now helps without taking anything down by itself:

- **Last use.** Each published card says when it was last used: the latest of the output heartbeat
  (`output_seen_at`), the newest operator command in its log (a play, stop, update, step or
  graphic button from a sending page, never a data source's update, a ping or an output report;
  the log keeps about a week, since every publish prunes older rows) and the time of its current
  publication (the stamp's `at` in `published_ver`, read from the server: automatic publishing
  writes it there and never on the local record). With live publishing a saved edit that changes
  what outputs show republishes, so editing counts as use. Whether a card
  is published at all is read from the server row, not the local slug: a republish writes the same
  slug back, so a synced record cannot tell a stop on one device from a republish on another.
- **The quiet mark.** Unused for 30 days, that line turns amber ("Not used for 45 days"). No
  reminder, no prompt.
- **Stop publishing**, in the card's menu wherever Delete is offered and in the ⋯ beside Publish on the
  production page (#5031), removes the publication and keeps the addresses, so the next publish gets the
  same four links. The audience's questions and votes and the live data go with the row, and the data
  address changes. In a team, only its owner may (0054).

  **It always asks, and then does what was chosen** (#5041). No output and no graphic on air refuses it.
  `src/control/stopFlow.ts` is the order of steps, `publishedUse.ts` the words and rules, and
  `publishedTidy.ts` the server:

  1. *The question* says what is on air by name, that it leaves the air, whether an output is open and when
     it last reported, and what stops working. With something on air, "Keep published" stands out. What an
     output alone reports, with no word of it from the heads (a republish starts them empty), is said as "may
     still show". The production page also names what keeps playing on a playout server.
  2. *Off air.* A yes sends an ordinary Out for each graphic, scene graphics included, under a sender of its
     own, with the message that ends other pages' folders. They are tried for 10 s and never after it, and
     name the log they belong to (`epoch` with `held`), so the server refuses them on a later publication,
     which has the same address. Nothing goes to a CasparCG, vMix, OBS or OGraf server. The production page first ends what it may still send.
  3. *The output's time.* With an output open, at least 3 s, and until one reports that it has run each Out
     (`state.run`), at most 35 s: one whose live connection is blocked reads the log every 30 s. After that
     the stop goes on, and the page says that no output confirmed. With several outputs open, the first
     answers for all: one beside it with its live connection blocked can keep its picture.
  4. *The stop.* `control_show_stop` (migration 0207) locks the show and its head, and in one step answers
     that a graphic is on air or removes the publication, so no Take gets in between. It is given the
     `created_at` that the page read, so it never stops a later publication.

  A yes covers the graphics it named. One of them back on air is taken off once more; any other is a new
  question. When the Outs do not land, or a graphic keeps coming back, the person may stop without taking
  it off, so nothing blocks the stop for good. A tab closed between the steps leaves the production off
  air and still published. An answer that was lost is looked up. On a server without 0207 the page reads
  the heads again and deletes the row with the heartbeat it read; a Take in that moment is not seen.

  "On air" is any layer with a cue in `live_cue` or any head with `on`, both from `control_show_resolve`.
  An output that is offline during the stop keeps its picture, and nothing here can know: the question says
  to publish again and press All out. Back after a publish, such an output reports what it holds and
  never that it is on air, until the new log takes the graphic on or off, so no other output puts it up
  (#4859, `carriedState` in `control/outputRecovery.ts`); a reload empties it. An output is open when it reported in the last 7.5 minutes by the
  server's clock (`at` from `control_cue_arms_for`); not 5, because one with no command for a day reports
  only every 5 minutes (`src/output/checkin.ts`).

  A page clears its marks, PROGRAM and timed cues once it knows: here at once, on another device when that
  page next looks at the cloud. A publish that was on its way on another page normally does not bring the
  production back.

**When to revisit.** If `control_shows` passes about 1 GB or 2,000 rows, consider an automatic
DORMANCY rule: unpublish after a long stretch with no renderer heartbeat and no operator command,
and tell the owner that publishing again brings the same links back. The 2026-12-14 decision chose
against it for now, because it would cost more in broken presets than it saves in disk.

## Known limits (deliberate, documented)

- **A hidden output page draws nothing, but its time passes** (#4619). An OBS source whose scene
  is not shown says `hidden` and gets no frames, while commands still arrive. The live-control
  script moves each graphic's GSAP clock on by the time that passed
  (`src/assets/hiddenTime.ts`), so at the return what went off is over and a Take from just now
  is part way. A page away for over a minute runs its timers once a minute, in OBS too, so its
  connection may drop. It reads the log at the return, and a command sent before then runs at the
  time it was sent (`src/output/lateness.ts`, `lateRows` in `src/output/stage.ts`); what was under
  way already keeps its place. OGraf packages get `skipAnimation` on a Take, a step and an Out
  instead. Left as they are: a graphic that animates with its own `requestAnimationFrame` loop, a credits roll of
  imported artwork taken while hidden (it starts at the return), an action or new data that a
  package animates (it can play at the return), late commands on a production without the numbered
  log, or that the live channel itself delivers after a computer slept, and exported OGraf packages.
  An exported HTML page carries the same clock (`src/control/hiddenPage.ts`), and its relay block
  runs late rows the same way; a file exported before 27 December 2026 needs a new export. OBS may
  show the last picture it drew until the page's first new frame.
- **An output that lost its connection plays no old event** (#5017). On a page that stayed visible,
  an event (a goal, a reveal) that it gets more than five seconds after the press runs at the time
  it was sent, whether a read of the log brings it or a connection that stood still lets the old
  frame go: its values are there at once and its animation is over (`catchUpTimes` in
  `src/output/lateness.ts`). Everything of that graphic in the same read goes with it, so a missed
  Take before the event stands there without its entrance. A missed Take, step or Out otherwise
  animates, because it brings the picture to what is on air now. So an output without its live
  channel, which reads every 30 seconds, shows most scores without the goal's animation. Left as
  they are: value changes without an event, OGraf packages, a graphic that animates with CSS or its
  own timers and productions without the numbered log. With a
  clock more than five seconds wrong and no live row seen yet, or none since the clock was set or
  the computer slept, an event can be judged wrongly; what is up at the end is right either way. An
  exported HTML page that could not reach its relay does the same (`src/control/localReceiver.ts`);
  a file exported before 30 December 2026 needs a new export.
- **The command log is not publicly readable** since migration 0066 (2026-09-24). Until then
  `0008`'s `using (true)` read let any holder of the anon key page through every production's
  log via PostgREST. Followers now receive rows as `row` broadcasts on the private
  `log-<show id>` topic (0064), and the table answers only the production's owner and, on a team
  production, its current members, which is what the 7-day prune on publish needs. **The cost:**
  graphics exported between 2026-07-21 and 2026-08-05 carry a baked receiver
  (`src/control/hostedReceiver.ts`) that follows only `postgres_changes`, so they no longer
  receive commands live. They still rebuild from the log tail each time they reconnect, and a
  re-export (which carries no baked receiver) is the fix.
- **The 50-commands-per-5-s cap is per show**, shared by all operators AND the `cue` status
  rows. Fine for one operator + one renderer; a two-operator production hammering steppers
  can hit it (the page surfaces the slow-down error today). **All out** costs two commands per
  live layer, so it is the one verb whose price grows with the production — a twelve-layer
  clear is 24 of the 50, which is affordable but not free.
- **Payload size**: `output` inlines assets as data URLs; a production heavy on large images
  makes a heavy row (read once per renderer load, so tolerable, but not free). The operator
  resolve (`control_show_by_slug`) carries the same row on every load of a published production
  page; splitting the output out of that resolve is the fix if a metered phone connection makes
  it bite.
  Asset externalization to a public bucket is the known next step if the renderer side bites.
- **One report authority**: two open output tabs both write `control_report`; last write
  wins. Harmless for state (they converge on the same log) but `output_seen_at` cannot tell
  two renderers apart. Presence on `live-<show id>` can (one entry per renderer instance), once
  the server has migration 0068.
- **Graphic identity is still the pool NAME** (the 0008 key). Renaming a pool graphic
  between publishes orphans the old key's `live` entry (and any `staged` entry left from before 2026-11) until
  the next publish.
- **`control_events.id` is a GLOBAL identity**, so per-show id sequences have legitimate gaps
  whenever other shows are active on the instance. A consumer cannot tell a benign gap from a
  missed row, so every suspected hole answers with a tail round-trip (correct either way; the
  cost is one extra RPC of latency on that command when the instance is busy). A per-show
  sequence number would remove the ambiguity — schema work for the multi-layer stage. The
  RECOVERY half of this ambiguity (an id-windowed scan for the on-air cue that busy traffic
  could defeat) is gone since 0031 mirrors the cue marker onto the row.
