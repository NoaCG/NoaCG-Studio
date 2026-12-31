# Changelog - NoaCG Bridge

What changed in each NoaCG Bridge release, written for the operator deciding whether to download
the new one. The release workflow puts a version's section on its GitHub Release page under
"What changed", inside the page `cli/BRIDGE_RELEASE.md` describes, and refuses a version that has
no section here (`cli/scripts/release-notes.mjs --bridge`).

NoaCG Bridge and the NoaCG CLI are two products for two audiences, built from one package. The
Bridge has its own version, `bridgeVersion` in `cli/package.json`, and it moves only when the
Bridge changes; the CLI's number is its own business. Moving `bridgeVersion` and writing its
section here at the top is the release: the build refuses one without the other. Changes not
ready to release wait under an `## Unreleased` heading, which releases nothing.

Write a section the way you would tell an operator what they get by downloading again: what was
wrong or missing, what it does now, and anything they have to do. No pull request lists, no
usernames, no internal names, nothing about how the program is built.

## Unreleased

NoaCG Bridge gets newer versions by itself. When one is out, the Playout settings and the page that opens
with the Bridge offer Update. The Bridge you run goes on as it is: the new version is used the next
time you start it, from the same file you always open. If the new version does not start, the Bridge uses
the last one that worked. "Update NoaCG Bridge automatically" in the Playout settings does the pressing for
you, once a version has been out for three days. It is off until you turn it on. Before a new version is
used, the Bridge checks that NoaCG made it. After this version you normally do not need to download
NoaCG Bridge from the website again.

NoaCG Bridge now works from Safari on a Mac. Pair opens a small window from the Bridge. Leave it open; you can
minimise it. If you close it, the Playout settings and the production page offer it again.

Out pressed just after your own Take on CasparCG no longer stops another person's clip. Before, for a
second and a half after your Take, Out stopped whatever was on that layer. Now it does so only until the
Bridge has seen your clip there, normally within half a second.

## 0.20.0 - 2026-12-28

Out leaves another person's clip on, on CasparCG. Before, Out pressed just after someone else had
taken a clip on the same layer stopped that new clip. Now the Bridge first checks what is on the layer.
If another clip is there, it stays on, and the page takes its own mark away. If CasparCG answers too
slowly to tell, Out stops the layer as before, unless another Take there is still waiting for its
answer. All out and Clear slot still clear whatever is on. Update NoaCG Bridge on every computer that
presses Out, and reload the NoaCG page there.

Starting NoaCG Bridge a second time now says that one is most likely already running, instead of a
technical error.

Run with `--measure <file>`, it now ends with exit code 1 when the file is too short, silent or has no
sound, so a script can tell that there is no loudness to read. It was 0 before.

The page you pair on now shows what it found on this computer by itself, so the Bridge window sends you
there instead of asking for the address of a CasparCG server. For something on another computer, press
Enter its address there.

## 0.19.0 - 2026-12-26

A cue in the rundown can now change the scene in OBS on this computer, with a stinger or another
transition you already have in OBS. Add it with + Add, OBS scene change. Set a stinger's file and cut
point in OBS first. Only such a cue changes a scene. OBS keeps its own transition for the changes you
make there, and a Take is refused while OBS is still changing scenes. Tried on OBS 32.2.2.

The Bridge window now also says that vMix and OBS on this computer connect by themselves. Before, it
only told you to enter the address of a CasparCG server.

## 0.18.0 - 2026-12-24

On Windows, NoaCG Bridge can now read an Excel, CSV or text file on this computer for your graphics,
and again each time it is saved. Firefox can then link a file too, and Chrome and Edge no longer ask for
permission again after a reload. The NoaCG page that uses this follows shortly after this release: you
then press Local file… in Connect data… as before, and choose the file in the window the Bridge opens.
The Bridge reads only files chosen in that window, up to 1 MB, and never changes them. This has not been
tried yet with a workbook open in Excel, or with a file on another computer.

On a slow disk, vMix could refuse a Take right after a clip with a level or a fade, with "Bridge could
not confirm the saved vMix setup". Play next could stop for the same reason. Both now go on while
the Bridge saves.

