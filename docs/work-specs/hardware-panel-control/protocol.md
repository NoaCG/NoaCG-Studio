# Hardware panel control - the wire protocol

The technical design under `spec.md`. Version 1. Field names are the wire names. Every decision
here is an implementation choice; the owner's requirements are in the spec.

## 1. Parties and roads

```
Companion + NoaCG module                 NoaCG cloud (Supabase)                  operator page
  holds: panel key                         panel_* RPCs, panel_* tables             holds: control slug
                                           Realtime topics                          (production page or
                                                                                     hosted control page)
  pairing ---- panel_pair_finish(code) --> key, feedback topic
  connect ---- panel_hello(key) ---------> feedback topic; `want` --- pnp-<p> ---> republish state
  press ------ panel_press(key, press) --> checks key, claim, rate --- pnp-<p> --> checks, onVerb
  feedback <------------------------------------------------- pfb-<f> --------- state, rows, result, beat
```

- **The module never broadcasts.** Every message it sends is an RPC that checks its key.
- **`pnp-<p>` (presses) is written only by the database** (`realtime.send` inside the RPCs). No
  client may broadcast on it. Its token `p` is handed only to holders of the control slug.
- **`pfb-<f>` (feedback) is written by the answering page** as a client broadcast (research §6.3:
  p50 44 ms, no database write) and read by paired panels. Its token `f` is handed only to a valid
  panel key or the control slug, and is replaced whenever a key is revoked.

## 2. How a panel key is authorised on a private Realtime topic

A Realtime join is authorised by RLS on `realtime.messages` with the caller's JWT. The module has
no NoaCG JWT, only the project's publishable key (role `anon`) and its panel key, which Realtime
cannot see. Three ways were weighed:

| Option | Why not, or why |
|---|---|
| Mint a JWT for the panel (an endpoint signs a token with a `panel` claim) | Needs the project's signing secret in a function, a token refresh loop in the module, and policies that read custom claims. Heavy for what it buys. |
| One per-production topic readable by the show id | The show id also opens `cmd-`, `log-`, `live-` and `seq-`, which carry graphic data. A panel key must read only what the page publishes for panels. |
| **Random topic tokens, handed out against the key, rotated on revoke** | Chosen. The policies only check the topic's shape, as the existing topics do; the token is the capability, and the key is checked every time a token is handed out. |

So: the RLS policies admit `anon` and `authenticated` to `pfb-<32 hex>` for SELECT and for INSERT
of broadcasts (never Presence), and to `pnp-<32 hex>` for SELECT only. A revoked key keeps the old
feedback token but the page stops publishing there (§6.4), so it hears nothing more.

**Accepted residual risk.** Any holder of the current feedback token, which includes every paired
panel, could broadcast a fake state to the other panels of that production. It cannot make anything
air: presses only travel through `panel_press`, and only the database writes `pnp-`. Revoking the
key rotates the token.

## 3. Identifiers

