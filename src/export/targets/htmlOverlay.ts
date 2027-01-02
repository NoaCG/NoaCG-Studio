// HTML overlay export: one SELF-CONTAINED HTML file for plain browser-source playout —
// OBS Browser Source, vMix Web Browser input, or any tool that renders a web page over
// video. Unlike SPX/CasparCG there is no playout server to call the globals, so the file
// autoplays on load: it fills the fields (values baked from the Data panel at export time,
// falling back to the SPX definition's defaults) and calls play(). The BroadcastChannel
// control receiver + the bundled controlpanel.html let an operator drive it live.

import { dataFilesOf, exceptDataFiles } from '../../model/dataFile';
import JSZip from 'jszip';
import type { SpxTemplate } from '../../model/types';
import { composeSelfContainedHtml } from '../selfContained';
import { canvasFitTag } from '../canvasFit';
import { addControlPanel, appendToBody, injectGraphicMeta, withControlReceiver } from '../common';
import { bakeAppearance } from '../../control/appearanceRuntime';
import { isAudioAsset } from '../../assets/assetUtils';
import { SETTLE_MOTION_JS } from '../../assets/settleMotion';
import { slug } from '../../model/slug';
import { timedOutMs } from '../../model/spxDefinition';
import { hasRealtimeControl } from '../../control/realtimeControl';
import { HIDDEN_PAGE_ID, HIDDEN_PAGE_JS } from '../../control/hiddenPage';
import { localReceiverJs } from '../../control/localReceiver';
import { obsEventReceiverJs } from '../../control/obsEventReceiver';
import { GRAPHIC_LAUNCHERS, LAUNCHERS } from '../launcherNames.ts';
import { addLocalControlBundle, productionSource } from '../localControl';
import { onAirGuideMd } from '../onAirGuide';
import { hasNamedPaints } from '../../blocks/paints';
import { fieldReferenceMd } from '../fieldReference';
import type { ExportContext, ExportTarget } from '../registry';

/** The baked values as a script literal. A value can come from an outside feed, so its `<` is
 *  escaped: a `</script>` in it must not end the block. */
const bakedJson = (baked: Record<string, string>): string =>
  JSON.stringify(baked, null, 2).replace(/</g, '\\u003c').replace(/\n/g, '\n  ');

/** The autoplay block appended after the template's JS. Teachable ES5, same voice as the
 *  generated template code. `baked` carries the Data panel's values at export time;
 *  `outMs` is the SPX `out` setting when it is an auto-out delay (null otherwise) — the
 *  overlay honors it exactly like the editor preview and a real playout server do. */
