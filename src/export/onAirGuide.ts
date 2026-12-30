// GETTING-ON-AIR.md — the playout-side quick guide bundled into exported packages.
// A condensed, package-local edition of docs/PLAYOUT_INTEGRATION.md, written for the person
// configuring the playout machine (who never sees this repo). Keep the two in agreement:
// anything corrected here is usually wrong in the doc too.
//
// THE GUIDE ONLY DESCRIBES WHAT IS IN THE FOLDER (student-release acceptance, 2026-08-05).
// One text served every flavour, so an SPX or CasparCG package — which carries no relay on
// purpose, because the playout host is the controller there — told its reader to double-click
// a "Start controller.cmd" that was never written into it. A guide that names a missing file
// is worse than one that says nothing: it reads as a broken export. `localController` is what
// the CALLER actually bundled (export/localControl.ts addLocalControlBundle), never a wish.

import { GRAPHIC_LAUNCHERS, LAUNCHERS } from './launcherNames.ts';
import type { PackagedSource } from './localControl';

export interface OnAirGuideOptions {
  /** True only when addLocalControlBundle wrote the relay + launchers into THIS package. */
  localController?: boolean;
  /**
   * The operator page THIS package actually contains, written the way its reader would type the
   * path from where the guide sits: `controlpanel.html` beside a single graphic,
   * `<graphic>/controlpanel.html` one folder down in a show, `show_controlpanel.html` at a show
   * root. Omitted when the package has none - the OGraf, LiveOS and H2R flavours bundle no
   * panel, and naming one there is the same broken-export defect as naming a missing launcher.
   */
  controlPanel?: string;
  /**
   * Markdown the SPX production package adds under the SPX section: what the production uses that
   * SPX cannot carry, and the Update-after-Continue rule (export/spxLeftBehind.ts). Empty or absent
   * adds nothing, so a package without either reads exactly as before.
   */
  spxNotes?: string;
  /** A production's graphics with the address each one is loaded at. Only the production overlay
   *  package has a controller that takes cues, so only it lists them. */
  sources?: readonly PackagedSource[];
  /** This guide sits in one graphic's folder inside a production: it sends its reader up. */
  inProduction?: boolean;
}

/** The relay's first choice of port (local-relay/relay.py and relay.ps1). */
const RELAY_PORT = 8787;

/** Each graphic's full address, ready to paste (#4154): at its plain address every graphic of the
 *  production goes on air by itself, with sample text, and the controller cannot take it off. */
function sourceListMd(sources: readonly PackagedSource[]): string {
  const cell = (text: string) => text.replace(/[\\|]/g, '\\$&');
  const table = (rows: readonly PackagedSource[], column: string, at = '') =>
    `| Graphic | Layer | ${column} |\n|---|---|---|\n` +
    rows.map((s) => `| ${cell(s.name)} | ${s.layer} | \`${at}${s.source}\` |`).join('\n');
  const waiting = sources.filter((s) => !s.fallback);
  const fallback = sources.filter((s) => s.fallback);
  const parts: string[] = [];
  if (waiting.length > 0) {
    parts.push(
      table(waiting, 'Address', `http://localhost:${RELAY_PORT}/`),
      `**Keep \`?stream=program\` at the end.** With it a graphic stays off air until the controller takes
it. Without it, or from the file on disk, the graphic plays by itself with its sample text as soon
as it loads, or in OBS when its source goes on program.`,
    );
  }
  if (fallback.length > 0) {
    parts.push(
      `**OBS scene fallback files.** These belong only in the hidden group of their own OBS scene, as
README.md lists them. They show as soon as they load, except the ones marked on demand there. Add
each one with **Local file** ticked, so it shows even when the launcher is closed. Only one that you
want to play or change from the operator page needs the launcher: load that one at
\`http://localhost:${RELAY_PORT}/\` followed by its file.`,
      table(fallback, 'File'),
    );
  }
  parts.push(`A higher layer goes above a lower one. If the launcher's window shows another number than
${RELAY_PORT}, use the addresses it lists.`);
  return parts.join('\n\n');
}