| Name | Shape | Minted by | Held by |
|---|---|---|---|
| control slug | existing | publish | operator pages |
| pairing code | 8 of `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, shown `ABCD-EFGH`; input ignores case, spaces and dashes | `panel_pair_start` | the page, for 5 minutes, then the operator types it once |
| panel key | `ncpk_` + 43 base64url characters (32 random bytes) | `panel_pair_finish` | the module's secret-text field; the server keeps only its SHA-256 |
| key id | uuid | the server | both; the page lists and revokes by it |
| press token `p`, feedback token `f` | 32 lowercase hex | the server, per production | `p`: pages. `f`: pages and paired panels |
| page id | 16 lowercase letters and digits, random per page load | the page | the page; shown to panels as who answers |
| claim | bigint, per production, only ever increases | `panel_lease` (`panel_claim` from older pages) | the answering page |
| press id | `<instance>:<n>`, instance 6 to 24 lowercase letters and digits minted per module start, n counting up by one per press sent, which is the order the page runs them in (§6.2) | the module | reused on the module's own retry of one press |

## 4. RPCs

All are `security definer`, `search_path = ''`, granted to `anon` and `authenticated`, and answer a
JSON object. An expected refusal is `{ok: false, refused: <code>, note: <sentence>}`, never an
exception, so the module and the page handle one shape. An unknown control slug raises, as the
existing `control_*` RPCs do. The panel tables have RLS on and no policies; only these functions
read or write them.

| RPC | Caller | Does | Answers |
|---|---|---|---|
| `panel_pair_start(p_slug)` | page | mints a code for 5 minutes; at most 5 unused codes per production | `{ok, code, expires_at}` |
| `panel_pair_finish(p_code, p_label)` | module | spends the code once; mints a key | `{ok, key, key_id, label, title, feedback_topic}`; refusals `unknown-code`, `used-code`, `expired-code`, `slow-down` |
| `panel_hello(p_key)` | module, on every (re)connect | updates last use; sends `want` on `pnp-` when a page answers | `{ok, key_id, label, title, feedback_topic, answering}`; refusals `unknown-key`, `revoked`, `no-page` (hosted control switched off for the account) |
| `panel_press(p_key, p_press)` | module | validates the press, records its id as the key's last press (never a lower number of the same instance), stamps the claim, sends `press` on `pnp-` | `{ok, claim}`; refusals `unknown-key`, `revoked`, `bad-press`, `not-a-panel-verb`, `no-page`, `slow-down` |
| `panel_seen(p_key, p_version, p_status)` | module, every 15 s and on a change of status (§7.5) | stamps the key's `last_seen_at`, `module_version` and `module_status`, at most once per key in 2 s; a revoked key's report is stamped too (0128) | `{ok}`; refusals `unknown-key`, `revoked` |
| `panel_list(p_slug)` | page | | `{ok, press_topic, feedback_topic, claim, answering: {page, where, label, at} or null, panels: [{id, label, created_at, last_used_at, last_seen_at, seen_s, module_version, module_status}], refused_s}`; `seen_s` is seconds since the panel's last report by the database's clock, `refused_s` the seconds since a revoked key of this production reported after its revoke (0128), each null when none |
| `panel_revoke(p_slug, p_key_id)` | page | marks the key revoked; replaces `f`; sends `rotated` on `pnp-` | `{ok, feedback_topic}` |
| `panel_lease(p_slug, p_page, p_where, p_label, p_move)` | page, taking the panel (by itself, or "Use here" with `p_move`) | free or lapsed, or `p_move`: claim + 1, records who, a lease of 15 s, sends `claim` on `pnp-`; already this page's: a fresh lease, the same claim | `{ok, claim, press_topic, feedback_topic, last_presses}`, `last_presses` each live key's last press id (0110); refusal `held` with `answering` |
| `panel_renew(p_slug, p_page, p_claim)` | the answering page, on every beat | a fresh 15 s lease while `p_claim` is still current | `{ok, claim}`; refusal `lost` with `answering` |
| `panel_claim(p_slug, p_page, p_where, p_label)` | pages built before the lease | takes a free panel for 12 hours; raises while another live page holds it | `{ok, claim, press_topic, feedback_topic}` |
| `panel_release(p_slug, p_claim)` | page, on leaving the production | clears the answering page if `p_claim` is still current; sends `released` | `{ok, released}` |

A lease not renewed for 15 s lapses by itself: `panel_press` refuses `no-page`, `panel_hello` and
`panel_list` say nobody answers, and another page may take it (0081_panel_lease.sql).

**Bounds.** `panel_press` takes at most 20 presses per key in 2 s (`slow-down`). `panel_hello`
asks the page to republish (`want`) at most 5 times per key in 10 s; past that it answers without
asking. A failed `panel_pair_finish` counts twice: in one bucket for every caller (300 failures a
minute) and in one for the gateway's address, the LAST entry of `x-forwarded-for` (10 a minute);
then `slow-down` until the minute passes. The first entries are the caller's to choose, so they are
never used. Against guessing, the bound that matters is the code space: 31^8 codes, each living
five minutes, at most five open per production. Labels are trimmed to 60 characters. Codes and revoked keys are kept, so a used or expired code is
answered as such; codes older than a day are deleted by the next `panel_pair_start`.

**The press as sent** (`p_press`): `{verb, target, seen, id}`.

| Field | Rule |
|---|---|
| `verb` | one of the panel verbs (spec D5), else `not-a-panel-verb` |
| `target` | up to 128 characters, no control characters: the row id the key showed the verb acting on, or empty for verbs with no row |
| `seen` | integer from 0: the `ver` of the state the key was drawn from |
| `id` | `^[a-z0-9]{6,24}:[0-9]{1,12}$` |

Anything else is `bad-press`. The RPC rebuilds the object from these four fields, so no other field
reaches the page.

## 5. Press topic `pnp-<p>` (database to pages)

| Event | Payload | Sent by |
|---|---|---|
| `press` | `{v: 1, verb, target, seen, press_id, claim, panel: {id, label}}` | `panel_press` |
| `want` | `{v: 1, panel: {id, label}}` | `panel_hello`: the answering page republishes `state` and `rows` |
| `claim` | `{v: 1, claim, page, where, label}` | `panel_lease` (or `panel_claim`) taking a new claim: a page answering under an older one stops |
| `released` | `{v: 1, claim}` | `panel_release` |
| `rotated` | `{v: 1, feedback_topic}` | `panel_revoke`: the answering page moves to the new feedback topic |

Realtime adds its own message id at `id` to every payload the database broadcasts, which is why
the press id travels as `press_id` here; readers ignore `id`.

Only pages read this topic, and only while the answer is on or the panel section is open.

## 6. The page

### 6.1 Answering

Since the panel ownership lease (docs/work-specs/panel-ownership-lease/spec.md) there is no
switch. A page with a panel paired reads `panel_list` on every 4 s beat while it does not answer.
The production page takes a free panel by itself (`panel_lease`); any page takes it with "Use
here" (`p_move`). Answering: join `pnp-` and `pfb-`, publish `state` and `rows`, and on every beat
publish `beat` and call `panel_renew`. The beat runs on a dedicated worker's timer, which a hidden
or covered tab does not starve. Hearing a `claim` with a higher number, or a renewal answered
`lost`: stop, say which page answers now. Held by another live page: take nothing, say who has it,
offer "Use here".

The lease is held by a page id kept for the tab: handed to the next document of the tab on
`pagehide` and taken out of session storage as it is read, so a reload carries on under the same
claim and a duplicated tab gets an id of its own. The answering page hands on its `ver` and
`rowsVer` the same way, and the reloaded page counts on from them, so no state of it can carry a
number a state of the page before it had. `pagehide` publishes `gone` and keeps the lease
(it may be a reload); a closed tab's lease lapses in 15 s. Leaving the production inside the app
releases it (`panel_release`).

### 6.2 Running a press

Each press is its own relay call and broadcast, so two quick ones can arrive reversed. This page's
own claim's presses run in press order, per panel, by the `n` of their press id
(`control/panelFeedback.ts` `PressOrder`): a press in its turn, with nothing held, runs in the task
that heard it; one ahead of its turn is held until the presses before it arrive. 500 ms after a
press was first held with none in its turn, everything held goes, and the ones that never came are
given up on. A press in its turn runs no sooner than 50 ms after the last press this page ran, from
any panel, however close together they arrived (issue #2144); a press with none in the 50 ms before
it does not wait. A press after its turn, or one with no number, runs at once, so one arriving past
the bound still has its one effect, and the next press waits out 50 ms behind it too. The gap is
meant to let the page draw the press before, and it assumes that press's effect reaches the page's
drawn state within 50 ms. A graphic's Take can take longer: it first saves an edit still owed and
settles the cue's box (adjust writes still saving, a measurement not yet made;
`control/graphicVerbs.ts` `takeOn`). So on the production page, while a cue's Take started by a
panel's `take` or `take-cue` is still running, and for 50 ms after it settles, another panel `take`
or `take-cue` of that cue that would otherwise run is refused `stale` ("what Take does changed"), unless
its key was drawn after the page showed that cue go on or off air. The page's own Take and Re-take
are not held to this. The limit that remains is for the other verbs:
one whose effect the page draws later than 50 ms after it ran is not waited for. Each panel's count
starts after the last press the relay took from it before this page answered (`last_presses` from
`panel_lease`, 0110), so the first pair this page hears from it runs in press order too (issue
#2140). For a panel the lease named nothing for (a database without 0110, a key paired or a module
started after the page answered) the first press this page hears sets the count and never waits for
the numbers before it, because the module may have pressed long before this page opened; a reversed
pair at that very moment runs as it arrived. A press refused by the relay or lost on the way leaves a
gap, so the next press of that panel waits out the 500 ms once. That includes a press the relay
takes after `panel_lease` answers and before the page's press channel joins, during a reload or "Use
here": it was lost before 0110 too, and now its count is known, so the panel's next press waits once
instead of running at once.

Then, in this order, on each `press`:

1. `claim` is not this page's: ignore. If it is higher, this page has been replaced: switch off.
2. `press_id` handled in the last 10 minutes (memory of the last 256 ids): publish the remembered
   `result` again with `outcome: duplicate`. Runs nothing.
3. A verb this surface does not run (the hosted control page has no server clips, so no
   `pause`, `resume` or `pause-toggle`): `not-here`.
4. Target and direction, against the page's last 64 published states (a ring keyed by `ver`):

   | Verb | Refused `stale` when |
   |---|---|
   | `take`, `retake`, `update`, `next`, `out`, `pause`, `resume` | `target` is not the row selected now |
   | `take` | also: what `take` does now (`space`, or a held One-by-one folder's next cue, `step.next`) differs from what it did at `seen`, or `seen` is no longer in the ring |
   | `take-cue` | `target` is not a row now, or whether it is on air differs from at `seen` |
   | `select-cue` | `target` is not a row now |
   | `trigger-cue` | `target` is not a cue row now, or was not one at `seen`, or `seen` is no longer in the ring |
   | `pause-toggle` | the clip the clock follows, or whether it is paused, differs from at `seen` |
   | `select-prev`, `select-next`, `all-out` | never: walking airs nothing, and All out is always meant |

5. Not allowed now, by the page's own enabled state (`allowed` in the state, `blocked` for
   `take-cue` and `trigger-cue`): `not-allowed`, with the page's own sentence when it has one.
   `trigger-cue` is also refused on a cue on air whose server Take is still out (a Re-take on its
   way), which `blocked` leaves out because that cue's `take-cue` takes it off (issue #2835).
6. Run `onVerb(verb, {repeat: false, cue: target})`: `ran`. `trigger-cue` plays or restarts that
   cue and leaves the selection and PREVIEW where they are. "Ran" means dispatched; what aired
   shows in the next `state`. A Take the dispatcher sends carries the page's own Step 2 sender
   protocol, so the server's duplicate and stale refusals still apply after this.

Every refusal is written to the page's activity line naming the panel ("Desk deck: Take refused,
the selection moved"). The panel section shows the last press and its outcome.

### 6.3 Publishing feedback (`pfb-<f>`, page to panels)

| Event | When | Payload |
|---|---|---|
| `state` | on each change, on `want`, after joining | §8 |
| `rows` | when the rundown's rows change, on `want`, after joining | `{v: 1, rowsVer, rows: [{id, label, kind: 'cue' or 'folder', source: 'graphic' or 'server' or null, folder?}], more}`, at most 100 rows |
| `result` | after each press | `{v: 1, id, panel, outcome: 'ran' or 'duplicate' or 'stale' or 'not-allowed' or 'not-here', note?}` |
| `beat` | every 4 s | `{v: 1, page, claim, ver, rowsVer, actionsVer?}`; `actionsVer` since graphic actions (§10.2) |
| `gone` | switching off, `pagehide` | `{v: 1, page, claim}` |
| `moved` | after `rotated`, on the old topic, before leaving it | `{v: 1}` |

A change is detected by comparing the state without its clock times; a clip's `end` moving by less
than 250 ms is not a change. `ver` increases by one per published change.

### 6.4 Revoke

`panel_revoke` answers the new feedback token and announces `rotated`; the answering page
publishes `moved` on the old topic, leaves it, joins the new one and publishes `state` and `rows`.
The remaining modules hear `moved`, call `panel_hello` and follow; the revoked one is answered
`revoked` and says so on its keys.

## 7. The module

### 7.1 Connection

Config fields: **Pairing code** (text), **Panel name** (text, default "Companion"), **Panel key**
(secret-text, filled by pairing; an operator never types it), and **NoaCG address** (default
`https://noacg.studio`, changed only for a self-hosted NoaCG). The module finds the backend by
fetching `<address>/panel.json`, `{v: 1, supabaseUrl, supabaseKey}`, which the app serves from its
own build configuration (both values are already public in the app's bundle), so a rotated
publishable key needs no module update. With a code and no key, the module
calls `panel_pair_finish`, saves the key into the secret field and clears the code. Then
`panel_hello`, join `pfb-<f>` as a private channel with the publishable key, and wait for `state`.
`moved` or a `beat` whose `ver` or `rowsVer` it has not seen also calls `panel_hello`.

Every start and transport failure goes through one connect step on one backoff (1, 2, 4, then
every 8 s): the `panel.json` fetch, a `panel_pair_finish` that did not reach the backend (the same
code is tried again), a hello that failed or was refused for a reason other than the key, and a
dropped channel. Only `unknown-key` or `revoked` ends it ("Pair again"), and a code the server
refused (`unknown-code`, `used-code`, `expired-code`; `slow-down` is retried). Three calls in a row
refused by the backend's gateway (HTTP 401 or 403) mean the publishable key in hand is stale: the
module lets its client go and fetches `panel.json` again on the next step.

### 7.2 Status

| Status | When | Keys |
|---|---|---|
| `ok` | a `state` or `beat` heard in the last 12 s | follow the state |
| `no-page` | hello answered `answering: false`, a press refused `no-page`, `gone` heard, or 12 s of silence | every NoaCG key shows "No operator page"; presses refused locally |
| `revoked` | hello or a press refused `revoked` or `unknown-key` | "Panel key revoked. Pair again." |
| `offline` | the backend cannot be reached, or answered something unexpected; retrying on the backoff | "NoaCG offline: ... Retrying..." |
| `pairing` | a code is being exchanged, or no key yet | "Pair in Companion's connection settings" |

### 7.3 A press

Build `{verb, target, seen: the current ver, id}`; `target` is the selected row for the selected-row
verbs, the action's own row for `select-cue`, `take-cue` and `trigger-cue`, the clock's cue for `pause-toggle`.
Refuse locally when not `ok`. Call `panel_press`; on a network error (not a refusal) retry once
within 1 s with the same `id`. Wait up to 1.5 s for the `result` with that `id`; with none, flash
the key and set the status line to "No answer from the operator page". Never queue a press.

### 7.4 Clocks

The module counts the clip down itself. On each `state` it records its own receive time `r`; the
page's clock maps to the module's as `local = page + (r - at)`. Time left is `end` mapped to local
minus now, unless `phase` is `paused` (show `remaining`) or `holding` (show the time since `end`).
The warning and final styles turn on at the `warn` thresholds (10 and 5 s) from that count, so no
per-second message is needed. The variables tick every 250 ms while a clip runs.

### 7.5 Liveness

While it holds a key, whatever its status, the module calls `panel_seen` with its version and its
status (§7.2): at once on connecting, every 15 s, and on a change of status no sooner than 5 s after
the last report. A failed report changes nothing on the keys, but a gateway refusal counts toward
the three that find the backend again (§7.1); a report refused `revoked` or `unknown-key` turns the
status to `revoked` as hello would, and the reports go on, so the page can say a Companion still
holds a refused key. A backend without `panel_seen` (`PGRST202`: an older server, or a schema cache
not yet reloaded) is asked again after 5 minutes. A module from before 0.4.0 never reports and
works as before.

The page answering the panel reads `panel_list` every 8 s and is green only while a listed panel
reported in the last 45 s with status `ok` (`src/control/companionHealth.ts`): "Companion
connected". Otherwise, in this order: "Panel key refused, pair again" (red) for a revoked key that
reported in the last 45 s; "Companion needs an update" for a report of `outdated`, or a key used by
hello or a press and never reported; "Companion connecting" for a recent report of any other status
(its keys refuse presses then); "Companion not seen since <time>", or "not seen yet". A failed read leaves the last one ageing, so the chip never stays green on a list it cannot
refresh.

## 8. The feedback state (version 1)

```json
{
  "v": 1,
  "ver": 42,
  "rowsVer": 7,
  "page": "k3j9x0q2m4n8b1c5",
  "claim": 12,
  "where": "production",
  "label": "Production page",
  "title": "Friday match",
  "at": 1759400000000,
  "selected": "cue_8f2a",
  "space": "take",
  "live": ["cue_1b7c"],
  "allowed": {
    "take": true, "retake": false, "update": false, "next": false, "out": false,
    "select-prev": true, "select-next": true, "pause": false, "resume": false,
    "pause-toggle": false, "all-out": true
  },
  "blocked": [],
  "clip": {
    "cue": "cue_33d0", "label": "Opening VT", "phase": "counting",
    "start": 1759399990000, "end": 1759400020000, "remaining": 20,
    "estimated": false, "next": null
  },
  "warn": [10, 5],
  "bridge": "ok",
  "step": null
}
```

| Field | Meaning |
|---|---|
| `where` | `production` or `control` |
| `selected` | the row id PREVIEW and the verbs act on, or null |
| `space` | what `take` does now: `take`, `take-off`, `preview`, or `from-the-top` for a One-by-one folder's step back to its first cue, which airs nothing; null with nothing selected. A reader that does not know a value treats it as null |
| `live` | the cue ids on air now, graphics and server cues |
| `allowed` | each panel verb's enabled state as the page draws it; `select-cue`, `take-cue` and `trigger-cue` are per row |
| `blocked` | row ids whose `take-cue` or `trigger-cue` would be refused now; a `trigger-cue` on a cue on air whose server Take is still out is refused too, though its row is not listed (step 5) |
| `clip` | null, or the clip the clock follows: `phase` is `counting`, `holding`, `paused` or `looping`; `start` and `end` in the page's clock (ms) or null when unknown; `remaining` in seconds at `at` |
| `bridge` | `ok`, `down`, or `off` when this page has no Bridge configured |
| `step` | null, or for a held One-by-one folder `{"next": {"cue": "cue_8f2a", "label": "Score"}, "started": true, "up": true}`: `next` the cue a press of `take` airs next (null at the folder's end), `started` when the page's TAKE reads NEXT (something of the folder taken or up), `up` when part of the folder is on air or its Take is being sent. A `take` press is `stale` when `next` changed since its key was drawn. Added in issue #2156; absent from an older page, and an older module ignores it |

Readers ignore fields they do not know. `v` changes only for an incompatible change; a module that
meets an unknown `v` shows "Update the NoaCG module".

## 9. Latency budget

Research §6.4 measured 192 ms p50 through Companion's Generic HTTP and a local forwarder, and the
page dispatching a synthetic key event. This build removes the forwarder, calls `onVerb` directly
on receipt, and keeps the RPC to one indexed key lookup, one update and one `realtime.send`. The
module keeps its HTTPS connection alive between presses. Nothing on the path waits on feedback.

## 10. Graphic actions (actions protocol 2)

Added by `docs/work-specs/playout-companion-actions/spec.md` (E6.1) and migration
`0103_panel_graphic_actions.sql`; E6.2 makes foreign OGraf actions pressable within the same
protocol (no second bump). Every message and verb above stays `v` 1. The one addition to them is
`actionsVer` on `beat` (§10.2), which an older module ignores.

### 10.1 Compatibility

A module reads `v` on every feedback payload and stops at a number it does not know (§8), so the
two new feedback events carry `av` (the actions protocol, 2) and no `v`: a module that predates
them ignores them. A module presses a graphic action only after a page advertised it, so an older
page is never sent one. A module meeting an `av` it does not speak refuses graphic actions with
"update the module" and keeps every transport key. A database without 0103 refuses the verb
`not-a-panel-verb`; the page learns that from `panel_relay` (absent there), says so in its Panel
dialog and advertises `relay: false`, and the module says the server needs an update. A page from
before E6.2 offers foreign actions with `invocable: false`, so a newer module refuses them locally
with the page's note; a module from before E6.2 never presses a foreign action whatever the page
says, and keeps every native key.

### 10.2 The offer (`actions`, page to panels)

Published like `state`: on each change, on `want`, after joining. At most 32 graphics of 48
capabilities each, and at most 64 KiB of UTF-8 of graphics (cut at a whole graphic, `more`). The page's `beat` also carries `actionsVer`; a module holding an older offer
calls `panel_hello`, so a missed `actions` event is sent again (§7.1).

```json
{
  "av": 2, "actionsVer": 12000003, "page": "k3j9x0q2m4n8b1c5", "claim": 12, "relay": true, "more": false,
  "graphics": [{
    "graphic": "House Score", "pinned": false, "live": "cue_8f2a", "cue": "Final",
    "caps": [
      { "id": "event:goalA", "kind": "event", "label": "Goal HOME", "place": "section", "section": "Goal",
        "args": null, "allowed": true, "invocable": true },
      { "id": "event:choose", "kind": "event", "label": "Answer", "place": "pinned",
        "args": { "path": "", "type": "object", "closed": true, "properties": [
          { "key": "option", "required": true, "node": { "path": "option", "type": "string", "enum": ["A", "B"] } }] },
        "options": [{ "value": "A", "label": "Answer A" }, { "value": "B", "label": "Answer B" }], "active": "B",
        "allowed": true, "invocable": true },
      { "id": "step:f1", "kind": "step", "label": "Home", "place": "section", "args": { "...": "delta -1 or 1" },
        "allowed": true, "invocable": true }
    ]
  }]
}
```

| Field | Meaning |
|---|---|
| `actionsVer` | counts like `ver`, from the claim's million; a press names the one its key was drawn from |
| `graphics[]` | every pool graphic with live controls; the target kind is the pool graphic, implied by the nesting, and `pinned` is presentation only |
| `live` | the cue live on the graphic's layer (the instance a press names), or null off air |
| `caps[].id` | `event:<event>`, `step:<field>` or `foreign:<action id>`; the only key a saved button is matched by |
| `caps[].args` | the argument object's schema in E1's typed model (`src/model/ografTyped.ts` `TypedNode`), or null |
| `allowed`, `note` | the page's own greying of that control, and why not |
| `invocable` | false for a control a panel cannot press (a foreign action whose arguments this version does not carry, or any foreign action from a page before E6.2): shown, refused `not-here` |
| `section` | the section it is drawn in, or for a `pinned` or `more` control the section it belongs to; a module's key names it when two controls of the graphic read the same |
| `covered` | on a `step:` capability only, when an event of the graphic moves that figure and nothing else by the same amount: the steps (`-1`, `1`) that event already presses. A module leaves those steps out of its ready keys. They stay pressable, so a saved key keeps working. Absent from an older page, and an older module ignores it |

A foreign OGraf action (`foreign:<action id>`, E6.2) is offered for each typed ⚡ button its
graphic's block draws, under the block's label and place, with the manifest's argument schema. Its
target is the PROGRAM instance, named explicitly by `instance`: the package's cue on air on the
outputs. A package has no preview instance (PREVIEW says it plays on the outputs only), so a key
never names one. Its legality is unknown (the Graphic decides), so it is never greyed by a machine:
`allowed` is false only off air, or while the layer airs a cue this page does not hold.

### 10.3 The press

`panel_press(p_key, {v: 2, verb: "graphic-action", target, seen, id, cap, instance, args})`:
`target` is the pool graphic (1 to 128 characters, no control characters), `seen` the offer's
`actionsVer`, `cap` the capability id (its kind and up to 96 characters), `instance` the cue the
key showed live (up to 128, empty off air), `args` an object of at most 4096 characters of JSON
nested at most 8 deep. Anything else is `bad-press` with a `note` naming the bound. Forwarded on
`pnp-` as `{v: 2, verb, target, seen, press_id, claim, panel, cap, instance, args}`.

### 10.4 The page

The claim and the press id as §6.2 steps 1 and 2 (a duplicate runs nothing). Then, against the
offer now and the one at `seen` (a ring of 64): `stale` when `seen` is gone, the graphic or the
capability id is no longer offered, its declaration changed since `seen`, or `instance` is not the
cue live now; `not-here` for a capability that is not `invocable` or a page that runs none (the
hosted control page); `not-allowed` off air or greyed; `invalid` when `args` fail the schema. A
foreign press with empty `args` sends the live cue's own kept arguments, as its ⚡ button does,
validated whole when it is sent; with arguments of its own they are validated here and sent in
their place (`model/ografTyped.ts` `typedActionFor`). Otherwise it runs
through the page's own verbs (`control/graphicVerbs.ts` `event`, or `bump` for a step) with the
selection `liveSelection` builds for that graphic, never the page's selection, so the dispatcher's
per-graphic queue, sent-figure base, write-on-acceptance and instance check after every wait all
apply. `result` (protocol 1) says it ran; `settled` follows:

| Event | Payload |
|---|---|
| `settled` | `{av: 2, id, panel, outcome: 'accepted' or 'refused' or 'failed' or 'unknown', note?}` |

`unknown` is a send the server did not answer: it may still commit, and the press is never sent
again. The dispatcher holds the press to `instance` after every wait, as it holds a button's press
to the cue its selection drew, and refuses it when the two disagree. A module shows a press that ran as running until its `settled`, and
as not confirmed when none comes in 15 s.

## 11. The pages of the dashboard

Added by `docs/work-specs/dashboard-pages/deck-rules.md`. No migration: a press travels as a graphic action (§10.3), whose
bounds the relay already knows.

### 11.1 Compatibility

The `pages` event carries `av` and no `v`, so a module that predates it ignores it, as it ignores `pagesVer` on `beat`. A page
that predates it sends none, and a newer module says "No dashboard pages from the operator page".

### 11.2 The offer (`pages`, page to panels)

```json
{
  "av": 2, "pagesVer": 12000008, "base": 12000007, "page": "k3j9x0q2m4n8b1c5", "claim": 12, "order": ["first", "p2"],
  "pages": [{ "id": "first", "name": "Match", "buttons": [
    { "id": "b1", "kind": "cue", "name": "Line-up", "look": "off", "offer": "take", "color": "#1f4f8f" },
    { "id": "b2", "kind": "figure", "name": "FALCONS", "of": "Scorebug", "value": "3", "look": "off", "by": 1 },
    { "id": "b3", "kind": "control", "name": "Goal", "of": "Scorebug", "look": "off", "refused": "Scorebug is off air" }
  ] }]
}
```

| Field | Meaning |
|---|---|
| `pagesVer` | counts like `ver`, from the claim's million; a press names the one its key was drawn from |
| `base` | the version this message changes. `null`: it starts the whole set anew. A module that does not hold `base` calls `panel_hello`, and the page sends all of them |
| `part`, `parts` | only where one change needs several messages: which this is, from 0, and of how many. The module takes them in together, and keeps its version until it has them all, so a lost part is found by the next beat |
| `order` | every page there is, in order; a page that is not in it is gone |
| `pages[]` | the pages that changed, each whole: at most 100 pages of 128 buttons (`more` on a page that has more), and at most 64 KiB of pages in one message, or one page |
| `buttons[]` | in reading order: the place in the list is the key's number |
| `kind` | `cue`, `folder`, `figure`, `control`, `list`, `verb`; anything else is a button that this version cannot press |
| `look` | what is lit: `off`, `on` (a choice's option that is on air), `air`, `practice`, `sending`, `checking`, `last` (not heard since), `up` (not on an output), `owed`, `missed`, `sent`, `gone` |
| `offer` | a cue or a folder: what a press does, `take` or `out` |
| `picks` | a cue or a folder whose press puts it on PREVIEW and sends nothing: its id. It has no `offer` |
| `goes` | on a cue or a folder, once a press of any of the show's goes to PREVIEW: `air` or `preview`, where a press of this one goes |
| `preview` | `true` on what is on PREVIEW |
| `verb`, `about` | a verb button: `take`, `update`, `next`, `out`, `retake` or `all-out`, and the id of what it is about, whose name is its `value` |
| `refused` | why a press would do nothing now |
| `by` | a figure's step |
| `counts` | `true` on an action where every press counts, as a figure's does |

Published 60 ms after a change, once for all that changes meanwhile; at once and whole on `want` and after joining. The page's `beat` carries `pagesVer`,
and a module that holds an older one asks again. A change that no key shows, such as another cue on air under a figure, is a new version with no pages in it.

### 11.3 The press

`{v: 2, verb: "graphic-action", target: "page:<page id>", cap: "event:<button id>", seen: <pagesVer>, id, instance: "", args: {}}`, and for a figure
`cap: "step:<button id>"` with `args: {"delta": 1}` or `-1`, which is one press of its plus or minus whatever its step is.

The page, after the claim and the press id: `stale` when `seen` is gone (a ring of 64), the button is no longer on any page, or what a press of it is
changed since `seen` (what it points at, `offer`, the cue on air under it, its option, its step, what a list has waiting, what a verb is about); `invalid` for a press of
another shape; `not-allowed` with the button's own words when it is `refused`, or for a cue that asks first; `stale` while a panel's Take of the same cue
still runs, and for a second press within 400 ms of a button that does not count. A list that must ask answers `ran` and settles `refused` with its question; the
same panel's next press, a second or more later and within ten, is the answer. Otherwise the button's own function runs, and `result` and `settled` follow as in §10.4.

A `take` carries `args: {"about": "<id>"}`: what the module's own last press of a `picks` button was for, at most two seconds before and whatever its answer,
else the button's `about`. It is `stale` when that is not what is on PREVIEW now, or is missing; its `about` having changed since `seen` is no reason by itself.
One that was `refused` as it was drawn and no longer is, about the same, is `stale`.

The module refuses a key by itself for half a second after it became another button, its `offer` turned, a list's row or count changed, or the open page turned,
and a second tap within 400 ms of a button that does not count.