function autoplayScript(baked: Record<string, string>, outMs: number | null): string {
  // A timed graphic plays keeping the entrance timeline play() builds, so the hold is measured
  // off the timeline on air. Building a second copy just to time it re-ran the template's
  // builders, and on a ticker that took over the live marquee, so speed and items changes
  // reached nothing (#3534).
  const playOrPlayTimed =
    outMs !== null
      ? `
    var entrance = null;
    var build = window.buildInTimeline;
    if (typeof build === 'function') {
      window.buildInTimeline = function () {
        var tl = build.apply(this, arguments);
        if (!entrance) entrance = tl;
        return tl;
      };
    }
    try {
      call('play');
    } finally {
      if (typeof build === 'function') window.buildInTimeline = build;
    }
    // The template's out setting is ${outMs} ms: hold that long AFTER the entrance
    // settles, then leave by itself (a Stop from controlpanel.html still works sooner).
    var entranceMs = 0;
    if (typeof window.noacgLiveFiniteEnd === 'function') {
      entranceMs = window.noacgLiveFiniteEnd() * 1000;
    } else {
      // Only when play() built nothing to keep (it builds its entrance elsewhere) is a paused
      // copy built and measured, as before #3534.
      var copy = !entrance && typeof window.buildInTimeline === 'function';
      if (copy) entrance = window.buildInTimeline();
      if (entrance && typeof entrance.duration === 'function') {
        if (copy) entrance.pause();
        // One repeat: -1 child makes GSAP report the entrance as ~1e10 s: count it as 0.
        var seconds = entrance.duration();
        entranceMs = seconds >= 1e7 ? 0 : seconds * 1000;
        if (copy) entrance.kill();
      }
    }
    entrance = null; // the hold below need not keep the timeline alive
    // setTimeout wraps a delay past its 32-bit limit (about 24.8 days) to an arbitrary time.
    outTimer = setTimeout(function () {
      call('stop');
    }, Math.min(entranceMs + ${outMs}, 2147483647));`
      : `
    call('play');`;
  return `// ── Autoplay for browser sources (OBS / vMix) ────────────────────────────
// A playout server (SPX, CasparCG) calls update() and play() itself. A plain
// browser source has no operator, so this block does it on page load: fill the
// fields with the values below (baked in at export time; any field missing
// there falls back to its default in the SPX definition), then start the
// graphic. Edit the values here or drive them live with controlpanel.html.
//
// In OBS the page loads when the scene collection opens, not when you cut to the
// scene, so there the entrance waits for the source to go ON PROGRAM (OBS's
// obsSourceActiveChanged event) and the graphic resets when it leaves, so the
// next time it goes on air the entrance plays again. "Active" rather than
// "visible": in studio mode a scene on preview is visible but not on air. Once
// the panel or the relay plays or stops the graphic, the operator is in charge
// and cuts no longer move it.
(function () {
  var outTimer = null;
  var own = false; // true while this block itself calls play() or stop()
  function call(name) {
    own = true;
    try {
      if (typeof window[name] === 'function') window[name]();
    } finally {
      own = false;
    }
  }
  var baked = ${bakedJson(baked)};
  function startData() {
    var data = {};
    var def = window.SPXGCTemplateDefinition || {};
    var fields = def.DataFields || [];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (!f.field) continue;
      data[f.field] = baked[f.field] !== undefined ? baked[f.field] : (f.value || '');
    }
    return data;
  }
  function start() {
    clearTimeout(outTimer);${playOrPlayTimed}
  }
  function followProgram() {
    var operated = false; // a panel or the relay has played or stopped the graphic
    var onAir = false;    // OBS has said the source is on program
    var shown = false;    // the entrance has run since the last reset
    function watch(name) {
      var fn = window[name];
      if (typeof fn !== 'function') return;
      window[name] = function () {
        if (!own) {
          operated = true;
          clearTimeout(outTimer); // the operator's take is not ended by the baked auto-out
        }
        return fn.apply(this, arguments);
      };
    }
    watch('play');
    watch('stop');
    function enter() {
      shown = true;
      start();
    }
    function reset() {
      shown = false;
      clearTimeout(outTimer);
      call('stop');
      // Nobody sees this exit, and a hidden page may not animate at all: finish it now, so
      // the next cut starts the entrance from rest instead of racing a half-run exit. An
      // endless loop (GSAP reports 1e10 s) has no end to jump to, and play() rebuilds it.
      if (window.gsap) {
        var running = window.gsap.globalTimeline.getChildren(false, true, true);
        for (var i = 0; i < running.length; i++) {
          var end = running[i].totalDuration();
          if (end < 1e9) running[i].totalTime(end);
        }
      }
    }
    window.addEventListener('obsSourceActiveChanged', function (e) {
      if (operated) return;
      var active = !!(e.detail && e.detail.active);
      if (active && !onAir) enter();
      else if (!active && shown) reset();
      onAir = active;
    });
    // OBS sends no event for the state a page loads in. A page that loads visible starts at
    // once; if that was only a studio-mode preview, the take to program plays it again.
    if (document.visibilityState !== 'hidden') enter();
  }
  window.addEventListener('load', function () {
    // A STREAM-ADDRESSED instance (…?stream=program / preview) is MANAGED: it belongs to a
    // production run through the local relay's ordered log (a controller monitor, or an
    // OBS source in a cue-driven show), so it loads at rest and waits for commands instead
    // of popping on air by itself. The plain file keeps the classic single-overlay autoplay.
    if (/[?&]stream=/.test(location.search)) return;
    function ready() {
      if (typeof window.update === 'function') window.update(JSON.stringify(startData()));
      if (window.obsstudio) followProgram();
      else start();
    }
    // On either outcome: a sound that will not load must not keep the graphic off air (#3068).
    if (typeof noacgSoundPrepare === 'function') noacgSoundPrepare().then(ready, ready);
    else ready();
  });
})();`;
}

/** A normal browser keeps a page silent until somebody presses it (#5258). The press only unlocks the
 *  audio, and the sound runtime does the rest, as after an interruption: a sound missed meanwhile is never played late, and a
 *  loop that belongs to what is on screen joins in once. OBS and CasparCG allow audio from the start,
 *  and there it does nothing. */