NoaCG Bridge can now press a button in Bitfocus Companion for a Companion cue, so a mixer, camera or
router you already control there can follow your rundown. It first checks that the button is still the
one you picked, and presses nothing if it was moved or renamed. This works with no change in
Companion. To see its buttons as pictures when you pick one, open Settings in Companion and turn on
"Enable Button Subscriptions API" under Satellite; that also lets other programs on your network press
any of its buttons.

## 0.17.1 - 2026-12-24

NoaCG Bridge now stops as soon as you press Ctrl+C. Before, it could keep running while a browser still
had a connection open to it. If a cue is just being sent, it finishes that first, for up to
eight seconds. Press Ctrl+C again to stop at once.

When the renderer page of an OGraf server is not open, a Take now says that the renderer is not
connected, or has no such place, and that nothing was sent.

## 0.17.0 - 2026-12-24

A cue can now send a MIDI message, so a lighting desk, a sound desk or another MIDI device fires from
the same Take as a graphic. In the rundown, choose + Add, then MIDI cue, and pick one of this
computer's MIDI outputs. It sends Note on, Note off, Control change, Program change, or a Show Control
command (Go, Stop or Resume). To reach another program on the same computer, use a virtual MIDI cable
such as loopMIDI.

MIDI gets no reply, so SENT on the cue means this computer handed the message over, not that the
device acted on it. Press Send test and look at the device before a show. On macOS and Linux, a message
the system refuses can still read as SENT. This has not been tried with a real MIDI device yet, and
sending from Linux is untested.

If you use no MIDI cue, nothing changes. CasparCG, vMix, OBS and the other cues work as in 0.16.0.

## 0.16.0 - 2026-12-24

The Bridge is ready for cues on an OGraf server, which NoaCG Studio gets in a coming update. Until
then nothing changes in your rundown.

It can now tell the page what a graphic's fields are, what is loaded on each layer of the server, and
which of it was taken from NoaCG. Update and Next reach only the graphic NoaCG took, never one another
controller put in its place. Next does not put a graphic back on air after Out. Out works after the
Bridge has been restarted, and when the server cannot say what is on the layer. A Take that fails says
whether the graphic before it is still on air. This is tested on SuperFly.tv's ograf-server, not yet in
a live show.

CasparCG, vMix and OBS work as in 0.15.1.

## 0.15.1 - 2026-12-23

On vMix, an in point or fade that does not fit a WMV or MP3 file, or a file on a slow or sleeping
disk, is now refused before the clip on air stops. In 0.15.0 that clip had already stopped. If a file
with an in point or a fade does not open within about five seconds, the Take is refused, the clip on
air plays on, and the disk is usually awake when you press Take again. A file that opens but whose
length cannot be read, such as a damaged one, still plays, and is still refused only after the clip
before it has stopped if its settings do not fit. The media list also shows the length of WMV, M4V
and QT files. This is tested against a simulated vMix, not yet on a real one.

A letter such as ä, å or 日 in a cue's text could, rarely, go on air as broken characters when the
text reached the Bridge in two pieces. It now stays whole.

The Bridge is better at playing graphics on an OGraf server. Tables, numbers and switches reach the
graphic as they are, instead of as text. A renderer with nothing on air can list its layers. A Take of
a graphic the server does not have leaves the one on air in place. This is tested on SuperFly.tv's
ograf-server, not yet in a live show. NoaCG Studio does not offer cues for an OGraf server yet, so
nothing changes in your rundown with this part.

Play next and folders that play through stay off for vMix. They have only been tested against a
simulated vMix.

## 0.15.0 - 2026-12-22

The Bridge can now drive OBS on the same computer, through OBS's own WebSocket server. It reads
the server's port and password from OBS's settings, so there is nothing to type. A portable OBS
keeps its settings in its own folder: start the Bridge with `--obs-config` and that folder. After
pairing, the NoaCG page connects to OBS by itself, Settings > Playout has an OBS section, and a
production's Playout panel can put its output on air in an OBS scene and take it off. This is tested
against a simulated OBS, not yet on a real one.

