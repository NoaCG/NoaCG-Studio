# Operate OBS scene graphics from the multiview

**Status** Being built. Extends [OBS scene operations](../obs-scene-operations/spec.md); its Watch
tab (AC-6), overlay mode, source links and Live dock stay as they are.

## The show we must be able to run

Desk is on OBS Program. The wrong guest name is up over a station logo. One operator is preparing the
next cue on the production page. A second one, on Operate with another scene picked, presses **Out**
beside the guest on Desk. Only the guest goes. The logo, both operators' selections, the Stream Deck
and the OBS scene stay as they were. The second operator looks at the replacement on their own
PREVIEW and takes it. A third person on the Watch tab sees both changes and can send nothing.

## Owner decisions

- Take and Out stand on the separate Operate page only (2026-12-23). The production page's pictures
  are too small for them and stay as they were. Watch links stay passive, with no control switch in
  them.
- Operate shows the whole rundown beside the scenes, not only the picked scene's cues (2026-12-23).
- One press takes a graphic off, with its known reach on the button. No confirm, also when it is in
  several scenes (2026-12-23): a second press costs seconds when something wrong is up.
- Operate goes live before text corrections are added to it, and before the check on a real OBS
  (2026-12-23).
- An Out refused because something changed needs a new press. It is never resent by itself.
- Red is the scene on OBS Program, green is OBS Studio Mode Preview, both with words.
- Pins come after the first release.

## Derived choices

- **Only a click on a picture scrolls the rundown.** Nothing on air, and no other operator, moves a
  Take under the pointer.
- **One fixed row per published graphic, dim while it is off.** Showing only what is on air would
  need held slots, refill rules and "is it safe to move yet" detection. A row that is always there
  needs none of it: an Out is in the same place every time.
- **Picking a cue previews it.** Operate has no separate Preview button. Take and Out keep fixed
  places on the cue's row.
- **An Out is bound to the cue its row showed when the press began**, and the server still refuses a
  press older than what it overtook. Scene, version and reach are not bound: a press names a graphic,
  and the graphic is what goes off.
- **The Program card has rows too**, for graphics in no scene. Without them they could not be
  operated from the scenes at all.
- **The text on Operate is the production page's own draft and its own Update and Next**, not a second
  editor: the same rules decide what is sent and what is still unsent.
- **No playout keys in Operate**, as in the Live dock: a second screen where SPACE airs something is
  how two operators collide.
- The room for rows is what the scenes need, at most four. The rest scroll in the card.

## Acceptance

### AC-1: The wrong graphic goes off with one press under its scene

On Operate, each scene card and the Program card has a row and an Out per published graphic. The row is live only
while its graphic is on air, and stands in the same place on and off. An Out selects nothing. In
several scenes the button says so ("Out in 3") and its title names them. Layer: Node test for the
rows, journey in `e2e/playout-folders.spec.ts`.

### AC-2: A show runs from Operate

`#/operate/<id>` shows every scene, and beside them PREVIEW, the rundown's graphic cues in order
with Take and Out, Ready, and All out. Clicking a scene brings its cues into view, and picking a cue
of another scene marks that scene. The page opens on the scene of the cue PREVIEW shows. PREVIEW draws a cue
over the scene that is picked. The window never scrolls at 1366 × 768 and above. Layer: Node test for
which cues stand beside the pictures, journey in `e2e/playout-folders.spec.ts`.

### AC-3: Two operators, one air

A Take or Out on either page shows on the other, and the selections are their own. An Out held down
while another cue of its graphic goes on air sends nothing and says why. A page level with the log
after a publish stays level, with no reload. Layer: configured suite, `multiview-tab.spec.ts` and
`command-sequence.spec.ts`.

### AC-4: Operate takes nothing over

It never publishes, never claims or answers the panels and Stream Decks, and announces no output.
Layer: configured suite, `multiview-tab.spec.ts`.

### AC-5: The rows cost nothing on air

The limits of [the multiview's cost](../obs-scene-operations/spec.md#ac-5-the-multiview-on-the-playout-page)
still hold with the rows drawn: at most 50 ms more from press to output at the 95th percentile, with
12 scenes of 5 graphics. Layer: `e2e/instruments/multiview-cost.ts`.

### AC-6: It holds on a real OBS

On an OBS host: cut between scenes while pressing Out and Take from Operate, with the graphics read
off OBS Program itself. Needs the owner's computer.

### AC-7: A wrong text is corrected without leaving Operate

The text of the cue on PREVIEW stands under it, with **Update** and **Next**. Typing changes nothing on
air. Take airs what was typed; Update sends it while that cue is on air, and stands out until it is
sent. A correction made on either page shows on the other. A field that live data fills is named, not
typed. The block keeps its height, so no Take or Out moves when another cue is picked. Layer: journey in
`e2e/playout-folders.spec.ts`, two pages in the configured suite, `multiview-tab.spec.ts`.

## Later, in this order

1. Pins and live numbers from the production's own dashboard, with no second pin editor.

## Faster OBS marks (owner, 2026-12-23: "Fix it now")

On a real OBS, nine cuts in 15.5 s left wrong or double Program marks for up to 15 s, because a
scene link had only its three Presence calls in 30 s to report with. The same calls carry its word
that it ran a command, so a Take after quick cuts could read "did not confirm". Combining the links'
reports only stretches that limit, so a cut has a road of its own.

- F1. A scene link hands every change of where OBS has it to the server, which broadcasts it to the
  pages on the production's live topic. The database stays the only broadcaster (migration 0171).
- F2. Presence carries the same position in its ordinary turn, at most one call in 10 s, and no
  longer goes ahead of a confirmation. A page that joins later or misses a broadcast reads it there.
- F3. Within one load of a link, its latest change wins, so a late or repeated message never moves a
  mark back. A reloaded link starts again.
- F4. A send that fails, a broadcast the server could not write, and a server without the function
  fall back to an urgent Presence call, which F1 replaces. So does an open operator page from before
  the broadcast, for as long as it is open.
- F5. Nothing here changes what is on air, the log or how a command is sent.

- [ ] AC-8. In a signed-in browser with two scene links, nine cuts 1.7 s apart each move the Program
  mark to the right scene, and off the other, within 3 s.

## Non-goals

Switching OBS scenes, showing OBS video, toggling sources, editing graphics or publishing from
Operate, and new team roles.
