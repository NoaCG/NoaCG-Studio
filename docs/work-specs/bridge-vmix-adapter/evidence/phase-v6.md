# V6 rules for timed vMix clip playback

V5 played or held a selected vMix file and reported its clock. V6 lets the operator trim it, control how it ends, and set its fades and level. This phase covers one already-supported media cue on a vMix player. Folder playback, Play next and sequence execution belong to V7.

## Baseline reproduction

On Windows at `6da76c942cc19136b67ed0235d8074733b129257`, the CLI compiled and the adapter played a plain Take through the existing fake TCP vMix. A trimmed Take, faded Take, gain setting, live change to Clear and faded Out each returned `unsupported` and sent zero new vMix functions. The adapter advertised only `state` for the target. This trace describes the baseline. The Program picture, Pause timing and +6 dB behavior need the separate vMix 29 checks below.

## Rules

1. A trimmed Take pauses the list and observes it stopped before appending and selecting. Native Loop is off for a Bridge-managed boundary. XML must show the requested stopped occurrence and a measured duration before seek. The interval must be nonempty and lie within that duration. A still keeps Hold and can fade on Take or Out. It cannot be given a trim or automatic Clear. After `SetPosition`, confirm that the same stopped occurrence settles at or after the requested in point and below the out point. A single acknowledgement or transient position never grants `Play`. A bounded second, different seek may advance by at most one 40 ms control frame when a seek settles just before the in point. A seek that remains unusable leaves the replacement covered and returns a failure. In the normal fake trace every `Running` sample starts at or after in. On native vMix the cover starts before selection and stays black and silent through a confirmed `Running` sample at or after in and before out. This also covers the native decoder reporting a lower first `Running` position after a stable paused seek. Prefix cleanup follows observed playback and keeps the latest confirmed occurrence if cleanup partly fails.
2. The clock reports the effective segment's start and length in seconds, with position relative to its start and within its length. Unknown timing can preserve presentation identity under V5 but grants no timed action. Studio accepts a nonzero start and an owned relative position on the V6 contract. V5 retains its zero-start checks. The effective Loop flag identifies a Bridge-armed trimmed Loop even while native Loop is off. An untrimmed Hold holds the native last frame and an untrimmed Loop stays under vMix control. At a trimmed out point, fresh evidence of that position grants Hold to pause, Loop to seek back, or Clear to remove. An untrimmed Clear observes `Completed` before removing. A confirmed Hold shows a stopped occurrence, Clear shows the empty list, and a Bridge Loop confirms its own rewind for that occurrence before updating the continuity checkpoint. For every automatic Loop or seeking restart that could expose pre-in material, use the same guarded stopped seek, black and silent cover and in-range `Running` proof as Take. A transient, rounded-back or rebounding seek never authorizes reveal or updates the trusted continuity checkpoint. Any other conclusive rewind follows the V5 ownership rules. Paused time does not count toward an automatic boundary.
3. One fade owns a player at a time. Fade-in starts at alpha zero and volume zero. One `SetVolumeFade` targets the cue level, and one `SetAlpha` per 40 ms control frame reaches 255. The vMix TCP API does not expose the output rate. The 25 Hz picture cadence corresponds to frames on the 25p fixture, with the requested wall-clock duration on other rates. Missed intermediate updates are dropped, and the endpoint takes priority over any missed update. Out fades from the current alpha to black and the actual native fader to zero. For automatic Clear, anchor the fade to the observed clip clock so it ends at the out point or native end. Arming Clear inside that window uses the remaining time. An exit fade takes over from an overlapping entrance. Black and silence precede removal. If Clear has less than 40 ms left while a conflicting native ramp is active, prioritize the boundary: black the exact held player and stop it there, unless it is already `Completed`. Replace the conflicting ramp with the measured minimum and confirm volume zero under the same guard before removing. If a scheduled fade to zero is still settling at the boundary, use the same black and stopped endpoint and wait for zero before removal. Report actual late removal when settling takes longer. Ordinary faded Out reports success after observing the empty list. All out remains a guarded cut.
4. Each Take applies its own gain, defaulting to unity. At or below unity the fader endpoint is 100 x gain^(1/4) and `SetGain` is zero. Above unity the fader endpoint is 100 and `SetGain` is 20 x log10(gain). An acknowledged `SetVolume` does not cancel a pending native fade. A later accepted action that must change the endpoint supersedes an active or uncertain native ramp with a measured replacement of at least 40 ms and waits for the new level to be observed where a safe start or end depends on it. A Take keeps its black or silent cover during a conflicting ramp reset. A Pause or ending change cancels its superseded frames and settles the level of the same held cue when it stops a fade out. A new fade to zero can take over directly. When ownership is unavailable the Bridge stands down. A native ramp already sent can still run for the remainder of its duration.
5. A live ending change acts on its exact expected instance and records the new end without playing the clip again. A trimmed ending replaces Bridge Hold, Loop or Clear. An untrimmed ending confirms native Loop and arms or disarms Clear. Pause suspends boundary work. Resume recomputes it from observed playback. A successful Out or Clear retires the occurrence. A stale action cannot affect a later Take of the same file. V6 uses explicit guarded wire forms for live ending and faded Out, so an older responding Bridge refuses the new operation before dispatch. With an older advertised Bridge the Studio still sends its guarded cut on normal Out. Existing V5 action forms remain available and can operate without starting V6 timed work.
6. An automatic step is bound to the Bridge session, exact port, player, generation and occurrence. After waiting for the same serialized mixer turn as foreground actions, check the generation and observe current native identity and the state needed for the send. Between complete XML reads a measured `XMLTEXT` predicate can attest exact GUID, list type, selected index, ordered file paths and relevant state, with one returned scalar. Automatic complete XML reads are capped at four per second per port. A changed media setup, changed occurrence or invalid, missing or ambiguous read grants no write. Unconfirmed or interrupted timed work disarms until an explicit accepted action obtains fresh authority. A refused or unknown write grants no automatic follow-up or resend. Closing or restarting Bridge drops pending work and never adopts timers from native state. Other ports and players retain their own work. Timed player writes are keyed player functions across product and fake traces. Program, Preview and transitions stay with the operator.
7. The vMix `/status` target capabilities advertise end, fade, trim and level. The cue editor uses those four capabilities to offer Clear, fades, trim and level, and Take and ordinary Out carry the applicable settings. An explicit Hold, Loop or Clear choice in the cue editor saves the setting and sends one guarded ending change only when the current V6 pairing owns that clip instance. An accepted change keeps the cue and clock anchor and records the new live ending. Other choices remain saved for the next Take. CasparCG and vMix overlay actions keep their existing paths.