The first Load to vMix could show a moment of black over Program while vMix started the new
Browser input. Load now waits until that Browser has started opening the NoaCG output, and gives
the page a second to draw, before putting it on the overlay. If vMix has not started opening it in
time, nothing goes on air and Load asks you to remove the new Browser in vMix and load again. This
fix is tested against a simulated vMix, not yet on a real one.

NoaCG Bridge can now send the HTTP cues of the NoaCG rundown: one web request (GET, POST, PUT,
PATCH or DELETE, with an optional body) to a media server, show controller or any device with a web
API. Each Take sends it once and shows the device's answer, for example 200, or the error it gave.
A repeat of the same press is never sent twice, and nothing is re-sent by itself. HTTP cues follow
the OSC cue's rules: this computer, your studio network and VPN addresses only, unless the Bridge was
started with `--allow-public-osc`, which now covers both kinds. Redirects are not followed, and a URL
may not hold a user name or password.

The Bridge can now play a vMix clip from an in point to an out point, fade it in and out, end it
by holding, clearing or looping, and play it at its own level. Set them on the cue in the NoaCG
rundown. A fade goes to and from black, because NoaCG Clips shows one clip at a time. An in point
or fade that does not fit the file is refused, and the clip on air plays on. If the Bridge cannot
read the file's length within two seconds, as on a slow disk, or cannot be sure of it, as with a WMV
or MP3 file, that refusal comes only after the clip before it has stopped.

These clip settings are tested against a simulated vMix, not yet on a real one. Try them on a clip
before your show. If you use them, tell us how they worked with **Feedback** on the NoaCG home page.

The Bridge can now play a list of vMix clips or audio files one after another, and loop back to
the first after the last: Play next. At each file's out point, or its end, the Bridge selects the
next file in NoaCG Clips or NoaCG Audio and plays it. If vMix refuses the next file or the
connection drops between files, the list stops there, nothing is sent again, and the Bridge logs
what vMix shows: usually the file that ended, holding where it ended. NoaCG Studio does not offer
Play next for vMix yet, so nothing changes in your vMix rundown with this version.

## 0.14.0 - 2026-12-04

When CasparCG takes longer than four seconds to answer a Take, which can happen while it opens a
very large file, the Bridge now says the clip may still start and asks you to check the output
before taking it again. If the clip was set to clear or to play the next clip at its end, it also
says that ending was not set. Before, it said the server did not answer, and a second Take
restarted the clip once it was already playing. When such a clip then starts, the Bridge
recognises it as the one it was asked to play: the page shows it on air, you can change its ending,
and a still set to Fit is named as itself.

CasparCG can fail to play a file whose name has spaces or Nordic and other special letters, and
the playout picker already warns about such a name. It now offers **Copy as** with the safe name
beside the warning: Bridge copies the file under that name into the same folder, shows how far it
has got, and the picker then lists the copy, selected and ready to add. The original file stays
as it was, so cues that use it still play.

The copy needs the server's media folder linked in **Settings > Playout**. Bridge never writes over
a file: it refuses when a file of that name is already there, and says why. The Windows user Bridge
runs as must be allowed to write to the share.

## 0.13.1 - 2026-11-21

Measurements and waveforms now leave out a sound track that CasparCG does not play, such as a
commentary or audio description track, so Normalize sets the level for the sound that actually
airs. Before, a file with such a track could be measured too loud or too quiet.

The media folder check no longer says the folder is linked when the server could not list its
files; it says the folder was not checked. A waveform two pages asked for at once is no longer
stopped when one of them closes.

## 0.13.0 - 2026-11-20

Download this version to use the waveform timeline and Normalize with a CasparCG server. Both need
Bridge to read the server's files, and the version before this one cannot.

First link the server's media folder. In **Settings > Playout**, type the folder as this computer
reaches it over the network, for example `\\PLAYOUT\media`, and press **Link**. The line under it
says whether the folder holds the server's files, cannot be reached, or refused this Windows user.
Bridge keeps the folder with the server, so every browser paired with it uses the same one.