const SOUND_PRESS_JS = `// ── Sound after a press ────────────────────────────────────────────────────
// A normal browser keeps a page silent until somebody presses it once: a click or
// a key on this page turns its sounds on from then on. OBS needs no press.
(function () {
  function unlock() {
    if (typeof noacgSoundContext === 'undefined' || !noacgSoundContext || noacgSoundContext.state !== 'suspended') return;
    noacgSoundContext.resume().catch(function () {});
  }
  ['pointerdown', 'click', 'keydown'].forEach(function (type) { window.addEventListener(type, unlock, true); });
})();`;

/** The SETTLED autoplay block (docs/work-specs/obs-scenes/spec.md OS3 M11), for a graphic of an OBS
 *  scene kept as an offline fallback: drawn at rest from load, never with an entrance, no automatic
 *  Out, and deaf to OBS showing or hiding it. The settle is the output's own (src/preview/
 *  composeDocument.ts `settleOnAir`, which a scene link runs on every Take), restated here because
 *  this file has no output stage around it; the motion's half is one source (`SETTLE_MOTION_JS`). */
function settledAutoplayScript(baked: Record<string, string>, startOff = false): string {
  return `// ── Settled autoplay for an OBS scene fallback ──────────────────────────────
// This file is drawn AT REST from the moment it loads: its fields are filled with
// the values below (baked in at export time; a field missing there falls back to
// its default in the SPX definition), then it plays and is settled at once, so no
// frame of an entrance is ever drawn. There is no automatic Out, and OBS showing or
// hiding the source changes nothing: OBS's own cut, fade or stinger carries it.
// A play from controlpanel.html or the relay is settled the same way.${startOff ? `
// ON DEMAND: this graphic's fields are filled at load, but it stays OFF until a play
// from controlpanel.html or the relay; it is not part of its scene's ready look.` : ''}
(function () {
  // A stream-addressed instance (…?stream=program) is managed: it waits for commands, and its plays
  // are settled like any other.
  var managed = /[?&]stream=/.test(location.search);
  var baked = ${bakedJson(baked)};
  var lastData = null;
  var update0 = null;
  function startData() {
    var data = {};
    var def = window.SPXGCTemplateDefinition || {};
    var fields = def.DataFields || [];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (!f.field) continue;
      data[f.field] = baked[f.field] !== undefined ? baked[f.field] : (f.value || '');
    }
    return data;
  }
  // The pose the play reached: a state machine is snapped to it with its timers armed, so a clock or
  // a loop keeps running; otherwise every animation with an end is jumped to where it first stands.${SETTLE_MOTION_JS}  function settle() {
    try {
      var state = typeof window.noacgSnap === 'function' && typeof window.noacgMachineState === 'function' ? window.noacgMachineState() : null;
      if (state && state.groups) {
        window.noacgSnap(state.groups, { timers: true });
        // The snap clears the inline styles the data owns (a fitted size): the values go back on.
        if (lastData != null && update0) update0(lastData);
        return;
      }
      settleMotion();
    } catch (e) {}
  }
  window.addEventListener('load', function () {
    if (typeof window.update === 'function') {
      update0 = window.update;
      window.update = function (d) {
        lastData = d;
        return update0.apply(this, arguments);
      };
    }
    if (typeof window.play === 'function') {
      var play0 = window.play;
      window.play = function () {
        var out = play0.apply(this, arguments);
        settle();
        return out;
      };
    }
    if (managed) return;
    function ready() {
      if (typeof window.update === 'function') window.update(JSON.stringify(startData()));
      ${startOff ? '// On demand: filled, and left off until a play.' : "if (typeof window.play === 'function') window.play();"}
    }
    // Fonts first, so the settled pose is measured in the faces it airs in; sounds as the plain
    // file waits for them.
    var fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    var sounds = typeof noacgSoundPrepare === 'function' ? noacgSoundPrepare() : Promise.resolve();
    Promise.all([fonts, sounds]).then(ready, ready);
  });
})();`;
}

/** A graphic's README inside a production (#4154): the production's guide has the address that waits
 *  for the controller, and every way of loading it given for the file alone plays by itself. */
function productionGraphicReadme(template: SpxTemplate, settled: boolean): string {
  return `# ${template.name}, HTML overlay

Generated by NoaCG Studio.

