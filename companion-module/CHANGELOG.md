# Changelog - NoaCG Companion module

What changed in each release of the module, written for the operator deciding whether to import the new file. The release workflow in the NoaCG Studio repository puts a version's section on its GitHub Release page and refuses a version that has no section here.

To release, move `version` in `package.json`, write its section at the top and land that on NoaCG Studio's `main`: the landing publishes it. Changes not ready to release wait under `## Unreleased`, which releases nothing and holds up a release until they are moved into a version.

Write a section the way you would tell an operator what they get by importing again: what was wrong or missing, what it does now, and anything they have to do. No pull request lists, no usernames, no internal names.

## Unreleased

What to do: import the new file. Your pairing and keys stay as they are. This needs a production page opened after the update of January 2027, so reload a page that has been open longer.

- The pages of your dashboard are keys. The presets have a new section, **Dashboard pages**: every button of every page, and one set of keys for the page that is open on the deck, with two keys that turn it. A key shows what its button shows, a figure included, and a press of it is a press of that button.
- Arrange a page in NoaCG and the keys follow. For half a second after a key became another button, a press of it is refused, so nothing goes out that nobody has read.
- On a page that is *Preview first*, a key puts its cue in Preview and turns green. **Take**, **Out**, **Update**, **Next**, **Re-take** and **All out** are buttons of a page too, so a Take key can send what you have looked at.

## 0.5.0 - 2026-12-26

What to do: import the new file, then drag the presets onto your keys again to get the new look. Your pairing stays, and keys you leave as they are keep working.

- A key the page would not run now no longer shows grey words on the full on-air red or selected green, which were hard to read (grey OUT on red when Take is refused with the Bridge down, for example). Such a key now goes a darker red, green or amber, with light grey words.
- With a One-by-one folder part way through, the Take key reads NEXT and the name of the cue a press puts on air, in red words while part of the folder is on air. It used to read TAKE and the folder's name, whatever was up. A press is refused if the next cue changed after the key was drawn. This needs a production page opened on or after 6 December 2026, so reload a page that has been open longer; on an older page the key reads as before.

## 0.4.1 - 2026-11-24

The first release of this work: 0.4.0 was never published, so this is the version to import after 0.3.0.

What to do: import the new file. Your pairing and keys stay as they are.

- The module now reconnects by itself after every kind of failure. Before, it stopped for good when Companion started before the network was up, when pairing hit a network error, or when NoaCG answered something unexpected, and only saving the connection again brought it back. Now it keeps retrying, after 1, 2 and 4 seconds and then every 8 seconds, until it connects. Only a revoked panel key stops it, and the connection then says "Panel key revoked. Pair again."
- When NoaCG changes its access key, the module notices and finds NoaCG again by itself, instead of showing offline until a new download.
- The module tells NoaCG every 15 seconds that it is running, with its version. The production page's header now says "Companion connected" in green only while it hears from Companion, "Companion not seen since" a time when it does not, "Panel key refused, pair again" in red for a revoked key, and "Companion needs an update" for a module too old for the production. A module from before this one keeps working, and the page asks for this update.
- While it reconnects, the module looks for NoaCG once at a time, so a slow network does not pile up searches.
- A panel key NoaCG refuses now stays shown as refused on the keys and in the connection, instead of turning into "no operator page" a moment later.
- When NoaCG is older than this module and cannot take its check-in yet, the module keeps working and asks again every 5 minutes, so the green "Companion connected" appears by itself once NoaCG is updated.

## 0.3.0 - 2026-11-05

What to do: import the new file, then drag the **Take** preset from **Show control** onto your Take key again, and the **Take a cue now** preset onto any key of that kind, so they show the new words. Your other keys keep working as they are.

- The Take key now says what its next press does: OUT on red when it takes the selected cue or folder off air, TAKE and the selected name when it takes a cue, also with another cue on air (on a One-by-one folder that name is the folder's, and the press takes its next cue), PREVIEW in the page's preview-first mode, and FROM THE TOP when a One-by-one folder has reached its end with no graphic up.
- The **Pinned graphics** section always shows. Before, it stayed hidden until you pinned something; with nothing pinned it now says to pin a graphic's live controls on the open production page to get them here. **Cues** does the same before a page answers.
- The cue keys follow the usual way of working: a **Select a cue** key picks the cue, then the Take key airs it. Select now comes first, and the section says how the other two differ. **Take a cue** is now **Take a cue now**, and it reads TAKE on the key, or OUT on red while its cue is on air, so it does not look like a Select key. A folder no longer offers one, because a folder could never be taken that way. **Trigger a cue** is now **Play now, keep selection**. What a press does has not changed.
- A pinned score banner offers one set of controls: its own +1 and -1 keys, which play the point on air, and no longer a second key that moves its number the same way with nothing playing. A number keeps a key only for a step no action covers, like the -1 that corrects a goal on the football strip. To correct a figure silently where no key is left, add a **Graphic action** with its number and **Step**. A number's key already on your deck keeps working. This needs the production page from 2026-11-05 or later, so reload an open page; an older page still offers both.

## 0.2.0 - 2026-11-04

The first release you can download yourself, from the NoaCG Downloads page. The module runs a production from a Stream Deck or any Companion surface: Take, Out, Next, cues, the server clip clock and the live controls of a pinned graphic, with what is on air, what is selected and what is allowed shown on the keys.

In Companion 4.3 or later, open **Modules**, press **Import module package** and choose the file, then pair it from the production page's **Setup** menu. If you already imported a 0.2.0 file by hand, this is the same module with only its install help changed, so you do not need to import it again.