Then, in a clip or audio cue, **Advanced > Timeline** shows the file's waveform with two handles
for the part that plays, and **Normalize** sets the cue's level so it plays at the production's
loudness target (-23 LUFS unless you choose another under **Setup > Normalize audio**), never
letting the loudest point go above -1 dBTP. A cue can now play up to 20 dB louder than before (the
limit was 6 dB), so a quiet file can be brought up to the target. Normalize has not yet been
checked on a real server, and says so.

Bridge reads sound with a small audio reader inside the exe: an audio-only build of the free FFmpeg
program, under its LGPL licence. Its licence, its exact source and how it was built are attached
to this release. To check a recording's loudness yourself, run the exe with `--measure <file>`.

NoaCG Bridge can send OSC (Open Sound Control) messages to a lighting desk, show controller or any
other device that listens for OSC over UDP, for the OSC cues coming to the NoaCG rundown. Each Take
sends one message; a repeat of the same press is never sent twice, and nothing is ever re-sent by
itself. It sends to this computer, your studio network and VPN addresses. Start the Bridge with
`--allow-public-osc` only if a device you control is reached over the public internet; OSC has no
password. Broadcast and multicast addresses are always refused.

## 0.12.0 - 2026-11-14

You can now take clips, stills and audio from the NoaCG rundown into vMix. In **Settings >
Playout**, use **Choose folder** to point Bridge to the media on your vMix computer. Open the
production in NoaCG, switch on **vMix via Bridge**, and add a cue with **From vMix**. On the first
Take, Bridge creates the **NoaCG Clips** or **NoaCG Audio** Video List input for your vMix setup.

While a clip or audio cue is playing, NoaCG shows the time left. Reloading the production can
find a clip that this running Bridge started for that cue. If something else takes its place in
the player, the cue row shows **replaced on the server**. Pause, Resume and Out apply to the
playback instance that was on the cue.

Download and start Bridge 0.12.0 between broadcasts. Let the vMix operator route the two inputs
as needed. NoaCG leaves Program and Preview under their control.

## 0.11.0 - 2026-11-08

You can now load a production's graphics into vMix from NoaCG. Start vMix and NoaCG Bridge
on the same Windows computer, pair your browser, then switch on **vMix via Bridge** in the
production's Playout panel. **Load** puts the production's Browser input on an overlay.
**Unload** takes that input off with the overlay's transition. Settings > Playout shows which
vMix is connected and lets you choose the overlay. NoaCG uses the highest available by default.

The Playout panel shows **Source unverified** when it sees the Browser on an overlay because
Bridge cannot read its current page. You can still **Unload** it. Before using **Load** again,
check the Browser in vMix, unload it if needed, and remove it when safe. If another input is
on the overlay when you Load, NoaCG asks before replacing it. The vMix operator controls
Program and Preview.

If you save the Browser input in a vMix preset, start Bridge on the same port before opening it.
If you start Bridge late, reload that Browser input in vMix. The Playout panel tells you which
port the Browser needs.
If two copies of Bridge are open, use the one already controlling vMix. A second copy can still
run CasparCG or OGraf.