## Native probes before implementation

The vMix 29.0.0.49 Trial ran in an owned blank 25p startup preset. Native XML identified two blanks, then one setup `AddInput` produced the stable new first-position Video List. It was already active. All later writes were keyed to that test player, and Program snapshots were reads. Two earlier boots accepted the private preset path but did not load its empty saved Video List. Those boots sent only XML. All runs restored `last.vmix` and `user.config` by SHA-256, and vMixService stayed running.

- `XMLTEXT` returned position and volume through the exact ordered-list XPath, including synthetic paths containing an apostrophe and ampersand. A changed index, path or count rejected the predicate with `XML Entry Not Found`. These observations support the compact guard. They do not identify an indistinguishable edit between observations. [vMix 29 TCP API](https://www.vmix.com/help29/TCPAPI.html)
- From native volume 100, the one-second fade reported 71.64 at 202 ms, 21.38 at 402 ms, 5.31 at 601 ms, 0.46 at 801 ms, 0.00026 at 1052 ms and zero at 1201 ms. The samples show a nonlinear volume curve. There was no sample at exactly 1000 ms. At +6 dB the tone's input meter rose from 0.122–0.127 to 0.254–0.259 with the same fader. `SetVolume 80` allowed the prior ramp to continue to zero. `SetVolumeFade` with 0 ms was refused and 1 ms acknowledged without reliably superseding it. Replacements of 20, 40, 80, 125, 200 and 220 ms each held the requested fader 80 (XML volume 40.96) past the old ramp. The rule uses 40 ms with measured settling. [vMix 29 Shortcut Function Reference](https://www.vmix.com/help29/ShortcutFunctionReference.html)
- The single-keyframe clip used a synthetic 8-second MP4 at 25 fps. After the second occurrence was selected and paused, `SetPosition 2040` reported 2040 at 3 and 24 ms and returned to zero by 42 ms. A separate covered diagnostic Play started at zero. Seeking again while Running also rebounded. With no earlier output exposed, the safe result for that failed seek is to keep the cover and refuse. The diagnostic hidden start does not belong to production.
- On a separate all-intra 25 fps MP4, paused positions 2001 and 2039 settled at 2000, and 2041 settled at 2040. On aligned seeks the decoder held 2040 or 2080 for 250 ms. One Play from the stable paused reading 2080 reported 2049 before advancing past 2080. The black, silent cover stays through an in-range Running observation. A separate control used a red marker before 2080 and green from frame 52. Its cover samples were black [2, 0, 2], and its first captured revealed frame after confirming progress was green [0, 255, 1].

## First implementation review and native findings

The first built candidate, `0066420ea4b9f38ea1d21937f86562f6a8523b2b`, held the 3600 ms trim at
3720 ms, a signed error of +120 ms. The last guarded position query went out 1 ms before Pause.
Its post-command state reads began at about +1, +78 and +120 ms. Program samples showed the prior
blue clip, black cover and green replacement. The red pre-in marker stayed out of the samples.
The candidate then stopped on native `SetGain` refusing the floating-point text `5.999999999999998`.
The settings hashes matched their originals and vMixService stayed running.

A separate native check found that `SetGain`, `SetVolume` and the fader part of `SetVolumeFade` accept
integer text and refuse fractional text, including `6.0` and `70.8`. Whole fader 70 gave XML volume
24.01%. The adapter rounds after applying the equations in Rule 4. The cue keeps its saved dB and
linear gain values. A verified short fade sends its requested duration. The 40 ms minimum applies
when superseding a pending native ramp.

The first product review found a shared timing and ownership gap. The repair preserves an unresolved
black cover on the native GUID across failed seeks and requires a newly confirmed Take to reveal it.
Every background write checks the captured root and peer identity, and samples the selected
position as the final scalar. A held trim can finish its fade while the clip is paused. A faded Out
also pauses a trimmed clip at its out point while the fade settles. Controlled fake traces cover
short Loop, a changed containing root, a rewind between reads, contradictory selection markers,
0/0 timing and the short-fade or conflicting-ramp cases.

The Windows owned fixture then ran the second candidate,
`ddff59d774152fdda9305fbb4e107952bd6ebe16`. Thirteen replacement snapshots showed the old blue clip,
eight black samples and the revealed green clip. Hold reached 3640 ms for an out point of 3600 ms.
The +6 dB tone rose from 0.126 to 0.255. From full volume, the one-second Out reached alpha zero
at 1005 ms, reported native volume 0.02073608 at 1003 ms and confirmed hard zero and a zero
meter at 1051 ms. Removal followed at 1092 ms. The private settings were restored by hash.

A second independent review reproduced an unsafe trimmed Resume, a newer nonzero scalar being
missed before Clear, and the entrance changing ownership on Loop, held ending changes or overlapping
replacement Takes. The revised lifecycle keeps the observed player presentation on the native GUID,
separate from cancellable, generation-bound playback work. Take, Loop and Resume share the guarded
trim start. Resume refuses a sampled position outside the half-open trim. A short Loop mutes the
verified player through its stopped seek and restores the captured mute state after an in-range
Running observation, carrying the same elapsed entrance. Ending changes preserve a held entrance.
Clear checks unique GUID, stopped state, boundary and any required audio zero in its final predicate.
An observed duplicate GUID fails the compact guard even if its other attributes differ.

A vMix 29 25p diagnostic sampled Clips, Audio with Audio Auto off, and an initially muted Clips
input. Keyed AudioOff held the routed master meter at zero through Pause, the settled 2080 ms
seek and covered Play. The original 1.8-second fader ramp continued in all three cases to volume
100. AudioOn restored sound where the input started unmuted. An originally muted input stayed
silent. An interleaved AudioOn was acknowledged immediately, while the mute-conditioned
XMLTEXT predicate rejected the changed state at 107 ms, after still accepting it at 79 ms.
The guard describes observed state, and vMix has no atomic compare-and-set. Both original
settings hashes were restored and vMixService stayed running.

Whole XML and compact XML can briefly disagree after Bridge removes its own confirmed prefix.
On `1eff5c53afb8064f2d94801b971fd5a96cb47a3c`, the complete native XML had the new sole
selected item while the compact index-only and both GUID-specific occurrence predicates still
missed. A key-only scalar saw the older position. Both complete occurrence predicates matched
on the later sample, about 339 ms after the native ListRemove acknowledgement. The checked
foreground handoff starts only after Bridge acknowledges its own selection or list removal
and complete XML proves the exact successor. A native not-found response can wait within
450 ms of acknowledgment, including each reply. Malformed or failed transport, another
native refusal, or a proved contradictory occurrence or phase ends the handoff. A trimmed
replacement remains black and muted through the handoff and needs a valid in-range
position before reveal or automatic work. A known accepted unmute can be reversed only
if fresh exact evidence shows the same occurrence is outside its trim.

On `a2556c6ed15b03f557e515267140e5f42929ab57`, 21 Program samples followed the old blue
clip through black to the green in-range clip. Hold stopped at the requested 3600 ms.
The +6 dB tone rose from 0.11246 to 0.25472. The one-second Out reached black at 1003 ms
and volume and meter zero at 1203 ms, then removed the list contents at 1219 ms.
A supplementary Loop attempt from an empty list stopped without Play, because an exact
compact read missed the newly selected stopped file just after the full reading confirmed
it. Both original settings files were restored by hash.

Each timed reveal requires the current exact playback phase and its intended audio level.
Fade-in proves hard zero while the captured mute is still in effect, and proves zero again
before dispatching its sole native ramp. A paused or completed restore binds the exact
frozen position that was observed. Ordinary V5 Takes continue to use their existing native
reads. An explicit faded Out reserves time to confirm the result within the original 7-second
request, refuses an impossible duration before replacing prior work, and expires at that
deadline even while its deferred turn is waiting. Automatic post-Take work keeps its
per-step deadline.

The foreground handoff also applies to gain-only Takes that use native cover, and to a
replacement that inherits cover or an interrupted ramp. Compact replies must arrive as
bounded, valid UTF-8 lines ending in CRLF. A malformed success or not-found reply grants
neither a write nor a retry. An interrupted exit follows one restore on current and
legacy Pause or Resume when its held occurrence is confirmed. A trimmed Resume proves
Running in range, finishes the intended fader reset while still muted and reveals once.
An ongoing entrance carries its original ramp. An originally muted Clip remains muted.

The first compact proof also covers an own SelectIndex from an empty list when that
Take needs compact evidence. A known stopped exit can survive the outgoing request
expiry as an observation on its original occurrence and mixer connection. A manual
Pause or ending change rechecks that same frozen state and position before taking
over the settled output. It captures mute before restoring the level when the
outgoing operation had only blacked the picture. An unresolved cover or a moved
stop grants no reveal. Both Resume forms cover and reset a stopped active exit
before Play, then prove Running and the intended fader before reveal. A trim at
its out point still refuses Resume. A caller requiring Running cannot substitute
a native Completed sample as authority for its reset.

A reveal commits the final exact native state, position and mute after its writes. Timed
Take, Loop and Resume attach their work to that evidence. A raw Running observation
while muted is provisional. The player can retain that selection after partial cleanup
without granting timed authority. A verified Bridge-imposed mute can be carried across
a refused level restore for the same frozen exit. An operator-imposed mute grants no
Audio Resume. On empty retirement the Bridge restores an affirmatively owned mute once
if still needed. An already restored route or an externally muted empty player needs
no write.

The covered Loop rechecks its boundary before setting alpha and before the separately keyed
mute write. A naturally completed clip can finish its original entrance on an ending change.
An interrupted fade retains its physical presentation even when an alpha write is refused after
the fader settles. A subsequent Take can reveal only its own confirmed occurrence.

## Routing rules refined after implementation review

A V6 cover checks the exact current mute against its latest known source before
blacking, muting, seeking or playing. NoaCG Audio requires an unmuted route or the
same occurrence still muted by the Bridge. NoaCG Clips preserves the operator's
observed mute. A fresh unmuted observation replaces an older route decision.

Only an acknowledged AudioOff followed by an exact muted reading establishes
ownership of the temporary mute. An unmuted reading, changed occurrence, media
folder or mixer connection retires that ownership. The Bridge can carry its
verified mute to the observed successor of its own acknowledged list edit in
the same action. The same proof governs empty retirement. An already open or
externally muted empty player receives no AudioOn. Timed playback reports
success and arms its clock only after rechecking its intended route on the
final native occurrence.

During an acknowledged covered list change, a readable state can show its exact
predecessor while the change is pending. The first exact successor carries the
temporary mute. A later predecessor, a third selection, a missing input or a
different type stops the handoff. A confirmed unmute retires its authority as soon
as the Bridge observes it, including while checking other state for the same
response. Compact absence remains bounded to the accepted observation window.

An initially hidden Take retains its exact selection for cleanup. Public state
uses occupied, unidentified player state until the Bridge verifies reveal or
dispatches a verified entrance. Before that point the selection cannot supply
a cue, instance, segment or automatic timer. A V5 Take observed playing retains
its visible identity if prefix cleanup partly fails.

Every valid full native snapshot records a confirmed unmute, a foreign or
missing occurrence, or a changed connection before any state, readiness or
media checks. An acknowledged list change admits its predecessor and successor
only for its own input. The pre-append Pause requires the same selection
throughout. A confirmed foreign occurrence, changed timed connection or
contradictory measured loop or duration retires the old timed instance. A
confirmed nonloop rewind over 750 ms compares against the highest trusted
position and retires the instance in either full or compact reads. Only an
own seek or reveal with positive confirmation rebases the nonloop checkpoint. Unreadable playback, 0/0
timing or loss of expected Audio mute readback disarms work and preserves the
passive instance and position checkpoint. A readable change from a frozen exit
state or position ends its restoration authority even if that state later
returns. An acknowledged live ending permits the planned Loop flag change.
The same sample still confirms the selection, duration, route, position and
any frozen stop. Exact compact witnesses check continuity before presentation
and transport writes, including faded Out and Resume. After its own acknowledged
seek, the Bridge carries the confirmed local position through covered Play
and reveal before committing the new checkpoint. Removal requires the same
exact stopped position as its final state and hard-zero check, when required.
An acknowledged list edit identifies its predecessor and successor. Append
and prefix removal keep the selected item's timing. SelectIndex can establish
a new clock and verified emptying retires the old one. A live Loop change uses
the previous verified Loop mode to check continuity until the accepted new
mode is observed. A verified native wrap can start the next nonloop checkpoint.
A guarded cut checks the expected instance again after its optional mute read
before removing the list.

## Verification, release and rollback

- Use the existing fake TCP server with a controlled clip clock and a reference trace based on the Rules. Check guarded wire skew, command order, settled and relative positions, native and Bridge endings, fade ownership and endpoints, gain reset, paused time, delayed and unknown results, the port read budget, and stale work queued before a later action. Include a loop seek that rebounds, and a Clear armed inside 40 ms during another native ramp. Record the configured and actual sound and picture endpoint timing and removal. Keep the browser check in the existing playout-cues journey and run it through the shared Windows queue.
- For the idle local vMix 29 Trial, use two synthetic clips with identifiable frame positions and a tone in a private startup preset already showing the player. Check GUI and port ownership first. Read Program snapshots around a replacement Take and a fade to black. Record Pause error from the requested out point, volume samples across a full-level `SetVolumeFade`, and the measured effect of +6 dB. The test sends no Program, Preview or transition function. Restore `last.vmix` and `user.config` by hash, and leave vMixService alone.
- Bridge 0.12.0 is the newest version on main and GitHub at this checkpoint. The intended release is Bridge 0.13.0 with operator notes at the top of `cli/BRIDGE_CHANGELOG.md` and incremental coverage in `docs/BRIDGE.md`. The independent checker verifies `release-bridge.yml` and the Windows download asset on the exact merge.
- Previous verified main SHA is `6da76c942cc19136b67ed0235d8074733b129257` (V5). Revert the landed change with `git revert -m 1 <V6 merge SHA>` through the merge queue. Release and tag records follow the separate Bridge release procedure. No migration is planned.
- At this checkpoint, the #1967 cf13 hold ended on 2026-11-09 at 19:50 UTC. #2285 is closed. Open #2573, #2569, #2552 and #2423 share no planned path. Recheck allocations, the hold and `sideEnds` against the actual PR files before queue admission.

## Portable continuation on 2026-12-06

The software continuation starts from `7e8223f34ec1e153e718270b66a38525f8acea96`.
Previous main for this candidate is `21ef49ed5f111e6eda271463726555ad17a40d24`,
which includes the #2947 and #2949 changes to the production page. The rollback
after landing is `git revert -m 1 <V6 merge SHA>` through the merge queue. The
V6 release candidate is Bridge 0.15.0. Main and the latest published Bridge
were 0.14.0 at reconciliation.

The independent Rules-first reassessment required three refinements. Record
usable occurrence evidence before checking the proposed action. An unreadable
full snapshot or an unusable timed position can disarm work while retaining the
passive instance and trusted position. A later matching observation alone
leaves automatic work disarmed. An accepted explicit Out continues to use its
own exact checks when another verb misses the stricter proof it needs to take
over the fade. Conclusive takeover retires the instance.

The production cue editor saves Hold, Loop or Clear and can send it through the
existing guarded verb for the exact cue, item, player instance and timed
pairing shown. Replies must advance the player's generation in the held
Bridge session. An accepted change preserves the cue and clock anchor.
After reload, a nonloop reading recovers the instance while leaving the live
ending unspecified. A new accepted choice gives the editor a live value.
The vMix editor and Take validation cap the level at +6 dB, and the Bridge
refuses higher gain before any mixer write. CasparCG keeps its +20 dB path.

| Software criterion | Cloud evidence |
|---|---|
| Trim, endpoints, fade and level, pause and resume, takeover and uncertainty | CLI TypeScript and 172 selected fake TCP and audio Bridge checks passed. The unreadable full snapshot case first reproduced an automatic Clear after authority became ambiguous. Full and compact cases now preserve the passive instance and require an explicit acceptance to rearm. The existing legacy Pause case verifies that a refused transfer leaves the prior guarded Out in control. |
| Live ending ownership and level validation | 82 Studio Node cases passed. The new reply checks first reproduced acceptance of a stale generation and a different Bridge session, then proved both are refused. The rendered editor scope case covers a same-cue replacement and a pairing change. |
| Normal production controls | Queue job `j-0003` passed three Chromium cases. The new journey verifies live Hold, Loop and Clear, reload recovery and invalidation during a pending reply. The earlier baseline `j-0002` exposed the missing live-ending dispatch. The CasparCG settings and #2909 timeline-keyboard checks also passed. |
| Independent verification and release | Final review, normal CI, configured selection, queue landing and exact-merge Windows workflow, executable and checksum remain separate checks. Real-vMix verification stays pending for the licensed host. |

`sideEnds` identifies `cli/package.json` as ending all measured groups.
The #1967 cf13 hold has ended. Recheck current allocations and hold status before
queue admission.

The first independent full-diff review assessed
`238f5c7eb2dfe0a28306b0987548242a0dfd6686` at grade B. Three state-rule failures
were reproduced before the repairs. A queued Pause, Resume, Out or All out retains
its authority when an Ending changes the same instance. A conclusive foreign
selection retires the old instance even when the playback state or duration
is unreadable. A steady-level trimmed Loop confirms its intended fader before
reveal, while an active entrance keeps its existing ramp. The portable release
number and work-record spec digest now match. The historical closeout remains
the prior evidence referenced by the record.

Studio production build job `j-0004` reached the worker's five-minute cap on
the first reviewed head. Its result is incomplete. CLI build, targeted Studio
checks and local browser verification are separate evidence.

After the review repairs, the Linux CLI build and release-notes checks passed.
All 175 selected CLI cases and 87 Studio playout Node cases passed. Studio
TypeScript and focused ESLint passed. Queue job `j-0005` passed four Chromium
cases, including the guarded live-ending workflow and legacy vMix media
transport. The changed-path gates passed 415 tests. The work-spec scope check
reports an open record with zero validation problems.

The next independent full-diff review assessed
`6234fcb9f93a0ec41d0420b7d5a6c679d9dd91ef` at grade B. A native rewind outside
the trim immediately after an acknowledged audio or picture reveal could leave
that presentation exposed. The Rules reassessment distinguished the strict
proof for continued playback from the fresh exact evidence required to reverse
only the just-acknowledged writes. With that evidence the Bridge restores its
cover in the same turn, then disarms or retires the occurrence. A foreign or
uncertain selection gives no authority for those corrections. An operator-muted
Clip keeps its audio route. Loop and Resume require the intended steady fader
once the entrance has elapsed, including when a native ramp is still settling.

The three-file Bridge regression run on `6234fcb9f` also found that a transient
empty selection with contradictory playback timing retired the passive V5
instance. Full reads now require credible timing to treat an empty list as
conclusive. A structurally known nonempty takeover remains conclusive when
playback timing is unreadable. The Linux CLI build and 24 focused fake-vMix
cases for these repairs passed.

A third independent full-diff review assessed
`e8871ace6ea5b81d196841bcb28303f77f49d495` at grade B. The three-file Bridge
run on that head passed 368 cases and skipped two. The reviewer found that
Pause or Ending taking over a stopped Out could leave a reveal exposed after
a native rewind. The repeated-family reassessment also located the first
audible and visible entrance writes and a below-in stopped phase that could be
admitted for restoration. These cases reproduced in the fake mixer before
the repair.

An admitted frozen stop may hold at or beyond trim out. A fresh exact sample
showing a different stopped position or playback state invalidates that stop,
including when it subsequently returns. A stop below trim in grants no restore.
The first audible entrance and the first visible frame require a fresh guard
after their acknowledged writes. On a confirmed unsafe position, the Bridge
reverses only the picture and audio writes that the failed reveal opened.
Picture correction preserves the operator's audio route. Audio correction
requires a freshly confirmed unmuted route. Ambiguous or foreign observations
grant no corrective write. The cue editor and Bridge guide explain the
seven-second verification window for manual Out and the Cut choice.

## First audible entrance on a trimmed Take

The independent full-diff review of `7005b830a623a48bbf818690f2b123b8988fd4bd`
returned grade B after three timed-presentation repair attempts. The owner
authorized one focused repair for the first audible entrance. On that exact
starting commit, the fake mixer lifted Bridge's temporary mute after the
last full read and before the exact compact mute read at hard zero. Bridge
sent the entrance ramp and returned uncertainty after a rewind. At 320 ms
the fader read 12 on an unmuted route with a 1,500 ms trim start. The
reproduction expected no ramp and exited 1.

When a trimmed Take needs its first audible ramp on an originally unmuted
route, the exact mute read at hard zero must still show the temporary cover
that Bridge can prove it owns. If that read shows an open route before
Bridge opens it, refuse the entrance and leave the observed routing and
zero fader alone. No ramp, positive alpha, instance or timer follows. An
originally operator-muted Clip keeps that mute and may run its normal
covered entrance. The existing frozen-stop and refused-write Rules still
govern later presentation corrections.

The fresh Rules reassessment `/root/v6_pretrim_once_rules` agreed on the
starting commit. The maintained fake TCP regression reproduced an unwanted
ramp on both Clips and Audio before the repair. With the new guard, both
players refuse the reveal after the mute is lifted and keep the exact row
at zero alpha and fader without any further native write. The ordinary
owned mute and initially operator-muted Clip cases still execute one ramp.
An unreadable exact mute still refuses the reveal. The Linux CLI build,
64 focused fake TCP cases, 87 Studio playout Node cases and 415 changed-path
gate tests passed. This uses the one authorized pre-trim repair beyond the
three prior timed-presentation attempts.

## Restore cover after a frozen frame moves

The independent full-diff review of `4dc4e692dfca58a61781a44fbf8b7e730ce7ed98`
returned grade B. The pre-trim entrance guard passed. In a separate stopped
Out takeover, moving the same paused occurrence from 1,600 to 1,550 ms
after Bridge revealed it left the picture and unmuted audio exposed even
though the restore returned uncertainty. Moving it after AudioOn alone
left audio open under black.

The owner authorized one focused stopped-frame repair. Fresh exact proof
that the same occurrence is still paused at a different in-trim frame
authorizes reversing this restore's acknowledged writes in the same mixer
turn. A positive alpha write permits reblacking. An acknowledged Bridge
unmute permits remuting only when a new exact sample proves the same paused
occurrence is still at the witnessed frame with an unmuted route. Each
correction needs its own fresh proof. A return to the original frame, a
state change, a foreign selection or an unreadable sample grants no in-trim
follow-up. The Bridge preserves an operator's mute decision and stops after
the first refused or uncertain corrective write. This exception leaves the
normal frozen endpoint and out-of-trim rules in force. It grants no fader,
transport or timer action. The existing identity rules and uncertain restore
result still apply.

Fresh Rules reassessment `/root/v6_stopped_once_rules` agreed on the starting
commit. The maintained fake TCP cases reproduced the missing corrections
before the repair. With the new proof, Pause and Ending both restore cover
after a frozen Out moves, using only the acknowledged alpha and audio writes.
The tests also cover an operator-muted Clip, a missing or foreign witness,
drift before the first or second correction, and first-write refusal or
uncertainty. The unaffected frozen endpoint and pre-trim entrance cases
passed. The Linux CLI build, 83 focused fake TCP cases, 87 Studio playout Node
cases and 415 changed-path gate tests passed. This uses the one authorized
stopped-frame repair after the pre-trim repair and the three prior
timed-presentation attempts.

## Recheck the selected clip before a guarded cut

The independent full-diff review of `cd1b7aae5363023b4bac952667944fb91bfbf6f8`
returned grade B. The stopped-frame and pre-trim repairs passed. On that exact
starting commit, the fake mixer switched to a replacement clip on the same
input during the optional mute read after Pause. The mute query found no match,
but the saved playback instance still matched. Guarded Out sent `ListRemoveAll`,
reported success, and removed the replacement.

For an instance-guarded cut, the final native read after Pause and all optional
work must positively confirm the same resolved stopped player and the exact
occurrence bound to the expected instance. A missing, invalid or foreign reading
grants no removal. The existing continuity and V5 timing rules still apply.
A definite takeover retires the old instance. An unreadable observation
disarms timed work and preserves passive identity where continuity allows it.
A positive same-clip result permits the cut when an optional mute read misses.
Only verified mute ownership authorizes restoring audio on an independently
confirmed empty input. A refused or uncertain destructive write ends the action
without another write. The final read bounds the observation to the cut in the
same mixer turn. The native API still allows an operator change between them.

Fresh Rules reassessment `/root/v6_guarded_once_rules` agreed on the starting
commit. The maintained fake TCP regression reproduced the removal on that
source. After moving the ownership read, a replacement during or after the
mute probe, a missing or invalid final reading, and a clip running again all
block removal. The same stopped clip still cuts after a mute miss. Confirmed
mute restoration follows a separate empty input read. The refusal, unknown
removal, V5 untimed, stopped-frame and pre-trim cases also passed. The Linux
CLI build, 104 focused fake TCP cases, 87 Studio playout Node cases and 415
changed-path gate tests passed. This uses the one authorized guarded Out repair
after the pre-trim and stopped-frame repairs and the three prior
timed-presentation attempts.

## Verify the replacement before changing its level or starting it

The independent full-diff review of `66d89bd1513a75e27b3e68e1a77bcf603fd1da42`
returned grade B. Guarded Out passed its new cases. A gain-only replacement
that native vMix refused at SelectIndex left the old clip playing at +6 dB,
up from unity. A covered untrimmed replacement also sent Play to a different
selection when the selected list changed while media files were being checked.
Both cases reproduced on the exact starting commit with the fake mixer.

Take applies the incoming cue's level only after a fresh exact selection read
confirms the successor. A refused or unconfirmed selection leaves the level of
a visible predecessor alone. A covered Take can first prepare black and hard
zero as required for safety. It still waits for the selected successor before
applying the cue's gain. After file checks and earlier acknowledgments, the
next ownership-dependent write needs a fresh exact native witness. This
applies to the existing player's auto-next setting, predecessor Pause and
append, loop and alpha, protective zero, selection, the successor's gain,
fader and Play, prefix removal, and the final restore or ramp. A covered
SelectIndex and untrimmed Play require current mute and hard zero on the
exact occurrence. vMix does not return alpha in its native state. Picture
cover relies on Bridge's acknowledged black. A foreign or unreadable witness
grants no Play or subsequent effect.
Originally muted Clips stay muted. The existing V5 timing fallback, temporary
mute handoff and bounded observation rules still apply. A refused or uncertain
command stops the attempt without a repeat. These are native observations and
acknowledgments in one mixer turn, with the same observation-to-write gap as
the other keyed functions.

Independent Rules review `/root/v6_take_once_rules` agreed with corrections
that made the write boundaries explicit. The maintained fake TCP cases
reproduced both defects before the repair. Refused, uncertain and unconfirmed
selection now leave the visible predecessor's level alone. Successful
replacement writes level on the verified successor. A foreign selection,
lost mute, raised fader or missing or malformed proof after the file check
stops the covered entrance before Play. The valid covered and operator-muted
cases pass. The Linux CLI build, 159 focused fake TCP cases, 87 Studio playout
Node cases and 415 changed-path tests passed. This uses the one authorized
replacement Take repair after the guarded Out, stopped-frame and pre-trim
repairs and the three prior timed-presentation attempts.

## Carry playback continuity through replacement stages

The independent full-diff review of `84c335e07cc1eabd77a5e535e907ddfe2ca592e0`
returned grade B. The two replacement repairs passed. A provisional covered
selection read at 2,000 ms then rewound to 100 ms during media verification.
It still acquired gain and Play, opened cover, returned an instance and armed
work. A second trace rewound from 1,500 to 200 ms during a prefix reread. The
read retired the instance, but the stage still sent ListRemove. Both cases
reproduced on the pinned source with the maintained fake mixer.

The first positively observed successor after an acknowledged SelectIndex
carries its own measured position into media verification. The position is
provisional until verified playback permits publication. Subsequent exact full
and compact observations apply the same nonloop rewind limit and keep the
highest measured position, including the full fallback for a delayed compact
view and the first Running sample before another file check. A confirmed
rewind stops later level, Play, presentation, cleanup and timer actions. A
0/0 reading contributes no measured point. A new accepted SelectIndex starts
its own checkpoint. After an intentional seek, verified in-range Running
rebases that checkpoint. Native Loop keeps its existing wrap rule.

Each prefix read must still recognize the same instance and playback generation
after reconciling its own observations. Measured paths need current timing and
routing proof. Only an acknowledged prefix change can carry the occurrence
to the next list. Retirement or the loss of needed proof stops cleanup and
success publication. The last prefix also needs fresh proof after its file
check before a visible Take can report success. A visible partial Take can
retain its verified passive state while that state remains supported by the
observations.

Independent Rules review `/root/v6_rewinds_once_rules` agreed with corrections
that made the post-Play and final-prefix checks explicit. The maintained fake
TCP cases failed on the pinned source. The repaired build sent no dependent
write after the two reported rewinds or after the later-prefix rewind. The
post-Play and last-prefix file checks also refused stale publication. Normal
progression, the rewind tolerance, the confirmed Bridge seek, native Loop and
the gain-only 0/0 path passed. The Linux CLI build, 171 focused fake TCP cases,
87 Studio playout Node cases and 415 changed-path tests passed. A focused
16-case boundary run also covered the added post-Play fault. This uses the one
authorized rewind repair after the replacement Take, guarded Out,
stopped-frame and pre-trim repairs and three prior timed-presentation attempts.

## Confirm Ending and Resume after the last file check

The independent full-diff review of `1d444f0110eac8100224c89020233dd08f379934`
returned grade B. Both Take rewind repairs passed. A post-acknowledgment media
lookup could still invalidate the observation used by guarded Hold to Clear
and guarded untrimmed Resume of a paused Clear. A rewind from 2,000 to 100 ms
or a foreign replacement during that lookup returned the old instance as a
success and armed Clear. The next state read retired the instance.

An acknowledged Ending or Resume requires a fresh native read after the last
file or media-folder lookup before Bridge commits the ending, returns success
for the instance or arms work. That read must positively confirm the same
resolved occurrence and generation, continuity, expected phase, native Loop
and required route. An established native Loop can still wrap as the
acknowledged change is first confirmed. The final read uses the resulting
Loop and continuity point. Resume must confirm Running and any active trim.
A stopped Ending must keep its exact frozen frame. Passive V5 0/0 and an
operator-muted legacy Audio Ending remain supported without timed authority.
Media scope must still agree with the checked occurrence. Covered recovery
requires positive proof before its own guarded writes and fresh confirmation
of its resulting presentation. Semantic ending and timer state follow that
proof. A missing, changed or failed scope or native confirmation returns
uncertainty and grants no further write or timer. A definite takeover or
rewind retires the instance under the existing Rules.

The fresh Rules reviewer `v6_ending_resume_once_rules` returned **AGREE WITH
CORRECTIONS** before product edits. The maintained fake reproduced all four
stale successes on `1d444f01` (exit 1). The repaired focused CLI run passed
128 cases (exit 0), including both actions with rewind, replacement, timing,
phase, route and folder faults, plus continued playback, native Loop and
passive 0/0 controls. The Linux CLI build, Studio typecheck and focused lint
passed. The focused Studio run passed 87 cases, the changed-path gate passed
415, and Chromium job `j-0013` passed four cases (all exit 0).

The wider CLI selector also picked up a Take diagnostic assertion (AC-9).
Its 129 passes and one failure gave exit 1. The isolated assertion failed
with the same uncertainty message on pinned source and the candidate. The
expected diagnostic advises Clear or Out. That Take path was outside this
Ending and Resume repair. This is one additional owner-authorized attempt
after the rewind, replacement Take, guarded Out, stopped-frame and pre-trim
repairs, and three earlier timed-presentation attempts.