This graphic is part of a production. ${settled
    ? `It is an OBS scene fallback: drawn at rest, for the hidden
group of its OBS scene. Add it there with **Local file** ticked, so it shows even when the
launcher is closed. The README.md one folder up lists each scene's files.`
    : `Load it in OBS or vMix at the address the
GETTING-ON-AIR.md one folder up lists for it. That address ends in ?stream=program, so the
graphic stays off air until the controller takes it. Opened from disk or without that ending, it
plays by itself with its sample text.`}

Width ${template.resolution.width}, height ${template.resolution.height}, transparent background.

## Data fields
${template.fields.map((f) => `- ${f.field} (${f.ftype}): ${f.title}`).join('\n') || '- (none)'}
`;
}

function overlayReadme(template: SpxTemplate, settled = false): string {
  const name = slug(template.name);
  return `# ${template.name} — HTML overlay (OBS / vMix / any browser source)

Generated by NoaCG Studio.

One self-contained file: ${name}.html — CSS, JS, GSAP, fonts and images are all inlined.
The background is transparent, so it composites straight over your video. On load it fills
the fields with the exported values and plays automatically.
${settled ? `
**Settled.** This file is an OBS scene fallback: it is drawn at rest from load, with no entrance,
no automatic Out, and OBS showing or hiding it changes nothing. Put it in a hidden group in its OBS
scene and show the group when the network is gone (docs/OBS_SCENES.md in NoaCG Studio).
` : ''}
## OBS Studio
1. Sources → + → **Browser**.
2. Tick **Local file** and pick ${name}.html.
3. Width ${template.resolution.width}, Height ${template.resolution.height}.

${settled
    ? `It shows at rest as soon as it loads, in OBS and everywhere else; cuts never move it.`
    : `In OBS the entrance plays each time the source goes on program, and the graphic resets when it
leaves, so cutting back to the scene plays it again. Everywhere else it plays on load.`}
To operate it from inside OBS with the panel as a Custom Browser Dock, start the launcher and
point the source at the graphic's http address instead of ticking Local file (see Live control
below): a Local file source cannot pair with a dock. Once the panel plays or stops it, cuts no
longer move it.

