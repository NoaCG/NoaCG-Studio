# NoaCG Bridge - the local program that lets the NoaCG page drive a playout server

Version 0.9.0 preserves significant filename spaces in playback state and supports exact-slot
Stop/Clear recovery. Native picture cues default to Fit with opaque black padding on their own
slot; choose Stretch in the selected cue editor when proportions should change. Fit requires
Bridge 0.9.0 and CasparCG 2.5 or later. An older Bridge or unsupported file/channel format gives
an explicit error before replacing foreground. Updating the Bridge does not require changing
CasparCG configuration or upgrading the server. A website release never changes a Bridge; a newer
Bridge is used only after the operator asked for it, from its next start on (§6, How a Bridge updates).

**What this is.** NoaCG runs in the cloud; CasparCG runs on a studio network that must never be
reachable from the internet. NoaCG Bridge is a small program on the operator's own machine that
holds the socket a browser cannot, so the NoaCG page can put a production on a CasparCG channel,
list the templates and clips already on the server, and cue them from the rundown - without the
CasparCG Client. It is `noacg bridge` in the CLI, and `NoaCG-Bridge-<version>.exe` on every release is that
same command with Node inside, for a playout laptop with nothing installed.

**What this is not.** It is not a new way to get on air, and nothing here is load-bearing for a
show. The shipping route already works and is unchanged: load the production's `/output` URL or an
exported file by hand (`docs/PLAYOUT_INTEGRATION.md`). If the Bridge is not available, every route
there still is. And NoaCG's own graphics never travel through the Bridge as graphics: a quiz's
reveal, a scoreboard's +1 and every future behaviour stay in NoaCG's own runtime, driven over the
command log the `/output` page follows. The Bridge transports commands; it never re-implements
graphic logic.

**Security, in one sentence.** NoaCG Bridge listens only on `127.0.0.1`; CasparCG is reachable
only on the trusted studio LAN and is never exposed to the internet.

This file was `docs/CASPARCG_CONNECT.md` until 2026-09-22, when the agent it described became
the Bridge. Section 1 is unchanged: it is the measurement the whole shape rests on.

---

## 1. The transport, measured before it was designed