Download and start this Bridge between broadcasts. The vMix connection first shipped in
[Bridge 0.10.0](https://github.com/NoaCG/NoaCG-Studio/releases/tag/bridge-v0.10.0).
This update also includes the fixes in [0.10.1](https://github.com/NoaCG/NoaCG-Studio/releases/tag/bridge-v0.10.1)
and [0.10.2](https://github.com/NoaCG/NoaCG-Studio/releases/tag/bridge-v0.10.2).

## 0.10.2 - 2026-11-06

After a CasparCG restart, the production page puts its output back by itself, but only if it
noticed the server was gone. A background tab, which the browser checks only about once a minute,
could miss a quick restart and take the empty slot for one somebody cleared on purpose, so the
output stayed off until someone pressed Load. The Bridge now keeps watch on its connection to each
CasparCG server and tells the page when that connection was lost, so the page knows a restart from
a clear even when it missed the outage itself.

Download the new Bridge from Downloads, replace the old file and restart it between broadcasts.
No setup or server changes are needed. An older Bridge keeps working as before.

## 0.10.1 - 2026-10-30

A malformed request from another program on the same computer could briefly pause the Bridge
before it refused that request. This update keeps that check quick, so other requests can
continue normally. Connections, saved servers and playout controls keep their existing behavior.

Download the new Bridge from Downloads, replace the old file and restart it between broadcasts.
No setup or server changes are needed.

## 0.10.0 - 2026-10-24

**Ready for vMix.** NoaCG Bridge can now drive vMix on the same computer as well as a CasparCG
server: it puts the NoaCG output on a vMix overlay channel and reads back what each overlay
channel holds. The studio page will offer vMix as a playout system in a later update; until then
nothing changes for you, and CasparCG works exactly as before. If your studio moved vMix's TCP
API away from its usual port 8099, start the Bridge with `--vmix-port` and that port.

**Its own version number.** NoaCG Bridge's number no longer follows the NoaCG CLI's, so it moves
only when the Bridge changes, and the Downloads page offers one Bridge: this download.

## 0.9.0 - 2026-10-06

**Pictures keep their proportions.** The selected picture cue now offers Fit and Stretch.
Fit centers the complete picture with opaque black bars and is the default. Stretch fills
the frame when you deliberately want to change the proportions. Changes apply at the next
Take, and Out/Clear removes the complete picture from its own slot.

Update the Bridge to use Fit with CasparCG 2.5 or later. An older Bridge is identified in the
cue editor and readiness status, so a Fit request cannot silently play stretched. PNG/JPEG
and standard HD/UHD channel formats are supported. Unsupported formats report the problem
before replacing the current picture; Stretch remains available through the native producer.

**Clip names keep their spaces.** A file with a space before its extension could play normally
but lose its countdown and Out controls. The Bridge now keeps the exact filename reported by
CasparCG, so it continues to recognize the cue it started. The original media needs no renaming.

**Stop/Clear empties the requested slot.** Immediate recovery now clears both playing and queued
media, including a clip started outside NoaCG. Other channels and layers keep playing.

## 0.8.1 - 2026-10-03

**Playout settings can read your server's channels.** NoaCG Bridge now asks CasparCG which
channels it has and which video mode each uses. Playout settings shows those modes, warns if a
saved channel is missing from the server, and Add channel offers the next channel the server
really has. Reading the channels changes nothing on air. With an older Bridge, or a server
that cannot report its channels, the channel list works as before.

**A playing clip can change how it ends.** The Bridge can now change a looping clip to hold,
clear, or play the next clip without starting it again. The clip finishes its current loop,
then follows the new ending. This works with CasparCG 2.3 and 2.5. The studio page will send
these changes in a later update; until then, changing At the end applies at the next Take,
as before.

Download the new Bridge to read your server's channels and be ready for changes to a playing
clip's ending. Your saved servers and channels stay with you; there is nothing to set up again.

## 0.8.0 - 2026-10-02

**Your studio's channels are remembered too.** NoaCG Bridge now keeps, for each CasparCG server, the
channels with the names you gave them, where NoaCG's own output plays and which channel new media
starts on. A second browser, another account in its own browser profile, or a browser that forgot
everything opens with the same setup after pairing, with nothing typed again. If one laptop is used
with two CasparCG servers, each keeps its own channels: pick the server and its setup comes with it.
The setup you have now moves into the Bridge the first time the new Bridge sees your server.

**Pairing another browser.** The pairing page now says one line per step, with the details behind
small info buttons, and offers This computer beside the servers you used before, also once it has
connected by itself. To pair another browser, copy a pairing link into it: the pairing page and
Playout settings each have a button that makes one, and pressing Enter in the NoaCG Bridge window
prints one. Each link works once, within two minutes.

Download the new Bridge to have the setup kept for every browser. With an older Bridge everything
still works, and each browser keeps its own setup, as before.

## 0.7.0 - 2026-09-30

**Your CasparCG server is remembered.** Right after a browser pairs, NoaCG now connects to your
CasparCG server by itself. NoaCG Bridge remembers the servers you connected to, on this computer,
so you no longer type the server's IP address after pairing, even in a browser that forgets
everything when it closes. If the last server does not answer, the pairing page fills in its
address and lists the servers you used before, one click each. Connecting only asks the server for
its version: nothing goes on air until you press Put on air.

**Connect and Put on air in Playout settings.** A production's Playout settings now have Connect
and Put on air beside Test connection, and the servers you used before are one click each there
too.

Download the new Bridge to have the server remembered. With an older Bridge everything else works,
and the browser remembers the one server it used last, as before.

## 0.6.0 - 2026-09-28

**Folders of clips, and a folder that starts over.** On the production page, cues can now be put in
folders. A folder set to Play through plays its clips one after another on one layer from a single
Take, the way Play next does. With this Bridge a Play-through folder can also start over after its
last clip and keep going until Out: NoaCG Bridge queues the first clip again while the last one
plays, so the server goes straight from the last clip back to the first.

Download the new Bridge to use Loop the folder. With an older Bridge everything else about folders
works, and a folder set to loop says it needs the new Bridge instead of stopping after its last clip.
Like Play next, it needs CasparCG 2.3 or newer. If NoaCG Bridge is closed while a folder loops, the
clip on air and the one queued behind it still play, and nothing after them starts.

## 0.5.0 - 2026-09-28

**Clips play the way their cue says.** Until now a clip from the server could only play once or
loop. Each clip on the production page now has its own settings: what happens at its end (hold the
last frame, clear the layer, loop, or play the next clip), a fade in and a fade out, a sound level in
dB, and where in the file it starts and ends. The CasparCG server does the work itself. The level
goes with the clip as the clip's own audio filter, so a clip keeps its level when the server switches
to it, and nothing touches the layer's mixer.

**Play next.** A clip set to Play next hands over to the next clip on the same layer by itself,
with no gap, even with the NoaCG tab in the background or closed: NoaCG Bridge queues each next clip
on the server while the one before it plays. Out in the middle stops the whole run and nothing else
airs. The clock on the production page counts down TO STUDIO, the time until the last clip ends,
with the fades taken off.

**Audio files** play on their own layer, below the clips, so a sting never knocks a video off.

Download the new Bridge to use these settings. With an older Bridge every existing cue still plays
exactly as it did, and a cue with one of the new settings says it needs the new Bridge instead of
playing without it. The settings need CasparCG 2.3 or newer, except Clear at the end, which any
version can do. If NoaCG Bridge is closed while clips play one after another, the clip on air and
the one already queued behind it still play, and nothing after them starts.

## 0.4.2 - 2026-09-28

**A countdown for the clip on air.** Until now the production page only knew what it had asked
the server to do, so it could not tell you how long a clip had left, and a clip that ended or was
stopped from somewhere else still showed as on air. The Bridge now reads what each layer of the
server holds, and the page shows it: a clock under the buttons counting down the clip on air, red
in its last ten seconds and pulsing in the last five, then `HOLDING` once the clip stops on its last
frame. Each clip's row counts down too. If the clip is stopped or replaced from the CasparCG Client,
the page says so, and after a reload it finds the clip it started again.

Download the new Bridge to get the countdown; nothing else to do. With the old one everything still
works, and the clock counts from your Take and says `estimated`. It needs CasparCG 2.3 or newer.

## 0.4.1 - 2026-09-23

**Clip lengths are right.** The server picker showed a video clip as hours long: CasparCG lists a
clip's frame timing as seconds per frame, and the Bridge read that number upside down, so a
27-second clip at 30 frames a second came through at a thirtieth of a frame a second. It now
reads it the right way round, and the picker shows the real length. Nothing to do but download
the new one; clips already in a rundown play exactly as before, because playing never used this
number.

## 0.4.0 - 2026-09-23

The first release. NoaCG Bridge lets the NoaCG production page put a production on a CasparCG
channel with one button, list the templates and clips already on the server, and cue them from
the rundown beside your own graphics. It replaces the earlier "caspar agent" from the NoaCG CLI:
pairing is now one click on a page the Bridge opens, and a browser paired with the old agent
stays paired.

Nothing to do after downloading: double-click it and leave its window open while you work.
