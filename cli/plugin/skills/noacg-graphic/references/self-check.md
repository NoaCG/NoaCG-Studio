# Check what was asked, and a fresh look

Two checks for before you say a graphic is done. **Check what was asked** is for a request with
several parts: more than one graphic, live actions, or a list of wishes. For one simple graphic the
skill's own loop is enough. **A fresh look** runs only when the user, or the app you work in, asks
for an independent check ("have someone else look at it", "double-check it").

A picture counts only once you have OPENED it. Some hosts do not show you the pictures of a tool
answer: they save them, and the answer holds a file path or a marker such as
`[Resource offloaded to file:///.../media_0.jpg]` for each one. Open every one of those files with
your file reading tool. If you cannot open a picture, that part is not checked: say so.

## Check what was asked

1. **List it.** Before you build, or now if you have not, write what the user asked for in
   `asked.txt` beside the package folders, never inside one: a line for each thing, in the user's
   words. Every graphic, text, language, live action, place and size, brand element, and anything
   they said NOT to do. Leave out ideas of your own. For a change to an earlier graphic the list is
   the change, and "nothing else changed".
2. **Test each line** and write beside it what showed it:
   - a text or a look: open the `onair` frame of `noacg validate <dir> --screenshots <new folder>`;
   - a text the operator changes: the `stress` frame, and the longest, an empty and an accented
     value with `noacg screenshot <dir> --data f0="..." --out <png>`;
   - an action: `noacg screenshot <dir> --event <a> --event <b> --screenshots <new folder>`, every
     action asked for, in the order a show presses them. "Refused" and "not tested" are not a pass;
   - graphics that are on air together: shoot one with `--background video --out a.png`, then the
     next with `--background a.png --out ab.png`, back to front. Nothing may cover what must be read;
   - "nothing else changed": compare with the files as they were before.
   Each line is then **works**, **wrong** (what you saw) or **not tested** (why).
3. **Repair in at most two rounds.** Copy the package folder aside first. A round is: fix every
   line that is wrong, validate, then test those lines again and open the `onair` and `stress`
   frames again, since a fix can break its neighbour. If a round made the graphic worse, put the
   copy back.
4. **Stop after the second round.** Keep the better version. A line that is still wrong is reported
   as it is, and that graphic is `NOT READY: <why>`. The other graphics are delivered as usual.
5. **Report** in the user's words: what works, what is wrong, what was not tested. Never write "all
   checked" over a line that has no picture or answer behind it.

## A fresh look

Whoever made a graphic sees what they meant. A fresh reviewer sees what is there.

1. **Get a reviewer who was not here**: a subagent or a new session that starts WITHOUT this
   conversation. Not a copy of you that remembers it. If your host has none, say that the graphic
   had no independent check; do not play the reviewer yourself.
2. **Give it three things**: the user's request word for word (every message that changed it, but
   nothing private), the package folders, and the pictures as files: the `onair` and `stress` frames,
   `presses.jpg`, and one frame over `--background video`. Do NOT give it your reasons, your list
   of what you fixed, your doubts, or your own verdict.
3. **Ask it this**, with the paths filled in:

   ```
   You review broadcast graphics somebody else made. Change nothing.
   The request, word for word: <request>
   Pictures: <paths>. Graphics: <folders>.
   Open every picture before you judge it. Do not read the sources.
   For each thing the request asks for: is it there, is it right, which picture shows it?
   Then as a viewer: what would you not air, and in which picture do you see it?
   If a picture you need is missing, name it. Do not guess.
   Answer with a list, the worst first. If nothing is wrong, say so.
   ```
4. **Weigh each finding yourself** against the picture it names. A real one is a line that is
   wrong, and is repaired within the same two rounds, not in extra ones. A matter of taste the user
   did not ask about goes in your report, not into the graphic.
5. After repairs, a second look goes to ANOTHER fresh reviewer with the new pictures, at most once.
   Tell the user what the reviewer found and what you did about it.
