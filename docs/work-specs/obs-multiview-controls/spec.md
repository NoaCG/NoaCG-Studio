# Operate OBS scene graphics from Multiview

Research and proposed plan, 17 December 2026. Baseline `d039f4e9f`. No product change or launch.

## What the operator should be able to do

Desk is on Program. Match is in Studio Mode Preview. The guest name on Desk is wrong.
Press **Out** beside the guest name under Desk. The name disappears, the station logo stays,
Match stays selected and OBS stays on Desk. Prepare the replacement in NoaCG, then press
**Take**. When OBS cuts to Match, the borders change and the controls stay under the pointer.

Keep three facts distinct throughout the view.

| Question | Answer on screen | Source of truth |
| --- | --- | --- |
| Which scene has OBS selected? | Red **OBS Program**, green **OBS Preview** in Studio Mode | A fresh reading from the paired OBS instance and a confirmed scene match |
| Which graphics have I put up? | Named cues, On or Off, plus separate link health | NoaCG's production session and published scene membership |
| Which controls am I operating? | Selected name, check mark and cue list | The operator's own selection, unchanged by a cut |

Program describes OBS's composition even when streaming is off. A red frame cannot prove a
source is visible, connected or unobscured. The monitor draws graphics over transparency.
No video capture, OBS scene switching, source visibility changes, streaming controls, new
command channel or change to overlay mode. The normal cue Preview remains separate.

## What exists and what is missing