The shape of this feature is decided by what a browser physically cannot do. Everything in this
section was reproduced on this machine on **2026-08-24** against a fake AMCP listener and a fake
local agent, in **real Chromium 149.0.7827.55** (Playwright's, not an app shell), not taken from
memory or from how SPX's UI looks.

### 1a. A browser cannot open a raw TCP socket. AMCP needs one.

A page has exactly one socket primitive - `WebSocket` - and it is not a socket, it is an HTTP
Upgrade handshake. Pointed at AMCP on 5250, the browser really does connect, and then it sends
this:

```
GET / HTTP/1.1
Host: 127.0.0.1:5250
Connection: Upgrade
Upgrade: websocket
Sec-WebSocket-Key: T9Jheii0GzuSQo14pwCZRg==
```

CasparCG's AMCP parser answers that the only way it can - with an AMCP status line, which is not
an HTTP response - and the browser aborts:

```
WebSocket connection to 'ws://127.0.0.1:5250/' failed:
  Error during WebSocket handshake: net::ERR_INVALID_HTTP_RESPONSE
```

This is not a CORS problem, a policy problem or a version problem, and no server setting fixes
it. **The socket has to live outside the browser.** That is why SPX itself is a local Node
process, and the owner accepted the price of a small local process on 2026-08-24.

A Vercel function cannot take the socket either: `noacg.studio` runs in a datacentre and
`192.168.x.x` is somebody's studio. There is no route from one to the other.

### 1b. Chrome's Local Network Access gates the page -> loopback hop, and it is a PROMPT

The old rule most documentation still describes - answer the CORS preflight with
`Access-Control-Allow-Private-Network: true` - **is dead**. Measured, with the agent sending
exactly that header:

| Origin the page is on | Reaching `http://127.0.0.1:7710` | Result |
|---|---|---|
| `http://127.0.0.1:7710` (agent's own) | same address space | **HTTP 200** |
| `http://192.168.0.120:7711` (a LAN self-host) | private -> loopback | **HTTP 200**, no prompt |
| `https://noacg.studio` (hosted) | public -> loopback | **blocked** |
| `https://noacg.studio` + `Access-Control-Allow-Private-Network: true` | public -> loopback | **still blocked** |
| `https://noacg.studio` + the `local-network-access` permission granted | public -> loopback | **HTTP 200** |
| control: `--disable-features=LocalNetworkAccessChecks` | public -> loopback | HTTP 200 |

The refusal, verbatim:

```
Access to fetch at 'http://127.0.0.1:7710/status' from origin 'https://noacg.studio'
has been blocked by CORS policy: Permission was denied for this request to access
the `loopback` address space.
```

The good news is that this is a **permission, not a wall**, and the page can ask what state it
is in before it tries:

```js
await navigator.permissions.query({ name: 'local-network-access' })
// hosted, untouched: { state: 'prompt' }      <- a browser prompt stands in the way
// after granting:    { state: 'granted' }
```

Two consequences the UI is built around:

- **A pending request means the prompt is up.** Measured headed: with the permission in
  `prompt` state, the `fetch` does not fail - it *hangs* while a permission bubble waits above
  the page, where a user watching the settings panel will not look. Every call therefore carries
  an `AbortController` timeout, and a timeout is reported as "your browser is asking - answer
  the prompt at the top of the window", never as "unreachable".
- **Self-hosting on the studio LAN needs no permission at all.** A NoaCG served from
  `http://192.168.x.x` reaches a loopback Bridge with nothing granted (row 2 above). Worth knowing
  before telling a school to click through a security prompt.

Since Chrome 147 the same permission also gates a WebSocket from a public page to loopback, so a
push channel later costs no second prompt. Safari blocks `https` -> `http://127.0.0.1` outright
with no permission to grant (measured in 27.2, 30 December 2026). It goes through a small window
instead: §1e.

### 1b-ff. Firefox has the same gate, and on a machine that forgets, it asks again

Added 2026-09-25, from a production test on a shared laptop.

**Firefox 153 turned Local Network Access on for every desktop user** (Mozilla's support
article, "Control personal device and local network permissions in Firefox"). It splits the gate
in two, and the Bridge is the first half. The loopback half prompts *"<site> wants to access
other apps and services on this device"*. The other half is about devices on the local network.
The Bridge works in Firefox once that prompt is answered. The operator ran a two-channel show
through it. So Firefox is **supported**, and Chrome and Edge stay **recommended** (Downloads,
"Which browser").

**Why it asked again when clips were added.** The first prompt came in the tab the Bridge
opened to pair. The second came in the production tab when the picker made that tab's first
Bridge request. The laptop runs Firefox set to delete everything when it closes. These are the
likely causes, stated as causes and not as a measurement: nobody reproduced it at a keyboard here.

- Firefox only keeps an Allow permanently when it is allowed to remember decisions. The prompt
  in the operator's screenshot had no remember option at all.
- When Firefox cannot remember, the Allow is **temporary**. It belongs to the tab that asked,
  and it expires, by default after an hour (`privacy.temporary_permission_expire_time_ms`).
  So every new tab asks again, and a long show can be asked again in the middle.
- A profile that clears site settings on close also loses a permanent Allow every night. The
  Bridge token in localStorage goes with it, so the operator pairs again every day.

The Bridge cannot make any of this go away. A page cannot grant itself a permission, and
the fetch is already one address (`127.0.0.1:<port>`) from one tab. What the code does:

- It asks `navigator.permissions` for **`loopback-network`** first, the name Firefox and current
  Chrome use, and falls back to `local-network-access`. Before this it asked only for the old
  name. Firefox threw on that name, so a Firefox operator facing a waiting prompt was told
  "this browser cannot do it (Safari)". Now the diagnosis quotes the words Firefox's own prompt
  uses.
- Safari is now named by its user agent. A browser that simply has no such permission (Firefox
  before 153) is told the true hop: the Bridge is not running.
- The pairing page and Playout settings link the Tools page's browser notes when the prompt
  repeats.

**The durable fix is a browser policy, on the machine.** Policy survives "delete everything on
close" because it is not site data:

| Browser | Policy | Value |
|---|---|---|
| Firefox | `LocalNetworkAccess` -> `SkipDomains` (`policies.json` or GPO `Software\Policies\Mozilla\Firefox\LocalNetworkAccess\SkipDomains`) | `noacg.studio` |
| Chrome / Edge | `LoopbackNetworkAccessAllowedForUrls` (older: `LocalNetworkAccessAllowedForUrls`) | `https://noacg.studio` |

A self-hosted NoaCG on the studio LAN needs neither (§1b row 2).

### 1c. So: whose machine, and which hop

```
 operator's browser  --HTTP/loopback-->  NoaCG Bridge          --TCP/AMCP-->  CasparCG :5250
 (any origin)            token +           (127.0.0.1 only,       (same box or anywhere
                       origin check         operator's box)         on the studio LAN)
```

**The Bridge runs on the operator's machine, not on the playout box.** That is what keeps the
bind on `127.0.0.1` while still letting CasparCG be a different machine: only AMCP crosses the
LAN, which is exactly what the CasparCG Client does today. Putting the Bridge on the playout box
and reaching it over the LAN would mean binding `0.0.0.0`, and a `0.0.0.0` bind turns any web
page the operator visits into a remote control for the playout server. The Bridge refuses to do
it (§3).

### 1d. Verdict

**Not ugly. Build it.** The constraint is one local process (already the price of every
comparable product) plus one browser permission the user grants once, whose state the app can
read and explain. There is no behaviour here that will not sit still. The one honest limit - an
embedded browser with no way to show a prompt - has a terminal route around it that needs no
browser at all (`noacg caspar play`, §4). Safari has its own way in (§1e).

### 1e. Safari goes through a small window

Safari refuses the request, but it lets a page talk to a window that it opened, whatever that window's
address. So the Bridge serves one small page, `GET /window` (feature `window`, issue #5250, which holds the
rules one by one). The page opens it with a press and hands it each request over a channel of their own; the
window sends the request to its own Bridge and hands the answer back. The two halves are
`src/control/bridgeWindow.ts` and `cli/src/playout/pageWindow.ts`. No other browser uses them, and neither
does a Safari page on a local address or one that learns the permission.

- **Who gets in.** The window answers only the page that opened it, and only when the browser says that its
  origin is exactly one this Bridge was started for (`--origin`). Local addresses that the Bridge otherwise
  allows are not let in this way. Every request carries that origin in `X-NoaCG-Page`, and the Bridge checks it
  again: its own address as `Origin` without that header is refused. The token still decides everything else.
  The window keeps nothing, runs only its own script (Content Security Policy with hashes), cannot be framed,
  and sends to plain routes of its own Bridge alone.
- **Never late, never twice.** The window starts a request within one second of the asking or drops it, and
  tells the page at the start. A request that never left the page is "Not sent". One that was handed over and
  then lost with its window may have happened, and the page says so and does not send it again.
- **What a person sees.** Pairing opens the window. It can be minimised and has to stay open. After a reload
  the page finds it again by itself. Closed, it is asked for in the Playout settings and on the production page,
  where one press brings it back. A page without it leaves the automatic reload of an output to a tab that has
  one. It has seen nothing of the server either, so it notes no outage: an output cleared meanwhile stays
  cleared. The window closes itself about three seconds after its page has gone.
- **Measured in Safari 27.2 on macOS:** 5 ms there and back in the middle, 8 ms for 95 of 100, also minimised
  and after two quiet minutes. Safari slows a minimised window's own timers to one in 40 seconds but neither
  its messages nor a worker's timer, so the once-a-second greeting comes from a worker.
- **Limits.** One window for each tab. A page may not send `Cross-Origin-Opener-Policy` and may not open the
  window with `noopener`, or the two are parted.

---

## 2. What it does, from the operator's side

1. Once, ever, on the machine you operate from: download **NoaCG Bridge** (the studio's
   Settings -> Playout links the Tools page, which offers the newest GitHub Release) and double-click it. It opens a
   page in your browser; one click pairs the browser with the Bridge. The link carries a one-time
   code that lives two minutes; the token never travels in a URL. On the hosted studio that click
   is also where Chrome asks whether the site may reach your local network, and the page says so
   first. In Safari the same click opens the small window of §1e. The link says `&window=1` when the
   Bridge has one; without that the page says at once that Safari cannot connect and gives the link for
   another browser.
   **The same page then says what NoaCG Bridge found** and asks nothing, because everything the Bridge
   can do works without being chosen: OBS, vMix (Windows) and Companion on this computer, the OGraf
   server set up in this browser, and CasparCG. Each is asked what it is and nothing more. A program that
   is not running is not a fault. One that runs and cannot be used, such as an OBS with its server off,
   is said while nothing else plays, and always to a browser that had it before. An address on another computer, which
   nothing can find, waits behind one line, **Is something on another computer?**, and that line opens
   by itself when a server used before does not answer. Companion's look reads its first
   page's name and first button on port 8000 and presses nothing; CasparCG's is a `VERSION` on
   `127.0.0.1:5250`. A CasparCG found that way is shown, not connected, so the Bridge does not remember
   a server nobody chose.
   **For CasparCG it connects to the server** (0.7.0, owner decisions of 2026-09-30,
   docs/work-specs/bridge-casparcg-connect/spec.md). The Bridge remembers the servers the page
   CONNECTED to (`caspar-servers.json` beside its token, host and port, most recent first, at most
   eight), so the page asks it for them, tries the last one at once and, when it answers, just says
   which CasparCG it is and where. Otherwise the address is filled in and every
   server used before is one click. Connecting is a `VERSION` and nothing else, so it may happen by
   itself; putting the output on air never does. A browser that forgets its storage every session
   (Firefox set to forget on close) therefore re-pairs but never retypes the server. With a Bridge
   from before 0.7.0 the page tries the server this browser last used instead.
   **Since 0.8.0 the setup comes with the server** (owner decision of 2026-10-01, "In the Bridge, per
   server"; docs/work-specs/studio-day-playout AC-11, D17 to D19). Each remembered server carries the
   studio's `studio` for it: the named channels, the NoaCG output's slot and the New media channel.
   A browser that pairs and connects takes it, so a second browser, another account's browser
   profile or one that forgot opens with the same setup, and a laptop used with two servers keeps
   each server's apart. The page says one line per step with the details behind info buttons, offers
   **This computer** (`127.0.0.1:5250`) beside every server used before, and shows how to pair
   another browser: copy a link into it. Before pairing the link is the page's own, whose code is not
   spent yet; after it, and in Playout settings, a paired page asks the Bridge for a fresh code
   (`/pair-link`), and Enter in the Bridge window prints one. Each code works once, for two minutes,
   and several may be open at once.
2. Once, per studio: the CasparCG host and AMCP port (filled in by the connect step above, and
   under **Settings -> Playout** with **Connect** beside **Test connection**), name
   the server's channels (they start as `Channel 1`, and **Add channel** adds `Channel 2`; NoaCG
   does not assume what a studio puts on which channel, so the operator renames them), say
   which channel the production's graphics go to (and on which layer) and which one new clips go
   to, and press **Test connection**. It round-trips a real AMCP `VERSION` and prints the
   server's own version string. The settings are **app-wide and persisted** - they survive
   switching productions, reloading and closing the browser, because a studio has one playout
   server and not one per show. **NoaCG owns this configuration**; the Bridge is told its target
   on every call. What it stores is its own token and the list of servers the page connected to,
   each with the studio's setup for it (0.8.0), which it only ever reads back to the page: it never
   contacts a remembered server on its own. **Test connection** remembers nothing; **Connect** is
   the same round trip and remembers. The browser keeps a copy of the setup, which is what every
   surface reads: it takes the Bridge's when it connects and when a production page or Playout
   settings opens, and gives the Bridge its own when the operator changes it there. A change the
   Bridge has not confirmed (it was not running) stays marked and is given to it when it answers,
   so the Bridge's older copy never replaces it. A server the Bridge keeps no setup for takes the
   browser's unless that is the untouched default, which is how a studio's setup moves into a
   0.8.0 Bridge the first time it sees the server (`control/studioSetup.ts`). With an older Bridge
   each browser keeps its own, as before.
3. Per production, in its Playout panel: switch on **CasparCG** under NoaCG Bridge and press **Load** (the
   first Publish does it by itself). That is one action, `take` of the output URL, which the Bridge sends as

   ```
   PLAY 1-20 [HTML] "https://noacg.studio/output?production=<slug>"
   ```

   From that moment every cue, take, update, reveal, score change and recovery flows through the
   durable command log the `/output` page already follows (`docs/CLOUD_PLAYOUT.md`), inside
   CasparCG's own browser. **Unload** sends `STOP 1-20`. Loading the layer once and leaving it
   up is the documented CasparCG workflow (`docs/PLAYOUT_INTEGRATION.md` §3), not a shortcut.
4. Per production, in the rundown: **＋ From the playout server…** lists the templates and clips
   already on the CasparCG box and adds them as cues beside the production's graphics (§5).

---

### vMix on this computer

Start vMix and NoaCG Bridge 0.11.0 or newer on the same Windows computer. After you pair, the
page shows the version of vMix it reached. In **Settings > Playout**, the vMix section shows the
edition and available overlays. If vMix is closed or the port answers as something else, the
section says why and offers **Try again**. **NoaCG output** starts at the highest available
overlay and keeps your choice in this browser. If vMix offers fewer channels later, NoaCG uses
the highest one it has. A Browser already on an overlay stays there until you Unload it.

In the production's Playout panel, switch on **vMix** under NoaCG Bridge. First Publish loads the output
when the switch is on. For an already published production press **Load**. The panel asks before
replacing another input. A matched Browser on the overlay shows **Source unverified** because
Bridge can see which input is there but cannot read its current page. **Unload** takes the
Browser off with the overlay transition. To use Load again, check the Browser in vMix, unload
it if needed, and remove it when safe. Program and Preview stay under the vMix operator's
control. A Bridge that needs updating offers **Update** in the panel.

If you save a vMix preset with the NoaCG Browser input, start Bridge on the same computer
and port before opening the preset. If Bridge starts late, reload that Browser input in vMix.
Starting Bridge leaves every input and overlay as it is.

For rundown media, use Bridge 0.12.0 or newer. In **Settings > Playout**, use **Choose folder**
to select the media folder on the vMix computer. In the production use **From vMix** to add a
clip, still or audio cue. The first Take creates the corresponding **NoaCG Clips** or **NoaCG
Audio** Video List in vMix. You can place those inputs in your vMix setup.

The clip clock follows the player's report, and reloading the production can find a playing
cue that this running Bridge started for it. If the player switches to someone else's media,
the previous cue says **replaced on the server** and its transport controls stop applying.
After restarting Bridge, check any still-playing input in vMix before taking the cue again.

### OBS on this computer

OBS needs NoaCG Bridge 0.15.0 or newer on the same
computer as OBS 28 or later. In OBS, open **Tools > WebSocket Server Settings**, tick **Enable
WebSocket server** and press OK. Nothing else is typed: the Bridge reads the port and password from
OBS's own settings at every connect, so a port or password changed in OBS is followed without a
restart. A portable OBS keeps its settings in its own folder; start the Bridge with
`noacg bridge --obs-config <the portable OBS's config/obs-studio folder>`.

After you pair, the page connects to OBS by itself and says "Connected to OBS <version> on this
computer", or one sentence that says what to fix, with **Try again** (the table under "The OBS
adapter", §3a). In **Settings > Playout** the OBS section shows the connection, **Connect**, the
**Scene** the production output goes to (it starts as the scene that was on program when OBS first
answered) and the **Source** name (left empty, it is `NoaCG <output>`, after the production's
output address).

In the production's Playout panel the OBS row reads that source every three seconds and offers
**Put on air** and **Take off**:

- **Put on air** makes the browser source if it is missing, at OBS's canvas size, with "Shutdown
  source when not visible" and "Refresh browser when scene becomes active" off. A source that is
  already there keeps those boxes as they are; untick them if you made it yourself. It changes the
  source's address only when it shows another page, adds it to the scene if it is not there, and
  shows it. A source already on the production's address is never reloaded.
- **Take off** hides the source. Nothing is removed.
- The row says **On air** only when the source is shown, shows this production's output, and its
  scene is on program. Otherwise it says **Off**, **Another page**, **Scene not on program** or
  **Not answering**.
- It also needs the output page to have reported in from OBS: until then it says **Loading…**, and
  after 45 seconds **Not loaded**. While the production page is off the live channel this cannot be
  known, and the row goes by OBS's word alone. Nothing is taken off or sent again because of it.
- With NoaCG Bridge not running it says **Bridge not running**, quietly, while the page knows of
  nothing of this output in OBS. If the output was shown when the Bridge stopped, or a button was
  pressed since OBS was last read, it is an error: **Not answering**.
- The **OBS** switch under NoaCG Bridge hides the row and stops its readings, for every production in this
  browser. Nothing is sent: OBS keeps showing what it shows, and OBS cues in the rundown work as before.

**On a Mac, OBS's first browser source stays empty when it is made over remote control** (issue
#4618; OBS 33.0.3 on macOS 15 and an M2 Mac mini). OBS starts its built-in browser on the thread that
makes the first browser source, and macOS needs that to be the main one. Restart OBS and the same
source shows; an OBS that already had a browser source when it started is not affected. Windows is not
(OBS 32.2.2 and 33.0.3). `cli/scripts/obs-scene-proof/first-source.mjs` repeats it on a real OBS.

Neither press changes the program or preview scene, a transition or anything else in OBS.

**An OBS scene change** in the rundown is the one cue that changes the scene in OBS, from Bridge 0.19.0
(**+ Add** menu, `docs/work-specs/obs-scene-cues/spec.md`). It names a scene, and a transition you already have in OBS:
a stinger whose file and cut point you set there once, Cut, Fade, or **As set in OBS**. Take changes the
scene on program, in normal and Studio Mode. The transition is used for that one change, and OBS keeps its own
for the changes you make there. A fade takes the duration OBS shows for its own selected transition, or 300 ms
while that one has none. In Studio Mode the preview follows as after OBS's own Transition button.
While OBS is still changing scenes the Take is refused, because a second
change then leaves OBS showing another scene than it says. The row warns when OBS does not answer, or no
longer has the scene or the transition. An All together folder takes one such cue at most.

An exported HTML overlay that already sits in that scene can be cued in the rundown (**From OBS…** in
its **+ Add** menu). While the rundown has such a cue, the page reads its scene every three seconds,
and twice a second while one is up, and **ON AIR** follows OBS. A cue leaves ON AIR when its source
is hidden, removed or switched to another page, or when its scene is gone or OBS closes, and is ON AIR again when OBS shows
the same graphic again with no Take or Out in between. After OBS restarts, the graphic shows the text
saved in it until the cue is taken again. **All out** also stops a cue that is hidden in OBS.
A cue up in a scene that is not on program says **Scene not on program** instead of ON AIR, and Out
still takes it off. A scene nested inside the program scene counts as not on program.
Without the page, the overlay can be driven by its launcher's page, a dock, or Bitfocus Companion
with the `noacg` payload below (§3a).

## 3. The Bridge (`noacg bridge`, `cli/src/playout/`)

It lives in the existing `noacg` CLI rather than as a second local process, for the reason
`docs/PLAYOUT_INTEGRATION.md` §4 already established with the exported package's relay and
launcher: the project ships one local helper, not a family of them. The exe is that command
packaged (§6). In code it is the playout agent (`cli/src/playout/`); to a person it is the Bridge.

**Every security property is a refusal, not a convention:**

| Property | How |
|---|---|
| Loopback only | Binds `127.0.0.1`. `--host` with anything but a loopback address is refused at startup, with the reason. |
| Token required | A stored per-machine token (`%APPDATA%\noacg\caspar-agent.json`, the file the first agent used, so nobody re-pairs for a rename), in `Authorization: Bearer`. Compared in constant time. `/health` and `/pair` are the routes without it. |
| Origin allowlist | Only the configured NoaCG origin (`--origin`, default `https://noacg.studio` plus `localhost`/`127.0.0.1` dev ports). Any other origin gets 403 and **no** CORS headers, so a stray tab cannot read a reply even if it guessed the token. `/health` is the deliberate exception - see below. A request from the Bridge's own address must name the page it is for in `X-NoaCG-Page`, exactly on the list (§1e). |
| No DNS rebinding | The `Host` header must itself be loopback. A name that resolves to `127.0.0.1` from a page's own domain does not get in. |
| One-time pairing | `/pair` spends a code the Bridge minted: the one it printed and carried in the link it opened, or one a paired page asked for with `/pair-link` or Enter in its window printed (0.8.0). Two minutes, first use only, origin-checked; at most eight open at once. |
| No AMCP of unknown shape from the page | The page never composes AMCP text. It sends a target, an item, a slot and a verb (§3a); the adapter writes the one line. `/amcp` takes one raw line for the terminal route and refuses an embedded CR or LF; every quoted argument is escaped the way the server's tokenizer reads it, and a reply is capped at 8 MB. |
| Nearly stateless | Each request names its target. The Bridge keeps its token, the vMix Browser input keys it made per output address, the servers the page connected to (`%APPDATA%\noacg\caspar-servers.json`, 0.7.0, with the studio's setup for each since 0.8.0; read back to the page, never contacted by the Bridge itself; from 0.8.0 on a field a newer Bridge wrote survives a rewrite, while 0.7.0 rewrites host and port only and so forgets every setup), the open pairing codes in memory, for OBS one kept obs-websocket session per target and which pages it read as NoaCG graphics in that session (also in memory; OBS's own port and password are read from OBS's settings at every connect and never stored), and, per slot and also only in memory, a counter, the id of what it last started there, what it queued behind it, and the sequence it runs there (below). The one thing it ever sends by itself is the next file of a sequence the page started. |

**What it remembers per slot, and why** (`cli/src/playout/slots.ts`, since 0.4.2; the runner
since 0.5.0). Reading the server's state honestly, and playing one clip after another with the page
closed, need facts only the process that sent the commands can hold:

- **A generation.** Every Take, Out, Clear, Pause, Resume and new sequence on a slot moves the
  slot's counter BEFORE its command is sent; Update and Next change nothing the clock shows and
  leave it. The action's reply carries the new number and so does every reading, and a reading
  taken while an action is still on its way reports the number from before it. The page ignores a
  reading older than the last action it saw accepted, so an answer that left the server before a
  Take or a Pause can never undo it on screen.
- **An instance.** What this Bridge last started on the slot: an id (`<session>.<n>`), the item, and
  the cue id the page named. A reading carries it only while the slot still plays that item and
  nobody restarted it, so the page can tell its own clip from another client's, and put a clip back
  on its cue after a reload, wherever the cue's item is set to play now. In a sequence it follows
  the file on air, and names that file's cue.
- **A follower.** What the Bridge queued behind the clip with `LOADBG … AUTO` that has not aired:
  Out then clears the layer instead of stopping it, and a refused Take disarms it (§3b).
- **A sequence, and the runner that plays it** (`cli/src/playout/runner.ts`,
  `CLIP_PLAYBACK_PLAN.md` §6.10). A layer has one background, so the server can only ever hold the
  NEXT file; something has to queue each one after that. A browser slows a hidden tab's timers to
  about once a minute, so that something is the Bridge, which reads a slot with a sequence on it
  four times a second and, when it sees the server switch, queues the next file. Its rules: one
  serial queue per slot for every command, the page's and its own; work planned under a
  generation is dropped unsent once the generation moves, so a late `LOADBG … AUTO` never reaches a
  layer that was taken off, where it would play at once; nothing is queued onto a paused clip, since
  the server checks AUTO before pause; the slot is read once more right before a file is queued, so
  another client's or another Bridge's take ends the sequence and nothing is sent; a member after
  the first plays at least two seconds, so the next is always queued in time.
- **A sequence that starts over** (0.6.0, a Play-through folder set to Loop the folder,
  `CLIP_PLAYBACK_PLAN.md` §6.6). With `loop` the entry after the last is the first, so the runner
  queues the first file again while the last one plays, and keeps reading the slot until Out. No
  entry of a looping run carries an ending, and the two-second minimum covers the first entry too,
  since it follows the last. The runner sees a switch to the same file (a folder of one file twice)
  by its position jumping back more than 0.1 s.

A restarted Bridge remembers nothing. Its session id is new and its readings carry no instances, so
the page shows whatever the server holds as unidentified rather than guessing from the file name,
and says that Play next stopped there. What the server already had queued still plays by the
server's own rule.

A restarted CasparCG server keeps nothing: every layer is empty when it answers again. The
production page puts its own output back by itself (issue #1657, owner 2026-10-24). When an output
this browser loaded, and the page saw on its slot, reads empty after the server or the Bridge
stopped answering, the page loads the output URL again onto the same channel and layer with no
press, as a Bridge restart already recovers. While it reloads, the slot row reads "Reloading…"
(amber). What is on air afterwards follows the command log, as for any output loaded fresh. The
decision is `src/control/bridgeWatch.ts`; the page only sends the load.

- **It never replaces anything.** A slot another production or client took still asks before Load
  replaces it, and a clip, still or other page another client played there is never covered. The
  slot is read once more right before the load, which goes only if the layer is still vacant, the
  settings still name that slot, and no Load or Unload landed meanwhile.
- **Only this browser's output, on its own slot.** Each Load is kept per production in this
  browser's storage (issue #2245), so a page reloaded, or left and opened again, after Load still
  brings it back, once it has seen the output on the slot again. A page reloaded while CasparCG is
  down brings it back too (issue #2249), when a tab of the browser that had seen the output noted
  the outage. A page reloaded while a recovery is under way (issue #2253, within about 80 seconds of
  its last try), with the server already answering, goes on with the tries left, or says the
  recovery failed once they are spent. Each try is counted as it goes out, so a reload of the page
  while one is on its way never adds a fourth; reloading the page again every few seconds can hold
  the last try off until the window has passed, and Load is then the operator's. A client's CLEAR in
  the few seconds between a try landing and the reloaded page's first reading reads as the same
  recovery, and the page may use the tries left on it. An Unload in any tab of the browser counts
  for all of them, and so does an outage any of its tabs saw, so a background tab that missed the
  restart (the browser slows its polls) never takes it for a `CLEAR`. Of the tabs that have seen the
  output on the slot, one holds a browser lock and alone reloads; the three tries are the browser's,
  not each tab's. A tab going into the background or closing hands the lock to the next tab waiting
  for it; a tab with a reload already sent, or a page left while one is out, finishes it first. A
  tab already in the background when another tab opens lets that tab lead at its next quiet reading
  (issue #2251), so the reload does not wait for a background tab's slowed polls. Once a tab of the
  browser has seen the output back, a tab that saw the outage but not the recovery no longer counts
  it, so a later `CLEAR` stays cleared. If the browser's storage refuses the write (a full or
  blocked storage), the page still brings back its own Load while it stays open, as before. Not an
  output only another browser loaded, not a slot the settings moved to, and not after Unload,
  unpublishing or switching CasparCG off. A slot emptied while everything kept answering (Unload in
  another browser, a client's `CLEAR`) is left alone, and gives the output up, so a later outage
  does not bring it back.
- **No loop.** A server that keeps failing is tried three times, at once and then about 10 s and 60
  s later (`RELOAD_AFTER_READS`). Then the slot row reads "Empty" in red with the last reason under
  it, the status says "Not on 1-20", and Load is the operator's.
- **Limits.** A page opened while CasparCG is down needs Load once the server answers, when no tab
  of the browser that had seen the output was open as the server went. A page opened during an
  outage goes by the last outage a tab noted with the output on its slot; if that tab closed before
  the output came back and a client cleared the slot meanwhile, the page can bring it back once. The
  note does not age: CasparCG stopped with the output on its slot and the browser closed, then the
  page opened the next day before the Bridge, puts the output back when the server answers, as a tab
  left open overnight would; press Unload to stop that. A Load this browser made is forgotten only
  when a page of it sees the slot given up, so if another browser later loads the same production
  there, this one may reload it too after a restart, as when both pressed Load. On a plain `http://`
  address the browser has no lock, and every tab reloads as before. An Unload pressed in one tab
  while another tab's reload is already on its way can lose to it; look at the slot row and press
  Unload again. A restart so quick that no poll saw the server gone (the status is asked every few
  seconds, less often in a background tab, which the browser slows) still brings the output back
  with NoaCG Bridge 0.10.2 or later, which says its connection to the server was lost (§3a, `link`);
  with an older Bridge it reads as a `CLEAR`, and Load is needed. The Bridge's link also changes
  when the Bridge itself restarts or its connection to the server drops for a moment, and a client's
  `CLEAR` before the page's next reading (10 seconds, about a minute in a background tab) then reads
  as a restart, so the output comes back once; press Unload, or clear it again. Two browsers that
  each pressed Load both reload, which loads the same URL twice, at most a flicker.

### 3a. The playout protocol (v2)

`cli/src/playout/protocol.ts`, mirrored byte for byte at `src/control/playoutProtocol.ts` (a test
refuses drift). The vocabulary is deliberately not CasparCG's, so OBS, vMix and an OGraf renderer
can add an adapter without the page's model moving. OGraf did exactly that (below), additively,
so the version stayed 2:

- **target** - `{ adapter: 'casparcg', host, port }` or `{ adapter: 'ograf', baseUrl }`, which
  server.
- **item** - `{ kind: 'template' | 'media' | 'url', name }`, what is in its library (`url` is a web
  page its browser engine loads, the NoaCG output URL being one; never listed, only taken). An
  OGraf graphic is a `template` whose name is the graphic's id.
- **slot** - `{ adapter: 'casparcg', channel, layer }` or `{ adapter: 'ograf', rendererId,
  renderTarget }`, where on it. Channels and layers exist only inside the casparcg slot; an OGraf
  `renderTarget` is the renderer's own shallow identifier, shaped by its `renderTargetSchema`.
- **verb** - `take` (with `data` for a template, `loop` for a clip, the page's `cueId`, and a
  clip's `playback`), `update` (data), `next`, `out` (with a clip's `fadeOut`), `pause`, `resume`,
  `clear` (remove at once, no exit: OGraf's All out), and `sequence` (0.5.0: several files played
  one after another, below; 0.6.0: `loop` to start over after the last). A slot-only verb may name the `item` the page believes is in the slot,
  because `out` on a template plays its exit through the CG layer where `out` on a clip stops the
  video layer.
- **playback** (0.5.0, `CLIP_PLAYBACK_PLAN.md` §9) - how a clip plays, in seconds, never frames:
  `end` (`hold`, `clear`, `loop`; a following file is a sequence, not an ending), `fadeIn`,
  `fadeOut` (used by Clear at the end), `gain` (linear, from the cue's dB), `trim` (`in`, `out`,
  seconds into the file). Every field is optional, and an action without one is sent exactly as it
  always was. A field the Bridge does not know is refused by name, never dropped, and so is one on
  the wrong verb: an update carrying a level would look applied and change nothing.
- **sequence** - `{ slot, entries: [{ item, cueId, playback, media: { kind, seconds } }], loop? }`, at
  least two and at most 100 (`MAX_SEQUENCE_ENTRIES`, shared with the page). `loop: true` (0.6.0,
  feature `sequence-loop`) starts the run over after its last entry until Out; `loop` on any verb
  but `take` and `sequence` is refused. The first plays at once and the Bridge runs the rest (§3). `media` is what the
  server's own list says the file is: the Bridge refuses a still (it never ends), a file of unknown
  length, and a member after the first shorter than two seconds, and only the last entry may have
  an ending of its own.

Routes, all JSON:

| Route | Token | Does |
|---|---|---|
| `GET /health` | no | `{ ok, agent: 'noacg-bridge', v: 2, version, adapters, features }` - presence, protocol version, what this Bridge understands, nothing about the studio |
| `GET /window` | no | The small window that Safari needs (§1e): one fixed page, the same for everybody, with the origins this Bridge was started for in it. No CORS headers. |
| `POST /pair` | code | `{ code }` -> `{ token }`, once |
| `POST /status` | yes | `{ target }` -> the server's version (`VERSION`) and what that server can do (`capabilities`); remembers nothing |
| `POST /connect` | yes | 0.7.0: `/status`, and on success the server goes first in the remembered list; the reply adds `servers` |
| `POST /servers` | yes | 0.7.0: `{}` -> `servers`, the CasparCG servers the page connected to, most recent first, each with its `studio` once one is kept (0.8.0); a route with no target |
| `POST /studio` | yes | 0.8.0: `{ target, studio }` -> `servers`: the setup kept on that server's entry, its place in the list unchanged. Refused for a server the Bridge never connected to; contacts no server |
| `POST /pair-link` | yes | 0.8.0: `{}` -> `{ code, expiresIn }`, one more one-time pairing code for another browser, which the page puts in a link on its own origin; a route with no target |
| `POST /list` | yes | `{ target, kind }` -> the library of that kind (`TLS` / `CLS`), and for OGraf the `renderers` it can play on |
| `POST /graphic` | yes | 0.16.0: `{ target, name }` -> `manifest`, an OGraf graphic's own definition |
| `POST /thumbnail` | yes | `{ target, name }` -> a clip's PNG, base64 (`THUMBNAIL RETRIEVE`) |
| `POST /channels` | yes | 0.8.1: `{ target }` -> `channels`, each `{ channel, mode }` as the server reports it (a bare `INFO`); touches no layer |
| `POST /state` | yes | `{ target, channel }` -> what each layer of the channel holds, one `SlotState` per layer (`INFO <channel>`); not logged, since it runs twice a second. For OGraf, from 0.16.0: `{ target, slots }` -> `places` (below) |
| `POST /act` | yes | `{ target, action }` -> one action, one or more commands; the reply carries the slot's `generation`, the Bridge's `session`, for a take or a sequence its `instance`, and a `warning` when a later command of the action was refused after the first went through |
| `POST /amcp` | yes | one raw line, the terminal's route |
| `POST /osc` | yes | From 0.13.0: `{ sendId, host, port, address, args }` -> `{ sent: { to, bytes } }`, one OSC message as one UDP datagram; no target, no adapter. A repeated `sendId` answers the first outcome with `repeat: true` and sends nothing. Destinations: loopback, private, link-local and 100.64/10 IPv4 unicast; public only with `--allow-public-osc`; broadcast, multicast and `0.0.0.0` never (`docs/work-specs/osc-control-cues/spec.md` D6, D7) |
| `POST /http` | yes | From 0.15.0: `{ sendId, method, url, body? }` -> `{ sent: { to, status } }`, one HTTP request for an HTTP cue (issue #3151); no target, no adapter. `method` is GET, POST, PUT, PATCH or DELETE; no body on GET; URL http or https, at most 2048 characters, no user name or password; body at most 8192 bytes, sent as `application/json` when it reads as a JSON object or list, else `text/plain`. The host is resolved once and the request goes to that checked address (the OSC destination rule, plus `169.254.169.254` refused; public only with `--allow-public-osc`); no redirect is followed. A 2xx answer is `sent`; any other status is an error with hop `target`, code `refused` and the status line as `raw`. Nothing connected is `unreachable` (not sent); a connection that opened and then gave no answer within 3 s is `uncertain`. A repeated `sendId` answers the first outcome with `repeat: true`. OSC and HTTP sends share one rate limit. Loopback is allowed, so a cue can reach a program's web API on this computer directly (vMix's included), outside the Bridge's vMix checks |
| `POST /companion/press` | yes | From 0.18.0: `{ sendId, address, page, row, column, pageName, name? }` -> `{ sent: { to } }`, one press of a Bitfocus Companion button for a Companion cue (issue #4218); no target, no adapter. `address` is Companion's HTTP address, `host:port`. The Bridge first reads what is at that place and presses nothing unless a button is there, with the text `name` (absent: any text), on a page called `pageName`; that look and finding the address have 0.7 s together. A look that fails is an error of code `refused` or `unreachable` (not pressed); a press with no answer is `uncertain`. The OSC destination rules, send ids and rate limit hold |
| `POST /companion/look`, `POST /companion/page` | yes | From 0.18.0: what is at `{ address, places }` now (`look`), or one whole page for a picker `{ address, page }` (`companionPage`), with the buttons' pictures when Companion's setting "Enable Button Subscriptions API" is on. They press nothing and spend nothing of the rate limit |
| `POST /obs/scene` | yes | From 0.19.0: `{ target, sendId, scene, transition? }` -> `{ sent: { to, already? } }`, one change of the program scene in OBS for a cue made for it (`docs/work-specs/obs-scene-cues/spec.md`), with a transition OBS already has. `already`: the scene was on program and nothing was sent. A missing scene or transition is `not-found`, a change while OBS is still changing scenes `refused`; a change with no answer is `uncertain`. The send ids and the rate limit of the cues above hold. Listed as `obs-scenes` |
| `POST /obs/scenes` | yes | From 0.19.0: `{ target }` -> `obsScenes`, the scene on program, the scenes and the transitions in OBS now, a stinger marked. Not logged, since the page asks every three seconds |
| `POST /midi` | yes | From 0.17.0: `{ sendId, port, message }` -> `{ sent: { to, bytes } }`, one MIDI message for a MIDI cue (issue #3151); no target, no adapter. `port` is a name from `/midi/ports`. `message` is `{ type: 'note-on' \| 'note-off' \| 'control', channel, data1, data2 }`, `{ type: 'program', channel, data1 }`, or a MIDI Show Control command `{ type: 'show', device, format, command, cue, list }`; channel 1 to 16, data 0 to 127. `sent` means the MIDI driver took it: MIDI has no receipt. An output that is missing, busy or refuses it is `refused` (not sent); a driver that took the message and did not answer is `uncertain`. A repeated `sendId` answers the first outcome with `repeat: true`. OSC, HTTP and MIDI sends share one rate limit. Listed as `midi` only by a Bridge that carries a MIDI driver for its system |
| `POST /update` | yes | From the version after 0.20.0: `{ do: 'look' }`, `{ do: 'get' }` or `{ do: 'auto', on }` -> `update`, `{ version, opened, newer, withdrawn, step, percent?, auto }` (§6). No address, version or file is ever taken from the page; a route with no target |
| `POST /midi/ports` | yes | From 0.17.0: `{}` -> `{ ports }`, the MIDI outputs of the Bridge's computer now, by name |

**Two lists, two questions** (0.4.2, `CLIP_PLAYBACK_PLAN.md` §6.9). `features` on `/health` is what
this Bridge build understands; it names no server, so it says nothing about one. `capabilities` on
`/status` is what the named target can do, from its adapter and its version. 0.5.0 lists the
features `state`, `playback` and `sequence`, 0.6.0 adds `sequence-loop` (a 0.5.0 Bridge would
read a sequence's `loop` field by field and drop it, so the page never sends one without the word),
0.7.0 adds `servers` (`/servers` and `/connect`, which an older Bridge answers with a 404, so the
page uses them only when the word is there), `update` is there from the version after 0.20.0 on (`/update`, on Windows only), and 0.8.0 adds `studio` (each server's `studio` and
`/studio`; without it the setup stays in the browser) and `pair-link`; a CasparCG 2.3 or later has the capabilities `state`,
`end`, `fade`, `trim`, `level` and `sequence`, an older one only `end` (Clear at the end is a plain
`LOADBG … EMPTY AUTO`), and an OGraf target none. The page offers a control only when both lists
say yes, and a cue that already carries a setting the running Bridge or its server cannot honour
cannot be taken and says why: it is never sent the old way with the setting dropped. A Bridge from
before 0.4.2 sends neither list, and the page then counts a clip from its own Take and says so.

**An Out that names its playback** (feature `out-guard`, #4863). On CasparCG an `out` may carry
`expectedInstance`, the id the Take answered with, and `expectedCue`, its cue. The Bridge then compares
them, in the slot's queue, with what it started there and with one quick reading of the layer (250 ms at
most). When something else is on, it sends nothing and answers `replaced` on the `agent` hop. What it
cannot tell never stops an Out. An `out` without the names, as All out sends, clears whatever is there.
A Bridge without the word refuses the names, so the page leaves them out. The rules are in
`docs/work-specs/live-publishing/evidence/fix-4863.md`.

**`SlotState`**, per layer, in the protocol's words rather than CasparCG's: `producer` (`video`,
`still`, `colour`, `html`, `empty`, `other`), `file`, a clip's `segment` (its start in the file and
its length, seconds) and `position` (seconds into the SEGMENT, never into the file), `paused`,
`loop`, a MIX's `transition.progress`, what is `queued` behind it and whether it plays by itself,
the slot's `generation`, and, while this Bridge's take still plays there, its `instance` and
`cueId`, and, while a sequence runs, the entries still to play (`sequence.next`; for a looping run,
every other entry in the order they come round, and `sequence.loop`). `arriving` says the server has accepted this Bridge's Take but the layer still shows what
it held before: CasparCG answers a `PLAY` before the clip is on the layer (measured, below). The
reply also carries the Bridge's `session` and `observedAt`, its own monotonic clock at the reading,
and for CasparCG its `link` to the server (issue #2252, Bridge 0.10.2): the Bridge holds one idle
connection to each server it reads and sends nothing on it. The link id changes the moment that
connection is lost and again when it is made, so a reading after a restart names a new link even
before the Bridge has connected again, and no id spans a time the Bridge did not watch; a `CLEAR`
leaves the link as it was. A reading carries a link only when the watch was connected under that
same id from before the read to after it, so slots read on either side of a restart never pair with
the wrong link; otherwise (a first reading, the watch reconnecting, the link moving during the read)
the Bridge waits briefly for the watch and reads the server once more, if it can still do so inside
the page's timeout; if not, the reading carries no link, as from an older Bridge. Nothing waits
while the server is down. A connected watch is kept however idle; a lost
one nobody reads stops trying after ten minutes.

An error names its hop: `{ hop: 'agent' | 'target', code, detail, raw? }` with `code` one of
`no-media-scanner`, `refused`, `unreachable`, `not-found`, `unsupported`, `usage`, `uncertain`.
`uncertain` means the command was sent and no clear answer came back, so it may have happened:
look at the output before repeating it. The Bridge never retries one. From an OGraf server any 5xx to a
command is `uncertain` but 550, the graphic's own error.

**The OGraf adapter** (`adapters/ograf.ts`) speaks the EBU OGraf Server API, with every route and
body taken from the pinned OpenAPI (`ebu/ograf` at `c821671`, `v1/specification/open-api/server-api.yaml`).
`baseUrl` gets `/ograf/v1` appended unless it already ends in it, so `http://gfx:8080` and
SuperFly.tv's `http://gfx:8080/api/ograf/v1` both work; that server's address alone does not, and
the error says so. Paths below are under that root:

| verb | Server API |
|---|---|
| status | `GET /` |
| list template | `GET /graphics`, then `GET /renderers` and `GET /renderers/{id}` for each: the graphics, and where they can play |
| take | `GET /graphics/{id}`, then `PUT .../clear` (filter: the render target), `POST .../load` (`params.data` = the cue's data), `POST .../playAction` (`params: {}`) |
| update | `GET /renderers/{id}/target?renderTarget=<json>`, then `POST .../updateAction` (`params.data`) |
| next | the target read, then `POST .../playAction` (`params: { delta: 1 }`) |
| out | the target read, then `POST .../stopAction` (`params: {}`); nothing loaded is already out |
| clear (All out) | `PUT .../clear` (filter: the render target) |
| `/graphic` | `GET /graphics/{id}`: the manifest, as `graphic` or `manifest` |
| `/state` | `GET /renderers/{id}/target?renderTarget=<json>` for each place |

`...` is `/renderers/{rendererId}/target/graphicInstance`. A renderer reports only the render
targets in use, so the `targets` of an idle one come from its schema: one per value, where that is
a single list to pick from. A take of a graphic the server does not have is refused before
anything is cleared, so what is on air stays; that look has 1.5 s of its own. The cue's data goes
as the JSON types the graphic's manifest declares; a Bridge that does so lists the `ograf-types`
feature, and one that does not sends every value as text. Data that is no object is refused before
anything is sent. A take replaces what the render target holds, the way a CasparCG take replaces its
layer. Each verb gets one 7 s budget for all its requests, so the
Bridge answers, uncertain if need be, before the page stops waiting. A `200` is the graphic accepting the call, never its animation
finishing; a `200` whose `statusCode` is not 2xx is the graphic refusing, and a `200` with no
`statusCode` is `uncertain`. A take that loads and then does not play says so. The standard has no
upload route, so the adapter plays what is already on the server, and a vendor's private upload
endpoint is not treated as the standard. `media`, `url`, `pause` and `resume` are refused before
anything is sent.

**What the Bridge knows of an OGraf place** (feature `ograf-cues`, 0.16.0,
`docs/work-specs/bridge-ograf-cues/spec.md`). The server says which graphic instances a place has
LOADED, never which one shows, so the Bridge remembers the instance each take loaded there, its step
and whether it was stopped, and `/state` answers both side by side:

- `{ target, slots }`, at most 50 slots, answers `places`: each slot asked for, then every other place
  where this Bridge still holds a take on that server. A place has `read`, `graphics` (everything
  loaded there), `generation` and, while the Bridge's own instance is still there, `instance`,
  `graphic`, `cueId`, `step`, `ended`, `stopped` and `unconfirmed` (a play that failed, or a play, next
  or out with no clear answer).
- The take is forgotten once a place reads without its instance. A 404 for a renderer or a place reads
  as nothing there but forgets nothing: ograf-server answers it as soon as a renderer page loses its
  connection, while the page still shows the graphic and comes back with the same instance. Update, next
  and out are then `not-found`, and nothing was sent. Silence, a server error or an address where
  `GET /` is a 404 too is `read: false` with an `error`. A reading gives up after 1.5 s.
- `update` and `next` go to the instance the Bridge loaded or nowhere (`not-found`). `next` is refused
  for a graphic that was stopped or has ended, or was sent an `out` with no clear answer, since it would put it back on air. `out` stops that
  instance; when the Bridge holds none, as after a restart, it stops the graphic its `item` names. When
  the place cannot be read, `out` is sent anyway, and with no instance to name it clears that one
  graphic from the place. All three may carry `expectedInstance`, and send nothing when the Bridge holds
  another.
- An instance id is compared together with its graphic's id: ograf-server numbers instances again from 0
  when its renderer page reloads.
- `step` is the graphic's own `currentStep`, left out when it named none or one it cannot have, and for
  good when it did not name 0 for its first (ograf-server answers 1 for a graphic that said nothing) or
  its first play had no clear answer.
  With none named, only a `next` on the last step of a fixed `stepCount`, by the count of presses, is the
  end; after a later play with no clear answer nothing is counted until it names a step.
- A failed `take` says how far it came: `cleared` once the place was emptied, and `loaded` once the
  graphic was loaded. A failed `/act` on an OGraf place carries its `generation` and `session` too.
  `next` moves the generation there, because the reading carries the step.

**Why `/health` answers any origin.** A cross-origin refusal is *opaque* to the page that made
it: JavaScript cannot tell "403, wrong origin" from "nothing is listening there". A Bridge that
refused this route by origin would therefore make the panel say *"start NoaCG Bridge"* to
somebody whose Bridge is already running, and merely started for a different deployment. The
reply carries presence and a protocol version - no token, no studio, no word about the playout
server - and any local page could learn as much from how fast a refused connection comes back.

**The vMix adapter** (`adapters/vmix.ts`) uses the TCP API on 127.0.0.1, port 8099 unless
`--vmix-port` overrides it. The target is `{ adapter: 'vmix', port? }` and the slot is
`{ adapter: 'vmix', overlay }`. It keeps one connection per port. `/status` and `/connect` read
the version and edition. `/state` lists the overlays and the input each holds. A state request
with `outputUrl` also reports `ownsOutput` for each overlay. It means the overlay holds the
Browser with the kept key for that address. It cannot verify the current page. A `take` may
carry `expectedOverlayInput`, the observed key or `null` for an empty channel. The Bridge
checks it again before `OverlayInput<N>In`. The panel includes the displayed key and overlay
in an `out` request. Bridge checks both again before `OverlayInput<N>Out`.

The `vmix-output-key` feature marks Bridges that can make these checks. The studio sends
the usual paired token with the `vmix-output-key:` prefix on vMix `/act` requests, so a
Bridge that predates keyed actions rejects the request even if it replaced the current one
between `/health` and `/act`.

One Bridge instance per Windows data folder keeps its vMix Browser keys in
`%APPDATA%\noacg\vmix-outputs.json`, beside the token and the CasparCG setup. Each key is
kept by vMix port and a digest of the output URL without its display name. A new input
uses a unique local Bridge address. The Bridge confirms its exact marker in vMix before it
keeps the input key, names the input, or puts it on air. The local address redirects to the
original output page and is saved with the vMix preset. The store keeps a digest of that
address's destination and the Bridge HTTP port associated with the kept input. Keep the
Bridge's data folder and use the same port when reopening presets. On another port,
the Bridge reports the original port. A present kept key blocks Load even on the original port.
Unload still uses the key when the selected overlay holds the matched Browser.

The `vmix-player-timed` feature marks Bridges whose player readings and verbs cover trimmed and
faded clips. `ending-player-held` changes how a playing clip ends, and needs the clip's
`expectedPlayerInstance` as the other `-player-held` verbs do. `out-player-held` may carry
`fadeOut`: it answers as the fade starts, with the instance that is still playing. `/state` reads
`playerLeaving` until the player is empty, or until the Bridge gives the fade up. A clip the Bridge paused at its out point reads
`playerCompleted`, not `paused`. A Bridge without the feature gets a cut instead of a faded Out and
no live ending. Which clip settings the page offers follows `/status` `capabilities`: from 0.15.0
vMix lists `state`, `end`, `fade`, `trim` and `level`, and not `sequence`, so the page keeps Play next
off on vMix, and folders that play through with it. The page can already send a vMix `sequence` and
follow it from file to file: both turn on with the first Bridge that lists `sequence`, which waits
for the check on a real vMix; 0.15.1 does not list it. All of this is tested against the simulated
vMix only; the checks on a real one are open (issue #760).

vMix reports a length only for the selected file, so a Take with a start point or a fade first reads
the length off the file (`vmixClipLength.ts`), while the clip on air keeps its own out point and
fades, and is refused before anything is sent when they do not fit. An MP3 is counted frame by frame,
because ffprobe may only estimate it, and only as far as the settings need. A WMV's length comes from
its header, which the Bridge's ffprobe cannot open. Every other file is read with that ffprobe, or
without it (a Bridge run from npm) from its MP4, MOV or WAV header. The Take waits for the file to
open until 2 s of its 7 s are left (2 s at most once another verb waits behind it), then up to 2 s for
its length. A file whose disk or share has delivered nothing by then is refused with nothing sent:
vMix could not have opened it in time either, and the attempt wakes a sleeping disk for the next
press. A file that opens but gives no sure length in that time (a damaged file, a share too slow for
that, an AVI, MPEG or MXF on a Bridge run from npm) is not refused, since its settings may fit: vMix's
length decides after the file is selected, so a refusal then comes after the clip before has stopped.
Play next reads the next file's length while the one before it plays. All of this is tested against
the simulated vMix only (issue #760).
Pause during the fade of a Clear at the end holds the fade with the clip; a faded Out goes on. On
Resume the sound comes back only for a cue with its own level: the operator's fader is not known. That a
player's level was changed is kept in `vmix-setup.json`, so a restarted Bridge still resets it.

If another Bridge already owns the vMix data folder, the second can still detect vMix and
run CasparCG or OGraf. To control vMix, pair with the first Bridge or close it and start
the second again. vMix output control runs on the same Windows computer as vMix.

If vMix did not confirm the addition, the Bridge leaves the overlay alone. Check vMix for an
unused Browser input before pressing Load again. A new Load uses a fresh local address.

**The OBS adapter** (`adapters/obs.ts`, `obsSocket.ts`, `obsSettings.ts`; from 0.15.0, see "OBS on
this computer" in §2) speaks obs-websocket 5 to OBS on 127.0.0.1. The target is
`{ adapter: 'obs', port? }`. Without `port` it is the port in OBS's own settings, read again at
every connect, so one OBS stays one target however its port moves; the page sends none. The slot
is `{ adapter: 'obs', scene, source }`: a browser source by name in a scene by name, each up to
256 characters and kept exactly as typed. An OBS target takes only an OBS slot.

- `/health` lists `obs` in `adapters`. There is no OBS feature word.
- `/status` and `/connect` add `obs`: `{ canvas: { width, height }, programScene, previewScene?,
  scenes }`, with `previewScene` only in Studio Mode. `/connect` is the one request that clears
  the 4011 latch (below), and it remembers no server.
- `/state` takes `{ target, scene }` and answers `{ scene, session, link, observedAt, onProgram,
  onPreview, slots }`, one slot per browser source in the scene: `{ source, shown, producer
  ('html' or 'empty'), page, generation, instance?, cueId? }`. `page` is the source's `url`, or its
  file path when **Local file** is ticked. `link` names the Bridge's obs-websocket session and
  changes whenever that session is opened again, so a reading from another link is not compared
  with this one.
- `/list` with `kind: 'template'` lists the browser sources whose page is a NoaCG graphic: `name`
  is the graphic, `label` the source. Media lists, `/thumbnail`, `pause`, `resume` and `sequence`
  are refused as `unsupported` before anything is sent.

**A graphic or a page.** A `take` goes by its item: a `url` item is put on air as a page, a
`template` item is sent as the `noacg` event to the graphic it names, whatever the source shows.
Every other verb goes by the source's own page. For that page (a local file, or an http(s) address
on this computer, nothing else) the Bridge reads at most the first 64 KB and looks for
`<meta name="noacg-graphic" content="<graphic name>">`. A page with it is a NoaCG graphic and takes
update, next, out and clear through the event; any other page, the production output among them,
only goes off. Only the HTML overlay export writes the meta, right after
`<head>`, because only its files carry the block that answers the event
(`src/control/obsEventReceiver.ts`). A page that was read is remembered for the session.

| verb | obs-websocket |
|---|---|
| status, connect | `GetVersion`, `GetVideoSettings`, `GetSceneList` |
| take `url` (Put on air) | `GetSceneList` (the scene must exist), `GetVideoSettings`, `GetInputSettings`. No such source: `CreateInput` (`browser_source`, the url, canvas width and height, `shutdown: false`, `restart_when_active: false`, shown) and done. Otherwise `SetInputSettings` (`is_local_file: false`, url, width, height; the other settings are left as they are) only if its url differs or it shows a local file, then `GetSceneItemId` and `CreateSceneItem` or `SetSceneItemEnabled true` |
| take `template` | `GetSceneList`, `GetSceneItemId`, `GetSceneItemEnabled`, the `noacg` event with `[{ t: 'update', data }, { t: 'play' }]`, then `SetSceneItemEnabled true` if the source was hidden |
| update / next | `GetSceneList`, `GetInputSettings`, the event with `[{ t: 'update', data }]` / `[{ t: 'next' }]`. Refused on a page that is not a graphic |
| out | `GetSceneList`, `GetInputSettings`, then for a graphic the event with `[{ t: 'stop' }]`, which plays its exit and leaves the source shown, and for a page (Take off) `GetSceneItemId`, `SetSceneItemEnabled false` |
| clear | as out, but a graphic is hidden after the stop event |
| list template | `GetInputList` (browser sources), then `GetInputSettings` for each |
| state | `GetSceneList`, `GetSceneItemList`, `GetInputSettings` for each browser source |
| `/obs/scene` (not a verb) | `GetSceneList`, `GetSceneTransitionList`, `GetSceneSceneTransitionOverride`, `GetCurrentSceneTransitionCursor`, `GetCurrentSceneTransition`; then `SetSceneSceneTransitionOverride` with the cue's transition, `SetCurrentProgramScene`, and `SetSceneSceneTransitionOverride` with what the scene had. Without a transition only `SetCurrentProgramScene` |

The `noacg` event is one request, `CallVendorRequest` with `vendorName: 'obs-browser'`,
`requestType: 'emit_event'` and `requestData: { event_name: 'noacg', event_data: { v: 1, graphic,
msgs } }`. obs-browser hands it to every browser source page, and each graphic keeps only its own.
A take sends the event before it shows the source, so a hidden graphic that comes on program is
already under the operator's command.

No verb changes a scene or a transition: only `/obs/scene` does, for a cue made for it. What the Bridge
never sends: a change of the preview scene or of OBS's selected transition, a scene collection, profile, output or obs-websocket settings request, a remove, or obs-browser's `refreshnocache`.

Each request waits at most 3 s and each verb 7 s in all (`/list` 10 s). A scene that is not there
is `not-found` for every verb. For the source:

- take `url`: a source of another kind, or a name that belongs to a scene, is `refused`.
- take `template`: a source not in the scene is `not-found`.
- update and next: no browser source by that name is `not-found`; a page that is not a graphic is
  `unsupported`.
- out and clear: no browser source by that name (or a scene's name, or another kind of source) is
  answered ok as "already off", and nothing is sent.

OBS switching scene collections (207) is `refused` with "try again". A verb that runs out of time
after it changed something is `uncertain`.

**The kept session** (`obsSocket.ts`). The Bridge keeps one obs-websocket session per target open
(one for the port in OBS's settings, and one for each port a request names),
because every connection writes two lines in OBS's log, and a connection per request under the
page's polling would write thousands an hour. The first request that needs it opens it, and the
next request after it is lost opens it again, at most once a second. It has no timer of its own:
the Bridge talks to OBS only when the page asks. A reconnect sends the handshake and nothing else,
and no request is ever sent twice: a request that changes something and gets no answer is
`uncertain`, a read is `unreachable`. It subscribes only to OBS's General, Config and Transitions events (OBS
exiting, a scene collection switch, a scene change that is still running). The password is read from OBS's config at every open and used
for the handshake only; no reply, error or log line carries it.

**Setup states.** When OBS cannot be reached the error carries `setup` and the sentence the page
shows (`setupSentence`):

| `setup` | When | What the page says |
|---|---|---|
| `not-found` | No OBS settings for this user (or they could not be read) | Is OBS installed here? A portable OBS: start the Bridge with `--obs-config`. |
| `server-off` | The WebSocket server is off in OBS's settings | In OBS, open Tools > WebSocket Server Settings, tick Enable WebSocket server, press OK. |
| `not-running` | Nothing answers on the port | Start OBS. (A port given with `--websocket_port` is not in its settings.) |
| `not-obs` | Something else answers on the port (obs-websocket 4, another program) | Something on port N is not OBS's WebSocket server. |
| `password` | OBS closed with 4009 | OBS refused the password in its own settings; start it without `--websocket_password`. |
| `old` | OBS closed with 4010 | OBS 28 or later is needed. |
| `kicked` | OBS closed with 4011: someone disconnected the Bridge in OBS's session list | Press Connect to reconnect. Nothing reconnects until then, as obs-websocket requires. |

**The `noacg` payload, for Companion.** The same event drives an exported HTML overlay in OBS with
no Bridge and no NoaCG module. In Bitfocus Companion's **OBS Studio** module, add the action
**Custom - Send Vendor Request** and fill it in:

- `vendorName`: `obs-browser`
- `requestType`: `emit_event`
- `requestData`:

  ```json
  {"event_name": "noacg", "event_data": {"v": 1, "graphic": "Lower third", "msgs": [{"t": "update", "data": {"f0": "Anna Virtanen", "f1": "Coach"}}, {"t": "play"}]}}
  ```

`event_data` is the envelope the graphic reads (`src/control/obsEventReceiver.ts`):

- `v` is `1`. Anything else is ignored.
- `graphic` is the graphic's name exactly as NoaCG shows it. Its `.html` file states it near the
  top in `<meta name="noacg-graphic" content="…">`, where `&amp;`, `&quot;`, `&#39;`, `&lt;` and
  `&gt;` stand for `&`, `"`, `'`, `<` and `>`. Every browser source hears every event, and each
  graphic keeps only its own.
- `stream` is optional: `"program"` (the default) or `"preview"`, matching a source loaded with
  `?stream=preview`. The Bridge sends none.
- `msgs` run in order, the same messages the relay and the control panel send: `{"t": "update",
  "data": {…}}` with the field ids from the package's `FIELDS.md`, `{"t": "play"}`, `{"t":
  "next"}`, `{"t": "stop"}` (with `"sound": false` its sounds stay quiet while it stops), `{"t":
  "event", "event": "<name>", "payload": {…}}` for one of the graphic's own control events, and
  `{"t": "snap", "snap": {…}}`, which sets its state groups at once. One message that fails does
  not stop the rest.

It works for a **Local file** source too, not only over http. A command that arrives while the
page is still starting waits until its fonts and sounds are ready, then runs, so the graphic's
baked values never land over it. Once a command plays or stops the graphic, OBS's cuts no longer
play its entrance and exit. A source with **Shutdown source when not visible** ticked has
no page while it is hidden, so an event sent then is lost, and showing it again loads the graphic
fresh with its baked values. Leave that box off for a graphic you drive this way.

### 3b. The CasparCG adapter, one line per verb

| verb | AMCP |
|---|---|
| take `url` | `PLAY c-l [HTML] "URL"` |
| take `template` | `CG c-l ADD 1 "NAME" 1 "<json data>"` - play-on-load, so a take is one round trip |
| update | `CG c-l UPDATE 1 "<json data>"` |
| next | `CG c-l NEXT 1` |
| out (template) / out (clip or url) | `CG c-l STOP 1` / `STOP c-l` |
| take `media` | `PLAY c-l "NAME"` (+ `LOOP`); with playback, `PLAY c-l "NAME" [IN a] [OUT b] [MIX n] [AF "volume=g"] [LOOP]`, and for Clear at the end then `LOADBG c-l EMPTY [MIX n] AUTO` |
| sequence | `PLAY` the first entry as above, then `LOADBG c-l "NEXT" [IN] [OUT] [MIX n] [AF] [LOOP] AUTO` for the second; the runner queues each later one the same way, and after the last its own Clear |
| out `media` with `fadeOut` / with a follower queued | `PLAY c-l EMPTY MIX n` / `CLEAR c-l` |
| a refused take with a follower of a sequence queued | then `LOADBG c-l EMPTY`, without AUTO |
| pause / resume | `PAUSE c-l` / `RESUME c-l` |
| list template / media | `TLS` / `CLS` |
| state | `INFO c` (the whole channel), on a 2.3 or later server |
| channels | `INFO` (bare): one line per channel, `1 1080i5000 PLAYING`, on every version |

The data is JSON, which is what SPX sends and what every NoaCG export reads (its shim also takes
CasparCG's XML). Field ids are the export's own `f0`, `f1`, ... as `FIELDS.md` documents them.

**A clip's playback, as lines** (0.5.0, measured on 2.5.0 and 2.3 on 2026-09-28; the captures are
`p3-*.json` and `format-*.json` under `cli/test/fixtures/info/`, and `cli/test/playout.test.mjs` pins
every line and its order):

- **Times become the channel's frames at the rate INFO reports** (`framerate`, a fraction), read
  once per target and channel and refreshed by every reading the Bridge makes. For an interlaced
  format that rate is already the field rate, which is what `MIX`, `SEEK` and `LENGTH` count:
  `MIX 50` took a second on 1080p50 and 1080i50 alike, 1.67 s at 29.97 and 0.83 s at 59.94. A fade
  is at least one frame.
- **The level is `AF "volume=<gain>"`**, four decimals, on the clip itself. -12 dB (`0.2512`)
  measured 12.0 dB quieter than the same clip at 0 dB on both versions, through a Take and through
  an automatic switch, with the layer's `MIXER VOLUME` still at 1. No action ever sends `MIXER`.
- **Clear at the end** is the empty colour queued behind the clip. With a fade the server starts
  the mix that many frames before the end (0.5 s for `MIX 25`) so it finishes on the last frame; the
  outgoing clip's file fields vanish from INFO the moment the fade starts.
- **Behind a clip that starts part way in, nothing is queued with the take.** A `LOADBG … AUTO`
  sent within about 60 ms of `PLAY … IN n` (or `SEEK n`) fires at once on both versions: the
  follower airs and the trimmed clip never does; from about 90 ms on it waits for the trimmed end.
  Such a take plays its clip alone, and the runner queues its Clear or its next file once INFO shows
  the clip inside its segment.
- **Disarming**, measured: `LOADBG c-l EMPTY` without AUTO and `CLEAR c-l` each stop a queued file
  from airing; a refused `PLAY` (`404`) leaves it armed until one of them; `PLAY c-l EMPTY MIX n`
  fades the clip out and replaces the queued file.
- **Pause and AUTO:** paused before a follower's MIX window it waits; paused inside it the MIX
  freezes and carries on at Resume; a follower queued onto a clip already paused in its last frames
  starts at once. PAUSE lands about two frames after it is sent.
- **Preloading is not worth building yet:** a direct Take reaches its first frame about 115 ms after
  `202 PLAY OK` on 2.5.0 (95 ms on 2.3) with no black between clips, and a preloaded one about 55 ms,
  but a preload would take the layer's one background, which a sequence needs.
- **`202 PLAY OK` comes only after the file is open.** `PLAY c-l <file>` runs `LOADBG`, which
  builds the producer, and the ffmpeg producer opens and probes the file in its constructor
  (2.4 source: `AMCPCommandsImpl.cpp` `play_command`, `av_producer.cpp` `Impl`). The first frame
  follows once the first frames are decoded. So a very large clip (uncompressed, or ProRes 4444
  with alpha) is slower both to answer and to show, and the server runs one command queue per
  channel, so other commands on that channel wait for the open. An action line that was written
  and not answered within the 4 s wait is reported `uncertain`, never `unreachable`: the server
  may still run it, and nothing more is sent behind it (a Take's ending is said as not set). A
  preload would move the open before the press, but it also holds the channel's queue while
  nobody pressed anything; it waits for a measurement on a real heavy file (issue #2810).
- **2.3 names no producer inside a transition**, so a MIX and a fade to empty are read off what the
  transition carries (a colour, a clip's segment, a path). Its AUTO cut dropped about 40 ms of sound
  and held the outgoing clip's last frame one extra frame; 2.5.0's was clean.

**Reading `INFO`** (`cli/src/playout/info.ts`, `slotReading` in `adapters/casparcg.ts`). Measured on
the real 2.5.0 on 2026-09-28, with every capture kept under `cli/test/fixtures/info/` and the parser
tested against them rather than against the fake server:

- `INFO 2` answers `201 INFO OK` and ONE data line of XML whose own line breaks are bare LF.
  `INFO 2-10` answers the same whole-channel document, so the adapter asks for the channel.
- A clip's `file/time` is the position in the WHOLE file and the file's length; the part that plays
  is `file/clip`, its start and length. The countdown is `clip length - (time - clip start)`. A
  30-second file trimmed to 7.5 s from 5 s in, 1.04 s into the trim, reads time `[6.04, 30]` and
  clip `[5, 7.5]`: 6.46 s remain, not 23.96.
- `SEEK`, `IN`, `OUT` and `LENGTH` count frames at the CHANNEL's rate, not the file's: `SEEK 250
  LENGTH 375` on a 25 fps file in a 50p channel is 5 s in and 7.5 s long. Phase 3's trim and fades
  convert with the channel's rate.
- A clip and an audio file are both `ffmpeg`; a still is `image` and names itself by `file/path`;
  `PLAY c-l EMPTY` leaves a `color` producer; `STOP` leaves `empty`.
- A MIX under way is a `transition` foreground wrapping the incoming clip. A queued background is a
  `transition` wrapping its file too, and `frames_left` appears on the foreground only while that
  background waits with `AUTO`.
- **`202 PLAY OK` comes before the clip is on the layer.** An `INFO` a few milliseconds after the
  reply showed the layer still empty, or, on a re-take of the same file, that file still at its end;
  one about 130 ms later showed the new clip at 0. So for a second and a half after a Take, a
  reading that cannot be the new clip yet (nothing, another file, or further in than the time since
  the Take) is marked `arriving` and neither ends nor restarts anything. After that it means what it
  says.
- An `INFO` round trip took a median 1.5 ms and at most 3 ms over forty readings a quarter of a
  second apart with a clip playing (`info-timing.json`). Whether that rate ever costs a frame on air
  was not measured. The Bridge gives up on one after 1.2 s, before the page's own 1.5 s, so a server
  that stops answering never has two readings of a channel open at once.
- **2.3 answers the same way** (the build in this machine's 2.3.3 LTS folder, which reports
  `2.3.2 4de6d18f Dev`, captured the same day as `v2.3-*.json`): the same segment for the same trim,
  pause, loop and queued file, but no `<format>` element, and a clip named WITH its extension
  (`NOACG_FIXTURE/COUNT30.mp4`). Matching a reading to an item therefore ignores the extension, the
  case and the slashes' direction, on the Bridge (`playsItem`) and on the page (`namesItem`).

### The files a practice page runs

A practice page (`docs/work-specs/practice-run/spec.md`) plays a whole show with pretend equipment, inside
the page. Its answers must be this Bridge's, so it runs this Bridge's own code: how a request is read, what
is refused and in which words, what an action does to a slot and how a sequence goes on. Those rules sit in
files of their own, apart from the sockets, the MIDI driver and Node:

| The rules, shared | What only the Bridge has |
| --- | --- |
| `action.ts`, `act.ts`, `readings.ts`, `slots.ts`, `runner.ts` | `server.ts` |
| `adapters/casparcgLogic.ts`, `info.ts`, `amcpText.ts` | `adapters/casparcg.ts`, `amcp.ts` |
| `adapters/vmixLogic.ts`, `vmixPlayers.ts`, `vmixClipTimer.ts`, `vmixMediaRules.ts`, `vmixState.ts` | `adapters/vmix.ts`, `vmixTcp.ts`, `vmixMedia.ts`, `vmixOutputs.ts`, `vmixClipLength.ts` |
| `adapters/obsLogic.ts` | `adapters/obs.ts`, `obsSocket.ts`, `obsSettings.ts` |
| `adapters/ografLogic.ts` | `adapters/ograf.ts` |
| `oscMessage.ts`, `httpCueMessage.ts`, `midiSending.ts`, `companionRequest.ts`, `obsScene.ts`, `cueAnswers.ts` | `osc.ts`, `httpCue.ts`, `midi.ts`, `companion.ts` |

- A shared file imports nothing from Node, uses no `Buffer` or `process`, and has no TypeScript parameter
  properties, because the site's tests load it as it is.
- The site's bundle holds these files, so a change to one builds the site:
  `DEPLOYED_BRIDGE_FILES` in `scripts/deploy-affecting-paths.mjs`, whose test walks the imports.
- `src/control/pretendStudio.ts` puts them over a pretend CasparCG, vMix, OBS and OGraf server (`pretendCaspar.ts` and
  the files beside it) and pretend devices.
  `cli/test/practice.test.mjs` puts one table of requests to it and to the real Bridge, and the answers
  and what would leave the computer must agree. A new route or refusal gets a row there.

### AMCP, precisely

- **CRLF line protocol.** Every command ends `\r\n`; so does every response line. The wire is
  UTF-8: a clip named `Jääkiekko` lists and plays under its own name (measured 2.5.0, 2026-09-22;
  the first agent wrote latin1 and mangled it).
- **Responses are numeric codes**: `2xx` fine (`201` = one data line follows, `200` = several
  until a blank line, `202` = done, no data), `4xx` the client's fault (`404 PLAY FAILED` for a
  missing file), `5xx` the server's.
- **Quoting.** Inside a double-quoted argument the server's tokenizer reads exactly `\\`, `\"` and
  `\n`; anything else after a backslash is dropped. `amcpQuote` escapes those three and refuses a
  carriage return, which would end the command.
- **CG addressing is `<channel>-<layer>`.**
- A connection that opens and says nothing is normal - CasparCG has no greeting banner, so the
  Bridge must not wait for one before writing.

---

## 4. The route with no browser in it

Every browser-side constraint in §1b disappears if the operator is in a terminal, so the same
commands exist there and are the honest answer for a locked-down browser and for a
machine where clicking a permission prompt is not going to happen:

```bash
noacg caspar play --url "https://noacg.studio/output?production=my-show" --channel 1 --layer 20
noacg caspar send 'CG 1-21 ADD 1 "HOUSE_STRAP/HOUSE_STRAP" 1 "{\"f0\":\"Anna\"}"'
```

`noacg caspar status` is the same round-trip as the Settings button, and is the first thing to
run when the panel says something is unreachable - it tells you whether the problem is between
the browser and the Bridge, or between the Bridge and CasparCG.

---

## 5. The playout server's own library, cued from the rundown

**The pain this answers** ([`docs/backlog/video-through-playout-wrapper.md`](https://github.com/NoaCG/NoaCG-Studio/blob/745c6f2dcd9ce5e82cc6655c652e08f0568800fd/docs/backlog/video-through-playout-wrapper.md)): a show is graphics
AND clips, and the moment a clip had to roll the operator left NoaCG for the CasparCG Client.
The model is SPX's `filelist`, copied exactly: the operator picks a NAME from what is already on
the server, and the machine that owns the file plays it. Nothing is uploaded, ever.

- **Discovery is the server's library, through AMCP only.** `TLS` and `CLS` (and `THUMBNAIL
  RETRIEVE` for a clip's picture, asked for as rows scroll into view) go through the Bridge to
  the server, which answers them from its media scanner. The scanner runs on the SERVER box and
  is reachable only by the server itself; nothing here reads a folder on the laptop or mounts a
  share. When the scanner is not running the server answers `501 TLS FAILED`, about five seconds
  late (its own timeout toward the scanner, measured on 2.5.0), and the picker says exactly that,
  with a name box under it so an operator who knows the template's name is never at a dead end.
  On the server source the AMCP proxy carries `/cls`, `/tls`, `/fls`, `/cinf` and `/thumbnail`
  only; the scanner's richer `/templates` (GDD) is not reachable this way, and no scanner port is
  opened for it.
- **Browsed as folders** (2026-09-25). The server names a file by its path under its media or
  template folder (`SPORTS/HOCKEY/GOAL_REPLAY`). Listed flat, a deep library's names pushed the
  Add buttons out of the popover. The picker now shows the folders at the current level first,
  then the files there by their own name, truncated, with the full name on hover. A path line
  above steps back out. The list is still one `CLS` or `TLS`; the folders are drawn from the names
  on the page (`folderView` in `PlayoutItemPicker.tsx`), so no new Bridge route was needed.
- **A PlayoutItem** in the show record (`src/model/shows.ts`, additive optional): adapter, kind,
  the server's name, the channel and layer, a clip's length, whether a clip loops (§5a), a
  template's fields. A cue over it is an ordinary `ShowCue` with `source: 'playout'`.
- **Channels** (2026-09-23). A real broadcast runs graphics on one CasparCG channel and video
  inserts on another, and one rundown holds both. Settings -> Playout names the server's channels
  once (`spx-gfx-caspar`, additive: a record from before reads as one row, its one channel) and
  holds two defaults: the GRAPHICS channel, where the output URL and new server templates go,
  and the CLIP channel, where new clips go. A row starts named by its number (`Channel 2`; until
  2026-09-25 the defaults were `Graphics` and `Inserts`, which assumed a use) and a name the
  operator has not changed follows the row's number. Adding the first extra channel makes it the
  clip default, so a stock one-channel server never has a clip aimed at a channel it lacks. With a Bridge that has the `channels` feature (0.8.1) the table shows each row's video mode as the server reports it, says which row the server has no channel for, and Add channel adds the next channel the server has rather than the next number up; with an older Bridge, or a server whose reply it cannot read, the table works as before. Every server cue then picks its channel in its editor, beside the layer,
  from that list - never a typed number - and the rundown row wears the address as the server
  writes it (`2-10`). `PlayoutItem.channel` is optional and a plain number: absent means the
  graphics channel, which is where every item saved before it has always played, and a number
  the studio does not name (a production made elsewhere) stays listed as itself. The channel
  lives on the item beside the layer, so every cue of one server item shares its slot, the way
  every cue of one graphic shares its layer. The production's own graphics stay on the graphics
  channel with the output URL; a second output page on another channel is a later slice
  ([issue #767](https://github.com/NoaCG/NoaCG-Studio/issues/767)).
- **No purpose names (2026-10-01, docs/work-specs/studio-day-playout).** Settings calls the two
  defaults what they are: **NoaCG output** (the slot the output URL plays on, stored as
  `channel`/`layer`) and **New media** (the channel a new video, still or audio file starts on,
  stored as `clipChannel`). A new item stores its channel as a number. Channel and layer sit
  beside the note for every server item, clips included. The output's own slot is guarded: a
  server item set to it is refused at Take with the reason, because playing anything there
  replaces the output (measured on 2.3 and 2.5), and no default puts an item there.
- **Layers.** A server template takes the next free layer counted across graphics and templates,
  like a graphic, skipping the NoaCG output's layer on its channel. Clips share layer 10, below every graphic, on purpose: one clip at a time, and
  a strap never disappears behind a rolling VT. Audio files (the server's own word for them, kept
  since 2026-09-28) play on layer 5, below the clips, so a sting never knocks a VT off and a music
  bed survives both.
- **Fields.** A template NoaCG exported brings its fields back from the library, matched by its
  export slug (`HOUSE_STRAP/HOUSE_STRAP` on the server was exported from the graphic whose slug
  is `house_strap`). Any other template takes the field ids the operator types (`f0, f1`), and the
  cue editor grows a field on demand. The cue editor is the same shape as a graphic's: title,
  fields, note, layer - with the Bridge's last word on the server where the unsent line would be,
  polled every few seconds, and Take disabled with that sentence while the server is not there.
- **Verbs** go through the Bridge as one action each and never as a row in the command log:
  nothing renders a server item, the `/output` page would have nothing to do with it, and a
  phone cannot reach the operator's Bridge. The published payload still carries the playout cues
  (`OutputPayload.playoutCues`, additive, each with the channel and channel name the operator's
  studio resolved at publish). An OBS or vMix cue also carries its `adapter` and the `address`
  the production page prints for it (`Game / NoaCG`, `NoaCG Clips`), since its channel and layer
  name no real slot. The hosted control page that listed them is retired; no page in this
  repository reads the list now.
- **Where a verb goes.** A take goes to the slot the cue is set to now; the page remembers that
  slot, and Update, Next, Pause, Resume and Out go where the take WENT, so a channel changed while
  a cue is on air never strands it. A take onto a slot another cue of the rundown holds replaces
  it there too. **All out** sends one Out per server cue the rundown has up, each on its own
  channel and layer, and no channel-wide `CLEAR`: another client's layers on the same server are
  not the rundown's to clear.
- **All out and a Take still out** (issue #4694). A Take pressed before All out and not answered yet
  is taken off too. One that has not left the page is never sent. For one that has, a CasparCG layer
  gets a `clear` and an OBS source an `out` in the press itself: the Bridge runs one slot's commands in
  the order they came, so it lands behind that Take and ahead of the next one. On vMix the cut waits
  its turn on the player and names the playback the Take's own answer gave.
- **What the page believes, and what the server says** (phase 2 of `CLIP_PLAYBACK_PLAN.md`,
  2026-09-28). An accepted command marks the row ON AIR at once; a refused one never marks it, and
  the note line says which hop refused and why. Then the server has the last word: while the
  production has server cues and both the Bridge and the server can be read (§3a), the page asks
  `/state` for each channel its rundown uses, twice a second while something is up there and every
  three seconds otherwise, never with a second request out, and at once when the tab comes back
  into view. A clip the server ended or someone replaced takes its row off air with it, so the verbs
  and All out follow the server, not the page's memory.
  - **A reading only changes what the page believes.** Nothing in the poll can send a command, and
    no timer on the page ever fires or queues a clip.
  - **A reading older than the last action the page saw accepted is set aside**, by the
    slot's generation (§3), so a slow answer cannot undo a Take or a Pause on screen.
  - **After a reload** a clip this Bridge started is put back on its cue by its instance, on the
    layer where it plays even if its cue has since been set to another layer of that channel (a
    channel the rundown no longer names is not read after a reload). Anything
    else on a rundown slot is listed as `Unidentified item on 2-10` with its file, never matched
    by file name. A slot another client took over marks its cue `replaced on the server`.
  - **Two update speeds.** The clip clock and the rows' remaining times read a small timing store of
    their own; the rest of the page re-renders only when what is on air changes. What the page
    shows is described in `PLAYOUT_DASHBOARD.md`.
  - **Still planned** (`docs/RUNDOWN_AUTOMATION_PLAN.md` §2.7): after an accepted Take or Out the
    page writes the cue's ON AIR marker to the command log so a second production page can show
    it and a timed clip can recover its deadline. The verb still goes only through the Bridge.

### 5a. Clip playback: what CasparCG already does, and what NoaCG uses

A show that has to open the CasparCG Client to loop a background is a show NoaCG did not serve.
The rule is the one the whole Bridge follows: **use the server's own AMCP parameter, never a
timer in the page**. A page-side timer dies with the tab. A native parameter keeps running on
the server whatever happens to the operator's laptop.

What CasparCG 2.3-2.5 does natively for a clip on a layer:

| Operator wants | Native AMCP | In NoaCG |
|---|---|---|
| Play once / stop | `PLAY c-l "CLIP"` / `STOP c-l` | since 2026-09-22 |
| Pause / resume | `PAUSE c-l` / `RESUME c-l` | since 2026-09-22 |
| **Loop** | `PLAY c-l "CLIP" LOOP` | **2026-09-25**: a Loop box in the clip's cue editor (`PlayoutItem.loop`, additive). Protocol v2 already carried `loop`, so the Bridge 0.4 on the Releases page plays it with no new download. |
| Fade in | `PLAY c-l "CLIP" MIX <frames>` (also `PUSH`, `WIPE`, `SLIDE`, with an easing) | **2026-09-28** (Bridge 0.5.0): Fade In, Short or Long, as `MIX` |
| Fade out | `PLAY c-l EMPTY MIX <frames>` (mixes the layer to nothing, then it is empty) | **2026-09-28**: Fade Out, on Out and on Clear at the end |
| Play the next clip when this one ends | `LOADBG c-l "NEXT" AUTO` (optionally `MIX <frames> AUTO`) | **2026-09-28**: At the end, Play next, run by the Bridge (§3) |
| Clear the layer when the clip ends | `LOADBG c-l EMPTY AUTO` | **2026-09-28**: At the end, Clear |
| Level | `AF "volume=<gain>"` on the clip (`MIXER c-l VOLUME` is a layer gain that outlives the clip, and is not used) | **2026-09-28**: Level in dB, applied at the next Take |
| Loop switched on or off while playing | `CALL c-l LOOP 1` / `LOOP 0` | **2026-10-02**: the Bridge's `ending` verb changes a playing clip's ending without playing it again (feature `ending`, not yet released); the page does not send it yet ([backlog](https://github.com/NoaCG/NoaCG-Studio/issues/763)) |
| Start part-way / trim | `SEEK <frame>`, `IN`/`OUT`, `LENGTH` | **2026-09-28**: Start at and End at as `IN`/`OUT`, in the cue's main settings since 2026-12-03 |

**Built 2026-09-28** (phase 3 of [`CLIP_PLAYBACK_PLAN.md`](CLIP_PLAYBACK_PLAN.md), NoaCG Bridge
0.5.0): every row above but the live loop switch. Each setting belongs to the cue, not the shared
file; the lines are in §3b and what the operator sees in `PLAYOUT_DASHBOARD.md` §2h. The plan was
decided with the owner and reviewed against the code and the CasparCG source; its §4 corrects the
sketch below where they differ (a fade at the end overlaps the clip's last frames; a still never
ends; `MIXER VOLUME` is not used). The sketch was its input and is kept as the record of it.
Each item in it is additive in the record and in protocol v2 (no version bump), and each needs a
Bridge release:

1. **Fade.** One per-clip setting, *Fade: none / short / long*, stored as frames. None is 0,
   short 12, long 25, counted in the channel's own frames because that is what `MIX` counts.
   Take sends `MIX n` after the clip name. Out on a faded clip sends `PLAY c-l EMPTY MIX n`
   instead of `STOP`, so the clip fades away and leaves the layer empty. That changes `take` and
   `out` by one optional `transition: { type: 'mix', frames }` field, and `casparLine` by two
   branches. It is the one change operators will feel on every insert.
2. **Then play.** One per-clip pick, *Then play: nothing / <another clip cue on the same slot>*.
   After a Take, the page sends `LOADBG c-l "NEXT" AUTO` (with the fade if the next clip has
   one). CasparCG switches at the last frame by itself: no timer, no gap, and it works with the
   page closed. The limit is native too. A layer has one background, so this chains ONE clip
   ahead. A longer playlist needs the page to learn when the switch happened and queue the next
   one, which is OSC state (§9, milestone 2). Until then a rundown of clips is taken cue by cue,
   the way the CasparCG Client's own rundown does it without its auto-step.
3. **Not proposed:** a NoaCG-side playlist engine, clip trimming, or audio mixing. Each is a
   real feature of a dedicated playout tool, and none of them was what sent the operator back to
   one. The Loop and Fade rows above were.

---

## 6. The exe

`cli/scripts/build-bridge-exe.mjs`: esbuild bundles `cli/src/playoutEntry.ts` (the bridge command
alone - the headless browser and the MCP server never enter the file) into one CommonJS file,
Node turns it into a single-executable blob, the running `node.exe` is copied and `postject`
injects the blob. The version is baked in, because the exe has no `package.json` beside it. The
script refuses to report success until the result has started on a free port and answered
`/health` as NoaCG Bridge with its own version, `bridgeVersion` in `cli/package.json`. Measured on this machine: 86 MB, starts,
answers.

**One Bridge for every playout system** (owner, 2026-12-24,
[issue #1660](https://github.com/NoaCG/NoaCG-Studio/issues/1660)). CasparCG, vMix, OBS, OGraf servers,
the OSC, HTTP, MIDI and Companion cues and local data files are all in this one program, and a new
system is an adapter in it, never a download of its own. There was never a separate download per
system, so nothing had to be retired. A Bridge already on a computer keeps working while the
protocol version stays the same: a page that needs a newer feature says so by reading the Bridge's
`features`, and the older releases stay on the Releases page.

**Two products, two homes.** The NoaCG CLI is for a creator making graphics with an agent; NoaCG
Bridge is for the operator connecting NoaCG Playout to a playout system. To the people who use
them they are two tools with nothing in common, and the release path keeps them apart: the CLI is published to npm by `release-cli.yml` on a `cli-v*`
tag, and the Bridge is published to the repository's GitHub Releases page by
`release-bridge.yml`, which makes the `bridge-v*` tag. Both are described, side by side, on the public
Tools page (`/tools`, `tools.html`), which the landing page, the docs and the
studio's Playout settings all link.

**Two version lines (owner, 2026-10-24).** The Bridge's code is `noacg bridge` in the CLI
package, but the two have separate version numbers: the CLI's is `cli/package.json` `version`,
the Bridge's is `bridgeVersion` in the same file, and it moves only when the Bridge changes. This
replaces the shared number of 2026-09-23, under which the Tools page offered Bridge 0.9.0
beside a CLI at 0.12.3 and nobody could tell whether the gap mattered. The Bridge window, `/health`,
the exe's file name and its Release all carry `bridgeVersion`; the studio never compares it (it
reads the protocol version and the feature list, below). "Latest" is resolved per product,
never shared:

- the Bridge: every Bridge release is created with `--latest`, so
  `https://github.com/NoaCG/NoaCG-Studio/releases/latest` is always the newest Bridge, even with
  the older `cli-v*` Releases from before the split still on the page; the Tools page asks
  GitHub for the newest `bridge-v*` release BY TAG and links its asset. The file name carries the
  version (`NoaCG-Bridge-0.6.1.exe`, with `.sha256` beside it), so there is no fixed direct link;
  0.4.0 to 0.6.0 were published as plain `NoaCG-Bridge.exe` and the page still accepts that.
  The Companion module also has Releases on that page (`companion-v*`,
  `.github/workflows/release-companion.yml`), created with `--latest=false` so they never take
  `releases/latest`, and its card resolves its own tag the same way;
- the CLI: npm's `latest` for `@noacg/cli`, which the Tools page reads from the registry.

Each card on the Tools page shows the version of the file it links to. The Bridge card
offers the download and nothing else (2026-10-24): it used to add `npx -y @noacg/cli bridge`, but
that runs the Bridge code inside the newest CLI, which can be newer than the newest Bridge
release, so one card offered two Bridges. `noacg bridge` still works for a developer who has the
CLI; it reports the `bridgeVersion` of that package, which names the last Bridge release or the
one being prepared, so between releases its code may be ahead of that number.

A Bridge release is moving `bridgeVersion` and writing its section at the top of
`cli/BRIDGE_CHANGELOG.md`, in one change; `npm run build` refuses one without the other, and
changes not ready to release wait under an `## Unreleased` heading. When that lands on `main`
(owner, 2026-10-08) the workflow builds the exe from that commit and creates the Release and its
`bridge-vX.Y.Z` tag. "Run workflow" on main with `dry_run` off repeats one that failed. The workflow
publishes only from main and refuses a version already released and a version with no section in `cli/BRIDGE_CHANGELOG.md`, written for the operator deciding whether
to download again. The Release page is that section placed into `cli/BRIDGE_RELEASE.md` (what it
is, what changed, how to install, where the guide is), and
`node cli/scripts/release-notes.mjs --bridge` prints it. The Actions tab's "Run workflow" is a
rehearsal by default and keeps the exe as a workflow artifact.

**Unsigned, for now.** The injection invalidates node.exe's own signature and there is no NoaCG
code-signing identity yet, so SmartScreen shows "Windows protected your PC" (More info -> Run
anyway) on a machine that has never seen the file, and a school's AppLocker may refuse it
outright. Signing is an identity the project has to buy (Azure Trusted Signing is the cheap
route). The studio compares the Bridge's protocol version from `/health`, not its semver: an
older Bridge is told apart from a missing one, and Settings -> Playout says "update NoaCG
Bridge".

### How a Bridge updates

Issue #5168 has the rules and the failure cases. On Windows only: no other Bridge is released. The code is in
`cli/src/update/`, each file with its reasons.

- **The operator decides, and a running Bridge never changes.** Settings -> Playout and the pairing page say that a newer
  version is out. **Update** fetches it, and the next start uses it. **Update NoaCG Bridge automatically** is off at first
  and takes a version only once it has been public for three days.
- **It must be ours.** Beside the exe a release has `<exe>.sigstore.json`: GitHub's word, signed by Sigstore, that
  `release-bridge.yml` on main made the file with this name and checksum. A Bridge checks it without the internet after
  the fetch and again at every start. It does not hold against somebody who can change main. An exe whose copy
  of Sigstore's keys (`trusted-root.json`) is too old takes no update and shows the way to the Tools page.
- **The file that the operator opened stays as it is.** It starts the newest accepted version from
  `%LOCALAPPDATA%\NoaCG\Bridge\update` in the same window and with the same options, and waits for its end. A version that does not
  say within 30 seconds that it can start gives way to the last one that worked, then to the opened file itself. After it has
  taken the port nothing is started over; if it crashes later on, the next opening uses the good one.
- **Promises that no later version may break**, because an exe opened years ago keeps choosing and starting what runs: the
  name of the workflow file, the branch, the repository, the tag and the exe; `state.json`; `--handover` and its messages; `--update-check` with
  its answer 10; `--help` with its answer 0. The release starts the new exe through the oldest one that updates itself.
- **To withdraw a version**: put "(withdrawn)" into the title of its Release, then delete its files, and keep the Release. A
  Bridge that has read that uses the version no more from its next start on, and its page says so.
- **What is sent**: requests to GitHub for the public list, after each start and once a day, and for the file.
- **Tried by** `cli/test/updates.test.mjs`, and `cli/test/updates-exe.mjs` with real programs, which the release runs on Windows with a
  real console window. Its exes have a list and signing keys of the test built in, so no other exe can be told another address.

---


### The macOS and Linux programs

Not offered for download. A rehearsal of `release-bridge.yml` (Run workflow, dry run) builds them
beside the exe and keeps them for 14 days as artifacts, which anyone signed in to GitHub can fetch; no
release waits for them or carries them. Until they are offered, `npx -y @noacg/cli bridge` runs the same Bridge on
both, and needs Node.

- **One script.** `build-bridge-exe.mjs` builds for the system it runs on and proves the same things
  there: it starts, answers `/health`, loads its MIDI driver and measures the tone. The download is
  `NoaCG-Bridge-<version>-macos-arm64.zip` or `-linux-x64.tar.gz`, because a browser drops a bare file's permission to run.
- **macOS on Apple silicon, 13.5 or later**, the oldest Node 24 runs on. The build reads the minimum
  version of all four programs and libraries in it and refuses a newer one. Node's signature is
  removed before the injection and an ad hoc one, which names nobody, is put on after it. **Intel Macs**
  are not covered: Node 24's documentation says it does not support single-file programs on macOS x64.
- **It is a program in Terminal, not an app.** Finder opens it in Terminal, and the program inside the
  archive has no version in its name because Finder would take `.0` for a file extension. macOS 15 and later ask
  before a program may reach the local network, except one started from Terminal
  ([Apple TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)).
  A Bridge started by another program may need that permission, and without it a server on another computer does not answer.
- **Closing the terminal window** stops the Bridge as Ctrl+C does, on macOS and Linux: an action in
  progress may finish. Windows ends a program whose window is closed, and the Bridge does nothing about it.
- **First start on macOS.** A copy downloaded in a browser is blocked once: open it, then System
  Settings, Privacy & Security, Open Anyway. A download that opens normally needs a Developer ID signature and Apple's
  notarization, which need a paid Apple Developer Program membership, about 99 US dollars a year.
  Notarization also asks for the hardened runtime, so Node will probably need permission for its
  compiler, and the MIDI driver and audio reader the Bridge unpacks need signing too. None of that was tried.
- **What each system gets.** CasparCG, OGraf servers, OSC, HTTP, MIDI, Companion and OBS use code that is
  the same everywhere. vMix runs only on Windows, and the Bridge has to be on the same computer. Linking
  a local file needs a file window, which the Bridge only has for Windows.
- **Not checked yet:** a real Mac and a real Linux desktop, once each: start, pair in Chrome and
  Firefox, a CasparCG server on another computer, OBS, a media folder under `/Volumes`, a long run with the
  window hidden, and an update over an older version. A Linux desktop also needs a file it can start,
  because a double-click there opens no terminal window. In Safari the Bridge
  is reached through its small window (§1e).
- **The Tools page** resolves one file per release now. It would offer the file for the visitor's
  system, with the others beside it.

### The audio reader inside the exe

The exe also carries an audio-only LGPL ffmpeg and ffprobe for Windows
(`docs/AUDIO_TIMELINE_LOUDNESS_PLAN.md` §3.3). `cli/ffmpeg/build.sh` builds them from a pinned
FFmpeg commit with only LGPL parts, cross-compiled with mingw-w64 on Ubuntu in the release
workflow; `build-bridge-exe.mjs` adds them as single-executable assets with a manifest of their
checksums, and its proof measures a -23 dBFS tone from a fresh cache folder and refuses anything
but -23.0 LUFS. At run time (`cli/src/playout/audio/tools.ts`) they are written once to
`%LOCALAPPDATA%\NoaCG\Bridge\ffmpeg\<version>-<checksum>\` and re-checked before every start; a
changed file is rewritten from the exe. Each Release carries the licence text, `BUILD.txt` (the
commit and configure line), the recipe and the exact source archive. Outside the exe,
`NOACG_FFMPEG_DIR` names a folder with the same two programs; CI builds the Linux variant from the
same recipe for the CLI tests. `--measure <file> [--in s] [--out s]` prints the reading Normalize
uses, for checking a recording in the studio; it exits 1 when the file is too short, silent or has no sound.


### The MIDI driver inside the exe

MIDI outputs need native code: the prebuilt driver of `@julusian/midi` (MIT, with RtMidi inside, also
MIT), 350 KB for Windows. `build-bridge-exe.mjs` adds it as a single-executable asset with both
licences, and its proof has the exe unpack it, load it and read the build machine's outputs. At run
time (`cli/src/playout/midiWorker.ts`) it is written to
`%LOCALAPPDATA%\NoaCG\Bridge\midi\<checksum>\` with the licences beside it and re-checked before
every load. From npm it is an optional dependency, so a system without a prebuilt driver installs the
CLI as before and its Bridge does not list `midi`.

**It never runs in the Bridge's own process.** A fault in native code, or in a device's driver under
it, would stop the Bridge and with it a show's clips. The first MIDI request starts a second process
(the exe again, with `--midi-worker`), the only one that loads the driver. A press waits at
most a second for it to start, then sends nothing and says so. A process that takes a message and does
not answer within a second is stopped, as is one stuck at its start, and a later press starts another. A Bridge
nobody sends MIDI through never starts it. A port is closed two seconds after its last message,
because most Windows MIDI drivers let one program in at a time.

**Outputs are found by name.** Two of the same name are told apart by their order (`UM-ONE`,
`UM-ONE (2)`), so unplugging the first gives its name to the second.

**`sent` says less on macOS and Linux.** There the driver only prints a failed send to its error output,
so a message the system refused can still read as sent. On Windows the driver reports it.

Checked by `.github/workflows/midi-proof.yml`: every kind of message, byte for byte, as a MIDI output
receives it - from the Windows exe through Windows' own MIDI system to a test driver, and from the npm
Bridge and the one-file program on macOS to a virtual port - two outputs of one name, and a one-file program whose driver cannot load. Not
checked: a real MIDI device, a virtual cable such as loopMIDI, a desk's answer to Show Control, and a
send on Linux.

### A production's data file

On Windows, `/health` lists `data-file` (`docs/work-specs/file-and-excel-sources`, D6 to D8,
`cli/src/playout/dataFile.ts`). `/data-file/choose` opens Windows' own file window on this computer
for one source of one production and keeps the path in `data-files.json`. A choice for a source that
already has a file may name it, and a file of another name then changes nothing. `/data-file/read`
answers the file's name, size, modified time and bytes (base64), or no bytes when the size and time are
the ones the page already has. `/data-file/forget` drops the path. All three want the pairing token
and an allowed origin. The page can never name a path, and no answer or log line holds one. Only
.xlsx, .csv, .tsv, .txt and .json files up to 1 MB are read, and never written to. The Bridge does not
read their format; the page does. At most two reads wait for a disk at a time, one for each disk or
share, and each is answered within four seconds, so a network share that has gone holds up neither
playout nor the files elsewhere.

Checked in `cli/test/data-file.test.mjs` with a stand-in for the file window. Not checked: the real
window, a workbook open in Excel, and a file on a network share. Windows' own window in Chrome refuses a
workbook that is open in Excel, so expect the same here.

### The server's media folder and the audio jobs

`/media-folder` keeps, per remembered CasparCG server, the folder this computer reads the server's
files from (a share such as `\\PLAYOUT\media`), beside its studio setup in `caspar-servers.json`,
and answers a check of it: `linked`, `not-linked`, `access-denied`, `offline` or `not-this-server`
(`cli/src/playout/audio/mediaFiles.ts`). A server name becomes a file by a strict rule: each
subfolder by name ignoring case, then the files whose name without extension equals the leaf, and
exactly one with the size the server lists; nothing is searched by bare name, and a path that
leaves the folder is refused. `/audio/start` queues a `waveform` or `measure` job on a listed file,
`/audio/job` reads it (progress 0 to 1, then the result and the file's `bytes:changed` key), and
`/audio/cancel` stops it (`cli/src/playout/audio/jobs.ts`). Jobs run one at a time, the same
request is the same job, and a file whose size or modified time moved during the read gives no
result. `/health` lists `media-folder` and `gain-20` always and `audio` only with the reader.
`gain-20` raises a take's `playback.gain` ceiling from 2 (+6 dB) to 10 (+20 dB).

`/media/copy` copies a listed file to a CasparCG-safe name beside it, for the playout picker's
"Copy as" button (issue #2798, `cli/src/playout/mediaCopy.ts`), and `/media/copy-job` reads the
copy: progress 0 to 1, then the new name as the server lists it once it does. It is a copy, never
a rename or a delete, because other cues still name the old file. It is refused when any file
beside it already has the new name (any extension, any letter case, as CasparCG lists them), when
the folder is not linked, when the folder leads out of the share, and for a name that is not one
plain ASCII file name or that Windows reserves. The bytes go to a `.noacg-part` file first and take
the new name only when complete, so the server never lists half a file. `/health` lists
`media-copy` when the Bridge has its CasparCG adapter.

Checked by `.github/workflows/media-share-proof.yml`, by hand: the Windows exe copies through real
Windows shares, by address and by drive letter, on a disk with hard links and on one without (there it
renames), and a user who may only read is refused in words and leaves nothing behind. Not checked: a
share on another computer or a network storage box, and Windows other than the build machine's Server.

## 7. Diagnosing it - the hops, never one generic red

The panel never says "failed". It says which hop failed, because the hops have nothing to do
with each other and most of them are the user's to fix:

| State | What the app saw | What it says |
|---|---|---|
| `permission` | `navigator.permissions` reports `prompt` for `loopback-network` (or `local-network-access`) | Your browser is asking - answer the prompt at the top of the window. In Firefox, the sentence quotes Firefox's own words: "access other apps and services on this device". |
| `permission` | it reports `denied` | Allow "local network access" for this site, in the icon left of the address. |
| `permission` | no name is known AND the browser is Safari | Safari needs the small window (§1e), and it is not open. With it open, the rows below apply. |
| `bridge` | no name is known, not Safari (a browser without the gate) | Start NoaCG Bridge: nothing stands in the way, so the Bridge is simply not answering. |
| `bridge` | `/health` unreachable with the permission not in the way | Start NoaCG Bridge on this machine (double-click the NoaCG Bridge file you downloaded; Settings -> Playout links the download). |
| `bridge` | `/health` answered, then a route came back 403 | The Bridge is running for a **different** deployment. Restart it with `--origin <this site>`. |
| `outdated` | `/health` answered as the old agent, or below protocol 2 | Update NoaCG Bridge. |
| `token` | `/health` answered, then 401 | The Bridge rejected the token. Pair this browser again from the link it prints. |
| `server` | the Bridge answered, the AMCP socket did not | CasparCG did not answer on `<host>:<port>`, with the socket error in brackets. |
| `server` | the server answered with a `4xx` | CasparCG refused the command, quoting its status line (`404 PLAY FAILED` reads "no such file"). |
| `scanner` | a list came back `501` | The server answered, but its media scanner is not running. |
| `ok` | AMCP `201 VERSION OK` | Shows the server's own version string. |

Every request asks `/health` first, with one exception: a server action (`/act`) to an address this
page load has already heard answer as a current Bridge goes at once, so a Take never waits on a
health request (docs/work-specs/live-publishing/spec.md W1). When that action cannot reach the
Bridge, `/health` is asked then, and the table above says why.

`config` is one more state for settings that are not filled in yet, and it is why **Test
connection** is disabled rather than offering a call that must fail. `permission` is only ever
offered when it is possible - a NoaCG on `http://localhost` or a LAN self-host cannot hit it
(§1b), and saying so there would be a lie.

---

## 8. What has actually been verified

Stated plainly, because this doc's whole purpose is to not overstate.

- **Reproduced on this machine (2026-08-24)**: everything in §1.
- **On real servers on this machine, 2026-09-10** (2.3.2 and 2.5.0, screen consumer): the output
  URL loaded with one command, cued from the dashboard, updated live, recovering after a channel
  restart and a server `RESTART`; the first agent's `status`, `play` and `stop`. Whether a press
  was needed was not recorded; on 2026-10-24 (2.5.0, Bridge 0.12.3) a server restart needed Load,
  which is what #1657 changed (§3, after a restarted Bridge). The reload by itself is pinned against
  fakes (`scripts/bridge-watch.test.mjs`, `e2e/bridge-connect.spec.ts`); on a real server it is
  parent phase S's walk.
- **On the real 2.5.0 with its media scanner, 2026-09-22**: `TLS`, `CLS`, `CINF`, `THUMBNAIL
  LIST` and `THUMBNAIL RETRIEVE` captured and written into the parsers' tests; a clip named
  `Jääkiekko` played under its own name; `CG ADD` with data holding a quote, a newline and an `ä`
  accepted; `404 CG ADD FAILED` and `404 PLAY FAILED` for missing files; with the scanner stopped,
  `VERSION` answers and `TLS` answers `501 TLS FAILED` after about five seconds. The whole
  milestone walk - the exe paired, a published quiz and scoreboard on the channel through the
  Bridge, revealed and scored from the dashboard, a server template and a still cued, taken,
  updated and taken off - is `e2e/configured/bridge-real-server.spec.ts` (`BRIDGE_REAL=1`), with a
  `PRINT 1` frame after every step; its record is the owner-queue file of that date.
- **On the real 2.5.0 with two channels, 2026-09-23** (a second `<channel>` with a screen consumer
  in `casparcg.config`): one rundown took a server template on 1-21 and a clip on 2-10, moved the
  template to channel 2 while on air (Out reached 1-21, the next Take landed on 2-21), and All out
  cleared channel 2 back to an empty frame while a still played on 1-5 by hand stayed up. The
  walk is the second test in `e2e/configured/bridge-real-server.spec.ts`, with `PRINT 1` and
  `PRINT 2` frames after each step. The same server's `CLS` lines are what showed the last field
  is a time base, not a rate (`cli/src/playout/amcp.ts` `parseCls`).
- **On the real 2.5.0, 2026-09-28** (two 1080p50 channels): the `INFO` captures of §3b, and the
  page's clip clock against them with this branch's Bridge in process. The clock matched `INFO` to
  the second across six samples; it warned at -0:10 and pulsed at -0:05, then read `HOLDING +0:00`
  and `+0:01`; a reload mid-clip restored the row and the clock; a `PLAY` of the same file from
  another client marked the cue `replaced on the server`; Out cleared it. The first run is also what
  found the `202 PLAY OK` race of §3b: a fresh Take dropped off air for one reading, and a re-take of
  the same file read as someone else's restart.
- **On the real 2.5.0 and 2.3, 2026-09-28, for 0.5.0**: the measurements of §3b (fade timing, the
  level through a FILE consumer and ffmpeg's volumedetect, disarming, pause around a MIX, `IN` and
  `OUT` under AUTO, frame rates in four formats, Take to first frame). Then the built 0.5.0 Bridge,
  through its own HTTP route and a logging proxy in front of 2.5.0, with `INFO` sampled every 50 ms:
  a three-clip sequence with 1-second fades and a Clear with a half-second fade out (each MIX began
  1 s before the end of the clip before, the clear fade 0.5 s before the last one's, never a frame
  of nothing between); a first clip trimmed to start 4 s in, seven times, three of them with the
  runner's reading forced into the first 90 ms (it read the clip as not yet started and queued
  nothing, and the trimmed clip aired every time); Out in the middle (`CLEAR 2-10`, nothing aired in
  the 28 s after); a single take with a Clear, a fade out and -12 dB (the channel's peak meter fell
  to a quarter); a refused replacement take (`404`, then `LOADBG 2-10 EMPTY`, and the queued clip
  never aired); a Pause the moment the next clip came up (eleven readings while paused, nothing
  queued, the rest queued 107 ms after Resume). Two things the run showed: INFO can still show a
  queued file for about 80 ms after the `LOADBG` that replaced it, so a reading just after an action
  may carry the new generation with the old background for one reading; and a queued Clear is a
  nameless colour, so a reading never shows it as queued.
- **On the real 2.5.0 and 2.3, 2026-09-28, for 0.6.0**: the built Bridge through its own HTTP
  route, with `INFO` read over one open connection about every 20 ms. A looping run of three
  3-second clips went A, B, C, A, B, C, A, each on the layer for its 3 seconds, with no black at any
  switch, the wrap included, in a FILE consumer's recording read with ffmpeg's blackdetect; the same
  with the middle clip trimmed with `IN` and `OUT`, which played its segment on every lap. After an
  AUTO switch into a clip trimmed with `IN`, the first reading already shows the trimmed start, and
  a follower queued 27 to 57 ms later waited for the end of the segment: unlike a `PLAY … IN`, the
  switch opens no window. A video and its own WAV taken one after another, as an All-together folder
  sends them, started within one frame on 2.5.0 and two on 2.3, the audio ahead.
- **On the real 2.5.0 and 2.3, 2026-10-02, for 0.8.0**: this branch's Bridge with a scratch
  `APPDATA`, two scratch servers and two browser profiles. A setup made in one browser was kept in
  `caspar-servers.json` on the server's entry, a second profile paired from a link the first one
  made and opened with it, and the two servers kept their own setups, one press each
  (docs/work-specs/studio-day-playout/evidence/landing-3.md).
- **Covered by the test suite**: `cli/test/playout.test.mjs` (every verb's exact line, quoting,
  the 501 mapping, pairing, the refusals, every playback line and its order, the conversions, no
  `MIXER`), `cli/test/runner.test.mjs` (every runner case of `CLIP_PLAYBACK_PLAN.md` §18 against a
  stateful fake server with each fault injected), `cli/test/state.test.mjs` (the `INFO` parser
  against the real captures, the segment arithmetic, generations, instances, the arriving window,
  `/state`'s token and origin), `cli/test/servers.test.mjs` (the remembered servers and their setups,
  `/studio`, `/pair-link`, the file a newer Bridge wrote), `cli/test/bridge-window.test.mjs` (the
  window's words and Enter), `scripts/studio-setup.test.mjs` (which copy of a setup wins),
  `e2e/bridge-connect.spec.ts` (Settings, pairing, the one button, each hop, a setup per server, a
  second browser, a link for it), `e2e/playout-cues.spec.ts` (the picker, the cues, each verb's envelope and each
  setting's, the scanner-missing and Bridge-missing sentences, a cue an old Bridge cannot play),
  `e2e/playout-sequence.spec.ts` (Play next and TO STUDIO), `e2e/playout-clock.spec.ts` (the clock,
  the rows and the server's word with `/state` faked at the network layer, and `P`).
- **In production, 2026-09-25** (an operator, Firefox on Windows, a shared laptop set to forget
  everything on close): the Bridge paired and drove a multi-channel show. Firefox's prompt came
  once at pairing and again in the production tab when clips were first listed (§1b-ff).
- **On real live streams, December 2026, as the owner reports it**: a CasparCG server with DeckLink
  cards sent NoaCG graphics as fill and key to an ATEM mixer, and it worked very well. In that setup
  the card has two SDI outputs, one with the graphic (fill) and one with its transparency (key), and
  the mixer lays the graphic over the picture. The report does not name the CasparCG version, the
  card, the video format or the mixer's key settings. **Not measured:** whether soft text edges and
  semi-transparent shapes key without dark or light fringes, and the timing of Take, Update and Out
  against the screen consumer. NoaCG's output is premultiplied, so the mixer's key should run with
  Pre Multiplied Key on. That setting follows from the recorded mixer frames, not from a test on a
  card (`docs/work-specs/studio-day-playout/evidence/server-media-routing.md`, Limits).
- **CasparCG 2.5.1 on Linux** (the project's own Ubuntu packages, software graphics, 2026-12-24).
  Media copies (`/media/copy`), the media list and an OGraf server's renderer page in an HTML layer
  worked. Two faults of the server itself, neither caused by the Bridge:
  - Started with no UTF-8 locale, it shuts down with "Could not convert character encoding" as soon
    as a page writes a non-ASCII character to its console. Start it with `LANG=C.UTF-8` or another
    UTF-8 locale.
  - `INFO <channel>` copies the channel's state while the channel may be replacing it, and the server
    can crash when the two meet. Read about 200 times a second while clips changed ten times a
    second, it crashed after 105 changes on average (9 crashes). With one reading straight after each
    change, as the page reads after a press, 10,485 changes passed without a crash. CasparCG fixed it
    after 2.5.1 (pull request 1819, 13 October 2026, not yet in a release). Do not poll `INFO` faster
    than the Bridge does.
- **2026-12-31, Safari 26.5.2 on a Mac mini, by hand**: with its pop-up settings untouched, Safari
  opened the small window at the press of Pair on `https://noacg.studio`, and the Bridge paired (§1e).
- **NOT verified**: the hosted-origin permission prompt in Chrome on `https://noacg.studio`
  (needs a person at the keyboard); that the Firefox and Chrome policies in §1b-ff silence the
  prompt on that laptop;
  SmartScreen on a machine that never saw the exe; a genuine 2.3.3; the level heard on an audio
  output (it was measured on a recording and the peak meter); phase 3 driven from the page itself on
  the real server, which is the owner's check.

---

## 9. What comes next

- **Milestone 2 - richer fields and state.** NoaCG's CasparCG and SPX exports embed a
  `graphics-data-definition` block, so GDD-aware clients see the fields; "Find servers" (a subnet
  probe of 5250); `--install-startup`. **Layer and clip position no longer need OSC**: `/state`
  reads them from `INFO` (0.4.2, §3a and §3b), which answers in about 1.5 ms, and the page polls it.
  A streaming `GET /events` would only matter if polling ever proved too slow or too costly.
- **Clip playback** (`CLIP_PLAYBACK_PLAN.md` §11) is built through its phase 4, folders, with
  Loop the folder in 0.6.0. What is left there is later work: frame-exact All together, a live
  fader, Load and preloading, and the timed graphics cues.
- **A hardware panel** ([issue #809](https://github.com/NoaCG/NoaCG-Studio/issues/809)): Bitfocus Companion and a
  Stream Deck driving the same named verbs and showing the same state the page draws, through this
  Bridge's local HTTP.
- **Milestone 3 - remote operators and more adapters.** `noacg bridge follow --production
  <slug>`: the Bridge follows the durable command log with the output-slug capability and
  executes `{ t: 'playout' }` rows only after its start cursor, so a phone can roll a clip and a
  recovery never re-rolls one. The vMix and OBS adapters are in (§2 and §3a); OBS still needs
  a round against a real OBS.
- **OGraf, the rest of it.** The protocol and `adapters/ograf.ts` landed on 2026-09-26 (§3a),
  proved request by request against a fake server (`e2e/bridge-ograf.spec.ts`), and since
  2026-12-23 on a pinned SuperFly.tv `ograf-server` with its renderer page in a browser
  (`scripts/ograf-bridge-check.mjs`). The Bridge half of its cues is in 0.16.0 (§3a), and the page's
  settings, picker and cues are live, run from the page against that server on 2026-12-24
  (`docs/work-specs/bridge-ograf-cues/spec.md`, "Phase notes, the real round"). Still to come: the same
  round with the renderer page in CasparCG's HTML producer
  ([issue #790](https://github.com/NoaCG/NoaCG-Studio/issues/790)).
- **Not part of this**: uploading or syncing files to the server's folders. AMCP has no upload;
  that is a helper on the server box or a share the Bridge writes to, a separate design.
