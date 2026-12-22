# Operate OBS scene graphics from Multiview

**Status** Draft for approval after independent review. Checked against main at
`e94b048dd`. The decisions below set the direction. Implementation has not started.

## The show we must be able to run

Desk is on OBS Program. The wrong guest name appears over a station logo. The rundown
operator is preparing the next cue. A second operator, with Match selected in Multiview,
presses **Out** beside the guest on Desk. Only the guest disappears. The logo, both
operators' selections, the Stream Deck connection and the OBS scene stay as they were.
The second operator can preview the replacement privately and take it. A third person
watching the show sees both changes and cannot accidentally send one.

## Owner decisions

- **One first release.** Ship named Out buttons in the production grid together with a
  separate Operate tab. Include **Preview graphic**, **Take**, **Out** and **Ready** there.
  Keep existing Watch links passive. No control toggle inside Watch.
- **Shared Out.** One press with the known scope visible on the button. Confirm when
  sharing is known or suspected but its full reach is unknown.
- **Conflicts.** On a definitive stale refusal, refresh and require a new press.
  Never turn a refused Out into an automatic new command.
- **Order.** Dashboard pins follow the first release. Exact local OBS indicators come
  next, then remote indicators subject to a separate permissions review.
- **Colour.** Red means the OBS Program scene, even with a hidden browser source.
  Green means OBS Studio Mode Preview. Show source problems separately.