- [ProductionPage](../../../src/components/home/ProductionPage.tsx#L5406) already selects the
  rundown folder from the monitor or its title. This can change the target of rundown shortcuts.
  [Multiview](../../../src/components/home/Multiview.tsx#L96) has no selected appearance, cue
  buttons or pins. The [separate tab](../../../src/components/home/MultiviewPage.tsx#L35)
  intentionally watches only. Its frame still gets a pointer cursor from the
  [shared styles](../../../src/styles/playout-dashboard.css#L1098).
- The existing red and amber frames reflect [browser source activity](../../../src/output/sceneScope.ts#L52).
  An active source indicates Program. Visible without active suggests Preview. The
  [scene rows](../../../src/control/obsSceneRows.ts#L98) combine instances into one position.
  Reused sources, transitions and multiple machines break the assumption that one source
  identifies one scene. The list of scenes seen previously is history.
- [Reports are limited](../../../src/control/presenceGate.ts#L26) to three per page in 30 seconds.
  A [real OBS walk](../obs-scene-operations/spec.md#L762) saw roughly 25 seconds of delay after
  repeated cuts. Recolouring those frames alone would give a misleading impression of certainty.
- [The Bridge](../../../cli/src/playout/adapters/obs.ts#L193) already reads the main Program,
  optional Preview and scene list from OBS. [The app](../../../src/control/playoutLink.ts#L1946)
  validates that snapshot. [The socket](../../../cli/src/playout/obsSocket.ts#L56) subscribes
  to General and Config only. The grid has no fresh feed of those scene names or confirmed match
  from a NoaCG folder to an OBS scene.
- [The published grid](../../../src/control/multiview.ts#L92) already accounts for pending
  membership changes. [The Live dock](../../../src/components/home/LiveDock.tsx) has fixed Take,
  Out and Ready actions. [The dashboard](../../../src/components/home/ProductionPage.tsx#L5128)
  already resolves live actions against the graphic's on-air cue. Reuse these paths.

The [original scenes run](https://github.com/NoaCG/NoaCG-Studio/issues/2445#issuecomment-6825771186)
records nine phases passed and a final real-show rehearsal outstanding. Related open checks
include [dock repaint after Out](https://github.com/NoaCG/NoaCG-Studio/issues/3377) and
[focus across an external cut](https://github.com/NoaCG/NoaCG-Studio/issues/3383). Recheck
those cases when sharing controls. Neither report establishes a current grid defect.

## Delivery order

### 1. Keep the existing link and add an operator tab

The production team wants to split work across two open sessions of the same rundown.
Put **Watch** and **Operate** side by side in Playout. Keep the existing Copy link action
clearly attached to Watch. Use one grid component with optional operator controls.

| Entry | Who uses it | Behaviour |
| --- | --- | --- |
| Watch, existing `#/multiview/<id>` | Director, confidence monitor | Same signed-in, published, [watch-only contract](../obs-scene-operations/spec.md#L287). No Take, Out, publishing, operator or output announcements, playout keys or hardware control. Remove the misleading pointer cursor. |
| Operate, proposed `#/operate/<id>` | A second operator or a dedicated full-screen station | Open a separate tab running a compact production page, as the Live dock does. Same access checks as playout. A link alone grants no rights. |
| Embedded grid | Rundown operator | Same controls within the current session, with the rundown and cue Preview available. |

Use the [router](../../../src/app/router.ts#L100) and [production page entry](../../../src/App.tsx#L427)
for Operate. Keep the watcher free of the command handlers. Each operator tab owns one session
and one log reader. Share the confirmed graphic state, rundown changes and control profile.
Keep selection, local preview, focus and open panels independent. Follow changes across browsers
as the [dock](../../../src/components/home/ProductionPage.tsx#L852) does. Reconcile published
membership when a teammate publishes. Never publish or take over Companion just by opening.
Keep the existing single hardware responder and explicit handover. Hide editing and global
shortcuts in the compact layout. Disable sends on lost access and until current state is known.

Use the existing [per-graphic revision check](../../../src/control/seqSend.ts#L1). If two people
change different graphics, both should succeed. If both act on the same revision of one graphic,
the first accepted change wins. Show the other operator what changed, refresh and require a new
deliberate press. Never retry a stale intention or lock the whole show to one operator.

**Pass when** a rundown operator prepares and takes a guest while a second operator takes
the scoreboard in another browser. Both see both changes without a reload. Neither loses selection.
A Watch tab follows both, sends nothing even on double-click or key press, and never claims
the panel. Repeat with two tabs of one account and two team accounts, then revoke access,
republish and reconnect. Verify that opening Operate alone emits no playout commands.

### 2. Put the right Out button within reach

- Click a scene name or picture to select it. Enter or Space on its focused button does the same.
  Keep the existing rundown selection in sync. Consume the key once. Never send a folder command
  from selection. Keep the target of any enabled shortcut visible in full screen.
- Reserve a compact row under each monitor. Show named **Out** buttons for one or two local
  cues when they fit. In a crowded scene, **On (3)** opens the named list in one click. Keep
  pinned cue shortcuts where space permits. Put Out in a fixed column. One click for one local
  cue, at most two for any local cue in a crowded scene. Never guess which cue to stop or put
  a Take or another cue under a pressed Out. Leave recently used controls disabled in place.
- Use one stable detail area below the grid or beside it on wide displays. Show every cue in
  rundown order, including cues also in this scene. Give each a **Preview** for the local NoaCG
  picture, **Take** to show it and **Out** to remove it. Only enable valid actions. Preview must
  leave every output untouched. A Take in an off-air scene changes what will appear on the next cut.
- An action on another card leaves the prepared cue alone. Bind scene, cue, graphic, action and
  live identity at press time. Recheck at dispatch. A cut never retargets a press. If the cue was
  replaced, refuse the stale press. Use [dockPress](../../../src/control/dockPress.ts) and the
  existing verbs, including Sending, refusal reason, Not confirmed, reconciliation and Stop sending.
  Keep health separate from command acknowledgement. Never claim OBS displayed a logged command.
- Use the published picture and account for saved differences. Block a pending new membership
  from taking in that scene until carried. Keep a safe Out for a still-carried cue if its live
  identity can be verified. Otherwise say why it is unavailable. Preserve local rehearsal,
  layer conflicts, permissions, stale-session restrictions and held joins.
- A cue in two scenes is one cue. Show the affected names before a shared action, including
  memberships still published. For a shared Take or Out require a second, explicit press naming
  the scope, such as **Out in Desk + Match**. Cancel it if the target, membership or risk changes.
  For a reused browser source, say **All uses of Scores** when destinations cannot be enumerated.
  Keep shared actions out of the one-click local shortcut. Separate copies provide independent
  control. No global All out, scene mute or blind folder toggle.

**Pass when** the opening graphics drill works without Bridge, a double press cannot invert an
action, and a second operator replacing the cue during a press cannot lose the replacement.
Shared changes are explicit and reach each affected monitor once. A cut, a selection or a
resize sends zero commands, preserves card order and keeps running clocks running.

### 3. Bring pinned actions and Ready to the monitor

Read [the existing profile](../../../src/model/profile.ts#L57). Prioritise explicitly pinned
visible functions in their arranged order. Keep names, legal states, disabled reasons and
feedback. A pinned graphic can expose its remaining live controls in the detail area. A pinned
folder or cue shortcut does not grant permission to fire all its actions. No second pin editor.

Show a small stable strip under the relevant monitor, for example **Home +1** and **Away +1**.
Keep overflow and complex choices in the detail area. Use the existing live selection and
action dispatcher even when another cue is being prepared. Label shared effects on pins.
Keep the cue list and Out reachable at narrow sizes and with long translated labels.

Offer [Ready](../../../src/control/sceneReady.ts#L163) in the selected scene with the exact
changes it will send. Ready restores base graphics and removes on-demand graphics. Preserve
the second press for Program or unknown across affected scenes, invalidate on changes and
report partial success. If observations disagree or may be stale, require confirmation.
Keep Ready physically separate from Out.

**Pass when** a pinned score changes once on the correct graphic without moving selection,
hidden functions stay hidden, and the same action from dashboard and grid produces identical
commands. Test two cues of one graphic, disabled controls, changing pins, no pins, lost
acknowledgement and an OBS cut during Ready. A long label or new Ready notice moves no target
under a held pointer.

### 4. Add exact OBS Program and Preview as an optional improvement

Prove the reading early with a paired Bridge and two scenes. Ship graphics controls independently.
This intentionally extends the [earlier scope](../obs-scene-operations/spec.md#L427) to read
OBS state. Keep the existing paired connection and authentication. The
[OBS protocol](https://github.com/obsproject/obs-websocket/blob/master/docs/generated/protocol.md#getscenelist)
supplies Program and Preview in one snapshot, with Preview absent or null outside Studio Mode.
OBS documents [WebSocket setup and password protection](https://obsproject.com/kb/remote-control-guide).

1. Use one read per production view, independent of card count. Start by measuring the existing
   status read for correctness and cost. Avoid repeated health, version and canvas requests on
   every cut. For fast updates, add Scenes and UI subscriptions to the existing Bridge session.
   Refresh on `CurrentProgramSceneChanged`, `CurrentPreviewSceneChanged`,
   `StudioModeStateChanged`, rename, collection change and reconnect. Seed from
   GetSceneList, resynchronise after interruptions and discard responses from previous sessions.
   Expose a bounded, authenticated read of the latest pair with a freshness check. Renew freshness
   only on a successful OBS read, even during long holds on one scene. Stop watching
   when unused. Test the Bridge and app protocol together, including older Bridges.
2. Show the actual names in the header even for an OBS scene with no matching folder.
   Suggest unique exact name matches during setup. Confirm the association before framing a card.
   Keep it local to this pairing, production and scene collection. Prefer scene UUIDs when
   available. Revalidate names on older hosts and clear ambiguous or deleted matches. Never infer
   a match from history, never map a shared collection automatically, never overwrite a playout target.
3. Give confirmed matches a visible red Program or green Preview frame with text, above the
   rendered picture. If the same scene is both, retain red and both labels. With Studio Mode off,
   clear green. Give other cards a neutral frame. Keep the unassigned graphics card distinct
   from OBS Program. Show a separate warning when the mapped scene is Program but its source
   is missing, hidden or behind.
4. On loss or expiry remove authoritative marks. Keep the source report as a separately labelled
   fallback, such as **Source on Program**, **Source visible** or **Unknown**. Never use a delayed
   source report to overrule a direct OBS scene reading. Keep existing conservative safety checks
   for shared graphics. No new cloud relay, credentials in links or browser connection to OBS.
   An unpaired second operator or director screen gets source information only.
   For an already paired Watch screen allow only a passive read, with no automatic setup
   or target changes. If that cannot stay passive, retain source labels there.

**Proposed pass criteria** on a local paired host are 95% of observed changes drawn within
500 ms and expired marks cleared within two seconds of a lost feed. Measure before committing
to the transport. Verify initial load without a cut, 20 rapid cuts, fades, Studio Mode on and off,
identical Program and Preview, renamed and unmatched scenes, shared and hidden sources, a second
OBS instance, reconnect and a collection switch. Compare against OBS itself. Trace zero OBS
write requests. If freshness cannot be demonstrated, keep source labels and defer exact borders.

## Verification and release

Extend the existing Multiview, dock press, scene Ready, pin and fake OBS tests. Cover the
production grid in `e2e/playout-folders.spec.ts`, the shared link in
`e2e/configured/multiview-tab.spec.ts` and two clients with a published test show. Assert command
identities and counts as well as pictures. Check an opaque graphic, keyboard and touch, narrow
and full-screen layouts, 1, 4 and 12 cards, and scroll out and back. Preserve the existing
[12 × 5 performance limits](../obs-scene-operations/spec.md#L274) and record outliers.

Release steps 1 and 2 together, then pins and direct OBS readings separately. Rehearse on an isolated OBS profile
before enabling direct readings. Run the opening drill with the mouse stationary during an
external cut and inspect the actual recording. Update [the operator guide](../../OBS_SCENES.md)
with the distinction between source, scene and cue, including what still works without Bridge.
The existing dock and rundown remain usable throughout.