// The overlay flavour's graphics also carry the OBS EVENT block (control/obsEventReceiver.ts) and
// the `noacg-graphic` meta, written only by targets/htmlOverlay.ts, which is also the only target
// that bundles the launcher. So this section rides with `localController`: no other package's
// graphics answer the event. The payload is docs/BRIDGE.md §3a's "The `noacg` payload".
const OBS_EVENT_SECTION = `## OBS: Bitfocus Companion

Inside OBS every graphic in this package also answers a command sent through OBS itself, with no
launcher running. It works with **Local file** ticked as well as on an http address. Companion
reaches OBS through OBS's WebSocket server: in OBS, tick **Tools → WebSocket Server Settings →
Enable WebSocket server**.

In Companion's **OBS Studio** module add the action
**Custom - Send Vendor Request** and fill it in:

- **vendorName:** \`obs-browser\`
- **requestType:** \`emit_event\`
- **requestData:**

      {"event_name": "noacg", "event_data": {"v": 1, "graphic": "<graphic name>", "msgs": [{"t": "update", "data": {"f0": "Anna Virtanen"}}, {"t": "play"}]}}

Replace \`<graphic name>\` with the graphic's name exactly as NoaCG shows it. Its .html file states
it near the top, in \`<meta name="noacg-graphic" content="...">\`, where \`&amp;\` stands for
\`&\`. The field ids (\`f0\`, \`f1\`, ...) are in **FIELDS.md**. \`msgs\` run in order:

| Message | Does |
|---|---|
| \`{"t": "update", "data": {"f0": "..."}}\` | Sets fields |
| \`{"t": "play"}\` | Plays the entrance |
| \`{"t": "next"}\` | Goes to the next step |
| \`{"t": "stop"}\` | Plays the exit |

Add \`"stream": "preview"\` beside \`"v"\` to drive a source loaded with \`?stream=preview\`
instead of the program one.

Once a command plays or stops a graphic, OBS's cuts no longer move it. Leave **Shutdown source
when not visible** off on these sources: a hidden source with it ticked has no page, so a command
sent then is lost.`;