This extends the [earlier scope](../obs-scene-operations/spec.md#non-goals) with a new operator
tab and, later, read-only OBS scene information. Its [Watch contract](../obs-scene-operations/spec.md#ac-6-the-multiview-in-its-own-tab)
still applies. Keep overlay mode, existing source URLs, the Live dock, rundown shortcuts
outside the new controls and All out behaviour intact. No OBS scene switching, video
capture, source toggling, scene-wide mute, editing surface or new team role.

## Release 1. Embedded Out and Operate

### AC1. One grid, three ways to use it

In Playout, offer **Watch** and **Operate** side by side for OBS scenes. Label the existing
copy action **Copy Watch link**. A URL grants no permissions.

| Surface | Monitor click | Available actions |
| --- | --- | --- |
| Production page | Keep selecting the rundown folder. | Named Out rows and overflow beneath monitors. Use the existing rundown for the rest. |
| Operate, proposed `#/operate/<id>` | Select a scene in this tab only. | Same Out rows plus a fixed detail panel with Preview graphic, Take, Out and Ready. |
| Watch, existing `#/multiview/<id>` | No selection or pointer cursor. | Follow the published picture. No playout controls or shortcuts. |

Operate opens in a new tab for a signed-in operator with playout access to a published
production. Check direct navigation, sign-out, revoked access, deleted or unpublished
production, OBS scenes switched off and no scenes. Give a clear reason and send nothing
when unavailable. Preserve existing local rehearsal on the production page.

Keep monitors in rundown order. The unassigned Program card, server cues and clips
stay outside scene controls. Distinguish the selected scene with a check mark and name.
A cut changes neither selection nor positions. Opening or resizing a view never takes,
clears, restarts or publishes anything.
Until direct OBS readings ship, identify the existing marks as browser-source reports.
The [source reporting limit](../../../src/control/presenceGate.ts#L26) can delay them
during rapid cuts. They cannot establish that a scene is safe to change.

### AC2. Remove the named graphic

Under each scene picture reserve up to three stable, named rows for active graphics,
fewer on narrow cards. Use the live cue label and disambiguate duplicate labels using the
graphic or layer. If the target cannot be distinguished safely, expose details before Out.
Preserve the picture, scene title, active count, link health and access to Copy link.

- One press for a visible, known target. **N more** opens all active rows for that card
  in place on the production page or in the Operate panel. A known target in overflow
  takes at most two presses. Opening overflow preserves the prepared cue.
- An Out button never selects a folder, changes the operator's preview or acts on the
  current rundown selection. Clicking the picture or pressing Enter or Space on its
  focused selector only selects. Consume the key once. No global playout keys in Operate.
- On pointer down or keyboard activation bind production, published version, scene,
  graphic, live cue, take identity, action and affected scope. Revalidate before dispatch.
  Cancel a press if its meaning changed. One cue shown on multiple cards shares one
  in-flight state. Repeated presses cannot send a second command or become a Take.
- When a cue leaves, disable its slot in place. Hold geometry through pointer release,
  double-click, touch and keyboard focus. Refill only when safe. Keep a replacement
  identifiable in the details without moving a new action under a held pointer.
  The dock's [holdOrder](../../../src/control/liveDock.ts#L80) drops missing items.
  Reuse its interaction detection, but retain vacant slots here.

### AC3. Make the reach of a press visible

Use the published graphics carried by each link and the current live cue per graphic.
Use [scene membership](../../../src/model/obsScenes.ts#L56) and [published cards](../../../src/control/multiview.ts#L92).
Include links still carrying a graphic after an unpublished removal. A saved addition
waiting for publish cannot be taken from its new card. Distinct copies stay independent.

| Situation | What Out does |
| --- | --- |
| One ordinary scene | **Out** stops the named live cue once. |
| Three known NoaCG scenes sharing a graphic | **Out in 3 scenes** stops it once everywhere. Show the names in details. |
| Shared collection, reported reuse or conflicting membership with unknown reach | Show **Out in all uses?** and name what is known. A separate deliberate confirmation sends once. |
| Missing live identity, obsolete production state or lost access | Disable sending and explain what must refresh. Confirmation cannot repair an unknown target. |

Count distinct NoaCG scene links, never claim a count of physical OBS scenes. One link
can be reused in OBS. Source history can warn about reuse but cannot prove current
destinations. Never require Bridge for ordinary controls. If the scope, take, access or
publication changes, cancel confirmation. A double-click cannot confirm.

### AC4. Prepare and take from Operate

Keep the detail column open at the right on wide displays. Use a reserved area below
on narrow screens. Changing the selected scene replaces its contents without shifting
the grid. List cues in rundown order, including cues also carried by this scene.

- **Preview graphic** uses NoaCG's local renderer with the selected scene's other
  graphics. Pass that scene to [previewCompanions](../../../src/control/previewScene.ts#L52).
  For a shared cue the [rundown default](../../../src/components/home/ProductionPage.tsx#L4021)
  can choose its home folder instead. Test the same guest over two different backgrounds.
  Show the cue name. This changes no output, shared state, OBS Preview or other operator's
  preparation. It never uses the green OBS indicator.
- **Take** acts on the named cue even in a scene currently off Program. Keep existing
  layer, permission, held-join and replacement rules. For shared Take show affected names
  and confirm if another affected scene is on Program, unknown or potentially stale.
- **Out** follows AC2 and AC3. Keep Take and Out in separate fixed positions.
- **Ready** sits away from Out. Show the exact proposed changes to base and on-demand
  graphics. Preserve [Ready confirmations](../../../src/control/sceneReady.ts#L163) for
  Program or unknown across affected scenes. Treat conflicting or stale information
  conservatively. Any relevant change voids the confirmation. Report partial failures.

### AC5. Protect a replacement from an old Out

Reuse the [bound press](../../../src/control/dockPress.ts) and
[graphic verbs](../../../src/control/graphicVerbs.ts#L1178). The actual
[Out command](../../../src/control/cueItems.ts#L56) addresses a graphic. Checking a cue
ID alone cannot distinguish a guest retaken on that graphic. Check the original take
locally, including after any wait, and preserve the server's revision and publication
checks. Compare the displayed [take marker](../../../src/control/sceneJoin.ts#L69) to
the current session. After a conflict keep the affected row disabled until the log
and displayed state have caught up. A newer revision alone cannot make an old row safe.

| Result | Operator experience |
| --- | --- |
| Press accepted locally | Show Sending within 100 ms. Disable duplicate actions across cards. |
| Log confirms it | Update all affected cards from the session. Keep link warnings visible independently. |
| Another operator changed a different graphic | The original press proceeds normally. |
| Same graphic changed and server definitively refused | Refresh the log and current row. Name the replacement when known. Require a fresh press even if the cue ID matches. |
| Another operator already removed it | Reconcile to Off. Never send a compensating Take. |
| An attempt might have landed | Keep Not confirmed and existing reconciliation, timeout and Stop sending behaviour. No new command while unresolved. |

The [database check](../../../supabase/migrations/0166_step_command.sql#L186) protects
against an unseen update from another screen. Keep it. The [sender](../../../src/control/seqSend.ts#L217)
distinguishes a refused press from an uncertain delivery. Preserve delivery retries of
the original press with its original identity. Never retry a refused intent against a
newer revision. The [two-screen regression test](../../../e2e/configured/command-sequence.spec.ts#L240)
already requires a retake of the same cue to survive a late Out.

### AC6. Share a show without sharing the cursor

Build Operate as a compact surface of [ProductionPage](../../../src/components/home/ProductionPage.tsx#L5477)
as the dock does. Keep [Watch](../../../src/components/home/MultiviewPage.tsx#L35)
on its passive session. Share the grid, cue rows, press feedback and Ready rules.
Keep presentation and card membership decisions in small testable functions. One
production session and one log follower per tab, no per-card output connections.

- Each operator keeps independent selection, focus and preview. Both see accepted
  commands without reloading. Follow saved edits using the [record follower](../../../src/backend/recordFollow.ts#L8)
  currently enabled [only for the dock](../../../src/components/home/ProductionPage.tsx#L874).
  Its normal 15-second poll is for saved records. Live actions use the command log.
  Reconcile published membership on republish or reconnect and reject old responses.
- Operate must never answer or reclaim Companion or Stream Deck. The production page
  [auto-claims](../../../src/components/home/ProductionPage.tsx#L3682) a free panel.
  [PanelControl](../../../src/components/control/PanelControl.tsx#L161) can also resume
  a tab's old claim even with automatic claiming off. Disable participation entirely
  for Operate. Test reload, an existing claim, a free panel and same-tab navigation.
- Opening Operate must not trigger automatic publishing, additional timed playout or
  duplicate control actions. Keep the existing publisher and hardware operator working.
  Watch sends no commands, claims no panel, arms no cues and announces no operator or output.
- Keep output health independent of the command log. A disconnected output can still
  leave a graphic in the production's live state. Allow a valid Out when the command
  channel is healthy and show the output warning. Never claim viewers saw the result.

### Build and verify as one release

1. Reproduce the two-operator cases first. Extend the pure card, scope and press rules.
2. Add embedded Out and overflow. Reuse the same rules in the compact operator layout.
3. Wire the route, preview, Take, Ready, saved edits and permission loss. Update the
   [operator guide](../../OBS_SCENES.md). Ship both surfaces together after verification.

| Check | Required evidence |
| --- | --- |
| Command safety | Check the actual log and output for simultaneous Out, update versus Out, replacement guest, same guest retaken, changed sharing, lost answer, republish and reconnect. Exactly one stop for a successful Out and none for a stale refusal. |
| Three screens | Run rundown, Operate and Watch together with two tabs of one account and then two team accounts. Verify independent preparation, shared results, no extra sends and no hardware takeover. Repeat with delay, offline recovery and revoked access. |
| Interaction | Test mouse, touch and keyboard. Cut externally with focus held. Remove the top row while pressing another. Repeat with long and duplicate names, overflow, unknown sharing and a new Ready notice. |
| Layout and speed | Inspect 4, 8 and 12 cards at 1366 × 768 and 1920 × 1080 plus a narrow layout. Check scroll recovery, running clocks, no audio and the existing [12 × 5 limits](../obs-scene-operations/spec.md#ac-5-the-multiview-on-the-playout-page), including at most 50 ms added press-to-output time at the 95th percentile. |
| Operator rehearsal | In an isolated show, identify and remove the wrong guest within two seconds in 20 known-scope trials with zero wrong removals. Check the recording, the remaining logo and the other operator's selection. Time unknown-scope confirmation separately. |

Extend `scripts/multiview.test.mjs`, `scripts/dock-press.test.mjs`, `scripts/graphic-verbs.test.mjs`,
`scripts/scene-ready.test.mjs`, `e2e/playout-folders.spec.ts` and the configured command,
panel and Watch journeys. Check results on the real published output as well as the grid.
Roll back both operator entry points together. No schema, source URL or Bridge changes in release 1.

## Later releases

**2. Dashboard pins.** Use the [profile](../../../src/model/profile.ts#L57) and
[existing live controls](../../../src/components/home/ProductionPage.tsx#L5127).
A pinned graphic, a pinned function within its arrangement and a pinned rundown item
are distinct. Respect hidden controls and declared order. Try up to four actions with
overflow. Keep disabled positions stable and identify shared effects. Check parity with
the dashboard, including simultaneous score changes. No second pin editor.

**3. Direct local OBS indicators.** Validate early on an isolated OBS host. Existing
[OBS cue monitoring](../../../src/control/obsTally.ts#L21) follows Bridge-controlled
cues. It cannot identify every scene folder. Use the paired [Bridge](../../../cli/src/playout/adapters/obs.ts#L193)
and its [existing socket](../../../cli/src/playout/obsSocket.ts#L56). Today it subscribes
to General and Config only. The [scene read](../../../cli/src/playout/adapters/obs.ts#L377)
inspects direct browser sources. Match the trusted
production output URL and [scene parameter](../../../src/model/obsScenes.ts#L114)
together. Never match by name or bare folder ID. Inspect nested scenes, groups and reuse.
Keep full URLs local. Identify the actual Program and Preview names in the header.
Distinguish a unique scene match from a shared source used in several scenes.

Use red Program and green Preview with words. Keep red when the matched source is
hidden and show the warning. Keep both labels if the same scene occupies both positions.
Clear green outside Studio Mode. Source activity cannot prove unobscured pixels.
Label browser-source reports separately and clear unconfirmed direct marks on expiry.
No claim of a live stream. The graphics monitor is a reconstruction.

Use [OBS events and snapshots](https://github.com/obsproject/obs-websocket/blob/master/docs/generated/protocol.md)
and pause requests during collection changes. Verify cut, fade and stinger timing against
a recording before choosing transition markings. Do not assume both scenes are live at
transition start. Test 20 cuts in 10 seconds, a hidden source, a rename, OBS restart and
Bridge loss. Measure from the OBS event to the painted frame and separately from the visible
cut to that frame. Proposed local targets are 95% of cuts shown within 300 ms of
the OBS Program event and stale marks removed within three seconds of losing the feed.
Measure transition starts and ends separately. Test a long steady scene as well as loss.

**4. Remote indicators.** Plan for a second computer to see the same confirmed scene
information. No new cloud permission is authorised. Review publisher identity, read and
write permissions, data minimisation, revocation, stale messages, takeover and expiry
before selecting a transport. Preserve the [presence-only policy](../../../supabase/migrations/0068_live_topic_presence.sql#L52)
and its reporting limits. Test two networks, a conflicting publisher, access loss and
expiry. Aim for 95% of updates within one second of the original OBS event and removal
within three seconds of publisher loss. Remote controls must remain usable without this feature.