## vMix
1. Add Input → **More** → **Web Browser**.
2. URL: the full path to ${name}.html (e.g. file:///C:/overlays/${name}.html).
3. Width ${template.resolution.width}, Height ${template.resolution.height}. Use it like any input (usually on an overlay channel).

## Changing the text/data
- Quick edit: open ${name}.html in a text editor — the values live in the marked
  "${settled ? 'Settled autoplay for an OBS scene fallback' : 'Autoplay for browser sources'}" block at the bottom.
- Live control, the easy way: double-click **"Start controller.cmd"** (Windows) or
  **"start-controller.command"** (macOS) — the bundled LOCAL RELAY serves this folder at
  http://localhost:<port>/, opens the panel, and relays commands into a graphic loaded by
  OBS or vMix. Point the browser source at the graphic ON that address, not at the file on
  disk. Fully offline. Details in GETTING-ON-AIR.md.
- To keep the graphic off air until you press Play on the panel, add ?stream=program to that
  address: http://localhost:<port>/${name}.html?stream=program.
- Operating from inside OBS: Docks → Custom Browser Docks, and give the dock the panel's
  address on the launcher, http://localhost:<port>/controlpanel.html.
- Without the launcher the panel still pairs over a same-origin browser channel (both pages
  from ONE http address in ONE browser; an OBS Custom Browser Dock and a browser source on the
  same address count as one browser). Files opened straight from disk (file://) can never
  pair, and the panel says so when nothing is answering.
${hasRealtimeControl(template.js) ? `- Remote control (enabled): this graphic also listens on a Supabase Realtime channel, so
  controlpanel.html works from ANOTHER device too. The channel topic baked into both files
  is a shared secret — keep it private. The machine running the overlay must be allowed to
  reach wss://*.supabase.co.
` : `- Any-device control: enable **Remote control** in the Control tab before exporting and the
  control panel can drive the graphic from another device over the cloud.
`}
## Data fields
${template.fields.map((f) => `- ${f.field} (${f.ftype}): ${f.title}`).join('\n') || '- (none)'}

Everything is inlined — no other files are needed at playout${exceptDataFiles(template.html)}.
`;
}

/** The graphic's one page. `alone`: with no README to state its size, so it fits the page it is
 *  given (never with a production's `appearance`, which would replace the fit). */
async function overlayHtml(template: SpxTemplate, ctx?: ExportContext, alone = false): Promise<string> {
  // Receiver first (it lands at the end of the body), then the compose inlines everything and
  // appends the autoplay block after the template JS. An auto-out `out` setting rides
  // along so the overlay leaves by itself — same behavior as the editor preview.
  const received = withControlReceiver(template);
  // NoaCG Bridge drives this file inside OBS through the `noacg` event; the marker tells it so.
  const withReceiver = { ...received, html: injectGraphicMeta(alone ? appendToBody(received.html, canvasFitTag(template)) : received.html, template.name) };
  const outMs = timedOutMs(template);
  const baked = ctx?.sampleData ?? {};
  // Two receivers, two transports: the BroadcastChannel one (same-origin tabs) and the
  // LOCAL RELAY one (through the bundled localhost service, the route into a graphic loaded
  // by vMix's own browser engine, and into OBS from a panel outside it). Both are inert where
  // they cannot work.
  return composeSelfContainedHtml(withReceiver, [
    // First, so whatever calls or wraps the graphic's functions goes through it.
    { id: HIDDEN_PAGE_ID, js: HIDDEN_PAGE_JS },
    ...bakeAppearance(ctx?.appearance),
    { id: 'noacg-local-receiver', js: localReceiverJs(template.name, { appearance: !!ctx?.appearance, colours: hasNamedPaints(template) }) },
    { id: 'noacg-overlay-autoplay', js: ctx?.settled ? settledAutoplayScript(baked, ctx.settled === 'off') : autoplayScript(baked, outMs) },
    ...(template.assets.some((a) => isAudioAsset(a.path)) ? [{ id: 'noacg-sound-press', js: SOUND_PRESS_JS }] : []),
    // After the autoplay, so a command held through start-up lands on its baked values.
    { id: 'noacg-obs-event', js: obsEventReceiverJs(template.name) },
  ]);
}

export const htmlOverlayTarget: ExportTarget = {
  id: 'html-overlay',
  label: 'HTML overlay (OBS / vMix)',
  description:
    'One .html that plays by itself as a browser source: drag it into OBS, or add it to vMix or any tool that renders a web page.',
  successMessage: '✓ Exported. Unzip and add the .html as a browser source (see README.md).',
  oneFile: {
    refusal: (template) => {
      const files = dataFilesOf(template.html).map((f) => f.file);
      return files.length ? `This graphic reads ${files.join(' and ')} beside it, so it comes as a zip.` : null;
    },
    successMessage: '✓ Exported. Drag the file into OBS. For new words, export again and choose the new file in the source’s properties.',
    build: (template, ctx) => overlayHtml(template, ctx, true),
  },
  async build(template, ctx?: ExportContext) {
    const zip = new JSZip();
    const name = slug(template.name);
    const root = zip.folder(name)!;
    root.file(`${name}.html`, await overlayHtml(template, ctx));
    // This package is ONE graphic file: there is no images/ folder beside the panel, so its
    // picker sends the embedded bytes rather than a path that resolves at neither end.
    addControlPanel(root, template, { inlineAssets: true, entries: ctx?.entries });
    root.file('README.md', ctx?.inProduction ? productionGraphicReadme(template, !!ctx.settled) : overlayReadme(template, !!ctx?.settled));
    root.file(
      'FIELDS.md',
      fieldReferenceMd(
        template,
        'The bundled control panel shows these by name, so you never type an id here — the table ' +
          'is for anything that drives the graphic from outside (a CasparCG client, your own script).',
        { inlineAssets: true },
      ),
    );
    // This flavour DOES bundle the relay + launchers below, so the guide may describe them.
    const graphic = { name: template.name, file: `${name}.html`, layer: Number(template.settings.playlayer) || 1 };
    const source = ctx?.inProduction ? productionSource(graphic, !!ctx.settled) : { ...graphic, source: graphic.file };
    root.file('GETTING-ON-AIR.md', onAirGuideMd({ localController: true, controlPanel: 'controlpanel.html', ...(ctx?.inProduction ? { sources: [source], inProduction: true } : {}) }));
    addLocalControlBundle(root, {
      v: 1,
      show: { name: template.name },
      graphics: [source],
    }, ctx?.inProduction ? GRAPHIC_LAUNCHERS : LAUNCHERS);
    return zip;
  },
};