export function onAirGuideMd(opts?: OnAirGuideOptions): string {
  const localController = opts?.localController ?? false;
  const launchers = opts?.inProduction ? GRAPHIC_LAUNCHERS : LAUNCHERS;
  const panel = opts?.controlPanel ?? '';
  const sources = opts?.sources ?? [];
  const spxNotes = opts?.spxNotes ? `\n${opts.spxNotes.trimEnd()}\n` : '';
  return `# Getting this package on air

Generated by NoaCG Studio. Everything in this folder is self-contained — relative paths,
bundled fonts and GSAP, no internet needed to render.
${opts?.inProduction ? `
**This graphic is part of a production.** Follow the GETTING-ON-AIR.md one folder up. What is below
is for using this folder alone, with its own launcher.
` : ''}
## The three rules every browser playout shares

- **Transparency is built in.** Do not add a chroma key. A black/white box behind the graphic
  means the host is forcing an opaque background — clear its custom CSS/background setting.
- **Match the resolution exactly** (the README states this package's canvas). Set the browser
  source to the same numbers; resize the source, never the resulting layer.
- **Match the channel's frame rate** on the browser source.

## SPX Graphics

1. Extract this folder into SPX's \`ASSETS/templates/\` directory.
2. Add the template to a rundown — the operator fields come from the template's own definition.
3. **Play** airs it, **Continue** walks its steps, **Stop** plays it out.
4. On SPX 1.4, **Update** changes nothing on air (an SPX bug). To change a graphic on air, Save,
   then **Stop**, **Play** and **Continue** back to its step. SPX 1.2 updates it in place.
${spxNotes}
## CasparCG

Use the HTML producer. For a folder package, point at the template's own .html file; a
single-file CasparCG export drops straight into the server's template folder:

    CG 1-20 ADD 1 "<template-name>" 1 "<templateData>...</templateData>"
    CG 1-20 PLAY

On CasparCG **2.3.x** the bundled browser is old (Chromium 6x): if you hand-edit template code,
avoid modern syntax like \`?.\` — a too-modern page dies silently with a SyntaxError only in the
server log. Generated code already respects that bar.

## OBS Studio / vMix

${sources.length > 0
    ? `Start the launcher, then add a **Browser** source (OBS) or **Web Browser** input (vMix) for each
graphic, as listed under **Local control** below. Set width/height to the graphic's
resolution, leave the background alone.`
    : `Add a **Browser** source (OBS) or **Web Browser** input (vMix), point it at the graphic's .html
file, set width/height to the graphic's resolution, leave the background alone.`}

## What the fields are called (FIELDS.md)

Every value this package can be given is listed in **FIELDS.md**, with the **ID** a playout
client sends it under — \`f0\`, \`f1\`, … That is the file to keep open beside a CasparCG client:
the client shows you ids, and FIELDS.md is what says which id is the title and which is the name.

${
  localController
    ? `## Local control — the launcher

This package bundles a tiny **local relay**: double-click **"${launchers.cmd}"** (Windows)
or **"${launchers.command}"** (macOS; Linux: \`./${launchers.sh}\`). It serves this folder
at \`http://localhost:<port>/\`, opens the operator page, and relays every command through an
ordered log, so that page reaches a graphic loaded by OBS or vMix, which run their own browser
engine.

1. Start the launcher and keep its window open. **On a Mac, do this once before the show day:** see
   "The first start on a Mac" below.
2. ${sources.length > 0
    ? `Load each graphic in OBS or vMix as listed below.`
    : `Point the OBS/vMix browser source at the graphic ON THAT ADDRESS
   (\`http://localhost:<port>/<graphic>.html\`), not at the file on disk. To keep it off air until
   you press Play on the panel, add \`?stream=program\` to the address.`}
3. Operate from the page the launcher opened. Fully offline; no accounts, no internet.
${sources.length > 0 ? `\n${sourceListMd(sources)}\n` : ''}

**The first start on a Mac.** macOS answers the first double-click with "${launchers.command}"
Not Opened, because the file was downloaded and Apple has not checked it. The file is not damaged.

1. Press **Done**. Do not press **Move to Trash**: that throws the launcher away.
2. Open **System Settings → Privacy & Security** and scroll down to **Security**. Press **Open
   Anyway** beside "${launchers.command}". The button is there for about an hour after a
   double-click; if it is gone, double-click the launcher again.
3. A second window asks once more. Press **Open Anyway** there too (**Open** on an older macOS), and
   confirm with the password you log in to the Mac with. Terminal opens, and then the page you
   operate from.
4. If macOS then asks to install the command line developer tools, press **Install**, wait until it
   is ready and double-click the launcher again. They bring python3, which the launcher runs on, and
   need the internet this one time.
5. If macOS asks whether Terminal may read the folder the package is in, press **Allow**.

From then on a double-click starts it. A package you download later is asked about again.

**Starting it again.** If the launcher stops during a show, start it again: what was on air comes
back. After two hours or more without the launcher running, it starts a new show with nothing on
air. A source that stayed open all that time keeps its picture until you take it off or reload it.
To start clean sooner, take everything off air, close the launcher${sources.length > 0 ? ' and the operator page' : ''}, and delete \`relay-log.jsonl\`.
${sources.length > 0 ? `
**What you type** on the operator page stays in that browser, at the same address, also after a
reload or a restart. Numbers, choices and clocks stay for the whole show, on air or off, and start
again with each new show.
` : ''}
The last show is kept in \`relay-log.previous.jsonl\`. To go back to it within two hours, close the
launcher, delete \`relay-log.jsonl\` if it is there, rename \`relay-log.previous.jsonl\` to
\`relay-log.jsonl\` and start the launcher again.

**Operating from inside OBS:** add the same page as a dock. In OBS choose **Docks → Custom
Browser Docks**, give the dock a name, paste the address of the page the launcher opened
(\`http://localhost:<port>/...\`) and click **Apply**. The dock drives the graphic like the
browser tab does, as long as the launcher is running.

${sources.length > 0 ? '' : `**The entrance in OBS.** OBS loads a browser source when the scene collection opens, not when
you cut to it. So in OBS a graphic loaded at its plain address plays its entrance when its source
goes on program, and resets when the source leaves, so the next cut to it plays the entrance
again. Anywhere else it plays when the page loads. Once you play or stop it from the panel, you
are in charge: cuts no longer move it.

`}${OBS_EVENT_SECTION}

${panel ? `## The bundled control panel without the launcher

\`${panel}\` can also drive a graphic over a **same-origin browser channel**:

- **Works:** both pages opened from the same web address (http:// or https://, same host and
  port) in the same browser — the launcher above, SPX's own template server, or any web server.
- **Works in OBS too:** an OBS Custom Browser Dock and a browser source on the same http address
  share one browser, so a dock showing \`${panel}\` from the address the source uses pairs with
  the graphic and drives it. A source with **Local file** ticked has no such address; serve the
  folder over http and use that address for both.
- **Does not work:** opening the files straight from disk (\`file://\`) — the browser gives every
  local file its own private origin, so the pages cannot see each other. The panel will tell you
  when nothing is answering.` : ''}`
    : `## Steering these graphics

**The playout host is the controller for this package** — that is why there is no launcher and
no relay in this folder, and why nothing here fights the host for the graphic.

- **SPX:** the rundown. Fill the fields in SPX, then Play / Continue / Stop.
- **CasparCG:** your CasparCG client (the official CasparCG Client, CasparCG Media Scanner
  clients, Sofie, OpenPlayout…). It sends the field ids from **FIELDS.md**; \`CG ADD\` loads the
  template, \`CG PLAY\` airs it, \`CG NEXT\` steps it and \`CG STOP\` plays it out.
- **A double-click local operator page instead?** Export the same graphic (or the same
  production) as the **HTML overlay (OBS / vMix)** target. That package bundles a localhost
  relay and double-click launchers, and is the flavour meant for hosts that have no controller
  of their own. (The launcher filenames are named only in the packages that carry them, so a
  guide never sends you looking for a file that is not there.)

${panel ? `## The fallback: ${panel}

**\`${panel}\` is for the day the playout host is not there** — the machine did not come, the
network died, the rundown is gone. It has every field and every button the graphic declares, and
it needs nothing but a browser.

It pairs only over a **same-origin browser channel**: both pages opened from ONE http(s) address
in ONE browser. So serve this folder over any local web server, open the graphic's own \`.html\`
in one tab and \`${panel}\` in another, and drive it from there.

- Opening the files straight from disk (\`file://\`) never pairs — the browser gives every local
  file its own private origin. The panel says so rather than pretending.
- It cannot reach a graphic loaded by vMix or CasparCG itself: those run their own browser
  engine. Under those hosts, use the host's controls above.
- OBS is the exception: an OBS Custom Browser Dock and a browser source on the same http address
  share one browser. Add a dock (**Docks → Custom Browser Docks**) showing \`${panel}\` from the
  address the browser source uses, and it pairs with the graphic and drives it.` : ''}`
}

## When it does not work

| Symptom | Usually means | Fix |
|---|---|---|
| Layer on air, nothing renders, no error | CasparCG 2.3.x rejected edited JS | Check server log for SyntaxError; remove \`?.\`/\`??\` |
| Black/white box behind the graphic | Host forcing opaque background | Clear custom CSS/background; no chroma key |
| Soft or wrong-sized graphic | Source dimensions do not match the design | Set the source to the graphic's own resolution |
${sources.some((s) => !s.fallback) ? `| Every graphic is on air at once with sample text | The addresses lack \`?stream=program\` | Use the addresses under Local control |
` : ''}| Control panel buttons do nothing | Pages not same-origin (file://, or different hosts) | Serve both over one http address, or use the host's own controls |
`;
}
