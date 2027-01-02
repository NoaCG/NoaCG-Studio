# Basics, phase 1: adding from the plus menu

Since 2 January 2027 the tiles are a list where several are ticked and added in one write: picker-rules.md says what
a press does, how the write is decided and where the files come from, and wins over A2 and A4 where they differ.

High risk class: it writes to a show that may be on air. Rules, what stays, and the cases that are tested.

## A1. What a Basics graphic is

`SavedGraphic` gets one optional member, `basics`: `{ id, v }`, the graphic's id in the set ("name") and the
version of the set. It is written when a tile adds the graphic and never changed or guessed later. A graphic
without it is the user's own, whatever its name. Copying a show keeps it, and so does Undo after a delete
(`PoolGraphicIdentity`, `addAgainDrops`). An export and an import do not: installing a pack builds new records,
and phase 5 decides what the starter show needs there. An older tab keeps it unread.

## A2. A press on a tile

One checked write (`patchShowChecked`), so all of it happens or nothing. It reads the show as stored, not as
drawn. "As stored" is this browser's copy: two computers pressing at the same moment can give two graphics,
which the next press handles by taking the first, and a team's merge may move one to a free layer.

1. The show has a graphic with this `basics.id`, and it is not an OBS scene's copy: one cue is added on it,
   through the function every new cue goes through (`putNewCue`), with the values of its fields. The graphic
   is not written: not its design, its name, its layer, its place, its link. With more than one, the first.
2. It has none: the graphic and one cue are added. Name: the set's own, or the next free one. Layer: its
   place in the set's order, or the next free one above it, else `nextFreeLayer`. No library link. The graphic
   passes the same check as every other that enters a show (`validateProductionTemplate`), and its `designAt`
   is its `savedAt`.
3. Score and Timer, when a cue on that graphic exists, one on an OBS scene's copy included: nothing is written,
   and the first such cue is selected.

The new cue goes where `addShowCue` puts one: into the folder that is open for new cues, refused with the
same words when that folder may not take it, else at the end. It is selected, unless the press had to wait for
the graphic and another cue or folder was chosen meanwhile: the next Take stays that one's. Nothing is sent
to the output, and the selected cue is not taken.

## A3. No name stands for a Basics graphic, or for one of the user's

- `poolPlacement`: a graphic with `basics` is replaced by nothing that arrives by name. A library graphic
  with the same name gets a free name.
- `resolveSavedGraphicDoc`: a graphic with `basics` and no library link has no library record, so it brings
  no saved entries and no pack mark from a library graphic that happens to share its name. `buildPanelSpec`
  has a fallback of its own by name, for the entries that a publish carries, and it leaves such a graphic out.
- Signing in can give the graphic a library link (`adoptShowChecked`). From then on it has both, and it is
  replaced through that same link only: Update from the library works on it, a name never does.
- Known limit: a tab from before this change does not know `basics`, and adding a library graphic "Name" there
  replaces it as it replaces any other.
- The other places that match pool graphics by name for replacing are listed in the pull request, each with
  its answer.

## A4. Where the graphic comes from

`/packs/basics/<id>.noacgpack.json`, one graphic each, read by the pack reader (`parsePack`), so what a pack may not
bring a tile may not bring. It is fetched after the page is idle and kept by the browser. A press waits for
it, at most 8 seconds, then says "Could not get Name. Check the connection and try again." and writes nothing. While it waits
the tile cannot be pressed twice. If the show was closed meanwhile, nothing is written. A graphic that is
already in the show needs no file, so its next cue works with no connection.

## A5. What stays as it is

What is on air, on every output: an output prepares the new graphic beside the ones it shows. The production
page's own Program monitor loads its graphics again when a show gets one more, as it does for "Graphic from
library...", so the first press of a tile redraws it; the next presses do not.

Also the same: the preview, except for the new selection; the rundown's order; the entries of the menu and
their keys; `addGraphicToShow` for every caller there is; publishing. A published show is changed by the
add exactly as by "Graphic from library...".

## A6. Cases with a test

| Case | Expected |
|---|---|
| User's own "Name" in the show, press Name | two graphics; the user's is byte for byte the same |
| Basics "Name" there, add a library graphic "Name" | two graphics; the Basics one the same |
| Basics "Name" there, a library "Name" with saved entries | no entry offered on the Basics one |
| Basics "Name" edited, renamed and moved to layer 7, press Name | one more cue; all three stay |
| Its last cue deleted, the graphic still there, press Name | a cue on it |
| Score with 3 to 2 on air, press Score | no new cue, the score stays |
| Name on air, press Name | output and Program get no command, nothing is loaded again |
| Press twice in one frame, the graphic fetched | one graphic, two cues |
| Press while another cue is selected | the new cue is selected, the other stays where it was, not taken |
| Basics "Name" and a library "Name" with entries, published | the panel offers no entries on the Basics one |
| Basics "Name" deleted, Undo | `basics` is back |
| No connection, the graphic already in the show | one more cue |
| A folder open that plays clips in order | refused with that folder's words, nothing written |
| Layer 50 taken by the user's own | layer 51 |
| Credits added first, then Score | credits in front |
| Only an OBS scene's copy is left | the graphic is added again |
| No connection, never fetched | the words of A4, nothing written |
| Published show: add, Take | seen in the output while another graphic stays up |
| Older tab saves the show | `basics` is still there |
| A Basics graphic with a library link, that library graphic added again | replaced through the link, `basics` stays |
| Another cue (or folder, by reading only) chosen while the press waits for the graphic | that one stays selected |

The published show, the case with no connection and the older tab were walked by hand on a local stack, where
the older tab is a save that hands on what it does not know. The rest have tests: `scripts/basics-tiles.test.mjs`,
`scripts/add-again-drops.test.mjs` and `e2e/playout-rundown-feedback.spec.ts`.

For phase 5: `installPack` into a show that is there (nothing does that today) finds the pack's graphics by
name after placing them, so it would take a Basics "Name" for its own. It has to go by the ids it placed.
